# VERITY production migration reconciliation — 14 December 2026

**Scope:** Read-only production migration/schema inspection, branch comparison, and feature-branch PostgreSQL regression work.  
**Production Supabase project:** `fnsnhasnjmvodkwmdqkc`  
**Feature branch:** `feat/immutable-credentials-and-owner-approved-roster`  
**Related PR:** #20

## Current verification

- Feature-branch workflow #697 (run `45833473021`) completed successfully with **10/10 jobs passed** before the latest metadata-policy test enhancement.
- The metadata-policy enhancement is now on the feature branch. Workflow #719 (run `49177735613`) has also completed successfully with **10/10 jobs passed**, including the expanded document metadata and private-object authorization assertions.
- No production DDL/DML, migration repair, merge to `main`, or Render deployment has been performed.
- No paid Supabase development branch was created.

## Production migration ledger and current schema

The live production migration ledger now contains **82 applied entries** (refreshed read-only inventory on 14 December). Its latest entry is:

- Ledger version: `20261213113950`
- Ledger name: `20261213124000_require_clean_certificate_documents_for_all_non_admin_reads`

The current production schema confirms:

- `StudentRoster`, `StudentRosterImport`, and `StudentImportChunk` currently contain **zero rows**. `Certificate` contains one row and `CertificateLedger` contains one row. `CertificateDocument` and `CertificateDocumentScanJob` both contain **zero rows**.
- The `CertificateDocument` RLS policy `verity_document_read_scoped` requires `scanStatus = 'CLEAN'` for every non-admin read.
- The private Storage policy `verity_private_certificate_read` also requires `scanStatus = 'CLEAN'`.
- A separate Storage policy, `verity_storage_granted_verifier_read`, still allows a verifier with an approved, unexpired graduate-consent grant and approved `VERIFY_CREDENTIALS` capability to read the object; that separate policy does not check scan status. This means the metadata and Storage paths currently enforce different scan gates.
- The production roster tables and policy names match the expected base objects for the owner-approval migration. Existing import batches use legacy statuses and the migration explicitly expands the status constraint while preserving the existing statuses.
- Production does not yet contain `StudentRosterCorrectionRequest`, `CredentialCorrectionRequest`, `StudentRosterImportDraft`, `StudentRosterImportDraftChunk`, `InstitutionCertificateTemplate`, or `CertificateDigitizationCase`. The associated owner-approval columns are also absent.

## Main/feature branch divergence

The merge base remains `9f39e6b150870930ff9da4ab12b2d8147286fd19`.

Since that merge base, `main` has advanced by **16 commits** while the feature branch has not incorporated them. I reviewed the 16 commit messages and the diffs for the two non-scanner changes:

- **14 commits** implement scanner lifecycle/security gates: scan-job queueing, scan provenance, service-role-only completion, stale-job recovery, scan-state guards, and clean-only metadata reads. The latest main commit also adds two `server/index.js` guards (download and preview) that return HTTP 423 until a genuine `CLEAN` result exists. These scanner-only gates are not to be reintroduced for the agreed scanner-deferred launch.
- One commit adds the `OrganizationStaff` permission constraint. Production already has equivalent permission constraints (including the same supported permissions and dependency rule), so replay is unnecessary and could add redundant constraints.
- One commit fixes tenant binding on private certificate uploads. The production `verity_private_certificate_upload` policy already contains the same bucket, object-path organization/certificate, owner, approved-status and `ISSUE_CREDENTIALS` checks. Its effect is already present; do not replay it.

The latest main commit is `5c6666c5b4d4c1cd8f6a278ee3abc43c558189f2` and introduces the clean-only `CertificateDocument` metadata policy. These commits are not a harmless two-commit drift. Do not blindly merge or rebase them into the scanner-deferred launch branch, and do not reintroduce API-level HTTP 423 gates while scanning remains deferred.

The production ledger already contains the scanner lifecycle migrations through the 13 December clean-only metadata policy. This must be treated as current production state, not as an optional future-only branch state.

## Scanner-deferred launch policy correction

The original feature-branch migration removed the clean-only gate from private Storage reads but did not replace the clean-only `CertificateDocument` table policy. That would have restored object access without restoring the metadata/path lookup required by normal authorized users.

The migration has now been corrected on the feature branch to replace **both** read policies in one transaction:

1. `public."CertificateDocument"` metadata reads.
2. `storage.objects` reads for the private `verity-certificates` bucket.

The replacement metadata policy preserves the existing authorization branches: VERITY admin, approved issuer owner, linked graduate, active staff with `documents:download`, and approved/unexpired graduate-consented verifier with `VERIFY_CREDENTIALS`. The Storage policy preserves private-bucket, path, certificate, organization, issuer, graduate, staff, and admin binding. The separate verifier Storage policy is not dropped or weakened.

