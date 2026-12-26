import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const GRADUATE_ID = "22222222-2222-4222-8222-222222222222";
const calls = [];
const marketingUsers = [
  { id: "marketing-inapp", email: "inapp@example.test", fullName: "In-app recipient" },
  { id: "marketing-email", email: "email@example.test", fullName: "Email recipient" },
  { id: "marketing-opted-out", email: "optout@example.test", fullName: "Opted-out recipient" }
];
const marketingSettings = [
  { userId: "marketing-inapp", marketingEnabled: true },
  { userId: "marketing-email", marketingEnabled: true }
];
const marketingPreferences = [
  { userId: "marketing-inapp", inAppEnabled: true, emailEnabled: true },
  { userId: "marketing-email", inAppEnabled: false, emailEnabled: true }
];
const campaigns = [];
const campaignRecipients = [];

const supabaseMock = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  calls.push({ method: req.method, pathname: url.pathname, search: url.search });
  res.setHeader("content-type", "application/json");

  if (url.pathname === "/auth/v1/user" && req.method === "GET") {
    const token = req.headers.authorization || "";
    const isAdmin = token === "Bearer admin-test-token";
    const id = isAdmin ? ADMIN_ID : GRADUATE_ID;
    res.writeHead(200);
    return res.end(JSON.stringify({
      id,
      email: isAdmin ? "admin@example.test" : "graduate@example.test",
      user_metadata: {}
    }));
  }

  if (url.pathname === "/rest/v1/User" && req.method === "GET") {
    const id = url.searchParams.get("id")?.replace(/^eq\./, "");
    if (req.headers.authorization === "Bearer test-service-role-key" && !id) {
      res.writeHead(200);
      return res.end(JSON.stringify(marketingUsers));
    }
    const role = id === ADMIN_ID ? "ADMIN" : id === GRADUATE_ID ? "GRADUATE" : null;
    if (!role) {
      res.writeHead(200);
      return res.end("null");
    }
    res.writeHead(200);
    return res.end(JSON.stringify({
      id,
      fullName: role === "ADMIN" ? "Test Administrator" : "Test Graduate",
      email: role === "ADMIN" ? "admin@example.test" : "graduate@example.test",
      role,
      institution: null
    }));
  }


  if (url.pathname === "/rest/v1/UserNotificationSettings" && req.method === "GET") {
    res.writeHead(200);
    return res.end(JSON.stringify(marketingSettings));
  }

  if (url.pathname === "/rest/v1/NotificationPreference" && req.method === "GET") {
    res.writeHead(200);
    return res.end(JSON.stringify(marketingPreferences));
  }

  if (url.pathname === "/rest/v1/NotificationCampaign" && req.method === "GET") {
    const key = url.searchParams.get("idempotencyKey")?.replace(/^eq\./, "");
    if (key) {
      const createdBy = url.searchParams.get("createdBy")?.replace(/^eq\./, "");
      const existing = campaigns.find(row => row.idempotencyKey === key && row.createdBy === createdBy) || null;
      res.writeHead(200);
      return res.end(JSON.stringify(existing));
    }
    res.writeHead(200);
    return res.end(JSON.stringify([...campaigns].reverse()));
  }

  if (url.pathname === "/rest/v1/NotificationCampaign" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    campaigns.push(JSON.parse(body));
    res.writeHead(201);
    return res.end();
  }

  if (url.pathname === "/rest/v1/NotificationCampaignRecipient" && req.method === "POST") {
    let body = "";
    for await (const chunk of req) body += chunk;
    campaignRecipients.push(...JSON.parse(body));
    res.writeHead(201);
    return res.end();
  }

  if (url.pathname === "/rest/v1/AuditEvent" && req.method === "POST") {
    res.writeHead(201);
    return res.end();
  }

  if (["/rest/v1/Organization", "/rest/v1/Certificate", "/rest/v1/Verification", "/rest/v1/CertificateAccessGrant"].includes(url.pathname)) {
    if (req.method === "HEAD") {
      const table = url.pathname.split("/").pop();
      const filters = url.searchParams;
      let count = table === "Organization" ? 8 : table === "Certificate" ? 40 : table === "CertificateAccessGrant" ? 1 : 12;
      if (table === "Organization" && filters.get("type") === "eq.INSTITUTION") {
        count = filters.get("status") === "eq.PENDING" ? 2 : 3;
      }
      if (table === "Certificate" && filters.get("graduateId") === `eq.${GRADUATE_ID}`) {
        count = filters.get("status") === "eq.ACTIVE" ? 2 : filters.get("status") === "eq.REVOKED" ? 1 : 3;
      } else if (table === "Certificate" && filters.get("organizationId") === "eq.tenant-a") {
        count = filters.get("status") === "eq.ACTIVE" ? 7 : filters.get("status") === "eq.REVOKED" ? 2 : 9;
      } else if (table === "Certificate" && filters.get("status") === "eq.ACTIVE") {
        count = 35;
      } else if (table === "Certificate" && filters.get("status") === "eq.REVOKED") {
        count = 5;
      }
      res.writeHead(200, { "content-range": `0-0/${count}` });
      return res.end();
    }
    if (req.method === "GET" && tableName(url.pathname) === "Organization") {
      res.writeHead(200);
      if (url.searchParams.get("status") === "eq.APPROVED") {
        // Simulate the RLS-filtered organization rows visible to this staff user.
        if (req.headers.authorization === "Bearer graduate-no-staff-token") return res.end("[]");
        return res.end(JSON.stringify([{ id: "tenant-a", status: "APPROVED", type: "INSTITUTION" }]));
      }
      return res.end(JSON.stringify([{
        id: "pending-institution-old",
        createdAt: "2026-01-01T00:00:00.000Z"
      }]));
    }
  }

  res.writeHead(404);
  res.end(JSON.stringify({ message: "Unexpected mock request" }));
});

