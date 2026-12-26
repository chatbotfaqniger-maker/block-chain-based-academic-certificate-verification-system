import test from "node:test";
import assert from "node:assert/strict";
import { buildAdminCopilotAlerts, buildAdminCopilotBriefing } from "../server/admin-copilot.js";

const observedAt = new Date("2026-12-25T12:00:00.000Z");

test("builds a fixed, read-only briefing with explicit freshness and source metadata", () => {
  const counts = {
    organizations_total: 9,
    institutions_pending: 2,
    institutions_approved: 3,
    credentials_total: 40,
    credentials_active: 35,
    credentials_revoked: 5,
    verifications_7d: 12
  };
  const result = buildAdminCopilotBriefing({ counts, collectedAt: observedAt });
  assert.equal(result.scope, "platform");
  assert.equal(result.readOnly, true);
  assert.equal(result.metrics.length, 7);
  assert.equal(result.metrics.find(metric => metric.key === "credentials_active").sourceTable, "Certificate");
  assert.equal(result.metrics.find(metric => metric.key === "verifications_7d").filters.createdAtGte, "2026-12-18T12:00:00.000Z");
});

test("rejects missing, negative, fractional or unsafe briefing counts", () => {
  assert.throws(() => buildAdminCopilotBriefing({ counts: {} }), /Missing or invalid/);
  const counts = Object.fromEntries([
    "organizations_total", "institutions_pending", "institutions_approved",
    "credentials_total", "credentials_active", "credentials_revoked", "verifications_7d"
  ].map(key => [key, 0]));
  for (const invalid of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "3", null]) {
    assert.throws(() => buildAdminCopilotBriefing({ counts: { ...counts, credentials_total: invalid } }), /Missing or invalid/);
  }
});

test("creates a stale approval alert only beyond the seven-day threshold", () => {
  const alerts = buildAdminCopilotAlerts({
    observedAt,
    pendingOrganizations: [
      { id: "old", createdAt: "2026-12-17T11:59:59.000Z" },
      { id: "fresh", createdAt: "2026-12-18T12:00:00.000Z" }
    ]
  });
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].type, "STALE_ORGANIZATION_REVIEW");
  assert.equal(alerts[0].evidence.recordId, "old");
  assert.equal(alerts[0].evidence.observedStatus, "PENDING");
  assert.equal(alerts[0].evidence.sourceTable, "Organization");
});

test("returns no alert when evidence is absent or malformed", () => {
  assert.deepEqual(buildAdminCopilotAlerts({ observedAt }), []);
  assert.deepEqual(buildAdminCopilotAlerts({
    observedAt,
    pendingOrganizations: [{ id: "x", createdAt: "invalid" }]
  }), []);
  assert.deepEqual(buildAdminCopilotAlerts({ observedAt, pendingOrganizations: null }), []);
});

test("rejects an invalid observation timestamp", () => {
  assert.throws(() => buildAdminCopilotAlerts({ observedAt: "invalid" }), TypeError);
});
