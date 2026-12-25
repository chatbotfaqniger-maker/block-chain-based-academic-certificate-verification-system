const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

function validDate(value) {
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

/**
 * Build advisory-only findings from rows already fetched by fixed,
 * administrator-authorized queries. No model output is treated as evidence.
 */
export function buildAdminCopilotAlerts({
  pendingOrganizations = [],
  exhaustedRecipients = [],
  observedAt = new Date()
} = {}) {
  const observed = validDate(observedAt);
  if (!observed) throw new TypeError("observedAt must be a valid date");
  const staleBefore = observed.getTime() - SEVEN_DAYS_MS;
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

  for (const row of exhaustedRecipients) {
    const attempts = Number(row?.attempts);
    const created = validDate(row?.createdAt);
    if (!row?.id || !Number.isInteger(attempts) || attempts < 5 || !created) continue;
    alerts.push({
      id: "campaign-delivery-exhausted:" + row.id,
      type: "CAMPAIGN_DELIVERY_EXHAUSTED",
      severity: "ERROR",
      title: "Campaign delivery reached its retry limit",
      summary: "A campaign recipient record has reached the configured five-attempt delivery limit.",
      recommendation: "Inspect the campaign delivery record and provider configuration before manually retrying through an authorized workflow.",
      evidence: {
        sourceTable: "NotificationCampaignRecipient",
        recordId: row.id,
        campaignId: row.campaignId || null,
        channel: row.channel || null,
        attempts,
        observedStatus: "FAILED",
        eventAt: created.toISOString(),
        observedAt: observed.toISOString()
      }
    });
  }

  return alerts.sort((a, b) => {
    const rank = { ERROR: 0, WARNING: 1, INFO: 2 };
    return rank[a.severity] - rank[b.severity] || a.id.localeCompare(b.id);
  });
}
