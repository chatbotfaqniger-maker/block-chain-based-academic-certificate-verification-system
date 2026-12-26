# VERITY Security, Tenant Isolation and Intelligence Acceptance Plan

**Status:** Test specification added to PR #22. This document is not evidence that the tests have passed.  
**Environment:** Disposable, production-shaped local/CI PostgreSQL and test accounts only.  
**Release rule:** Keep PR #22 Draft. Do not apply migrations to Supabase production, enable workers or AI, send notifications, merge, or deploy as part of this test plan.

## 1. Test fixture

Create two unrelated approved academic institutions (Tenant A and Tenant B) with distinct owners, staff assignments, graduates, certificates and private document objects. Add an unapproved institution as a negative control.

Use separate identities for:

- Tenant A owner.
- Tenant A staff with `certificates:read` only.
- Tenant A staff with both `certificates:read` and `documents:download`.
- Suspended/revoked Tenant A staff.
- Tenant B owner and staff.
- Tenant A and Tenant B graduates.
- Employer/verifier organization owner with and without an active graduate consent grant.
- Institution ICT staff with roster-only permissions.
- VERITY System Administrator.
- Unauthenticated visitor.

Use synthetic records and storage objects only. Never copy production student records, credentials, tokens, documents or secrets into the fixture.

## 2. Institution staff authorization

Run each case through the HTTP API and directly through the authenticated Supabase Data API. UI hiding is not an authorization test.

| Case | Expected result |
|---|---|
| Owner lists/manages staff for their own approved institution | Allowed by the owner workflow |
| Owner attempts to manage Tenant B staff by changing an ID | Denied; no Tenant B data returned or changed |
| Active staff with `certificates:read` reads an authorized certificate/document record | Allowed only within the assigned approved institution |
| Read-only staff downloads the private document object | Denied |
| Staff with both supported permissions downloads an authorized private object | Allowed only when certificate, document metadata, organization and storage path all match |
| Staff attempts certificate issuance, template activation, revocation, roster administration or owner-only approval | Denied unless a separately implemented capability explicitly grants it |
| Suspended, revoked, malformed or duplicate permission assignment | Denied |
| Staff assignment belongs to a pending, suspended or non-institution organization | Denied |
| Staff submits an unsupported permission or downloads without read permission | Rejected by API and database constraints |
| Graduate or unrelated user changes the staff assignment owner/organization | Denied |

Verify that staff permissions are re-read from authoritative records and that suspension/revocation takes effect without trusting stale browser state.

## 3. Institution ICT authorization (separate permission model)

Do not conflate `OrganizationStaff` certificate permissions with `InstitutionICTStaff` roster/recovery permissions.

- `roster:manage` permits only the documented roster-management actions.
- `registration:recover` permits only the documented recovery actions.
- Neither permission grants certificate read/download, issuance, revocation, template activation, or platform administration.
- A user with no active ICT assignment, an invalid permission set, or an assignment to another institution must fail closed.
- Every roster query and mutation must bind the target record to the resolved institution ID on the server.
- Cross-institution roster IDs, activation-token IDs and recovery-case IDs must return no data and cause no mutation.
- Recovery requiring two-person approval must reject the same person acting as both reviewers.

## 4. Tenant isolation and object-level authorization

For every tenant-owned endpoint and table, attempt cross-tenant access by changing path IDs, query parameters, request bodies, certificate IDs, organization IDs, roster IDs, grant IDs and storage object paths.

Required checks:

1. Tenant A cannot read, update, delete, export, count or infer Tenant B private records.
2. Tenant A cannot create a row referencing Tenant B's organization or certificate.
3. A document row must reference a certificate from the same organization; mismatched insert/update must fail at the database trigger.
4. A storage object must match the same organization ID, certificate ID, document storage path and required access policy.
5. Employer document access requires an approved, unexpired grant for that exact certificate and employer organization.
6. Graduate access is limited to their own credential.
7. Admin access is platform-wide only through the explicit administrator authorization path.
8. Public verification exposes only the approved public projection, never private documents, roster rows, contact details or internal audit metadata.

Test SELECT, INSERT, UPDATE and DELETE separately. For UPDATE, verify both row visibility and the new-row `WITH CHECK` condition. Verify zero-row updates are treated as denied, not as successful changes.

## 5. VERITY AI and Admin Copilot authorization

