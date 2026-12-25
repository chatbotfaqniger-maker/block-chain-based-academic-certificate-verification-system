-- VERITY durable engagement reminders and Admin notification campaigns.
-- This migration is intentionally additive. It does not send notifications or enable a worker.
-- Deploy only after review and confirmation of the existing Supabase schema.

create table if not exists public."UserNotificationSettings" (
  "userId" text primary key references public."User"("id") on delete cascade,
  "engagementEnabled" boolean not null default true,
  "marketingEnabled" boolean not null default false,
  "timezone" text not null default 'UTC',
  "quietHoursStart" time,
  "quietHoursEnd" time,
  "updatedAt" timestamptz not null default now(),
  constraint "UserNotificationSettings_quiet_hours_pair"
    check (("quietHoursStart" is null) = ("quietHoursEnd" is null))
);

alter table public."UserNotificationSettings" enable row level security;
drop policy if exists "Users read own notification settings" on public."UserNotificationSettings";
create policy "Users read own notification settings"
  on public."UserNotificationSettings" for select to authenticated
  using ("userId" = (select auth.uid())::text);
drop policy if exists "Users update own notification settings" on public."UserNotificationSettings";
create policy "Users update own notification settings"
  on public."UserNotificationSettings" for update to authenticated
  using ("userId" = (select auth.uid())::text)
  with check ("userId" = (select auth.uid())::text);
drop policy if exists "Users create own notification settings" on public."UserNotificationSettings";
create policy "Users create own notification settings"
  on public."UserNotificationSettings" for insert to authenticated
  with check ("userId" = (select auth.uid())::text);
grant select, insert ("userId", "engagementEnabled", "marketingEnabled", "timezone", "quietHoursStart", "quietHoursEnd", "updatedAt"),
  update ("engagementEnabled", "marketingEnabled", "timezone", "quietHoursStart", "quietHoursEnd", "updatedAt")
  on public."UserNotificationSettings" to authenticated;
revoke delete on public."UserNotificationSettings" from authenticated;

