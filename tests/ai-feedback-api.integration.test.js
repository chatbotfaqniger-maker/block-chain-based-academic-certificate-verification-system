import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { createServer } from "node:http";

const VISITOR_ANSWER = "How can I verify a certificate?";
const GRADUATE_ANSWER = "Where can I share my credential?";
const GRADUATE_ID = "22222222-2222-4222-8222-222222222222";
const ADMIN_ID = "11111111-1111-4111-8111-111111111111";
const insertedFeedback = [];
const requests = [];
let failNextInsert = false;

const supabaseMock = createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  requests.push({ method: req.method, pathname: url.pathname });
  res.setHeader("content-type", "application/json");

  if (url.pathname === "/auth/v1/user" && req.method === "GET") {
    const token = req.headers.authorization || "";
    if (token === "Bearer invalid-token") {
      res.writeHead(401);
      return res.end(JSON.stringify({ message: "Invalid JWT" }));
    }
    const isAdmin = token === "Bearer admin-token";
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
    res.writeHead(200);
    return res.end(role ? JSON.stringify({
      id,
      fullName: role === "ADMIN" ? "Test Administrator" : "Test Graduate",
      email: role === "ADMIN" ? "admin@example.test" : "graduate@example.test",
      role,
      institution: null
    }) : "null");
  }

  if (url.pathname === "/rest/v1/AiFeedback" && req.method === "POST") {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const rows = JSON.parse(raw);
    if (failNextInsert) {
      failNextInsert = false;
      res.writeHead(500);
      return res.end(JSON.stringify({ message: "private database diagnostic secret" }));
    }
    insertedFeedback.push(...(Array.isArray(rows) ? rows : [rows]));
    res.writeHead(201);
    return res.end();
  }

  res.writeHead(404);
  res.end(JSON.stringify({ message: "Unexpected mock request" }));
});

await new Promise(resolve => supabaseMock.listen(0, "127.0.0.1", resolve));
const supabasePort = supabaseMock.address().port;
process.env.SUPABASE_URL = `http://127.0.0.1:${supabasePort}`;
process.env.SUPABASE_PUBLISHABLE_KEY = "test-publishable-key";
process.env.SUPABASE_SERVICE_ROLE_KEY = "test-service-role-key";
process.env.NODE_ENV = "test";
process.env.VERITY_AI_ENABLED = "true";

const { default: app } = await import("../server/index.js");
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

const fingerprint = value => createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY).update(value).digest("hex");
const submit = (body, authorization) => fetch(`${apiBase}/api/ai/feedback`, {
  method: "POST",
  headers: {
    "content-type": "application/json",
    ...(authorization ? { authorization } : {})
  },
  body: JSON.stringify(body)
});

test("anonymous helpful feedback stores only a fingerprint and approved deduplicated sources", async () => {
  const before = insertedFeedback.length;
  const response = await submit({
    answer: VISITOR_ANSWER,
    rating: "HELPFUL",
    sourcePaths: ["docs/USER_GUIDE.md", "docs/USER_GUIDE.md", "private/admin-notes.md"]
  });
  assert.equal(response.status, 201);
  assert.deepEqual(await response.json(), { recorded: true });
  assert.equal(insertedFeedback.length, before + 1);

  const row = insertedFeedback.at(-1);
  assert.equal(row.userId, null);
  assert.equal(row.experience, "VISITOR");
  assert.equal(row.rating, "HELPFUL");
  assert.equal(row.reason, null);
  assert.equal(row.messageFingerprint, fingerprint(VISITOR_ANSWER));
  assert.notEqual(row.messageFingerprint, createHash("sha256").update(VISITOR_ANSWER).digest("hex"));
  assert.deepEqual(row.sourcePaths, ["docs/USER_GUIDE.md"]);
  assert.equal(Object.hasOwn(row, "answer"), false);
  assert.equal(JSON.stringify(row).includes(VISITOR_ANSWER), false);
});

test("not-helpful feedback requires a reason and does not insert a row", async () => {
  const before = insertedFeedback.length;
  const response = await submit({ answer: VISITOR_ANSWER, rating: "NOT_HELPFUL" });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), {
    error: "Please check the feedback details and try again."
  });
  assert.equal(insertedFeedback.length, before);
});

test("feedback rejects invalid ratings, blank answers and answers over the limit", async () => {
  const invalidBodies = [
    { answer: VISITOR_ANSWER, rating: "NEUTRAL" },
    { answer: "   ", rating: "HELPFUL" },
    { answer: "x".repeat(5001), rating: "HELPFUL" }
  ];
  const before = insertedFeedback.length;
  for (const body of invalidBodies) {
    const response = await submit(body);
    assert.equal(response.status, 400);
  }
  assert.equal(insertedFeedback.length, before);
});

test("invalid bearer sessions are rejected without storing feedback", async () => {
  const before = insertedFeedback.length;
  const response = await submit(
    { answer: VISITOR_ANSWER, rating: "HELPFUL" },
    "Bearer invalid-token"
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    error: "Your session has expired. Please sign in again."
  });
  assert.equal(insertedFeedback.length, before);
});

test("authenticated feedback derives user and experience from the verified profile", async () => {
  const before = insertedFeedback.length;
  const response = await submit({
    answer: GRADUATE_ANSWER,
    rating: "NOT_HELPFUL",
    reason: "MISSING_STEPS",
    userId: ADMIN_ID,
    experience: "ADMIN",
    messageFingerprint: "attacker-controlled-fingerprint",
    sourcePaths: ["private/file.pdf", "docs/USER_GUIDE.md", "docs/USER_GUIDE.md"]
  }, "Bearer graduate-token");

  assert.equal(response.status, 201);
  assert.equal(insertedFeedback.length, before + 1);
  const row = insertedFeedback.at(-1);
  assert.equal(row.userId, GRADUATE_ID);
  assert.equal(row.experience, "GRADUATE");
  assert.equal(row.messageFingerprint, fingerprint(GRADUATE_ANSWER));
  assert.deepEqual(row.sourcePaths, ["docs/USER_GUIDE.md"]);
  assert.equal(row.reason, "MISSING_STEPS");
  assert.equal(JSON.stringify(row).includes(GRADUATE_ANSWER), false);
});

test("database insertion failures return a generic response without leaking diagnostics", async () => {
  failNextInsert = true;
  const response = await submit({ answer: VISITOR_ANSWER, rating: "HELPFUL" });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.deepEqual(body, { error: "Feedback is temporarily unavailable." });
  assert.equal(JSON.stringify(body).includes("private database diagnostic secret"), false);
});
