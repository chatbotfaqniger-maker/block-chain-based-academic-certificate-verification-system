import test from "node:test";
import assert from "node:assert/strict";
import { buildAdminCopilotAlerts } from "../server/admin-copilot.js";

const observedAt = new Date("2026-12-25T12:00:00.000Z");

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
