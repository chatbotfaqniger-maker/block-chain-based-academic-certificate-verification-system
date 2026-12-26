-- Disposable PostgreSQL contract for VERITY engagement reminder claim-token leases.
-- This applies the real additive migration and tests lease rotation and invalidation.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;

CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE FUNCTION auth.role() RETURNS text
LANGUAGE sql STABLE
AS $$ SELECT current_setting('request.jwt.claim.role', true) $$;

CREATE TABLE public."User" (
  id text PRIMARY KEY,
  role text NOT NULL,
  "fullName" text
);

INSERT INTO public."User"(id, role, "fullName") VALUES
  ('engagement-user-a', 'GRADUATE', 'Lease Test A'),
  ('engagement-user-b', 'GRADUATE', 'Lease Test B');

\ir ../../supabase/migrations/20261226120000_verity_engagement_notifications_and_campaigns.sql

GRANT USAGE ON SCHEMA public, auth TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;

SET ROLE service_role;
SET request.jwt.claim.role = 'service_role';

SELECT public.record_verity_user_activity('engagement-user-a');
UPDATE public."UserEngagementState"
   SET "lastActivityAt" = now() - interval '14 hours'
 WHERE "userId" = 'engagement-user-a';
UPDATE public."EngagementNotificationJob"
   SET "scheduledAt" = now() - interval '1 minute'
 WHERE "userId" = 'engagement-user-a' AND "milestoneHours" = 12;

DO $$
DECLARE
  v_job_id uuid;
  v_old_token uuid;
  v_new_token uuid;
BEGIN
  SELECT c."id", c."claimToken"
    INTO v_job_id, v_old_token
    FROM public.claim_verity_engagement_jobs(10) c
   WHERE c."userId" = 'engagement-user-a';

  IF v_job_id IS NULL OR v_old_token IS NULL THEN
    RAISE EXCEPTION 'initial engagement lease was not claimed';
  END IF;

  UPDATE public."EngagementNotificationJob"
     SET "claimedAt" = now() - interval '16 minutes'
   WHERE "id" = v_job_id;

  SELECT c."claimToken"
    INTO v_new_token
    FROM public.claim_verity_engagement_jobs(10) c
   WHERE c."id" = v_job_id;

  IF v_new_token IS NULL OR v_new_token = v_old_token THEN
    RAISE EXCEPTION 'stale lease was not rotated';
  END IF;

  BEGIN
    PERFORM public.finish_verity_engagement_job(v_job_id, v_old_token, 'SENT', null);
    RAISE EXCEPTION 'stale lease unexpectedly completed the job';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'stale lease unexpectedly completed the job' THEN
      RAISE;
    END IF;
  END;

  PERFORM public.finish_verity_engagement_job(v_job_id, v_new_token, 'SENT', null);

  IF NOT EXISTS (
    SELECT 1 FROM public."EngagementNotificationJob"
     WHERE "id" = v_job_id AND "status" = 'SENT' AND "claimToken" IS NULL
  ) THEN
    RAISE EXCEPTION 'current lease could not complete the engagement job';
  END IF;
END;
$$;

SELECT public.record_verity_user_activity('engagement-user-b');
UPDATE public."UserEngagementState"
   SET "lastActivityAt" = now() - interval '14 hours'
 WHERE "userId" = 'engagement-user-b';
UPDATE public."EngagementNotificationJob"
   SET "scheduledAt" = now() - interval '1 minute'
 WHERE "userId" = 'engagement-user-b' AND "milestoneHours" = 12;

DO $$
DECLARE
  v_job_id uuid;
  v_claim_token uuid;
BEGIN
  SELECT c."id", c."claimToken"
    INTO v_job_id, v_claim_token
    FROM public.claim_verity_engagement_jobs(10) c
   WHERE c."userId" = 'engagement-user-b';

  IF v_job_id IS NULL OR v_claim_token IS NULL THEN
    RAISE EXCEPTION 'second engagement lease was not claimed';
  END IF;

  PERFORM public.record_verity_user_activity('engagement-user-b');

  BEGIN
    PERFORM public.finish_verity_engagement_job(v_job_id, v_claim_token, 'SENT', null);
    RAISE EXCEPTION 'activity-invalidated lease unexpectedly completed the job';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'activity-invalidated lease unexpectedly completed the job' THEN
      RAISE;
    END IF;
  END;

  IF NOT EXISTS (
    SELECT 1 FROM public."EngagementNotificationJob"
     WHERE "id" = v_job_id AND "status" = 'SKIPPED' AND "claimToken" IS NULL
  ) THEN
    RAISE EXCEPTION 'new activity did not invalidate the in-flight reminder';
  END IF;
END;
$$;

RESET ROLE;
