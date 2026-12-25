import test from "node:test";
import assert from "node:assert/strict";
import { normalizeQuestion, retrieveKnowledge, generateGroundedAnswer } from "../server/ai-assistant.js";

test("normalizes input and enforces the message limit", () => {
  assert.equal(normalizeQuestion("  How\\n do I verify?  "), "How do I verify?");
  assert.equal(normalizeQuestion("x".repeat(2500)).length, 2000);
});

test("retrieval ranks sections with overlapping terms and ignores empty queries", () => {
  const docs = [
    { title: "Certificate issuance", text: "Approved institutions issue certificates after reviewing student records.", source: "guide" },
    { title: "Graduate sharing", text: "Graduates manage consent for sharing private certificate documents.", source: "guide" }
  ];
  assert.equal(retrieveKnowledge("institution issue certificates", docs)[0].title, "Certificate issuance");
  assert.deepEqual(retrieveKnowledge("the and with", docs), []);
});

test("provider remains disabled unless all server-side settings are configured", async () => {
  const result = await generateGroundedAnswer({ question: "How do I register?", retrieved: [], env: {} });
  assert.deepEqual(result, { status: "provider_not_configured" });
});

test("answer generation abstains when no approved evidence was retrieved", async () => {
  const result = await generateGroundedAnswer({
    question: "How do I register?",
    retrieved: [{ title: "Registration", text: "Some approved content.", source: "guide", documentTitle: "Guide" }],
    env: { VERITY_AI_BASE_URL: "https://example.com/v1", VERITY_AI_API_KEY: "server-secret", VERITY_AI_MODEL: "test-model" },
    fetchImpl: async () => { throw new Error("fetch should not run without adequate evidence"); }
  });
  assert.deepEqual(result, { status: "insufficient_evidence" });
});

test("provider answer without a valid source marker is rejected", async () => {
  const result = await generateGroundedAnswer({
    question: "How do I register?",
    role: "VISITOR",
    retrieved: [{ title: "Registration", text: "Some approved content.", source: "guide", documentTitle: "Guide" }],
    env: { VERITY_AI_BASE_URL: "https://example.com/v1", VERITY_AI_API_KEY: "server-secret", VERITY_AI_MODEL: "test-model" },
    fetchImpl: async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: "Register through the official form." } }] }) })
  });
  assert.deepEqual(result, { status: "citation_check_failed" });
});
