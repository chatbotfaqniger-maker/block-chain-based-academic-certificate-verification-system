-- Disposable PostgreSQL integration contract for VERITY institution staff.
-- Applies the actual staff/RLS migrations and exercises two independent tenants.
-- This fixture is CI-only; it does not connect to or modify production.

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA storage;

CREATE TYPE public."Role" AS ENUM ('ADMIN','GRADUATE','EMPLOYER');

CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TABLE public."User" (
  id text PRIMARY KEY,
  role public."Role" NOT NULL
);
CREATE TABLE public."Organization" (
  id text PRIMARY KEY,
  "ownerId" text NOT NULL REFERENCES public."User"(id),
  status text NOT NULL,
  type text NOT NULL
);
CREATE TABLE public."OrganizationStaff" (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  "userId" text NOT NULL REFERENCES public."User"(id),
  "createdBy" text NOT NULL REFERENCES public."User"(id),
  status text NOT NULL,
  permissions text[] NOT NULL DEFAULT '{}',
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public."Certificate" (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  "graduateId" text,
  status text NOT NULL DEFAULT 'ACTIVE'
);
CREATE TABLE public."CertificateDocument" (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  "certificateId" text NOT NULL REFERENCES public."Certificate"(id),
  "uploadedBy" text NOT NULL REFERENCES public."User"(id),
  "storagePath" text NOT NULL,
  "scanStatus" text NOT NULL DEFAULT 'NOT_SCANNED'
);
CREATE TABLE public."CertificateAccessGrant" (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  "certificateId" text NOT NULL REFERENCES public."Certificate"(id),
  status text NOT NULL,
  "expiresAt" timestamptz
);
CREATE TABLE public."OrganizationCapability" (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  capability text NOT NULL,
  status text NOT NULL
);
CREATE TABLE storage.objects (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  bucket_id text NOT NULL,
  name text NOT NULL
);

CREATE FUNCTION storage.foldername(p_name text) RETURNS text[]
LANGUAGE sql IMMUTABLE
AS $$ SELECT (string_to_array(p_name, '/'))[1:array_length(string_to_array(p_name, '/'), 1)-1] $$;

CREATE FUNCTION private.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."User" u
    WHERE u.id = (SELECT auth.uid())::text AND u.role = 'ADMIN'::public."Role"
  )
$$;

CREATE FUNCTION private.verity_organization_has_capability(p_org text, p_capability text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."OrganizationCapability" c
    WHERE c."organizationId" = p_org
      AND c.capability = p_capability
      AND c.status = 'APPROVED'
  )
$$;

ALTER TABLE public."Organization" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."OrganizationStaff" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."Certificate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CertificateDocument" ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public, auth, private, storage TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION private.verity_organization_has_capability(text,text) TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON
  public."User", public."Organization", public."OrganizationStaff",
  public."Certificate", public."CertificateDocument",
  public."CertificateAccessGrant", public."OrganizationCapability"
  TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

INSERT INTO public."User"(id, role) VALUES
 ('10000000-0000-4000-8000-000000000001','EMPLOYER'),
 ('20000000-0000-4000-8000-000000000002','EMPLOYER'),
 ('30000000-0000-4000-8000-000000000003','GRADUATE'),
 ('40000000-0000-4000-8000-000000000004','GRADUATE'),
 ('50000000-0000-4000-8000-000000000005','GRADUATE'),
 ('60000000-0000-4000-8000-000000000006','GRADUATE'),
 ('70000000-0000-4000-8000-000000000007','EMPLOYER');

INSERT INTO public."Organization"(id,"ownerId",status,type) VALUES
 ('tenant-a','10000000-0000-4000-8000-000000000001','APPROVED','INSTITUTION'),
 ('tenant-b','20000000-0000-4000-8000-000000000002','APPROVED','INSTITUTION');

INSERT INTO public."OrganizationStaff"(id,"organizationId","userId","createdBy",status,permissions) VALUES
 ('staff-a-read','tenant-a','30000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001','ACTIVE',ARRAY['certificates:read']),
 ('staff-a-download','tenant-a','40000000-0000-4000-8000-000000000004','10000000-0000-4000-8000-000000000001','ACTIVE',ARRAY['certificates:read','documents:download']),
 ('staff-b-read','tenant-b','50000000-0000-4000-8000-000000000005','20000000-0000-4000-8000-000000000002','ACTIVE',ARRAY['certificates:read']),
 ('staff-a-suspended','tenant-a','60000000-0000-4000-8000-000000000006','10000000-0000-4000-8000-000000000001','SUSPENDED',ARRAY['certificates:read']),
 ('staff-a-wrong-role','tenant-a','70000000-0000-4000-8000-000000000007','10000000-0000-4000-8000-000000000001','ACTIVE',ARRAY['certificates:read']);

INSERT INTO public."Certificate"(id,"organizationId",status) VALUES
 ('certificate-a','tenant-a','ACTIVE'),
 ('certificate-b','tenant-b','ACTIVE');

INSERT INTO public."CertificateDocument"(id,"organizationId","certificateId","uploadedBy","storagePath","scanStatus") VALUES
 ('document-a','tenant-a','certificate-a','10000000-0000-4000-8000-000000000001','tenant-a/certificate-a/original.pdf','CLEAN'),
 ('document-b','tenant-b','certificate-b','20000000-0000-4000-8000-000000000002','tenant-b/certificate-b/original.pdf','CLEAN');

