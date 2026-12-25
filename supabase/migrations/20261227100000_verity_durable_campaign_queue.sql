-- Durable, retry-safe Admin campaign dispatch queue.
-- Additive only. The queue remains dormant until an explicitly enabled worker is deployed.
alter table public."NotificationCampaignRecipient"
  add column if not exists "nextAttemptAt" timestamptz not null default now(),
  add column if not exists "claimedAt" timestamptz,
  add column if not exists "claimToken" uuid;

do $$
begin
  if exists (
    select 1 from pg_constraint
     where conname = 'NotificationCampaignRecipient_status_check'
       and conrelid = 'public."NotificationCampaignRecipient"'::regclass
  ) then
    alter table public."NotificationCampaignRecipient"
      drop constraint "NotificationCampaignRecipient_status_check";
  end if;
  alter table public."NotificationCampaignRecipient"
    add constraint "NotificationCampaignRecipient_status_check"
    check ("status" in ('PENDING','PROCESSING','SENT','SKIPPED','FAILED'));
end $$;

alter table public."NotificationCampaign"
  add column if not exists "idempotencyKey" text;

create unique index if not exists "NotificationCampaign_idempotency_key_uidx"
  on public."NotificationCampaign" ("createdBy", "idempotencyKey")
  where "idempotencyKey" is not null;

create index if not exists "NotificationCampaignRecipient_due_idx"
  on public."NotificationCampaignRecipient" ("nextAttemptAt","createdAt")
  where "status" in ('PENDING','FAILED','PROCESSING');

create or replace function public.claim_verity_campaign_recipients(
  p_limit integer default 50,
  p_lease_seconds integer default 900
)
returns table (
  "id" uuid,
  "campaignId" uuid,
  "userId" text,
  "channel" text,
  "attempts" integer,
  "title" text,
  "body" text,
  "url" text,
  "createdBy" text,
  "claimToken" uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  return query
  with due as (
    select r."id"
      from public."NotificationCampaignRecipient" r
      join public."NotificationCampaign" c on c."id" = r."campaignId"
     where c."status" in ('PROCESSING','SCHEDULED')
       and c."scheduledAt" <= now()
       and (
         ((r."status" in ('PENDING','FAILED')) and r."nextAttemptAt" <= now() and r."attempts" < 5)
         or (r."status" = 'PROCESSING' and r."claimedAt" < now() - make_interval(secs => greatest(60,least(coalesce(p_lease_seconds,900),3600))) and r."attempts" < 5)
       )
     order by r."nextAttemptAt", r."createdAt"
     for update of r skip locked
     limit greatest(1,least(coalesce(p_limit,50),200))
  ), claimed as (
    update public."NotificationCampaignRecipient" r
       set "status" = 'PROCESSING',
           "claimedAt" = now(),
           "claimToken" = gen_random_uuid(),
           "attempts" = r."attempts" + 1,
           "lastError" = null
      from due
     where r."id" = due."id"
    returning r."id",r."campaignId",r."userId",r."channel",r."attempts",r."claimToken"
  )
  select x."id",x."campaignId",x."userId",x."channel",x."attempts",
         c."title",c."body",c."url",c."createdBy",x."claimToken"
    from claimed x
    join public."NotificationCampaign" c on c."id"=x."campaignId";
end;
$$;

create or replace function public.finish_verity_campaign_recipient(
  p_recipient_id uuid,
  p_claim_token uuid,
  p_status text,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_campaign_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_status not in ('SENT','SKIPPED','FAILED') then
    raise exception 'invalid recipient status';
  end if;

  update public."NotificationCampaignRecipient"
     set "status"=p_status,
         "sentAt"=case when p_status='SENT' then now() else null end,
         "claimedAt"=null,
         "claimToken"=null,
         "nextAttemptAt"=case when p_status='FAILED'
           then now()+make_interval(mins=>least(60,greatest(5,(5*power(2,"attempts"-1))::integer)))
           else "nextAttemptAt" end,
         "lastError"=left(p_error,1000)
   where "id"=p_recipient_id
     and "claimToken"=p_claim_token
     and "status"='PROCESSING'
  returning "campaignId" into v_campaign_id;

  if v_campaign_id is null then
    raise exception 'campaign recipient lease is no longer owned';
  end if;

  update public."NotificationCampaign" c
     set "sentCount"=stats.sent_count,
         "failedCount"=stats.failed_count,
         "status"=case
           when stats.pending_count>0 then 'PROCESSING'
           when stats.failed_count>0 and stats.sent_count>0 then 'PARTIAL'
           when stats.failed_count>0 then 'FAILED'
           else 'SENT' end,
         "updatedAt"=now()
    from (
      select count(*) filter(where "status"='SENT')::integer as sent_count,
             count(*) filter(where "status"='FAILED' and "attempts">=5)::integer as failed_count,
             count(*) filter(where "status" in ('PENDING','PROCESSING') or ("status"='FAILED' and "attempts"<5))::integer as pending_count
        from public."NotificationCampaignRecipient"
       where "campaignId"=v_campaign_id
    ) stats
   where c."id"=v_campaign_id;
end;
$$;

revoke all on function public.claim_verity_campaign_recipients(integer,integer) from public,anon,authenticated;
revoke all on function public.finish_verity_campaign_recipient(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.claim_verity_campaign_recipients(integer,integer) to service_role;
grant execute on function public.finish_verity_campaign_recipient(uuid,uuid,text,text) to service_role;
