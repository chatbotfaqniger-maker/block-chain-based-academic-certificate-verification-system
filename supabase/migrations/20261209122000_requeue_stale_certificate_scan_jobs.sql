-- Requeue scanner jobs whose worker lock expired.
create or replace function private.requeue_stale_certificate_document_scan_jobs(
  p_lock_timeout_minutes integer default 15,
  p_max_jobs integer default 100
)
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_count integer;
begin
  if p_lock_timeout_minutes < 1 or p_lock_timeout_minutes > 1440 then
    raise exception 'p_lock_timeout_minutes must be between 1 and 1440';
  end if;
  if p_max_jobs < 1 or p_max_jobs > 1000 then
    raise exception 'p_max_jobs must be between 1 and 1000';
  end if;

  with stale as (
    select id
    from public."CertificateDocumentScanJob"
    where status = 'PROCESSING'
      and "lockedAt" is not null
      and "lockedAt" < now() - make_interval(mins => p_lock_timeout_minutes)
    order by "lockedAt"
    for update skip locked
    limit p_max_jobs
  )
  update public."CertificateDocumentScanJob" j
  set status = 'QUEUED',
      "availableAt" = now(),
      "lockedAt" = null,
      "lockedBy" = null,
      "updatedAt" = now(),
      "lastError" = coalesce("lastError", 'Requeued after stale processing lock')
  from stale
  where j.id = stale.id;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function private.requeue_stale_certificate_document_scan_jobs(integer, integer) from public, anon, authenticated;
grant execute on function private.requeue_stale_certificate_document_scan_jobs(integer, integer) to service_role;