INSERT INTO storage.objects(bucket_id,name) VALUES
 ('verity-certificates','tenant-a/certificate-a/original.pdf'),
 ('verity-certificates','tenant-b/certificate-b/original.pdf');

-- Run the real repository migrations in dependency order.
\ir ../../supabase/migrations/20261116112343_staff_tenant_isolation_document_quarantine.sql
\ir ../../supabase/migrations/20261117121000_harden_staff_assignments.sql
\ir ../../supabase/migrations/20261122134554_optimize_organization_staff_and_document_rls.sql
\ir ../../supabase/migrations/20261215121800_require_clean_certificate_documents_for_all_non_admin_reads_v2.sql
\ir ../../supabase/migrations/20261226100000_remove_legacy_staff_document_read_policy.sql

-- A read-only staff member can inspect only its own institution and credentials.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','30000000-0000-4000-8000-000000000003',true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public."Organization" WHERE id='tenant-a';
  IF n<>1 THEN RAISE EXCEPTION 'Tenant A read-only staff must see its own institution'; END IF;
  SELECT count(*) INTO n FROM public."Organization" WHERE id='tenant-b';
  IF n<>0 THEN RAISE EXCEPTION 'Tenant A staff must not enumerate Tenant B institutions'; END IF;
  SELECT count(*) INTO n FROM public."Certificate" WHERE id='certificate-a';
  IF n<>1 THEN RAISE EXCEPTION 'Tenant A read-only staff must see its own certificate'; END IF;
  SELECT count(*) INTO n FROM public."Certificate" WHERE id='certificate-b';
  IF n<>0 THEN RAISE EXCEPTION 'Tenant A staff must not read Tenant B certificates'; END IF;
  SELECT count(*) INTO n FROM public."CertificateDocument" WHERE id='document-a';
  IF n<>0 THEN RAISE EXCEPTION 'certificates:read must not grant document metadata/download access'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name='tenant-a/certificate-a/original.pdf';
  IF n<>0 THEN RAISE EXCEPTION 'certificates:read must not grant private file access'; END IF;
  UPDATE public."Certificate" SET status='REVOKED' WHERE id='certificate-a';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n<>0 THEN RAISE EXCEPTION 'Read-only staff must not update credentials'; END IF;
END $$;
RESET ROLE;
COMMIT;

-- Download permission adds access only to that same tenant's clean document.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','40000000-0000-4000-8000-000000000004',true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public."CertificateDocument" WHERE id='document-a';
  IF n<>1 THEN RAISE EXCEPTION 'Staff with documents:download must read its own clean document metadata'; END IF;
  SELECT count(*) INTO n FROM public."CertificateDocument" WHERE id='document-b';
  IF n<>0 THEN RAISE EXCEPTION 'Tenant A downloader must not read Tenant B document metadata'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name='tenant-a/certificate-a/original.pdf';
  IF n<>1 THEN RAISE EXCEPTION 'Staff with documents:download must read its own clean private file'; END IF;
  SELECT count(*) INTO n FROM storage.objects WHERE name='tenant-b/certificate-b/original.pdf';
  IF n<>0 THEN RAISE EXCEPTION 'Tenant A downloader must not read Tenant B private files'; END IF;
END $$;
RESET ROLE;
COMMIT;

-- Tenant B receives its own scope, never Tenant A's.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','50000000-0000-4000-8000-000000000005',true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public."Organization" WHERE id='tenant-b';
  IF n<>1 THEN RAISE EXCEPTION 'Tenant B staff must see its own institution'; END IF;
  SELECT count(*) INTO n FROM public."Organization" WHERE id='tenant-a';
  IF n<>0 THEN RAISE EXCEPTION 'Tenant B staff must not enumerate Tenant A institutions'; END IF;
  SELECT count(*) INTO n FROM public."Certificate" WHERE id='certificate-b';
  IF n<>1 THEN RAISE EXCEPTION 'Tenant B staff must see its own certificate'; END IF;
  SELECT count(*) INTO n FROM public."Certificate" WHERE id='certificate-a';
  IF n<>0 THEN RAISE EXCEPTION 'Tenant B staff must not read Tenant A certificates'; END IF;
END $$;
RESET ROLE;
COMMIT;

-- Suspended staff and non-graduate accounts fail closed even if an assignment exists.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','60000000-0000-4000-8000-000000000006',true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public."Organization" WHERE id='tenant-a';
  IF n<>0 THEN RAISE EXCEPTION 'Suspended staff must lose institution visibility'; END IF;
  SELECT count(*) INTO n FROM public."Certificate" WHERE id='certificate-a';
  IF n<>0 THEN RAISE EXCEPTION 'Suspended staff must lose certificate visibility'; END IF;
END $$;
RESET ROLE;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','70000000-0000-4000-8000-000000000007',true);
DO $$
DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public."Organization" WHERE id='tenant-a';
  IF n<>0 THEN RAISE EXCEPTION 'Non-graduate account must not gain staff visibility'; END IF;
  SELECT count(*) INTO n FROM public."Certificate" WHERE id='certificate-a';
  IF n<>0 THEN RAISE EXCEPTION 'Non-graduate account must not gain certificate visibility'; END IF;
END $$;
RESET ROLE;
COMMIT;

DO $$ BEGIN
  RAISE NOTICE 'VERITY two-tenant staff isolation and permission contract passed';
END $$;