function tableName(pathname) {
  return pathname.split("/").pop();
}

await new Promise(resolve => supabaseMock.listen(0, "127.0.0.1", resolve));
const supabasePort = supabaseMock.address().port;
process.env.SUPABASE_URL = `http://127.0.0.1:${supabasePort}`;
process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
for (const key of ["SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASS", "SMTP_FROM"]) delete process.env[key];
process.env.NODE_ENV = "test";
process.env.VERITY_AI_ENABLED = "true";

const { default: app, isSafeCampaignPath } = await import("../server/index.js");
const apiServer = app.listen(0, "127.0.0.1");
await new Promise(resolve => apiServer.once("listening", resolve));
const apiBase = `http://127.0.0.1:${apiServer.address().port}`;

after(async () => {
  const closeServer = server => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections?.();
  });
  await closeServer(apiServer);
  await closeServer(supabaseMock);
});


test("Admin campaign destinations stay inside the VERITY application origin", () => {
  assert.equal(isSafeCampaignPath("/campaigns/overview?tab=recent"), true);
  assert.equal(isSafeCampaignPath("/"), true);
  assert.equal(isSafeCampaignPath("//external.example/path"), false);
  assert.equal(isSafeCampaignPath("/\\external.example/path"), false);
  assert.equal(isSafeCampaignPath("/%5cexternal.example/path"), false);
  assert.equal(isSafeCampaignPath("https://external.example/path"), false);
});

test("Admin Copilot rejects requests without an authenticated session", async () => {
  const response = await fetch(`${apiBase}/api/admin/copilot/briefing`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "Please sign in." });
});

test("Admin Copilot rejects authenticated non-admin roles before querying platform data", async () => {
  const before = calls.length;
  const response = await fetch(`${apiBase}/api/admin/copilot/briefing`, {
    headers: { authorization: "Bearer graduate-test-token" }
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: "Permission denied." });
  const subsequentDataQueries = calls.slice(before).filter(call => call.pathname !== "/auth/v1/user" && call.pathname !== "/rest/v1/User");
  assert.equal(subsequentDataQueries.length, 0, "non-admin requests must not execute Copilot data queries");
});

