-- Remove the earlier permissive staff metadata policy.
-- PostgreSQL combines permissive RLS policies with OR, so the legacy
-- certificates:read branch would otherwise bypass the newer CLEAN and
-- documents:download requirements in verity_document_read_scoped.
DROP POLICY IF EXISTS verity_document_staff_read
ON public."CertificateDocument";
