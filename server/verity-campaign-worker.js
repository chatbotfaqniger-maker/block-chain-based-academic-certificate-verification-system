export function startVerityCampaignWorker({
  client,
  deliver,
  logger = console,
  pollIntervalMs = 15_000,
  maxBackoffMs = 5 * 60_000,
  batchSize = 25,
  maxAttempts = 5
} = {}) {
  if (!client) throw new Error("A privileged Supabase server client is required for campaign delivery.");
  if (typeof deliver !== "function") throw new Error("A campaign delivery handler is required.");

  let stopping = false;
  let timer = null;
  let wake = null;
  let resolveDone;
  const done = new Promise(resolve => { resolveDone = resolve; });
  const sleep = ms => new Promise(resolve => {
    timer = setTimeout(() => { timer = null; wake = null; resolve(); }, ms);
    wake = () => { if (timer) clearTimeout(timer); timer = null; wake = null; resolve(); };
  });

  async function process(recipient) {
    try {
      const result = await deliver(recipient);
      const status = result?.status === "SKIPPED" ? "SKIPPED" : "SENT";
      const { error } = await client.rpc("finish_verity_campaign_recipient", {
        p_recipient_id: recipient.id,
        p_claim_token: recipient.claimToken,
        p_status: status,
        p_error: result?.reason ? String(result.reason).slice(0, 1000) : null
      });
      if (error) throw error;
    } catch (error) {
      const terminal = Number(recipient.attempts) >= maxAttempts;
      const { error: finishError } = await client.rpc("finish_verity_campaign_recipient", {
        p_recipient_id: recipient.id,
        p_claim_token: recipient.claimToken,
        p_status: terminal ? "FAILED" : "FAILED",
        p_error: String(error?.message || error).slice(0, 1000)
      });
      if (finishError) logger.error?.("[VERITY campaign worker] could not record outcome:", finishError.message);
      logger.error?.("[VERITY campaign worker] delivery failed:", {
        recipientId: recipient.id, campaignId: recipient.campaignId,
        channel: recipient.channel, attempts: recipient.attempts,
        error: error?.message || String(error)
      });
    }
  }

  async function loop() {
    let failures = 0;
    try {
      while (!stopping) {
        try {
          const { data, error } = await client.rpc("claim_verity_campaign_recipients", {
            p_limit: batchSize, p_lease_seconds: 900
          });
          if (error) throw error;
          failures = 0;
          const recipients = Array.isArray(data) ? data : [];
          if (recipients.length) {
            for (const recipient of recipients) {
              if (stopping) break;
              await process(recipient);
            }
            continue;
          }
          await sleep(pollIntervalMs);
        } catch (error) {
          failures = Math.min(failures + 1, 6);
          logger.error?.("[VERITY campaign worker] queue poll failed:", error?.message || error);
          await sleep(Math.min(maxBackoffMs, pollIntervalMs * (2 ** failures)));
        }
      }
    } finally {
      resolveDone();
    }
  }

  loop().catch(error => logger.error?.("[VERITY campaign worker] stopped unexpectedly:", error?.message || error));
  return async function stopVerityCampaignWorker() {
    stopping = true;
    wake?.();
    await done;
  };
}
