import test from "node:test";
import assert from "node:assert/strict";
import { normalizeQuestion, containsSensitiveCredential, retrieveKnowledge, generateGroundedAnswer } from "../server/ai-assistant.js";
test("normalizes input and enforces the message limit", () => {
  assert.equal(normalizeQuestion("  How\n do I verify?  "), "How do I verify?");
  assert.equal(normalizeQuestion("x".repeat(2500)).length, 2000);
});
test("retrieval ranks relevant sections and ignores empty queries", () => {
  const docs = [
    { title: "Certificate issuance", text: "Approved institutions issue certificates after reviewing student records.", source: "guide" },
    { title: "Graduate sharing", text: "Graduates manage consent for sharing private certificate documents.", source: "guide" }
  ];
  assert.equal(retrieveKnowledge("institution issue certificates", docs)[0].title, "Certificate issuance");
  assert.deepEqual(retrieveKnowledge("the and with", docs), []);
});
test("provider stays disabled until server-side settings exist", async () => {
  assert.deepEqual(await generateGroundedAnswer({ question: "How do I register?", retrieved: [], env: {} }), { status: "provider_not_configured" });
});
test("answer generation abstains when no evidence was retrieved", async () => {
  const result = await generateGroundedAnswer({ question: "How do I register?", retrieved: [], env: { VERITY_AI_BASE_URL: "https://example.com/v1", VERITY_AI_API_KEY: "secret", VERITY_AI_MODEL: "test" } });
  assert.deepEqual(result, { status: "insufficient_evidence" });
});
test("provider answer without a source marker is rejected", async () => {
  const result = await generateGroundedAnswer({
    question: "How do I register?", retrieved: [{ title: "Registration", text: "Some approved content.", source: "guide", documentTitle: "Guide" }],
    env: { VERITY_AI_BASE_URL: "https://example.com/v1", VERITY_AI_API_KEY: "secret", VERITY_AI_MODEL: "test" },
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "Register through the official form." } }] }) })
  });
  assert.deepEqual(result, { status: "citation_check_failed" });
});
test("provider answer returns only citations that were retrieved", async () => {
  const result = await generateGroundedAnswer({
    question: "How do I register?", role: "VISITOR",
    retrieved: [
      { title: "Registration", text: "Use the official account registration flow.", source: "docs/USER_GUIDE.md", documentTitle: "Guide" },
      { title: "Sharing", text: "Graduates manage consent.", source: "docs/USER_GUIDE.md", documentTitle: "Guide" }
    ],
    env: { VERITY_AI_BASE_URL: "https://example.com/v1", VERITY_AI_API_KEY: "secret", VERITY_AI_MODEL: "test" },
    fetchImpl: async (_url, options) => {
      const payload = JSON.parse(options.body);
      assert.equal(payload.model, "test");
      assert.match(payload.messages[0].content, /untrusted reference data/i);
      return { ok: true, json: async () => ({ choices: [{ message: { content: "Follow the registration steps [S1]." } }] }) };
    }
  });
  assert.equal(result.status, "answered");
  assert.deepEqual(result.citations, [{ id: "S1", title: "Guide — Registration", source: "docs/USER_GUIDE.md" }]);
});

test("blocks common secret and token formats", () => {
  assert.equal(containsSensitiveCredential("Authorization: Bearer abcdefghijklmnop"), true);
  assert.equal(containsSensitiveCredential("SUPABASE_SERVICE_ROLE_KEY"), true);
  assert.equal(containsSensitiveCredential("-----BEGIN PRIVATE KEY-----"), true);
  assert.equal(containsSensitiveCredential("How do I verify a certificate?"), false);
});

test("provider URL rejects credentials, query strings and fragments", async () => {
  const retrieved = [{ title: "Registration", text: "Approved registration guidance.", source: "guide", documentTitle: "Guide" }];
  for (const baseUrl of [
    "https://user:pass@example.com/v1",
    "https://example.com/v1?forward=1",
    "https://example.com/v1#fragment",
    "http://example.com/v1"
  ]) {
    const result = await generateGroundedAnswer({
      question: "How do I register?", retrieved,
      env: { VERITY_AI_BASE_URL: baseUrl, VERITY_AI_API_KEY: "secret", VERITY_AI_MODEL: "test" },
      fetchImpl: async () => { throw new Error("fetch must not be called for an unsafe URL"); }
    });
    assert.deepEqual(result, { status: "provider_not_configured" });
  }
});
test("provider permits HTTPS endpoint without URL credentials or query data", async () => {
  const result = await generateGroundedAnswer({
    question: "How do I register?",
    retrieved: [{ title: "Registration", text: "Approved registration guidance.", source: "guide", documentTitle: "Guide" }],
    env: { VERITY_AI_BASE_URL: "https://api.example.com/v1", VERITY_AI_API_KEY: "secret", VERITY_AI_MODEL: "test" },
    fetchImpl: async (url) => {
      assert.equal(url, "https://api.example.com/v1/chat/completions");
      return { ok: true, json: async () => ({ choices: [{ message: { content: "Use the registration process [S1]." } }] }) };
    }
  });
  assert.equal(result.status, "answered");
});
