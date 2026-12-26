\set ON_ERROR_STOP on
-- Disposable PostgreSQL contract for the durable VERITY Admin campaign queue.
-- Uses synthetic rows only; never points at Supabase production.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
grant usage on schema auth to service_role;
create or replace function auth.role()
returns text language sql stable
as $$ select coalesce(current_setting('request.jwt.claim.role', true), '') $$;

create table public."User" (
  "id" text primary key
);
create table public."NotificationCampaign" (
  "id" uuid primary key,
  "createdBy" text not null references public."User"("id"),
  "title" text not null,
  "body" text not null,
  "url" text not null default '/',
  "scheduledAt" timestamptz not null default now(),
  "status" text not null,
  "recipientCount" integer not null default 0,
  "sentCount" integer not null default 0,
  "failedCount" integer not null default 0,
  "skippedCount" integer not null default 0,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create table public."NotificationCampaignRecipient" (
  "id" uuid primary key,
  "campaignId" uuid not null references public."NotificationCampaign"("id"),
  "userId" text not null references public."User"("id"),
  "channel" text not null,
  "status" text not null default 'PENDING',
  "attempts" integer not null default 0,
  "sentAt" timestamptz,
  "lastError" text,
  "createdAt" timestamptz not null default now(),
  constraint "NotificationCampaignRecipient_status_check"
    check ("status" in ('PENDING','SENT','SKIPPED','FAILED'))
);

grant usage on schema public to service_role;
grant select on public."User" to service_role;
grant select, update on public."NotificationCampaign" to service_role;
grant select, update on public."NotificationCampaignRecipient" to service_role;

\echo Applying the real durable campaign queue migration
\i supabase/migrations/20261227100000_verity_durable_campaign_queue.sql

do $$
begin
  if has_function_privilege('anon', 'public.claim_verity_campaign_recipients(integer,integer)', 'EXECUTE') then
    raise exception 'anon must not execute campaign claim RPC';
  end if;
  if has_function_privilege('authenticated', 'public.claim_verity_campaign_recipients(integer,integer)', 'EXECUTE') then
    raise exception 'authenticated must not execute campaign claim RPC';
  end if;
  if has_function_privilege('anon', 'public.finish_verity_campaign_recipient(uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'anon must not execute campaign finish RPC';
  end if;
  if has_function_privilege('authenticated', 'public.finish_verity_campaign_recipient(uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'authenticated must not execute campaign finish RPC';
  end if;
  if not has_function_privilege('service_role', 'public.claim_verity_campaign_recipients(integer,integer)', 'EXECUTE') then
    raise exception 'service_role must execute campaign claim RPC';
  end if;
  if not has_function_privilege('service_role', 'public.finish_verity_campaign_recipient(uuid,uuid,text,text)', 'EXECUTE') then
    raise exception 'service_role must execute campaign finish RPC';
  end if;
end $$;

insert into public."User" ("id") values ('admin-test'), ('recipient-a'), ('recipient-b');
insert into public."NotificationCampaign"
  ("id","createdBy","title","body","status","recipientCount")
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','admin-test','Lease test','A test campaign body','PROCESSING',1),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','admin-test','Retry test','A retry campaign body','PROCESSING',1);
update public."NotificationCampaign"
   set "scheduledAt" = now() + interval '1 day'
 where "id" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
insert into public."NotificationCampaignRecipient"
  ("id","campaignId","userId","channel","status","attempts")
values
  ('aaaaaaaa-0000-4000-8000-000000000001','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','recipient-a','IN_APP','PENDING',0),
  ('bbbbbbbb-0000-4000-8000-000000000001','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','recipient-b','EMAIL','PENDING',0);

set role service_role;
select set_config('request.jwt.claim.role','service_role',false);

do $$
declare
  v_first record;
  v_reclaimed record;
  v_retry record;
  v_count integer;
begin
  select * into v_first
    from public.claim_verity_campaign_recipients(10, 900)
   where "campaignId" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_first."claimToken" is null or v_first."attempts" <> 1 then
    raise exception 'first campaign claim did not return a token and attempt 1';
  end if;

  update public."NotificationCampaignRecipient"
     set "claimedAt" = now() - interval '20 minutes'
   where "id" = v_first."id";

  select * into v_reclaimed
    from public.claim_verity_campaign_recipients(10, 900)
   where "id" = v_first."id";
  if v_reclaimed."claimToken" is null
     or v_reclaimed."claimToken" = v_first."claimToken"
     or v_reclaimed."attempts" <> 2 then
    raise exception 'stale campaign lease was not rotated';
  end if;

  begin
    perform public.finish_verity_campaign_recipient(
      v_first."id", v_first."claimToken", 'SENT', null
    );
    raise exception 'stale campaign lease unexpectedly completed';
  exception when others then
    if sqlerrm not like '%campaign recipient lease is no longer owned%' then
      raise;
    end if;
  end;

  perform public.finish_verity_campaign_recipient(
    v_reclaimed."id", v_reclaimed."claimToken", 'SENT', null
  );

  select count(*) into v_count
    from public."NotificationCampaignRecipient"
   where "id" = v_reclaimed."id" and "status" = 'SENT'
     and "claimToken" is null and "claimedAt" is null;
  if v_count <> 1 then
    raise exception 'current campaign lease did not finish cleanly';
  end if;

  select count(*) into v_count
    from public."NotificationCampaign"
   where "id" = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
     and "status" = 'SENT' and "sentCount" = 1;
  if v_count <> 1 then
    raise exception 'campaign aggregate status/count was not updated';
  end if;

  update public."NotificationCampaign"
     set "scheduledAt" = now()
   where "id" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

  select * into v_retry
    from public.claim_verity_campaign_recipients(10, 900)
   where "campaignId" = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  if v_retry."claimToken" is null then
    raise exception 'retry fixture was not claimed';
  end if;
  perform public.finish_verity_campaign_recipient(
    v_retry."id", v_retry."claimToken", 'FAILED', 'synthetic SMTP failure'
  );

  select count(*) into v_count
    from public."NotificationCampaignRecipient"
   where "id" = v_retry."id" and "status" = 'FAILED'
     and "attempts" = 1 and "nextAttemptAt" > now()
     and "claimToken" is null and "claimedAt" is null;
  if v_count <> 1 then
    raise exception 'failed campaign recipient was not scheduled for bounded retry';
  end if;

  select count(*) into v_count
    from public.claim_verity_campaign_recipients(10, 900)
   where "id" = v_retry."id";
  if v_count <> 0 then
    raise exception 'retryable failure was reclaimed before nextAttemptAt';
  end if;
end $$;

reset role;
\echo PASS: campaign lease rotation, stale-token rejection, finish accounting, retry backoff and RPC grants