The document-access PostgreSQL fixture now models the current clean-only metadata policy before applying the feature migration. Assertions cover both metadata and object access for institution owner, employer issuer owner, linked graduate, authorized staff, admin, approved/unexpired verifier, expired verifier, anonymous user, and cross-tenant access.

**Important:** Removing the scan gate does not label files clean. Malware scanning remains a future capability. File signature/type and size validation plus SHA-256 integrity verification remain required; they are not antivirus scanning.

## Migration dependency and ordering plan

The following four feature migrations are absent from the inspected production schema and remain candidates for controlled rollout:

1. `20261124110000_institution_certificate_design_and_digitization.sql` — additive template and historical-document digitization tables.
2. `20261125100000_owner_approved_roster_and_credential_corrections.sql` — owner-approved roster imports, roster corrections, and immutable credential correction/replacement workflow.
3. `20261125120000_persistent_roster_import_drafts.sql` — uploader-owned, expiring draft tables. This migration depends on the approved-issuer helper introduced by step 2 and must follow it.
4. Scanner-deferred document access migration — must run after the currently applied clean-only policies so it deliberately restores the agreed initial-launch access model.

The scanner-deferred migration file currently uses candidate version `20261214140000`, which sorts **after** the latest inspected production ledger version `20261213113950`. Its ordering is therefore not the blocker. However, this filename was manually renamed and is not yet confirmed as a Supabase CLI-generated migration. Before release, recreate/validate it using the Supabase CLI migration generator, confirm the generated timestamp against a fresh production ledger read, and re-run the full PostgreSQL fixture and migration-history checks. The production ledger also records version `20261213113950` with a name beginning `20261213124000`. The corresponding repository source file `supabase/migrations/20261213124000_require_clean_certificate_documents_for_all_non_admin_reads.sql` is present on `main` (Git blob SHA `1008f20b37d7e75979d6cb4b665e5477012f93b1`) and was introduced by commit [`5c6666c`](https://github.com/chatbotfaqniger-maker/block-chain-based-academic-certificate-verification-system/commit/5c6666c5b4d4c1cd8f6a278ee3abc43c558189f2), created at `2026-12-13 11:39:55Z). That commit time is five seconds after the production ledger version `20261213113950`; the filename's `12:40:00` is consistent with a UTC+1 local-clock timestamp. This is strong corroborating evidence for the source/version mismatch being a timezone conversion rather than a different migration, but it is not cryptographic proof of the SQL bytes executed. The Supabase migration ledger does not store a SQL content checksum, so deployment records, prior release artifacts or a trusted SQL backup are still needed to establish execution provenance. Do not use migration repair to conceal that discrepancy or invent a ledger version.

Before any production rollout:
- Recover and verify exact SQL source for all production ledger entries with timestamp/source drift.
- Reconcile the 16 main-only commits without enabling the deferred scanner gate or API 423 behavior for launch.
- Run the four candidate migrations in dependency order against a production-shaped local PostgreSQL database.
- Verify RLS, grants, triggers, and RPC execution privileges, including existing roster rows and import batches.
- Run end-to-end tests with separate issuer owner, ICT, graduate, verifier, and admin accounts.
- Take and verify a production backup/restore point and prepare a rollback/forward-recovery plan.

## Release controls

PR #20 remains a draft. The production migration, migration repair, merge to `main`, and deployment remain separate actions requiring the user's explicit approval. No paid Supabase branch is needed; use PostgreSQL service containers in GitHub Actions for migration fixtures.


## Additional integrity hardening — 14 December 2026

- Replacement linkage now requires the original certificate to have `status='REVOKED'`, a non-null `revokedAt`, and a meaningful `revokeReason` of 10–1000 characters. The revoke API enforces the same 10–1000-character range. Tests prove a status-only revocation is insufficient.
- Credential correction requests now store a complete proposed credential snapshot, including unchanged identity fields. The replacement link verifies all fields, normalizes optional classification values, and compares timestamp-backed award dates by calendar date. Tests reject partial snapshots and a replacement with a mismatched unchanged student number.
- Persistent roster draft manifests now enforce `totalChunks = ceil(totalRows / 100)` at the database layer. Draft chunk hashes must be lowercase 64-character SHA-256 hex. Tests cover inconsistent manifests, malformed hashes, and cross-uploader chunk isolation.
- The User Guide policy table is aligned to exactly 15 clips of five seconds each (75 seconds total).
- The latest branch head `62f296bd2d5f73b0b558216da9eee2555c192122` has push workflow #782 (run `49179858220`) and PR workflow #783 (run `49179864332`) queued. Neither has completed; this head is not yet CI-validated.
