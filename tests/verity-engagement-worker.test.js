import test from "node:test";
import assert from "node:assert/strict";
import { startVerityEngagementWorker } from "../server/verity-engagement-worker.js";

test("engagement worker claims and completes due jobs", async () => {
  let claims = 0;
  const finished = [];
  const client = {
    async rpc(name, args) {
      if (name === "claim_verity_engagement_jobs") {
        claims += 1;
        assert.equal(args.p_limit, 50);
        return { data: claims === 1 ? [{ id: "job-1", userId: "user-1", milestoneHours: 12, attempts: 1, claimToken: "lease-1" }] : [], error: null };
      }
      if (name === "finish_verity_engagement_job") {
        finished.push(args);
        return { data: null, error: null };
      }
      throw new Error("Unexpected RPC " + name);
    }
  };
  const delivered = [];
  const stop = startVerityEngagementWorker({
    client,
    deliver: async job => delivered.push(job.id),
    logger: { info() {}, error() {} },
    pollIntervalMs: 5
  });
  for (let i = 0; i < 30 && finished.length === 0; i += 1) await new Promise(resolve => setTimeout(resolve, 2));
  await stop();
  assert.deepEqual(delivered, ["job-1"]);
  assert.equal(finished[0].p_status, "SENT");
  assert.equal(finished[0].p_claim_token, "lease-1");
});

test("engagement worker records delivery failures for retry", async () => {
  let finished;
  let claimed = false;
  const client = {
    async rpc(name, args) {
      if (name === "claim_verity_engagement_jobs") {
        if (claimed) return { data: [], error: null };
        claimed = true;
        return { data: [{ id: "job-2", userId: "user-2", milestoneHours: 24, attempts: 2, claimToken: "lease-2" }], error: null };
      }
      if (name === "finish_verity_engagement_job") { finished = args; return { data: null, error: null }; }
      throw new Error("Unexpected RPC " + name);
    }
  };
  const stop = startVerityEngagementWorker({
    client,
    deliver: async () => { throw new Error("push provider unavailable"); },
    logger: { info() {}, error() {} },
    pollIntervalMs: 5
  });
  for (let i = 0; i < 30 && !finished; i += 1) await new Promise(resolve => setTimeout(resolve, 2));
  await stop();
  assert.equal(finished.p_status, "FAILED");
  assert.equal(finished.p_claim_token, "lease-2");
  assert.match(finished.p_error, /push provider unavailable/);
});

test("engagement worker records an ineligible reminder as skipped", async () => {
  let finished;
  let claimed = false;
  const client = {
    async rpc(name, args) {
      if (name === "claim_verity_engagement_jobs") {
        if (claimed) return { data: [], error: null };
        claimed = true;
        return { data: [{ id: "job-3", userId: "user-3", milestoneHours: 12, attempts: 1, claimToken: "lease-3" }], error: null };
      }
      if (name === "finish_verity_engagement_job") { finished = args; return { data: null, error: null }; }
      throw new Error("Unexpected RPC " + name);
    }
  };
  const stop = startVerityEngagementWorker({
    client,
    deliver: async () => ({ status: "SKIPPED", reason: "User opted out." }),
    logger: { info() {}, error() {} },
    pollIntervalMs: 5
  });
  for (let i = 0; i < 30 && !finished; i += 1) await new Promise(resolve => setTimeout(resolve, 2));
  await stop();
  assert.equal(finished.p_status, "SKIPPED");
  assert.equal(finished.p_claim_token, "lease-3");
  assert.equal(finished.p_error, "User opted out.");
});
