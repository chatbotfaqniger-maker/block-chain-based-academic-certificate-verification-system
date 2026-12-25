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
grant select, update ("engagementEnabled", "marketingEnabled", "timezone", "quietHoursStart", "quietHoursEnd", "updatedAt")
  on public."UserNotificationSettings" to authenticated;
revoke insert, delete on public."UserNotificationSettings" from authenticated;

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
  "sentAt" timestamptz,
  "lastError" text,
  "createdAt" timestamptz not null default now(),
  unique ("userId", "cycleStartedAt", "milestoneHours")
);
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
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now()
);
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
