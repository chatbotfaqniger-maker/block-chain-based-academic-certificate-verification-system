create table if not exists public."CertificateDocumentScanJob" (
  id text primary key,
  "documentId" text not null references public."CertificateDocument"(id) on delete cascade,
  status text not null default 'QUEUED',
  attempts integer not null default 0,
  "availableAt" timestamptz not null default now(),
  "lockedAt" timestamptz,
  "lockedBy" text,
  "lastError" text,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  constraint certificate_document_scan_job_status_check
    check (status in ('QUEUED','PROCESSING','COMPLETED','FAILED'))
);

create unique index if not exists certificate_document_scan_job_document_uidx
  on public."CertificateDocumentScanJob" ("documentId");

create index if not exists certificate_document_scan_job_queue_idx
  on public."CertificateDocumentScanJob" (status, "availableAt");

alter table public."CertificateDocumentScanJob" enable row level security;

revoke all on table public."CertificateDocumentScanJob" from anon, authenticated;

create or replace function private.enqueue_certificate_document_scan_job()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public."CertificateDocumentScanJob" (
    id, "documentId", status, attempts, "availableAt", "createdAt", "updatedAt"
  )
  values (
    gen_random_uuid()::text, new.id, 'QUEUED', 0, now(), now(), now()
  )
  on conflict ("documentId") do nothing;
  return new;
end;
$$;

revoke all on function private.enqueue_certificate_document_scan_job() from public, anon, authenticated;

drop trigger if exists certificate_document_scan_job_enqueue on public."CertificateDocument";
create trigger certificate_document_scan_job_enqueue
after insert on public."CertificateDocument"
for each row
execute function private.enqueue_certificate_document_scan_job();

comment on table public."CertificateDocumentScanJob" is
  'Durable quarantine queue. Rows are created on document upload; no document is released until a real verified scanner writes a CLEAN verdict.';
