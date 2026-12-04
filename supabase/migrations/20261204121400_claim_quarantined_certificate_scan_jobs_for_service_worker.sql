-- Service-role-only claim contract for the quarantined certificate-document scanner queue.
-- This does not enable scanning or mark documents clean.
create or replace function private.claim_certificate_document_scan_jobs(
  p_worker_id text,
  p_limit integer default 10
)
returns setof public."CertificateDocumentScanJob"
language plpgsql
security definer
set search_path = public, private
as $$
begin
  if p_worker_id is null or btrim(p_worker_id) = '' then
    raise exception 'worker_id_required';
  end if;

  if p_limit is null or p_limit < 1 or p_limit > 100 then
    raise exception 'limit_out_of_range';
  end if;

  return query
  with candidates as (
    select j.id
    from public."CertificateDocumentScanJob" j
    where j.status = 'QUEUED'
      and j."availableAt" <= now()
    order by j."availableAt", j."createdAt", j.id
    for update skip locked
    limit p_limit
  )
  update public."CertificateDocumentScanJob" j
     set status = 'PROCESSING',
         attempts = j.attempts + 1,
         "lockedAt" = now(),
         "lockedBy" = p_worker_id,
         "updatedAt" = now()
   where j.id in (select id from candidates)
  returning j.*;
end;
$$;

revoke all on function private.claim_certificate_document_scan_jobs(text, integer) from public, anon, authenticated;
grant execute on function private.claim_certificate_document_scan_jobs(text, integer) to service_role;
