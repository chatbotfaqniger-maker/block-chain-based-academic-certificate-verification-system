export function startVerityEngagementWorker({
  client,
  deliver,
  logger = console,
  pollIntervalMs = 60_000,
  maxBackoffMs = 15 * 60_000,
  batchSize = 50
} = {}) {
  if (!client) throw new Error("A privileged Supabase server client is required for the engagement worker.");
  if (typeof deliver !== "function") throw new Error("An approved notification delivery handler is required.");

  let stopping = false;
  let timer = null;
  let wakeSleep = null;
  let resolveDone;
  const done = new Promise(resolve => { resolveDone = resolve; });
  const sleep = ms => new Promise(resolve => {
    timer = setTimeout(() => { timer = null; wakeSleep = null; resolve(); }, ms);
    wakeSleep = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      wakeSleep = null;
      resolve();
    };
  });

  async function process(job) {
    try {
      const outcome = await deliver(job);
      const status = outcome?.status === "SKIPPED" ? "SKIPPED" : "SENT";
      const { error } = await client.rpc("finish_verity_engagement_job", {
        p_job_id: job.id,
        p_claim_token: job.claimToken,
        p_status: status,
        p_error: outcome?.reason ? String(outcome.reason).slice(0, 1000) : null
      });
      if (error) throw error;
    } catch (error) {
      const { error: finishError } = await client.rpc("finish_verity_engagement_job", {
        p_job_id: job.id,
        p_claim_token: job.claimToken,
        p_status: "FAILED",
        p_error: String(error?.message || error).slice(0, 1000)
      });
      if (finishError) logger.error?.("[VERITY engagement worker] could not record failure:", finishError.message);
      logger.error?.("[VERITY engagement worker] delivery failed:", {
        jobId: job.id,
        milestoneHours: job.milestoneHours,
        attempts: job.attempts,
        error: error?.message || String(error)
      });
    }
  }

  async function loop() {
    let failures = 0;
    try {
      while (!stopping) {
        try {
          const { data, error } = await client.rpc("claim_verity_engagement_jobs", { p_limit: batchSize });
          if (error) throw error;
          failures = 0;
          const jobs = Array.isArray(data) ? data : [];
          if (jobs.length) {
            for (const job of jobs) {
              if (stopping) break;
              await process(job);
            }
            continue;
          }
          await sleep(pollIntervalMs);
        } catch (error) {
          failures = Math.min(failures + 1, 6);
          logger.error?.("[VERITY engagement worker] queue poll failed:", error?.message || error);
          await sleep(Math.min(maxBackoffMs, pollIntervalMs * (2 ** failures)));
        }
      }
    } finally {
      resolveDone();
    }
  }

  loop().catch(error => logger.error?.("[VERITY engagement worker] stopped unexpectedly:", error?.message || error));
  return async function stopVerityEngagementWorker() {
    stopping = true;
    wakeSleep?.();
    await done;
  };
}
