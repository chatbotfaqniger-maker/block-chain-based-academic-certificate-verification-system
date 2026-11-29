alter table public."CertificateDocument"
  add column if not exists "scanProvider" text,
  add column if not exists "scanCompletedAt" timestamptz,
  add column if not exists "scanResultId" text;

create index if not exists certificate_document_scan_status_idx
  on public."CertificateDocument" ("scanStatus", "scanCompletedAt");

comment on column public."CertificateDocument"."scanProvider" is
  'Scanner provider identifier. Null until a real scanner is connected and verified.';
comment on column public."CertificateDocument"."scanCompletedAt" is
  'Timestamp of a verified scanner verdict. Null while quarantined or not scanned.';
comment on column public."CertificateDocument"."scanResultId" is
  'Provider-side scan result identifier for auditability. Null until a real scanner is connected and verified.';
