import { hasStaffPermission } from "./staff-permissions.js";

/**
 * Return only institution IDs for which the signed-in user has an active,
 * structurally valid certificates:read assignment. The caller must still
 * resolve these IDs against approved institution records before querying data.
 */
export function staffAnalyticsOrganizationIds(staffRows = []) {
  const ids = (Array.isArray(staffRows) ? staffRows : [])
    .filter(row => hasStaffPermission(row, "certificates:read"))
    .map(row => typeof row.organizationId === "string" ? row.organizationId.trim() : "")
    .filter(Boolean);
  return [...new Set(ids)];
}