- Derive identity and role from a verified Supabase session and the canonical server-side profile. Ignore browser-supplied role, organization, tenant, permission, owner and scope fields.
- Visitor answers use published public knowledge only.
- Graduate analysis is limited to the signed-in graduate's own records and consent history.
- Institution owner analysis is limited to the institution owned by that user.
- Institution staff analysis is unavailable until the server resolves the active staff assignment and intersects each requested metric with the exact granted permissions and organization scope. Do not silently treat staff as institution owners.
- Employer analysis is limited to the employer's own verification activity and valid consent grants.
- Admin Copilot must have a dedicated server-side ADMIN authorization boundary, platform-level read-only data access, explicit evidence references and no arbitrary model-generated SQL.
- A non-admin must be denied even if the request body says `role: ADMIN`, the UI selects Admin Copilot, or the user supplies an administrator email/name.
- Missing, conflicting, stale or unauthorized scope must fail closed.
- Model output must not be treated as evidence. Metrics and findings must be assembled from authorized server queries; cite the source record/query window and collection timestamp.
- No AI route may grant permissions, approve organizations, issue/revoke credentials, change security settings or edit audit evidence.

**Current implementation note from static review:** `POST /api/ai/chat` verifies the supplied session and uses fixed read-only queries. Graduate-role institution staff receive additional certificate aggregates only for approved institution rows returned by their authenticated `Organization` query; the existing `verity_org_select` RLS policy limits those rows to owners, admins and active staff with `certificates:read`, and subsequent `Certificate` counts remain subject to certificate RLS. This does not grant owner capabilities or document-download access. The staff unit tests cover only normalization of RLS-returned rows; runtime/API tests with separate staff identities and two tenants are still required. Dedicated `GET /api/admin/copilot/briefing` and `GET /api/admin/copilot/alerts` endpoints enforce the verified ADMIN role and use fixed, read-only database queries. The briefing builder validates non-negative safe-integer counts and supplies a fixed seven-day window and source-table metadata. Alerts are deterministic advisory findings with source table, record ID, record creation time and observation time; they do not execute actions. An ADMIN-only dashboard is now linked in the existing admin navigation and displays these metrics and alert evidence, with freshness and advisory limitations. Unit tests cover briefing validation and alert threshold/evidence construction, but not the HTTP authorization boundary or database RLS at runtime. All endpoints and UI still require isolated runtime/API authorization, tenant-boundary and evidence-integrity tests before release. These are implementation foundations, not passed capabilities.

## 6. Evidence-backed proactive alerts

For each alert type, use deterministic synthetic source events and verify:

- Trigger condition and severity are deterministic and documented.
- Alert includes tenant/audience, event time, detection time, source record reference, query window, evidence summary, freshness and limitations.
- The recipient is authorized for the source record and alert scope.
- A Tenant A event never appears in Tenant B's alert feed, email, push payload or report.
- Duplicate source events and worker retries do not create duplicate alerts.
- Missing or stale source data produces an explicit unavailable/low-confidence result, not a fabricated alert.
- Findings are advisory; they do not automatically accuse a user or change account/certificate status.
- Notification category preferences, marketing consent where relevant, quiet hours and channel-specific preferences are respected.
- Expired push subscriptions are handled without exposing subscription secrets.
- Alert acknowledgement and any follow-up action are separately authorized and auditable.

## 7. Database and migration verification

Against a disposable PostgreSQL database with the same supported extensions and roles:

- Apply the complete migration chain in order and record the exact migration list.
- Verify all exposed tables have RLS enabled and expected policies.
- Inspect every relevant policy for tenant predicates and UPDATE `USING` plus `WITH CHECK`.
- Inspect views for `security_invoker = true` or appropriate revocation/unexposed-schema protections.
- Review every `SECURITY DEFINER` function for a pinned search path, minimal grants, explicit authorization and a justified RLS bypass.
- Confirm privileged queue RPCs are executable only by `service_role`, and ordinary users cannot claim or finish jobs.
- Verify constraints, foreign keys, indexes, trigger behavior, idempotency, lease expiry, stale-lease recovery and bounded retries.
- Run the Supabase security advisors against the isolated project and resolve findings before release.

Do not use `apply_migration` against production. This plan does not authorize any production migration or configuration change.

## 8. Admin Copilot and alert release gates

The Admin Copilot is not release-ready until it demonstrates:

- Dedicated ADMIN-only server authorization.
- Platform-wide read-only operational snapshots from fixed, reviewed queries.
- Evidence-linked findings with timestamp and source freshness.
- Explicit distinction between measured facts, risk signals and recommendations.
- Redaction of secrets and unnecessary personal data.
- Rate limits, timeouts, audit-safe logging and provider budget controls.
- No arbitrary SQL, privileged mutations or model-controlled tool execution.

Proactive alerts are not release-ready until trigger tests, tenant-delivery isolation, deduplication, preferences, retries and audit evidence all pass.

## 9. Evidence record to attach before review

Record the following in the PR before changing Draft status:

- Commit SHA tested.
- Disposable database engine/version and migration list.
- Test command and complete pass/fail summary.
- API authorization matrix results by role.
- Cross-tenant negative-test results.
- Storage object-path and graduate-consent test results.
- Supabase advisor output.
- Admin Copilot authorization/evidence tests.
- Alert trigger, delivery, deduplication and preference tests.
- Known failures, waived tests (with owner and rationale), and remediation commits.

