# VERITY production migration reconciliation — 14 December 2026

**Scope:** Read-only production migration/schema inspection, branch comparison, and feature-branch PostgreSQL regression work.  
**Production Supabase project:** `fnsnhasnjmvodkwmdqkc`  
**Feature branch:** `feat/immutable-credentials-and-owner-approved-roster`  
**Related PR:** #20

## Current verification

- Production migration approval was received on 14 December 2026. Four reviewed migrations were applied successfully to Supabase through the migration API and reconciled to the exact live ledger versions.
- Feature-branch CI push run `49181757729` and PR run `49181763018` both passed **10/10 jobs** on head `25e6feb3d031f237f5cf1d0227a65ee420ed5969`.
- PR #20 was squash-merged at `2026-12-13T23:59:02Z` as commit `f3f4bc5ee4da390f0c68051f9dff66c49d42705b`.
- The scanner-deferred application change was committed to `main` as `71e52d36415b867d7939970da7df5ce8129396fb`; the two API-level HTTP 423 clean-scan gates were removed while database authorization remained enforced.
- Render deploy `dep-dcfj2jqfngtc73fh5g8g` is **live** on that exact commit as of `2026-12-14T00:00:20Z`. Startup logs confirm Supabase configuration, private storage, SHA-256 integrity, malware scanning disabled, and both in-process workers enabled. No error-level runtime logs were observed after deployment.
- Main-branch CI run `49182011654` passed **10/10 jobs** on the deployed commit.
- No production data rows were modified or backfilled by these schema migrations. The existing certificate and ledger records remain intact.
- No paid Supabase branch was created.

## Production migration ledger and current schema

The live production migration ledger now contains **86 applied entries**. Its latest entries are:

| Ledger version | Migration name |
|---|---|
| `20261213235253` | `20261124110000_institution_certificate_design_and_digitization` |
| `20261213235302` | `20261125100000_owner_approved_roster_and_credential_corrections` |
| `20261213235306` | `20261125120000_persistent_roster_import_drafts` |
| `20261213235310` | `20261214140000_restore_authorized_document_access_before_scanner` |

The previous production entry `20261213113950` remains the clean-only document policy migration. Its live policy effect was inspected before applying the launch-policy correction.

The four applied migrations created all six intended tables:
- `StudentRosterCorrectionRequest`
- `CredentialCorrectionRequest`
- `StudentRosterImportDraft`
- `StudentRosterImportDraftChunk`
- `InstitutionCertificateTemplate`
- `CertificateDigitizationCase`

All six tables have RLS enabled. The six owner-approval columns were added to `StudentRosterImport`. The four correction/issuer RPC functions are present.

Production row counts after rollout:
- `StudentRoster`: 0
- `StudentRosterImport`: 0
- `StudentImportChunk`: 0
- `Certificate`: 1
- `CertificateLedger`: 1
- `CertificateDocument`: 0
- `CertificateDocumentScanJob`: 0

The schema changes preserved the existing one certificate and one ledger record. No roster or import rows existed to migrate.

The live `CertificateDocument` metadata policy and private Storage read policy no longer require `scanStatus='CLEAN'`. The separate `verity_storage_granted_verifier_read` policy remains in place. The document metadata policy continues to enforce admin, approved issuer owner, linked graduate, active staff with `documents:download`, and approved/unexpired graduate-consented verifier authorization. The private bucket and object path/tenant binding remain enforced. A verification query confirmed no `CLEAN` labels were added to any document; the table currently contains zero documents.

The existing production migration row for the clean-only policy uses version `20261213113950` and name `20261213124000_require_clean_certificate_documents_for_all_non_admin_reads`. The source file is present on main (blob SHA `1008f20b37d7e75979d6cb4b665e5477012f93b1`) and the matching deployment commit was `5c6666c5b4d4c1cd8f6a278ee3abc43c558189f2`. Its commit timestamp is consistent with the UTC+1 filename convention. The database policy definition also matches the intended clean-only effect. The ledger itself has no SQL checksum, so this remains source/effect corroboration rather than a cryptographic proof of the executed SQL bytes. No migration repair was used.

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

## Migration execution and source alignment

The four migrations were applied sequentially after read-only inspection of the production base schema and policies:

