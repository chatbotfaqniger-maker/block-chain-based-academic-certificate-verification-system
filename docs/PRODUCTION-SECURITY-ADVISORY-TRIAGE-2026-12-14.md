# VERITY production security-advisor triage — 14 December 2026

**Project:** `fnsnhasnjmvodkwmdqkc`  
**Scope:** Supabase Security Advisor findings, PostgreSQL function privileges, and post-migration security review.  
**Production DDL was applied only through the four approved additive migrations; no existing production rows were modified. No Auth configuration or broad grant changes were made.**

## Executive result

The post-migration Supabase checks report no critical findings. Warning-level findings include public and authenticated SECURITY DEFINER RPCs, leaked-password protection disabled, RLS initialization-plan performance, and multiple permissive policies. Initial privilege and definition checks distinguish intentional, narrowly scoped API surfaces from inaccessible internal functions. This is a triage, not a claim that every function has undergone a complete penetration test.

## 1. SECURITY DEFINER functions callable by anon (3)

The three anonymous-callable functions are:

- `verity_public_certificate_issuer(text)`
- `verity_public_organization_directory(text,text,text)`
- `verity_student_signup_institutions()`

All three are designed as public read endpoints and return only approved issuer / organization directory metadata. The directory endpoints filter to approved organizations with `directoryVisible = true`; the issuer endpoint only returns approved issuer metadata associated with the supplied certificate identifier. The organization-directory endpoint caps results at 200; signup institutions caps at 500. Each function pins an empty search path.

**Disposition:** This appears intentional for public certificate issuer display, the public organization directory, and the student signup institution selector. Do not revoke anonymous EXECUTE blindly: doing so would break those public product flows. Before release, retain regression tests that confirm hidden, pending, rejected, and unapproved organizations are not returned, and confirm the issuer endpoint reveals no graduate-private fields or certificate document path.

## 2. SECURITY DEFINER functions callable by authenticated (15)

The advisor now identifies 15 authenticated-callable SECURITY DEFINER functions in total. This count includes the three public functions listed above, which are callable by both `anon` and `authenticated`. The remaining **12 authenticated-only** functions are not executable by `anon`. The four new functions introduced by the approved migrations are `verity_has_approved_credential_issuer(text)`, `verity_decide_student_roster_correction(text,text,text)`, `verity_decide_credential_correction(text,text,text)`, and `verity_link_credential_replacement(text,text)`. A read-only catalog check confirmed these four pin an empty `search_path`, are not executable by `anon`, and require the authenticated user's identity to satisfy the approved issuer/owner/staff conditions. The three public read functions intentionally do not require a signed-in user and instead enforce approved/visible organization filters.

The 12 authenticated-only functions cover graduate roster activation, membership requests, issuer-scoped certificate verification, roster/recovery management, organization directory visibility, and the new owner-approved correction workflows. The four new functions are owner/issuer scoped and use the original credential digest, revocation reason/timestamp, and replacement-record matching checks. The three public read functions are also executable by authenticated users, as expected.

**Disposition:** These functions are application RPC entry points and require SECURITY DEFINER where they perform narrowly authorized writes or read tenant-protected data that would otherwise be hidden by RLS. The advisor warning alone is not evidence that access should be removed. Existing authorization predicates still need per-function negative tests (wrong tenant, wrong role, wrong capability, inactive staff, revoked membership, stale token, and replayed recovery/correction request) before the release gate is closed.

## 3. SECURITY DEFINER functions not callable by anon/authenticated

The catalog check also identified internal functions that are not executable by either client role, including:
- certificate issuance campaign reservation helper;
- auth-user trigger function;
- certificate ledger append and mutation-guard trigger functions;
- student registration precheck helper.

These are internal or service/trigger paths, not public RPC entry points. Their lack of client EXECUTE grants is expected and must remain so.

## 4. RLS enabled with no policies (2)

- `CertificateDocumentScanJob`
- `CertificateLedger`

Both tables have RLS enabled and no client policies. A read-only privilege query confirmed that `anon` and `authenticated` have no SELECT, INSERT, UPDATE, or DELETE privileges on either table. `service_role` has SELECT/INSERT on the scan-job queue; it has SELECT but no direct INSERT on the ledger, consistent with ledger writes being performed by the protected SECURITY DEFINER trigger. Do not add broad authenticated policies to silence the advisor. CI must continue to verify worker queue operation and append-only ledger trigger behavior.

## 5. Auth leaked-password protection disabled (1)

Supabase Auth leaked-password protection is disabled. Enabling it is a production Auth configuration change and may affect signup/password-update behavior.

**Disposition:** Keep as an explicit release-hardening item for owner approval. Do not change Auth settings as part of this feature-branch work without approval. If enabled later, test signup and password-change UX and confirm the configured plan supports the feature.

## Additional warning-level findings

- Five RLS policies use an auth function in a row-by-row expression where a scalar subquery can improve query planning. This is a performance advisory, not a row-access bypass.
- Ten tables have multiple permissive policies. Review them individually when changing access; do not collapse or remove policies just to silence the linter.
- Supabase Security, Performance, and Health check coverage is complete. The critical-severity query returned no findings.

## Release gate

- Add or retain negative tests for all public directory and issuer endpoints.
- Add direct-client privilege-denial tests for the scan-job and ledger tables.
- Review each of the 11 authenticated RPCs against its full body and authorization tests; the initial catalog triage does not replace that review.
- Decide with the project owner whether leaked-password protection should be enabled before public onboarding.
- Re-run Supabase Security Advisor after any approved changes.

## Change boundary

The four additive production migrations are applied and recorded in the live migration ledger. No existing production data rows were updated, deleted, or backfilled. No Auth settings, existing client grants, or broad RLS policies were changed. PR #20 was squash-merged as `f3f4bc5ee4da390f0c68051f9dff66c49d42705b`. The scanner-deferred application commit `71e52d36415b867d7939970da7df5ce8129396fb` is live on Render as deploy `dep-dcfj2jqfngtc73fh5g8g`; main CI passed 10/10 jobs. A full backup/restore drill was not performed during this rollout, so verify a current restore point before large-scale production imports.
