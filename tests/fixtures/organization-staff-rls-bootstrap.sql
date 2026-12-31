-- Isolated PostgreSQL fixture for VERITY organization staff RLS regression tests.
-- Mirrors the production authorization predicates without touching production data.
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE
AS $$ SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

CREATE TABLE public."User" (id text PRIMARY KEY, role text NOT NULL);
CREATE TABLE public."Organization" (
  id text PRIMARY KEY, "ownerId" text NOT NULL, status text NOT NULL, type text NOT NULL
);
CREATE TABLE public."OrganizationStaff" (
  id text PRIMARY KEY,
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  "userId" text NOT NULL REFERENCES public."User"(id),
  permissions text[] NOT NULL,
  status text NOT NULL CHECK (status IN ('ACTIVE','SUSPENDED')),
  CONSTRAINT staff_supported_permissions CHECK (
    cardinality(permissions) BETWEEN 1 AND 2
    AND permissions <@ ARRAY['certificates:read','documents:download']::text[]
    AND (NOT permissions @> ARRAY['documents:download']::text[]
         OR permissions @> ARRAY['certificates:read']::text[])
  ),
  UNIQUE ("organizationId","userId")
);
CREATE TABLE public."Certificate" (
  id text PRIMARY KEY, "organizationId" text NOT NULL REFERENCES public."Organization"(id)
);
CREATE TABLE public."CertificateDocument" (
  id text PRIMARY KEY,
  "certificateId" text NOT NULL REFERENCES public."Certificate"(id),
  "organizationId" text NOT NULL REFERENCES public."Organization"(id),
  "scanStatus" text NOT NULL
);

CREATE FUNCTION private.is_active_org_staff(p_organization_id text, p_permission text DEFAULT NULL)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public."OrganizationStaff" s
    JOIN public."Organization" o ON o.id=s."organizationId"
    JOIN public."User" u ON u.id=s."userId"
    WHERE s."organizationId"=p_organization_id
      AND s."userId"=(SELECT auth.uid())::text
      AND s.status='ACTIVE'
      AND o.status='APPROVED'
      AND o.type='INSTITUTION'
      AND u.role='GRADUATE'
      AND (p_permission IS NULL OR (
        p_permission IN ('certificates:read','documents:download')
        AND s.permissions @> ARRAY[p_permission]::text[]
        AND (p_permission<>'documents:download'
             OR s.permissions @> ARRAY['certificates:read']::text[])
      ))
  );
$$;

ALTER TABLE public."Certificate" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."CertificateDocument" ENABLE ROW LEVEL SECURITY;
CREATE POLICY staff_certificate_read ON public."Certificate"
FOR SELECT TO authenticated
USING (private.is_active_org_staff("organizationId",'certificates:read'));
CREATE POLICY staff_document_read ON public."CertificateDocument"
FOR SELECT TO authenticated
USING (
  "scanStatus"='CLEAN'
  AND private.is_active_org_staff("organizationId",'documents:download')
  AND EXISTS (
    SELECT 1 FROM public."Certificate" c
    WHERE c.id="CertificateDocument"."certificateId"
      AND c."organizationId"="CertificateDocument"."organizationId"
  )
);

GRANT USAGE ON SCHEMA auth,private TO authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_active_org_staff(text,text) TO authenticated;
GRANT SELECT ON public."Certificate",public."CertificateDocument" TO authenticated;

INSERT INTO public."User"(id,role) VALUES
 ('10000000-0000-4000-8000-000000000001','GRADUATE'),
 ('20000000-0000-4000-8000-000000000002','GRADUATE'),
 ('30000000-0000-4000-8000-000000000003','GRADUATE'),
 ('40000000-0000-4000-8000-000000000004','GRADUATE'),
 ('50000000-0000-4000-8000-000000000005','GRADUATE');
INSERT INTO public."Organization"(id,"ownerId",status,type) VALUES
 ('org-a','owner-a','APPROVED','INSTITUTION'),
 ('org-b','owner-b','APPROVED','INSTITUTION');
INSERT INTO public."OrganizationStaff"(id,"organizationId","userId",permissions,status) VALUES
 ('staff-a','org-a','10000000-0000-4000-8000-000000000001',ARRAY['certificates:read','documents:download'],'ACTIVE'),
 ('staff-b','org-b','20000000-0000-4000-8000-000000000002',ARRAY['certificates:read','documents:download'],'ACTIVE'),
 ('staff-suspended','org-a','30000000-0000-4000-8000-000000000003',ARRAY['certificates:read','documents:download'],'SUSPENDED'),
 ('staff-read-only','org-a','40000000-0000-4000-8000-000000000004',ARRAY['certificates:read'],'ACTIVE');
INSERT INTO public."Certificate"(id,"organizationId") VALUES
 ('cert-a','org-a'),('cert-b','org-b');
INSERT INTO public."CertificateDocument"(id,"certificateId","organizationId","scanStatus") VALUES
 ('doc-a','cert-a','org-a','CLEAN'),('doc-b','cert-b','org-b','CLEAN');
