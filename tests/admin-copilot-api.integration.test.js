import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";

const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const GRADUATE_ID = "22222222-2222-4222-8222-222222222222";
const calls = [];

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
process.env.NODE_ENV = "test";
process.env.VERITY_AI_ENABLED = "true";

const { default: app } = await import("../server/index.js");
const apiServer = app.listen(0, "127.0.0.1");
await new Promise(resolve => apiServer.once("listening", resolve));
const apiBase = `http://127.0.0.1:${apiServer.address().port}`;

after(async () => {
  await new Promise(resolve => apiServer.close(resolve));
  await new Promise(resolve => supabaseMock.close(resolve));
});


test("Admin campaign destinations stay inside the VERITY application origin", () => {
  assert.equal(isSafeCampaignPath("/campaigns/overview?tab=recent"), true);
  assert.equal(isSafeCampaignPath("/"), true);
  assert.equal(isSafeCampaignPath("//external.example/path"), false);
  assert.equal(isSafeCampaignPath("/\\\\external.example/path"), false);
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