test("Admin Copilot serves fixed read-only briefing and evidence-backed alerts to an administrator", async () => {
  const before = calls.length;
  const headers = { authorization: "Bearer admin-test-token" };

  const briefingResponse = await fetch(`${apiBase}/api/admin/copilot/briefing`, { headers });
  assert.equal(briefingResponse.status, 200);
  assert.equal(briefingResponse.headers.get("cache-control"), "no-store");
  const briefing = await briefingResponse.json();
  assert.equal(briefing.status, "ok");
  assert.equal(briefing.scope, "platform");
  assert.equal(briefing.readOnly, true);
  assert.equal(briefing.metrics.length, 7);
  assert.equal(briefing.metrics.find(metric => metric.key === "credentials_active").value, 35);

  const alertsResponse = await fetch(`${apiBase}/api/admin/copilot/alerts`, { headers });
  assert.equal(alertsResponse.status, 200);
  assert.equal(alertsResponse.headers.get("cache-control"), "no-store");
  const alerts = await alertsResponse.json();
  assert.equal(alerts.scope, "platform");
  assert.equal(alerts.readOnly, true);
  assert.equal(alerts.advisoryOnly, true);
  assert.equal(alerts.alerts.length, 1);
  assert.equal(alerts.alerts[0].evidence.recordId, "pending-institution-old");

  const apiCalls = calls.slice(before);
  assert.ok(apiCalls.some(call => call.method === "HEAD" && call.pathname === "/rest/v1/Organization"));
  assert.ok(apiCalls.some(call => call.method === "HEAD" && call.pathname === "/rest/v1/Certificate"));
  assert.ok(apiCalls.some(call => call.method === "HEAD" && call.pathname === "/rest/v1/Verification"));
  assert.ok(apiCalls.some(call => call.method === "GET" && call.pathname === "/rest/v1/Organization"));
  assert.ok(apiCalls.every(call => !["POST", "PUT", "PATCH", "DELETE"].includes(call.method)),
    "Copilot endpoints must not perform data mutations");
});



