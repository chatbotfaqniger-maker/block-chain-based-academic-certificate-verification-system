/**
 * Normalize only approved institution rows returned by the authenticated
 * Organization query. That query is protected by VERITY's Organization RLS
 * policy, which exposes institution rows to staff only when certificates:read
 * is actively granted. Certificate queries remain independently RLS-filtered.
 */
export function staffAnalyticsOrganizationIds(organizations = []) {
  if (!Array.isArray(organizations)) return [];
  return [...new Set(organizations
    .filter(row => row && row.status === "APPROVED" && row.type === "INSTITUTION")
    .map(row => typeof row.id === "string" ? row.id.trim() : "")
    .filter(Boolean))];
}
