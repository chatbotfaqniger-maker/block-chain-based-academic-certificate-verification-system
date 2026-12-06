-- Service-role-only completion contract for verified certificate-document scanning.
create or replace function private.complete_certificate_document_scan_job(
  p_job_id text,
  p_provider text,
  p_result_id text,
  p_verdict text,
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, private
as $$
declare
  v_job public."CertificateDocumentScanJob"%rowtype;
  v_status text;
begin
  if current_setting('request.jwt.claim.role', true) <> 'service_role' then
    raise exception 'scanner completion requires service_role';
  end if;

  if p_verdict not in ('CLEAN', 'INFECTED', 'SCAN_FAILED') then
    raise exception 'unsupported scanner verdict';
  end if;

  if nullif(trim(coalesce(p_provider, '')), '') is null
     or nullif(trim(coalesce(p_result_id, '')), '') is null then
    raise exception 'scanner provider and result id are required';
  end if;

  select * into v_job
  from public."CertificateDocumentScanJob"
  where id = p_job_id
  for update;

  if not found then
    raise exception 'scan job not found';
  end if;

  if v_job.status <> 'PROCESSING' then
    raise exception 'scan job is not PROCESSING';
  end if;

  v_status := case when p_verdict = 'CLEAN' then 'COMPLETED' else 'FAILED' end;

  update public."CertificateDocument"
  set "scanStatus" = p_verdict,
      "scanProvider" = trim(p_provider),
      "scanCompletedAt" = now(),
      "scanResultId" = trim(p_result_id)
  where id = v_job."documentId";

  if not found then
    raise exception 'certificate document not found';
  end if;

  update public."CertificateDocumentScanJob"
  set status = v_status,
      "lockedAt" = null,
      "lockedBy" = null,
      "lastError" = nullif(trim(coalesce(p_error, '')), ''),
      "updatedAt" = now()
  where id = p_job_id;

  return jsonb_build_object(
    'jobId', p_job_id,
    'documentId', v_job."documentId",
    'verdict', p_verdict,
    'status', v_status
  );
end;
$$;

revoke all on function private.complete_certificate_document_scan_job(text, text, text, text, text) from public, anon, authenticated;
grant execute on function private.complete_certificate_document_scan_job(text, text, text, text, text) to service_role;
