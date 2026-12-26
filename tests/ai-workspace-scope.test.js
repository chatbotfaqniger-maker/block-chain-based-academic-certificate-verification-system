import test from "node:test";
import assert from "node:assert/strict";
import { staffAnalyticsOrganizationIds } from "../server/ai-workspace-scope.js";

test("staff analytics accepts only approved institution rows from the RLS-scoped query", () => {
  const rows = [
    { id: "tenant-a", status: "APPROVED", type: "INSTITUTION" },
    { id: "tenant-b", status: "PENDING", type: "INSTITUTION" },
    { id: "tenant-c", status: "APPROVED", type: "EMPLOYER" },
    { id: "tenant-d", status: "SUSPENDED", type: "INSTITUTION" }
  ];
  assert.deepEqual(staffAnalyticsOrganizationIds(rows), ["tenant-a"]);
});

test("staff analytics deduplicates IDs and rejects malformed rows", () => {
  const rows = [
    { id: "tenant-a", status: "APPROVED", type: "INSTITUTION" },
    { id: "tenant-a", status: "APPROVED", type: "INSTITUTION" },
    { id: "  ", status: "APPROVED", type: "INSTITUTION" },
    null
  ];
  assert.deepEqual(staffAnalyticsOrganizationIds(rows), ["tenant-a"]);
});

test("staff analytics fails closed for missing or non-array results", () => {
  assert.deepEqual(staffAnalyticsOrganizationIds(), []);
  assert.deepEqual(staffAnalyticsOrganizationIds({ id: "tenant-a" }), []);
});