create table if not exists public."UserEngagementState" (
  "userId" text primary key references public."User"("id") on delete cascade,
  "lastActivityAt" timestamptz not null default now(),
  "cycleStartedAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
create index if not exists "UserEngagementState_activity_idx"
  on public."UserEngagementState" ("lastActivityAt");

alter table public."UserEngagementState" enable row level security;
revoke all on public."UserEngagementState" from anon, authenticated;

create table if not exists public."EngagementNotificationJob" (
  "id" uuid primary key default gen_random_uuid(),
  "userId" text not null references public."User"("id") on delete cascade,
  "cycleStartedAt" timestamptz not null,
  "milestoneHours" integer not null check ("milestoneHours" in (12, 24)),
  "scheduledAt" timestamptz not null,
  "status" text not null default 'PENDING'
    check ("status" in ('PENDING', 'PROCESSING', 'SENT', 'SKIPPED', 'FAILED')),
  "attempts" integer not null default 0,
  "claimedAt" timestamptz,
  "claimToken" uuid,
  "sentAt" timestamptz,
  "lastError" text,
  "createdAt" timestamptz not null default now(),
  unique ("userId", "cycleStartedAt", "milestoneHours")
);
alter table public."EngagementNotificationJob"
  add column if not exists "claimToken" uuid;
create index if not exists "EngagementNotificationJob_due_idx"
  on public."EngagementNotificationJob" ("scheduledAt")
  where "status" in ('PENDING', 'FAILED');

alter table public."EngagementNotificationJob" enable row level security;
revoke all on public."EngagementNotificationJob" from anon, authenticated;

create table if not exists public."NotificationCampaign" (
  "id" uuid primary key default gen_random_uuid(),
  "createdBy" text not null references public."User"("id"),
  "title" text not null check (char_length("title") between 3 and 120),
  "body" text not null check (char_length("body") between 10 and 4000),
  "url" text not null default '/',
  "audience" jsonb not null default '{"scope":"ALL_ELIGIBLE"}'::jsonb,
  "scheduledAt" timestamptz not null default now(),
  "status" text not null default 'DRAFT'
    check ("status" in ('DRAFT', 'SCHEDULED', 'PROCESSING', 'SENT', 'PARTIAL', 'CANCELLED', 'FAILED')),
  "recipientCount" integer not null default 0,
  "sentCount" integer not null default 0,
  "failedCount" integer not null default 0,
  "skippedCount" integer not null default 0,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
alter table public."NotificationCampaign"
  add column if not exists "channels" text[] not null default array['IN_APP']::text[];
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'NotificationCampaign_channels_check'
       and conrelid = 'public."NotificationCampaign"'::regclass
  ) then
    alter table public."NotificationCampaign"
      add constraint "NotificationCampaign_channels_check"
      check ("channels" <@ array['IN_APP','EMAIL']::text[] and cardinality("channels") between 1 and 2);
  end if;
end $$;
create index if not exists "NotificationCampaign_schedule_idx"
  on public."NotificationCampaign" ("scheduledAt")
  where "status" = 'SCHEDULED';

create table if not exists public."NotificationCampaignRecipient" (
  "id" uuid primary key default gen_random_uuid(),
  "campaignId" uuid not null references public."NotificationCampaign"("id") on delete cascade,
  "userId" text not null references public."User"("id") on delete cascade,
  "channel" text not null check ("channel" in ('IN_APP', 'PUSH', 'EMAIL')),
  "status" text not null default 'PENDING'
    check ("status" in ('PENDING', 'SENT', 'SKIPPED', 'FAILED')),
  "attempts" integer not null default 0,
  "sentAt" timestamptz,
  "lastError" text,
  "createdAt" timestamptz not null default now(),
  unique ("campaignId", "userId", "channel")
);
create index if not exists "NotificationCampaignRecipient_pending_idx"
  on public."NotificationCampaignRecipient" ("campaignId", "status");

alter table public."NotificationCampaign" enable row level security;
alter table public."NotificationCampaignRecipient" enable row level security;
revoke all on public."NotificationCampaign" from anon, authenticated;
revoke all on public."NotificationCampaignRecipient" from anon, authenticated;

-- Only the server/service role can write engagement state and campaign records.
-- Campaign delivery must re-check preferences and subscriptions at dispatch time.


-- Refresh the inactivity episode on authenticated activity. The server calls this
-- with its service-role client; browser clients cannot schedule jobs for other users.
create or replace function public.record_verity_user_activity(p_user_id text)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;

  insert into public."UserEngagementState" ("userId", "lastActivityAt", "cycleStartedAt", "updatedAt")
  values (p_user_id, v_now, v_now, v_now)
  on conflict ("userId") do update
    set "lastActivityAt" = excluded."lastActivityAt",
        "cycleStartedAt" = excluded."cycleStartedAt",
        "updatedAt" = excluded."updatedAt";

  update public."EngagementNotificationJob"
     set "status" = 'SKIPPED',
         "claimToken" = null,
         "lastError" = 'User became active before the inactivity milestone.'
   where "userId" = p_user_id
     and "status" in ('PENDING', 'FAILED', 'PROCESSING');

  insert into public."EngagementNotificationJob"
    ("userId", "cycleStartedAt", "milestoneHours", "scheduledAt")
  values
    (p_user_id, v_now, 12, v_now + interval '12 hours'),
    (p_user_id, v_now, 24, v_now + interval '24 hours')
  on conflict ("userId", "cycleStartedAt", "milestoneHours") do nothing;
end;
$$;
revoke all on function public.record_verity_user_activity(text) from public, anon, authenticated;
grant execute on function public.record_verity_user_activity(text) to service_role;

-- Atomically claim due jobs so concurrent worker instances cannot process the
-- same reminder at the same time. Stale PROCESSING jobs are reclaimable.
create or replace function public.claim_verity_engagement_jobs(p_limit integer default 50)
returns table (
  "id" uuid,
  "userId" text,
  "milestoneHours" integer,
  "cycleStartedAt" timestamptz,
  "attempts" integer,
  "claimToken" uuid,
  "role" text,
  "fullName" text
)
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  return query
  with due as (
    select j."id"
      from public."EngagementNotificationJob" j
      join public."UserEngagementState" e on e."userId" = j."userId"
      where (
        ((j."status" = 'PENDING' or (j."status" = 'FAILED' and j."attempts" < 5)) and j."scheduledAt" <= now())
        or (j."status" = 'PROCESSING' and j."claimedAt" < now() - interval '15 minutes' and j."attempts" < 5)
      )
      and e."lastActivityAt" <= j."scheduledAt" - make_interval(hours => j."milestoneHours")
      order by j."scheduledAt"
      for update of j skip locked
      limit greatest(1, least(coalesce(p_limit, 50), 200))
  ), claimed as (
    update public."EngagementNotificationJob" j
       set "status" = 'PROCESSING',
           "claimedAt" = now(),
           "claimToken" = gen_random_uuid(),
           "attempts" = j."attempts" + 1,
           "lastError" = null
      from due
     where j."id" = due."id"
    returning j."id", j."userId", j."milestoneHours", j."cycleStartedAt", j."attempts", j."claimToken"
  )
  select c."id", c."userId", c."milestoneHours", c."cycleStartedAt", c."attempts", c."claimToken",
         u."role"::text, u."fullName"
    from claimed c
    join public."User" u on u."id" = c."userId";
end;
$$;
revoke all on function public.claim_verity_engagement_jobs(integer) from public, anon, authenticated;
grant execute on function public.claim_verity_engagement_jobs(integer) to service_role;

create or replace function public.finish_verity_engagement_job(
  p_job_id uuid,
  p_claim_token uuid,
  p_status text,
  p_error text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  if p_status not in ('SENT', 'SKIPPED', 'FAILED') then
    raise exception 'invalid job status';
  end if;
  update public."EngagementNotificationJob"
     set "status" = p_status,
         "sentAt" = case when p_status = 'SENT' then now() else null end,
         "scheduledAt" = case when p_status = 'FAILED'
           then now() + make_interval(mins => least(60, greatest(5, (5 * power(2, "attempts"))::integer)))
           else "scheduledAt" end,
         "lastError" = left(p_error, 1000),
         "claimToken" = null,
         "claimedAt" = null
   where "id" = p_job_id
     and "claimToken" = p_claim_token
     and "status" = 'PROCESSING';
  if not found then
    raise exception 'engagement job lease is no longer owned';
  end if;
end;
$$;
revoke all on function public.finish_verity_engagement_job(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.finish_verity_engagement_job(uuid, uuid, text, text) to service_role;
