-- Restore the durable certificate-document scan queue required by the enqueue trigger.
create table if not exists public."CertificateDocumentScanJob" (
  id text primary key,
  "documentId" text not null references public."CertificateDocument"(id) on delete cascade,
  status text not null default 'QUEUED' check (status in ('QUEUED','PROCESSING','COMPLETED','FAILED')),
  attempts integer not null default 0 check (attempts >= 0),
  "availableAt" timestamptz not null default now(),
  "lockedAt" timestamptz null,
  "lockedBy" text null,
  "lastError" text null,
  "createdAt" timestamptz not null default now(),
  "updatedAt" timestamptz not null default now(),
  unique ("documentId")
);

create index if not exists certificate_document_scan_job_queue_idx
  on public."CertificateDocumentScanJob"(status, "availableAt");

alter table public."CertificateDocumentScanJob" enable row level security;
revoke all on table public."CertificateDocumentScanJob" from anon, authenticated;