A static code review, a green unit-test suite, or a UI screenshot alone does not prove tenant isolation. Keep PR #22 Draft until all applicable gates are supported by recorded evidence.


## 10. Two-tenant staff RLS regression contract

A disposable PostgreSQL job now applies the repository's staff, organization, certificate and document RLS migrations, then tests two independent institution tenants. The contract verifies:

- certificates:read exposes only the assigned institution and its certificates.
- certificates:read does not grant document metadata or private storage-object access.
- documents:download adds access only to clean documents belonging to the same assigned tenant.
- Staff assigned to Tenant A cannot enumerate or read Tenant B institutions, certificates, document metadata or files.
- Suspended assignments and accounts whose verified profile role is not GRADUATE fail closed.
- Read-only staff cannot update credentials.

The regression also removes the legacy verity_document_staff_read policy. That permissive policy could otherwise OR together with the newer document policy and bypass its stricter permission and clean-scan conditions. The test is CI-only and uses an isolated PostgreSQL service; it does not authorize production migration execution.

## 11. Admin Copilot authenticated API integration contract

A Node HTTP integration test imports the production Express application without starting background workers, then points its Supabase client at a disposable local HTTP fixture. The test exercises the real authentication middleware and both Admin Copilot routes:

- Requests without a bearer session receive HTTP 401.
- Authenticated GRADUATE accounts receive HTTP 403 and cannot trigger platform metric or alert queries.
- An authenticated ADMIN can read the fixed seven-metric briefing and advisory stale-review alerts.
- Both responses are marked read-only and use `Cache-Control: no-store`.
- The Copilot request trace contains only the expected read methods; no POST, PUT, PATCH or DELETE is performed.

This verifies API authentication, role gating, response shape and read-only route behavior. The local Supabase HTTP fixture is not a substitute for the PostgreSQL RLS contracts or a live Supabase end-to-end test. No production credentials or services are used.

## 12. Tenant-scoped workspace analytics HTTP integration contract

The isolated HTTP integration suite also exercises the graduate-role institution-staff analytics path:

- The authenticated approved-institution query returns only Tenant A, representing the rows exposed by Organization RLS.
- The API aggregates certificates only for Tenant A and does not query OrganizationStaff directly.
- No aggregate query is issued for Tenant B, which is absent from the RLS-visible organization result.
- The authenticated live workspace response uses `Cache-Control: no-store`.

This HTTP fixture verifies that application logic respects the institution rows returned by RLS. It does not replace the separate two-tenant PostgreSQL test, which applies the actual migrations and verifies database-level isolation.
- A graduate account with no institution rows visible through Organization RLS receives only its personal graduate metrics; no institution-level certificate aggregates are issued.

## 13. Engagement reminder lease ownership

The engagement reminder queue uses a unique claim token per processing lease. A worker may finish, skip or fail a reminder only while it still owns that exact token. Reclaiming a stale job rotates the token; recording new user activity invalidates any in-flight token. This prevents an expired worker from completing a job that has already been reclaimed by another worker.

The worker contract tests assert that the claimed token is forwarded for success, skip and failure outcomes. A separate PostgreSQL 16 contract applies the real migration and verifies that stale leases are rotated, old tokens cannot finish reclaimed jobs, current tokens can finish, and new activity invalidates an in-flight token. The CI job is named `engagement-lease-postgres`; its result must be green before release.


## 14. Admin campaign API and durable queue regression contract

The isolated HTTP fixture exercises the actual Express campaign endpoints with synthetic Supabase Auth and Data API responses:

- Unauthenticated campaign creation returns HTTP 401.
- A verified non-admin account receives HTTP 403 before campaign creation.
- Preview counts are derived from marketing opt-in and channel preferences; opted-out users and disabled in-app channels are excluded.
- In-app campaign creation queues only eligible recipients and does not synchronously deliver a notification.
- Repeating a request with the same `Idempotency-Key` returns the existing campaign and does not insert another campaign or duplicate recipient rows.
- Email campaign creation fails closed when server-side SMTP configuration is absent.
- Campaign history returns the persisted queue record.
- Unsafe external, protocol-relative, raw-backslash and encoded-backslash destination paths are rejected.

The PostgreSQL 16 campaign queue contract applies the real durable campaign queue migration to disposable synthetic schema fixtures. It verifies service-role-only execution grants, claim-token rotation after lease expiry, rejection of a stale token, successful completion by the current lease owner, aggregate campaign status/count updates, retry backoff and prevention of early retry claims.

These tests are CI-only contracts. They do not prove live SMTP delivery, exactly-once email semantics, large-audience partial-insert recovery, or worker-side consent changes during an in-flight dispatch. Those remain separate release gates. No production migration, worker activation or live campaign is authorized by this test specification.
