function validDate(value) {
  if (value === null || value === undefined || value === "") return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

const BRIEFING_METRICS = [
  ["organizations_total", "Organizations", "Organization", null],
  ["institutions_pending", "Institutions awaiting review", "Organization", { type: "INSTITUTION", status: "PENDING" }],
  ["institutions_approved", "Approved institutions", "Organization", { type: "INSTITUTION", status: "APPROVED" }],
  ["credentials_total", "Credentials", "Certificate", null],
  ["credentials_active", "Active credentials", "Certificate", { status: "ACTIVE" }],
  ["credentials_revoked", "Revoked credentials", "Certificate", { status: "REVOKED" }],
  ["verifications_7d", "Verifications in the last 7 days", "Verification", "LAST_7_DAYS"]
];

/** Validate and label fixed Admin Copilot metrics; never accept model-defined queries. */
export function buildAdminCopilotBriefing({ counts = {}, collectedAt = new Date() } = {}) {
  const observed = validDate(collectedAt);
  if (!observed) throw new TypeError("collectedAt must be a valid date");
  if (!counts || typeof counts !== "object" || Array.isArray(counts)) throw new TypeError("counts must be an object");
  const from = new Date(observed.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const metrics = BRIEFING_METRICS.map(([key, label, sourceTable, filters]) => {
    const value = counts[key];
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError("Missing or invalid Admin Copilot metric: " + key);
    }
    return { key, label, value, sourceTable, filters: filters === "LAST_7_DAYS" ? { createdAtGte: from } : (filters || {}) };
  });
  return {
    status: "ok",
    scope: "platform",
    readOnly: true,
    collectedAt: observed.toISOString(),
    window: { from, to: observed.toISOString() },
    metrics
  };
}

/**
 * Build advisory-only findings from rows already fetched by a fixed,
 * administrator-authorized query. No model output is treated as evidence.
 */
export function buildAdminCopilotAlerts({
  pendingOrganizations = [],
  observedAt = new Date()
} = {}) {
  const observed = validDate(observedAt);
  if (!observed) throw new TypeError("observedAt must be a valid date");
  if (!Array.isArray(pendingOrganizations)) return [];
  const staleBefore = observed.getTime() - 7 * 24 * 60 * 60 * 1000;
  const alerts = [];

  for (const row of pendingOrganizations) {
    const created = validDate(row?.createdAt);
    if (!row?.id || !created || created.getTime() >= staleBefore) continue;
    alerts.push({
      id: "stale-organization-review:" + row.id,
      type: "STALE_ORGANIZATION_REVIEW",
      severity: "WARNING",
      title: "Institution was created more than 7 days ago and remains pending",
      summary: "The institution record is older than the 7-day monitoring threshold and is currently marked PENDING. The record creation time is used as the age signal.",
      recommendation: "Review the institution in the existing approval workflow. No approval or status change has been made.",
      evidence: {
        sourceTable: "Organization",
        recordId: row.id,
        observedStatus: "PENDING",
        recordCreatedAt: created.toISOString(),
        observedAt: observed.toISOString()
      }
    });
  }

  return alerts.sort((a, b) => a.id.localeCompare(b.id));
}
