-- Enforce the VERITY organization-staff permission boundary at the table level.
-- This complements RLS so even privileged application paths cannot persist unsupported permissions.
ALTER TABLE public."OrganizationStaff"
  DROP CONSTRAINT IF EXISTS "OrganizationStaff_permissions_check";

ALTER TABLE public."OrganizationStaff"
  ADD CONSTRAINT "OrganizationStaff_permissions_check"
  CHECK (
    COALESCE("permissions", ARRAY[]::text[]) <@ ARRAY['certificates:read'::text, 'documents:download'::text]
    AND (
      NOT (COALESCE("permissions", ARRAY[]::text[]) @> ARRAY['documents:download'::text])
      OR COALESCE("permissions", ARRAY[]::text[]) @> ARRAY['certificates:read'::text]
    )
  );