test("Admin campaigns enforce role, eligibility, channel preferences and idempotent replay", async () => {
  const noSession = await fetch(`${apiBase}/api/admin/campaigns/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "VERITY update", body: "A platform announcement for users.", channels: ["IN_APP"] })
  });
  assert.equal(noSession.status, 401);

  const nonAdmin = await fetch(`${apiBase}/api/admin/campaigns/send`, {
    method: "POST",
    headers: { authorization: "Bearer graduate-test-token", "content-type": "application/json", "Idempotency-Key": "campaign-denied-001" },
    body: JSON.stringify({ title: "VERITY update", body: "A platform announcement for users.", channels: ["IN_APP"] })
  });
  assert.equal(nonAdmin.status, 403);

  const headers = { authorization: "Bearer admin-test-token", "content-type": "application/json" };
  const preview = await fetch(`${apiBase}/api/admin/campaigns/preview`, { headers: { authorization: headers.authorization } });
  assert.equal(preview.status, 200);
  const estimate = await preview.json();
  assert.deepEqual(estimate.eligible, { IN_APP: 1, EMAIL: 2 });
  assert.equal(estimate.emailConfigured, false);

  const body = { title: "VERITY update", body: "A platform announcement for opted-in users.", url: "/announcements", channels: ["IN_APP"] };
  const sendHeaders = { ...headers, "Idempotency-Key": "campaign-test-001" };
  const first = await fetch(`${apiBase}/api/admin/campaigns/send`, {
    method: "POST", headers: sendHeaders, body: JSON.stringify(body)
  });
  assert.equal(first.status, 202);
  const firstResult = await first.json();
  assert.equal(firstResult.queued, true);
  assert.equal(firstResult.campaign.recipientCount, 1);
  assert.equal(campaigns.length, 1);
  assert.equal(campaignRecipients.length, 1);
  assert.equal(campaignRecipients[0].userId, "marketing-inapp");
  assert.equal(campaignRecipients[0].channel, "IN_APP");

  const replay = await fetch(`${apiBase}/api/admin/campaigns/send`, {
    method: "POST", headers: sendHeaders, body: JSON.stringify(body)
  });
  assert.equal(replay.status, 202);
  const replayResult = await replay.json();
  assert.equal(replayResult.replayed, true);
  assert.equal(replayResult.campaign.id, firstResult.campaign.id);
  assert.equal(campaigns.length, 1, "replayed idempotency keys must not create another campaign");
  assert.equal(campaignRecipients.length, 1, "replayed idempotency keys must not duplicate recipient rows");

  const emailWithoutSmtp = await fetch(`${apiBase}/api/admin/campaigns/send`, {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": "campaign-email-001" },
    body: JSON.stringify({ ...body, channels: ["EMAIL"] })
  });
  assert.equal(emailWithoutSmtp.status, 503);

  const history = await fetch(`${apiBase}/api/admin/campaigns`, { headers: { authorization: headers.authorization } });
  assert.equal(history.status, 200);
  const historyResult = await history.json();
  assert.equal(historyResult.campaigns.length, 1);
  assert.equal(historyResult.campaigns[0].id, firstResult.campaign.id);
});

test("Admin campaign endpoint rejects unsafe destination paths before queue creation", async () => {
  const response = await fetch(`${apiBase}/api/admin/campaigns/send`, {
    method: "POST",
    headers: { authorization: "Bearer admin-test-token", "content-type": "application/json", "Idempotency-Key": "campaign-unsafe-001" },
    body: JSON.stringify({ title: "VERITY update", body: "A platform announcement for users.", url: "//external.example/path", channels: ["IN_APP"] })
  });
  assert.equal(response.status, 400);
  assert.equal(campaigns.length, 1);
});

test("graduate institution-staff analytics uses only RLS-visible institution IDs and is not cacheable", async () => {
  const before = calls.length;
  const response = await fetch(`${apiBase}/api/ai/chat`, {
    method: "POST",
    headers: {
      authorization: "Bearer graduate-test-token",
      "content-type": "application/json"
    },
    body: JSON.stringify({ message: "How many certificates do I have?" })
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.equal(result.status, "answered");
  assert.match(result.answer, /Credentials in your assigned institutions: 9/);
  assert.match(result.answer, /Active credentials in assigned institutions: 7/);
  assert.match(result.answer, /Revoked credentials in assigned institutions: 2/);

  const analyticsCalls = calls.slice(before);
  const organizationRead = analyticsCalls.find(call =>
    call.method === "GET" &&
    call.pathname === "/rest/v1/Organization" &&
    call.search.includes("status=eq.APPROVED")
  );
  assert.ok(organizationRead, "staff analytics must obtain institution IDs from the authenticated Organization query");
  assert.ok(!analyticsCalls.some(call => call.pathname === "/rest/v1/OrganizationStaff"),
    "staff analytics must not bypass Organization RLS by reading the assignment table directly");
  assert.ok(analyticsCalls.some(call => call.method === "HEAD" &&
    call.pathname === "/rest/v1/Certificate" && call.search.includes("organizationId=eq.tenant-a")));
  assert.ok(!analyticsCalls.some(call => call.search.includes("organizationId=eq.tenant-b")),
    "the analytics query must not issue aggregates for an institution absent from the RLS-visible list");
});


test("graduate analytics fails closed to personal figures when RLS exposes no institution assignments", async () => {
  const before = calls.length;
  const response = await fetch(`${apiBase}/api/ai/chat`, {
    method: "POST",
    headers: {
      authorization: "Bearer graduate-no-staff-token",
      "content-type": "application/json"
    },
    body: JSON.stringify({ message: "How many certificates do I have?" })
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.equal(result.status, "answered");
  assert.match(result.answer, /your graduate account:/);
  assert.doesNotMatch(result.answer, /assigned institutions/);

  const analyticsCalls = calls.slice(before);
  assert.ok(analyticsCalls.some(call => call.method === "GET" &&
    call.pathname === "/rest/v1/Organization" && call.search.includes("status=eq.APPROVED")));
  assert.ok(!analyticsCalls.some(call => call.method === "HEAD" &&
    call.pathname === "/rest/v1/Certificate" && call.search.includes("organizationId=")),
    "no institution certificate aggregates may run when RLS returns no visible institution rows");
});
