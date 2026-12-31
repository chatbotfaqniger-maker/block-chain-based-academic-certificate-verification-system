-- Run after organization-staff-rls-bootstrap.sql. Every identity is isolated with SET ROLE.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public."Certificate"; IF n<>1 THEN RAISE EXCEPTION 'Staff A must read only its own organization certificate'; END IF;
  SELECT count(*) INTO n FROM public."CertificateDocument"; IF n<>1 THEN RAISE EXCEPTION 'Staff A must download only its own clean document'; END IF;
END $$;
RESET ROLE; ROLLBACK;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','20000000-0000-4000-8000-000000000002',true);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public."Certificate"; IF n<>1 THEN RAISE EXCEPTION 'Staff B must read only its own organization certificate'; END IF;
  SELECT count(*) INTO n FROM public."CertificateDocument"; IF n<>1 THEN RAISE EXCEPTION 'Staff B must download only its own clean document'; END IF;
END $$;
RESET ROLE; ROLLBACK;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000003',true);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public."Certificate"; IF n<>0 THEN RAISE EXCEPTION 'Suspended staff must lose certificate access'; END IF;
  SELECT count(*) INTO n FROM public."CertificateDocument"; IF n<>0 THEN RAISE EXCEPTION 'Suspended staff must lose document access'; END IF;
END $$;
RESET ROLE; ROLLBACK;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000004',true);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public."Certificate"; IF n<>1 THEN RAISE EXCEPTION 'Read-only staff must retain certificate access'; END IF;
  SELECT count(*) INTO n FROM public."CertificateDocument"; IF n<>0 THEN RAISE EXCEPTION 'Read-only staff must not download documents'; END IF;
END $$;
RESET ROLE; ROLLBACK;

DO $$ BEGIN
  BEGIN
    INSERT INTO public."OrganizationStaff"(id,"organizationId","userId",permissions,status)
    VALUES ('staff-invalid','org-a','50000000-0000-4000-8000-000000000005',ARRAY['documents:download'],'ACTIVE');
    RAISE EXCEPTION 'Download-only assignment unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END $$;
