function validDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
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
      title: "Institution approval has been pending for more than 7 days",
      summary: "An institution remains in the pending review state beyond the 7-day monitoring threshold.",
      recommendation: "Review the institution in the existing approval workflow. No approval or status change has been made.",
      evidence: {
        sourceTable: "Organization",
        recordId: row.id,
        observedStatus: "PENDING",
        eventAt: created.toISOString(),
        observedAt: observed.toISOString()
      }
    });
  }

  return alerts.sort((a, b) => a.id.localeCompare(b.id));
}
