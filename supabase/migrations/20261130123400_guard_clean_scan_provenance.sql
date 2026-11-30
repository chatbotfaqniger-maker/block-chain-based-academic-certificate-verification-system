-- Require verified scanner provenance before releasing a certificate document as CLEAN.
create or replace function private.guard_certificate_document_clean_provenance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new."scanStatus" = 'CLEAN' then
    if nullif(trim(coalesce(new."scanProvider", '')), '') is null
       or new."scanCompletedAt" is null
       or nullif(trim(coalesce(new."scanResultId", '')), '') is null then
      raise exception 'A certificate document cannot be marked CLEAN without verified scanner provenance';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists certificate_document_clean_provenance_guard on public."CertificateDocument";
create trigger certificate_document_clean_provenance_guard
before insert or update of "scanStatus","scanProvider","scanCompletedAt","scanResultId"
on public."CertificateDocument"
for each row execute function private.guard_certificate_document_clean_provenance();

revoke all on function private.guard_certificate_document_clean_provenance() from public;
revoke all on function private.guard_certificate_document_clean_provenance() from anon;
revoke all on function private.guard_certificate_document_clean_provenance() from authenticated;
grant execute on function private.guard_certificate_document_clean_provenance() to service_role;
