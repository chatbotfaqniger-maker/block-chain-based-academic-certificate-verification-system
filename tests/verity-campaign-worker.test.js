import test from "node:test";
import assert from "node:assert/strict";
import { startVerityCampaignWorker } from "../server/verity-campaign-worker.js";

function fakeClient({ jobs = [], failFinish = false } = {}) {
  const calls = [];
  return {
    calls,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if (name === "claim_verity_campaign_recipients") return { data: jobs.splice(0), error: null };
      if (name === "finish_verity_campaign_recipient" && failFinish) return { data: null, error: new Error("finish failed") };
      return { data: null, error: null };
    }
  };
}

test("campaign worker claims and records successful deliveries with lease token", async () => {
  const client = fakeClient({ jobs: [{ id: "r1", campaignId: "c1", claimToken: "lease-1", attempts: 1, channel: "IN_APP" }] });
  const delivered = [];
  const stop = startVerityCampaignWorker({ client, pollIntervalMs: 5, deliver: async row => { delivered.push(row.id); } });
  await new Promise(resolve => setTimeout(resolve, 20));
  await stop();
  assert.deepEqual(delivered, ["r1"]);
  const finish = client.calls.find(x => x.name === "finish_verity_campaign_recipient");
  assert.equal(finish.args.p_claim_token, "lease-1");
  assert.equal(finish.args.p_status, "SENT");
});

test("campaign worker records a failed delivery for bounded database retry", async () => {
  const client = fakeClient({ jobs: [{ id: "r2", campaignId: "c1", claimToken: "lease-2", attempts: 2, channel: "EMAIL" }] });
  const stop = startVerityCampaignWorker({ client, pollIntervalMs: 5, deliver: async () => { throw new Error("SMTP unavailable"); } });
  await new Promise(resolve => setTimeout(resolve, 20));
  await stop();
  const finish = client.calls.find(x => x.name === "finish_verity_campaign_recipient");
  assert.equal(finish.args.p_status, "FAILED");
  assert.match(finish.args.p_error, /SMTP unavailable/);
});

test("campaign worker leaves no active poll timer after graceful stop", async () => {
  const client = fakeClient();
  const stop = startVerityCampaignWorker({ client, pollIntervalMs: 60_000, deliver: async () => {} });
  await new Promise(resolve => setTimeout(resolve, 5));
  await stop();
  assert.equal(client.calls.filter(x => x.name === "claim_verity_campaign_recipients").length, 1);
});