1. Institution certificate template and digitisation tables.
2. Owner-approved roster imports, roster corrections, and immutable credential correction/replacement.
3. Persistent uploader-owned roster drafts, dependent on the approved-issuer helper from step 2.
4. Scanner-deferred authorized document access, applied after the production clean-only policy so the agreed launch access model is explicit.

The Supabase migration API generated the production ledger versions shown above. The feature branch migration files were then renamed to those exact ledger versions, and the PostgreSQL CI workflow paths were updated accordingly. This prevents a future CLI migration push from treating these already-applied migrations as pending solely because the local filenames had earlier timestamps.

The applied migration sources were fetched from the feature branch at the time of application:
- Certificate design/digitisation source blob: `12c142cd59e60ee5ca20a9364354753c62a1405a`.
- Owner approval/correction source blob: `c95761fd119ff077abf2a47fa581d099e0ec5a24`.
- Persistent roster drafts source blob: `8a3ceee63f64e84c63987652f09059c08c4591f8`.
- Scanner-deferred document access source blob: `41ba05be4b6abc27a54c896499679799da14a60f`.

No migration repair, direct migration-ledger writes, or manual production DML was used.

## Main/feature integration and launch posture

The feature branch was reviewed against the 16 commits by which main had advanced. Fourteen are scanner lifecycle/security gates, including the clean-only metadata policy and API HTTP 423 gates. Those gates are intentionally not part of the scanner-deferred launch behavior. The other two changes were checked against production and their effects were already present: organization staff permission constraints and private upload tenant binding.

PR #20 is merged. The integrated main branch retains the scanner lifecycle migrations as dormant future infrastructure, but both main-only API HTTP 423 gates were removed for the scanner-deferred launch. The Render service auto-deployed commit `71e52d36415b867d7939970da7df5ce8129396fb`; deployment `dep-dcfj2jqfngtc73fh5g8g` is live.

## Production security/advisor review

The post-migration Supabase checks completed for security, performance, and health. Warning-level findings remain:
- Three intentionally public `SECURITY DEFINER` read functions for public issuer identity, the public organization directory, and institution signup options.
- Authenticated `SECURITY DEFINER` functions with owner/role checks, including the four new correction/issuer functions.
- Leaked-password protection is disabled in Supabase Auth.
- Five RLS initialization-plan performance advisories and ten multiple-permissive-policy advisories.

No warning was automatically suppressed or bulk-fixed. The security-definer findings require function-by-function authorization review; the Auth leaked-password setting is a separate configuration item and has not been changed in this migration rollout. Current check coverage reports security, performance, and health checks as complete.

## Release controls

Production database migrations are applied and verified; PR #20 is merged; main CI passed 10/10; and the Render deployment is live. Scanner functionality remains deferred: new documents stay `NOT_SCANNED`, not `CLEAN`, and SHA-256 integrity plus file signature/type and size validation remain mandatory. No paid Supabase branch is required; GitHub Actions PostgreSQL service containers remain the migration-test route. A full backup/restore drill was not performed as part of this rollout; because these were additive schema/policy changes, no existing production data rows were modified. Verify a current backup/restore point before large-scale data imports.

## Additional integrity hardening — 14 December 2026

- Replacement linkage now requires the original certificate to have `status='REVOKED'`, a non-null `revokedAt`, and a meaningful `revokeReason` of 10–1000 characters. The revoke API enforces the same 10–1000-character range. Tests prove a status-only revocation is insufficient.
- Credential correction requests now store a complete proposed credential snapshot, including unchanged identity fields. The replacement link verifies all fields, normalizes optional classification values, and compares timestamp-backed award dates by calendar date. Tests reject partial snapshots and a replacement with a mismatched unchanged student number.
- Persistent roster draft manifests now enforce `totalChunks = ceil(totalRows / 100)` at the database layer. Draft chunk hashes must be lowercase 64-character SHA-256 hex. Tests cover inconsistent manifests, malformed hashes, and cross-uploader chunk isolation.
- The User Guide policy table is aligned to exactly 15 clips of five seconds each (75 seconds total).
- The migration filename alignment commit `59f68c41a6ac2bab9777d0344fb48e1892aa76d7` was followed by successful 10/10 push and PR runs on the finalized feature head. Main commit `71e52d36415b867d7939970da7df5ce8129396fb` also passed 10/10 jobs.
