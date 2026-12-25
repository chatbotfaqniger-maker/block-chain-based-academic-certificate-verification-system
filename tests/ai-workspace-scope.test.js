import test from "node:test";
import assert from "node:assert/strict";
import { staffAnalyticsOrganizationIds } from "../server/ai-workspace-scope.js";

test("staff analytics scope includes only active, valid certificate-read assignments", () => {
  const rows = [
    { organizationId: "tenant-a", status: "ACTIVE", permissions: ["certificates:read"] },
    { organizationId: "tenant-b", status: "ACTIVE", permissions: ["documents:download"] },
    { organizationId: "tenant-c", status: "SUSPENDED", permissions: ["certificates:read"] },
    { organizationId: "tenant-d", status: "ACTIVE", permissions: ["certificates:read", "unknown:admin"] },
    { organizationId: "tenant-e", status: "ACTIVE", permissions: ["certificates:read", "documents:download"] }
  ];
  assert.deepEqual(staffAnalyticsOrganizationIds(rows), ["tenant-a", "tenant-e"]);
});

test("staff analytics scope deduplicates assignments and rejects malformed rows", () => {
  const rows = [
    { organizationId: "tenant-a", status: "ACTIVE", permissions: ["certificates:read"] },
    { organizationId: "tenant-a", status: "ACTIVE", permissions: ["certificates:read"] },
    { organizationId: "  ", status: "ACTIVE", permissions: ["certificates:read"] },
    null
  ];
  assert.deepEqual(staffAnalyticsOrganizationIds(rows), ["tenant-a"]);
});

test("staff analytics scope fails closed for missing or non-array assignments", () => {
  assert.deepEqual(staffAnalyticsOrganizationIds(), []);
  assert.deepEqual(staffAnalyticsOrganizationIds({ organizationId: "tenant-a" }), []);
  assert.deepEqual(staffAnalyticsOrganizationIds([{ organizationId: "tenant-a", status: "ACTIVE", permissions: [] }]), []);
});
