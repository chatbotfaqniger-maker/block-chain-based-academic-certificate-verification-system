import crypto from "node:crypto";
import net from "node:net";

const BUCKET = "verity-certificates";
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;

function exchangeClamd({ host, port, payload, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    const chunks = [];
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      error ? reject(error) : resolve(value);
    };
    socket.setTimeout(timeoutMs, () => finish(new Error("ClamAV request timed out")));
    socket.on("error", error => finish(error));
    socket.on("data", chunk => {
      chunks.push(chunk);
      const response = Buffer.concat(chunks);
      if (response.includes(0)) finish(null, response.toString("utf8").replace(/\0.*$/s, "").trim());
    });
    socket.on("connect", () => socket.write(payload));
    socket.on("end", () => {
      if (!settled) finish(null, Buffer.concat(chunks).toString("utf8").trim());
    });
  });
}

export function createClamDScanner({
  host,
  port = 3310,
  timeoutMs = 60000,
  maxDocumentBytes = MAX_DOCUMENT_BYTES
} = {}) {
  if (!host) throw new Error("CLAMD_HOST is required");
  if (!Number.isInteger(Number(port)) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("CLAMD_PORT must be a valid TCP port");
  }

  return {
    async scan(bytes, { jobId, sha256 }) {
      if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > maxDocumentBytes) {
        throw new Error("Certificate document size is outside the scanner limit");
      }
      const version = await exchangeClamd({
        host, port: Number(port), timeoutMs,
        payload: Buffer.from("zVERSION\\0", "ascii")
      });
      if (!/^ClamAV\\s+\\d/i.test(version)) throw new Error("ClamAV returned an invalid VERSION response");

      const frames = [Buffer.from("zINSTREAM\\0", "ascii")];
      for (let offset = 0; offset < bytes.length; offset += 64 * 1024) {
        const part = bytes.subarray(offset, Math.min(offset + 64 * 1024, bytes.length));
        const length = Buffer.alloc(4);
        length.writeUInt32BE(part.length, 0);
        frames.push(length, part);
      }
      frames.push(Buffer.alloc(4));
      const response = await exchangeClamd({
        host, port: Number(port), timeoutMs,
        payload: Buffer.concat(frames)
      });

      let verdict;
      if (/^stream:\\s+OK$/i.test(response)) verdict = "CLEAN";
      else if (/^stream:\\s+.+\\s+FOUND$/i.test(response)) verdict = "INFECTED";
      else throw new Error("ClamAV returned an indeterminate scan response");

      const versionParts = version.split("/");
      const provider = versionParts.length >= 2
        ? `ClamAV ${versionParts[0]}; signatures ${versionParts[1]}`
        : version;
      const resultId = "sha256:" + crypto.createHash("sha256")
        .update([jobId, sha256, version, verdict].join(":"))
        .digest("hex");
      return { verdict, provider, resultId };
    }
  };
}

async function complete(client, jobId, provider, resultId, verdict, error = null) {
  const { data, error: rpcError } = await client.rpc("verity_complete_certificate_document_scan_job", {
    p_job_id: jobId,
    p_provider: provider,
    p_result_id: resultId,
    p_verdict: verdict,
    p_error: error
  });
  if (rpcError) throw rpcError;
  return data;
}

export async function processCertificateScanJob({ client, job, scanner }) {
  if (!client?.from || !client?.storage || !scanner?.scan || !job?.id || !job?.documentId) {
    throw new Error("A service-role Supabase client, claimed job and scanner are required");
  }

  let provider = "ClamAV";
  let resultId = "scan-failed:" + job.id;
  let verdict = "SCAN_FAILED";
  let failure = null;

  try {
    const { data: document, error: documentError } = await client
      .from("CertificateDocument")
      .select("id,storagePath,sha256,sizeBytes")
      .eq("id", job.documentId)
      .single();
    if (documentError) throw documentError;
    if (!document?.storagePath || !document.sha256) throw new Error("Certificate document metadata is incomplete");

    const { data: file, error: downloadError } = await client.storage
      .from(BUCKET)
      .download(document.storagePath);
    if (downloadError) throw downloadError;
    if (!file) throw new Error("Private certificate object was not returned");

    const bytes = Buffer.from(await file.arrayBuffer());
    if (!bytes.length || bytes.length !== Number(document.sizeBytes)) {
      throw new Error("Stored certificate size does not match registered metadata");
    }
    const actualSha256 = crypto.createHash("sha256").update(bytes).digest("hex");
    if (actualSha256 !== String(document.sha256).toLowerCase()) {
      throw new Error("Stored certificate SHA-256 does not match registered metadata");
    }

    const result = await scanner.scan(bytes, { jobId: job.id, sha256: actualSha256 });
    if (!["CLEAN", "INFECTED"].includes(result?.verdict) || !result?.provider || !result?.resultId) {
      throw new Error("Scanner result is incomplete or unsupported");
    }
    ({ verdict, provider, resultId } = result);
  } catch (error) {
    failure = String(error?.message || error).slice(0, 1000);
  }

  const completed = await complete(client, job.id, provider, resultId, verdict, failure);
  return { jobId: job.id, documentId: job.documentId, verdict, completed, error: failure };
}

export function startCertificateScanWorker({
  client,
  scanner,
  workerId = crypto.randomUUID(),
  logger = console,
  pollIntervalMs = 5000,
  requeueIntervalMs = 60000
} = {}) {
  if (!client?.rpc || !scanner?.scan) throw new Error("A service-role Supabase client and ClamAV scanner are required");
  let stopping = false;
  let timer = null;
  let wake = null;
  let nextRequeueAt = 0;

  const sleep = ms => new Promise(resolve => {
    timer = setTimeout(() => { timer = null; wake = null; resolve(); }, ms);
    wake = () => { if (timer) clearTimeout(timer); timer = null; wake = null; resolve(); };
  });

  const done = (async () => {
    let backoff = 1000;
    while (!stopping) {
      try {
        if (Date.now() >= nextRequeueAt) {
          const { error } = await client.rpc("verity_requeue_stale_certificate_document_scan_jobs", {
            p_lock_timeout_minutes: 15,
            p_max_jobs: 100
          });
          if (error) throw error;
          nextRequeueAt = Date.now() + requeueIntervalMs;
        }
        const { data: jobs, error } = await client.rpc("verity_claim_certificate_document_scan_jobs", {
          p_worker_id: workerId,
          p_limit: 1
        });
        if (error) throw error;
        const job = Array.isArray(jobs) ? jobs[0] : null;
        if (!job) {
          backoff = 1000;
          await sleep(pollIntervalMs);
          continue;
        }
        const result = await processCertificateScanJob({ client, job, scanner });
        logger.info?.("[VERITY scanner] job completed", {
          jobId: result.jobId,
          verdict: result.verdict,
          failed: Boolean(result.error)
        });
        backoff = 1000;
      } catch (error) {
        logger.error?.("[VERITY scanner] worker loop failed", error?.message || String(error));
        await sleep(backoff);
        backoff = Math.min(30000, backoff * 2);
      }
    }
  })();

  const stop = async () => { stopping = true; wake?.(); await done; };
  stop.done = done;
  return stop;
}
