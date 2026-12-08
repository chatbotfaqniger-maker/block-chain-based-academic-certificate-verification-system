-- Keep scan-status enforcement trigger-only; clients must not execute the guard directly.
revoke execute on function private.guard_certificate_document_scan_status() from anon, authenticated;
