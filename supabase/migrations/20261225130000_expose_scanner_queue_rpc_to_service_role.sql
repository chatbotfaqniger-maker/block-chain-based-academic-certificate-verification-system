-- Expose only service-role scanner operations through PostgREST's public schema.
-- Harden the underlying SECURITY DEFINER queue functions against search_path shadowing.
alter function private.claim_certificate_document_scan_jobs(text, integer) set search_path = '';
alter function private.complete_certificate_document_scan_job(text, text, text, text, text) set search_path = '';
alter function private.requeue_stale_certificate_document_scan_jobs(integer, integer) set search_path = '';

-- The underlying queue implementation remains private; no user-facing role can execute these wrappers.

create or replace function public.verity_claim_certificate_document_scan_jobs(
  p_worker_id text,
  p_limit integer default 10
)
returns setof public."CertificateDocumentScanJob"
language sql
security definer
set search_path = ''
as $$
  select *
  from private.claim_certificate_document_scan_jobs(p_worker_id, p_limit);
$$;

create or replace function public.verity_complete_certificate_document_scan_job(
  p_job_id text,
  p_provider text,
  p_result_id text,
  p_verdict text,
  p_error text default null
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.complete_certificate_document_scan_job(
    p_job_id, p_provider, p_result_id, p_verdict, p_error
  );
$$;

create or replace function public.verity_requeue_stale_certificate_document_scan_jobs(
  p_lock_timeout_minutes integer default 15,
  p_max_jobs integer default 100
)
returns integer
language sql
security definer
set search_path = ''
as $$
  select private.requeue_stale_certificate_document_scan_jobs(
    p_lock_timeout_minutes, p_max_jobs
  );
$$;

revoke all on function public.verity_claim_certificate_document_scan_jobs(text, integer) from public, anon, authenticated;
revoke all on function public.verity_complete_certificate_document_scan_job(text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.verity_requeue_stale_certificate_document_scan_jobs(integer, integer) from public, anon, authenticated;

grant execute on function public.verity_claim_certificate_document_scan_jobs(text, integer) to service_role;
grant execute on function public.verity_complete_certificate_document_scan_job(text, text, text, text, text) to service_role;
grant execute on function public.verity_requeue_stale_certificate_document_scan_jobs(integer, integer) to service_role;
