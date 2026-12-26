import assert from "node:assert/strict";
import { mkdtempDisposableSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { ingestHost, projectId } from "../dist/telemetry/destination.js";

it("delivers one repeated fault and at most 15 errors and 40 results through the HTTPS pump across restarts", async t => {
  using dir = mkdtempDisposableSync(join(tmpdir(), "delivery-"));
  const root = realpathSync.native(dir.path);
  const moduleUrl = source => "data:text/javascript," + encodeURIComponent(source);
  const receiver = moduleUrl(`
    import { EventEmitter } from "node:events";
    export const requests = [];
    export function request(options, reply) {
      const capture = { method: options.method, path: options.path };
      requests.push(capture);
      const req = new EventEmitter();
      req.end = body => {
        capture.body = body;
        reply({ statusCode: 200, headers: {}, destroy() {} });
        req.emit("close");
      };
      return req;
    }
  `);
  // Run the real worker on one UTC day. Advance its clock between commands
  // so the ten-per-minute throttle need not make this test wait minutes.
  const threads = moduleUrl(`
    import { Worker as Thread } from "worker_threads";
    let now = 0;
    export let pending = 0;
    export class Worker extends Thread {
      constructor(url, options) {
        const clock = "let now = " + now + "; Date.now = () => now += 6100;";
        super(url, { ...options, execArgv: ["--import", "data:text/javascript," + encodeURIComponent(clock)] });
        this.on("message", () => pending--);
      }
      postMessage(command) {
        pending++;
        now += 6100;
        super.postMessage(command);
      }
    }
  `);
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === "node:https") return { url: receiver, shortCircuit: true };
      if (name === "node:worker_threads") return { url: threads, shortCircuit: true };
      return next(name, context);
    },
  });
  const { startReports } = await import("../dist/telemetry/reporting.js").finally(() => hooks.deregister());
  const { requests } = await import(receiver);
  const workers = await import(threads);
  const product = "opendesign-unified";
  const destination = { product, channel: "beta", purpose: "stability-v2",
    host: ingestHost, project: projectId, publicKey: "0".repeat(32) };
  async function start(version, status = "on") {
    const reports = startReports({ root, product, version, arch: "arm64", packaged: true, platform: "darwin",
      translated: false, testBuild: false, online: () => true }, destination);
    await t.waitFor(() => assert.notEqual(reports.status, "loading"), { timeout: 10000, interval: 5 });
    assert.equal(reports.status, status);
    return reports;
  }
  async function idle() {
    await t.waitFor(() => assert.equal(workers.pending, 0), { timeout: 10000, interval: 5 });
  }
  async function drain(reports) {
    await idle();
    assert.equal(reports.status, "on");
    assert.deepEqual(JSON.parse(readFileSync(join(root, "health-beta.json"), "utf8")).data.queue, []);
    assert.ok(await reports.finish(true));
  }
  function check(count, errors, results) {
    assert.equal(requests.length, count);
    const fingerprints = [];
    let items = 0;
    for (const request of requests) {
      assert.equal(request.method, "POST");
      assert.equal(request.path, "/api/" + projectId + "/envelope/");
      assert.ok(!request.body.includes(root));
      assert.doesNotMatch(request.body, /private-account|draft[.]pdf|https?:|[?]token=|publicKey|grant|target/);
      const lines = request.body.trim().split("\n").map(line => JSON.parse(line));
      for (let i = 1; i < lines.length; i += 2) {
        const body = lines[i + 1];
        if (lines[i].type === "event") fingerprints.push(body.fingerprint.join(":"));
        else if (lines[i].type === "log") items += body.items.length;
        else { assert.equal(lines[i].type, "session"); items++; }
      }
    }
    assert.equal(fingerprints.length, errors);
    assert.equal(new Set(fingerprints).size, errors);
    assert.equal(items, results);
  }
  const codes = ["renderer.oom", "renderer.launch", "gpu.oom", "gpu.launch", "utility.oom",
    "utility.launch", "studio.load", "renderer.crashed", "utility.crashed", "main.crashed"];
  for (let pass = 0; pass < 2; pass++) {
    const repeated = await start("1.0.0-beta.2", pass ? "on" : "off");
    if (!pass) assert.ok(await repeated.consent(true));
    repeated.record("https://example.invalid/private-account/draft.pdf?token=sample");
    // Stay below the pending-command cutoff so all 1,000 reach the journal.
    for (let i = 0; i < 1000; i++) {
      if (i % 16 === 0) await idle();
      repeated.record("gpu.crashed");
    }
    await drain(repeated);
    if (!pass) check(1, 1, 0);
    for (let version = 1; version <= 20; version++) {
      const reports = await start("1.1.0-beta." + version);
      for (const fact of ["shown", "loaded", ...codes]) reports.record(fact);
      await drain(reports);
    }
    check(45, 15, 40);
  }
});
