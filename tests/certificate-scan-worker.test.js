import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import { createClamDScanner, processCertificateScanJob } from "../server/certificate-scan-worker.js";

const bytes = Buffer.from("%PDF-1.7\nVERITY test certificate\n");
const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");

function fakeClient({ storedBytes = bytes, storedSha = sha256, sizeBytes = bytes.length } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      assert.equal(table, "CertificateDocument");
      return {
        select() { return this; },
        eq(column, value) { assert.equal(column, "id"); assert.equal(value, "doc-1"); return this; },
        async single() { return { data: { id: "doc-1", storagePath: "org-1/cert-1/doc-1.pdf", sha256: storedSha, sizeBytes }, error: null }; }
      };
    },
    storage: {
      from(bucket) {
        assert.equal(bucket, "verity-certificates");
        return {
          async download(path) {
            assert.equal(path, "org-1/cert-1/doc-1.pdf");
            return { data: { arrayBuffer: async () => Buffer.from(storedBytes) }, error: null };
          }
        };
      }
    },
    async rpc(name, args) {
      calls.push({ name, args });
      return { data: { jobId: args.p_job_id, verdict: args.p_verdict }, error: null };
    }
  };
}

test("a verified ClamAV CLEAN result completes the queued document as CLEAN", async () => {
  const client = fakeClient();
  let scanned = false;
  const scanner = {
    async scan(input, context) {
      scanned = true;
      assert.deepEqual(input, bytes);
      assert.equal(context.jobId, "job-1");
      assert.equal(context.sha256, sha256);
      return { verdict: "CLEAN", provider: "ClamAV 1.5.5; signatures 28112", resultId: "sha256:result" };
    }
  };
  const result = await processCertificateScanJob({ client, job: { id: "job-1", documentId: "doc-1" }, scanner });
  assert.equal(scanned, true);
  assert.equal(result.verdict, "CLEAN");
  assert.equal(client.calls[0].name, "verity_complete_certificate_document_scan_job");
  assert.equal(client.calls[0].args.p_verdict, "CLEAN");
});

test("infected content is completed as INFECTED and never CLEAN", async () => {
  const client = fakeClient();
  const scanner = { async scan() { return { verdict: "INFECTED", provider: "ClamAV 1.5.5; signatures 28112", resultId: "sha256:infected" }; } };
  const result = await processCertificateScanJob({ client, job: { id: "job-1", documentId: "doc-1" }, scanner });
  assert.equal(result.verdict, "INFECTED");
  assert.equal(client.calls[0].args.p_verdict, "INFECTED");
});

test("a SHA-256 mismatch fails closed without invoking ClamAV", async () => {
  const client = fakeClient({ storedBytes: Buffer.from("tampered"), sizeBytes: Buffer.from("tampered").length });
  let scanned = false;
  const scanner = { async scan() { scanned = true; throw new Error("must not scan tampered bytes"); } };
  const result = await processCertificateScanJob({ client, job: { id: "job-1", documentId: "doc-1" }, scanner });
  assert.equal(scanned, false);
  assert.equal(result.verdict, "SCAN_FAILED");
  assert.match(result.error, /SHA-256/);
  assert.equal(client.calls[0].args.p_verdict, "SCAN_FAILED");
});

test("scanner errors and indeterminate verdicts fail closed", async () => {
  const client = fakeClient();
  const scanner = { async scan() { throw new Error("ClamAV unavailable"); } };
  const result = await processCertificateScanJob({ client, job: { id: "job-1", documentId: "doc-1" }, scanner });
  assert.equal(result.verdict, "SCAN_FAILED");
  assert.equal(client.calls[0].args.p_verdict, "SCAN_FAILED");
});

test("ClamD client sends VERSION and framed INSTREAM bytes before accepting CLEAN", async t => {
  const seen = [];
  const sockets = new Set();
  const server = net.createServer(socket => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    let data = Buffer.alloc(0);
    socket.on("data", chunk => {
      data = Buffer.concat([data, chunk]);
      if (data.equals(Buffer.from("zVERSION\0"))) {
        seen.push("VERSION");
        socket.end(Buffer.from("ClamAV 1.5.5/28112/Fri Dec 25 2026\0"));
        return;
      }
      const prefix = Buffer.from("zINSTREAM\0");
      if (data.length < prefix.length || !data.subarray(0, prefix.length).equals(prefix)) return;
      let offset = prefix.length;
      const body = [];
      while (offset + 4 <= data.length) {
        const size = data.readUInt32BE(offset);
        offset += 4;
        if (size === 0) {
          seen.push("INSTREAM");
          assert.deepEqual(Buffer.concat(body), bytes);
          socket.end(Buffer.from("stream: OK\0"));
          return;
        }
        if (offset + size > data.length) return;
        body.push(data.subarray(offset, offset + size));
        offset += size;
      }
    });
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => {
    // Destroy any TCP peers left by an assertion failure before awaiting close.
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  const scanner = createClamDScanner({ host: "127.0.0.1", port: server.address().port, timeoutMs: 2000 });
  const result = await scanner.scan(bytes, { jobId: "job-1", sha256 });
  assert.equal(result.verdict, "CLEAN");
  assert.match(result.provider, /ClamAV 1.5.5; signatures 28112/);
  assert.equal(seen.join(","), "VERSION,INSTREAM");
});
