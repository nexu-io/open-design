import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { TelemetryGate } from "@open-design/desktop-adapters";
import { createJournal } from "../dist/telemetry/journal.js";
import { startReports } from "../dist/telemetry/reporting.js";
import { verifyPull } from "../dist/telemetry/upload.js";

const seeds = ["输入文字_SEED", "account_SEED@example.invalid", "/Users/PATH_SEED/a.txt",
  "C:\\Users\\WINDOWS_SEED\\a.txt", "Bearer TOKEN_SEED", "draft_CONTENT_SEED"];
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicPem = publicKey.export({ type: "spki", format: "pem" });
function signed(installId: string, issued = Date.now(), expires = issued + 600_000) {
  const requestId = randomUUID();
  const scope = "desktop-health-v1";
  const data = JSON.stringify([scope, installId, requestId, issued, expires]);
  return { scope, installId, requestId, issued, expires, signature: sign(null, Buffer.from(data), privateKey).toString("base64url") };
}

function directory(t: TestContext) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "PATH_SEED-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

async function fixture(t: TestContext, platform = "win32", stable = false) {
  const root = directory(t);
  const file = join(root, stable ? "health-stable.json" : "health-beta.json");
  const read = () => JSON.parse(readFileSync(file, "utf8")).data.uploads;
  const requests = [], reports = [], notices = [];
  const state = { online: true, choice: "accept", allow: true, prompts: 0, failures: 0 };
  const server = createServer(async (req, res) => {
    let body = "";
    req.setEncoding("utf8");
    for await (const chunk of req) body += chunk;
    requests.push(JSON.stringify([req.url, req.headers, body]));
    const parsed = JSON.parse(body);
    if (req.url === "/v1/poll") {
      assert.deepEqual(Object.keys(parsed), ["schema", "installId"]);
      return res.end(JSON.stringify(signed(parsed.installId)));
    }
    assert.equal(req.url, "/v1/reports");
    reports.push(parsed);
    res.writeHead(state.failures-- > 0 ? 503 : 204).end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const target = { origin: "http://127.0.0.1:" + server.address().port, publicKey: publicPem };
  const host = { root, platform, version: stable ? "1.0.0" : "1.0.0-beta.5", product: "opendesign-unified",
    packaged: true, translated: false, arch: "x64", testBuild: false, online: () => state.online,
    uploads: {
      fetch, async notice(off) { notices.push(off); return state.allow; },
      async ask() { state.prompts++; return state.choice; },
    } };
  async function boot(status = "on") {
    const client = startReports(host, undefined, undefined, target);
    assert.ok(client);
    t.after(() => client.finish(true));
    await t.waitFor(() => assert.equal(client.status, status));
    return client;
  }
  return { root, file, read, state, host, target, boot, requests, reports, notices };
}

for (const platform of ["win32", "darwin"]) {
  it("captures all three reports and scans every request for seeds on " + platform, async t => {
    const f = await fixture(t, platform, platform === "darwin");
    f.state.online = false;
    const first = await f.boot();
    for (const seed of seeds) {
      first.record(seed);
      first.record("gpu.oom" + seed);
      first.record({ code: "loaded", detail: seed });
    }
    for (const code of ["shown", "loaded", "settings", "reload", "renderer.oom"]) first.record(code);
    const reference = await first.upload();
    assert.match(reference, /^[0-9A-HJKMNP-TV-Z]{8}$/);
    assert.ok(await first.finish(true));
    assert.deepEqual(f.requests, []);
    const saved = JSON.parse(readFileSync(f.file, "utf8"));
    assert.equal(saved.data.uploads.queue.length, 1);
    // Move only the persisted deadline. No test switches in the worker or network stack.
    saved.data.uploads.scheduledAt = Date.now() - 1;
    writeFileSync(f.file, JSON.stringify(saved));
    f.state.online = true;
    f.state.failures = 1;
    const resumed = await f.boot();
    await t.waitFor(() => assert.equal(f.read().history.filter(h => h.action === "received").length, 3), { timeout: 10000 });
    assert.deepEqual(f.notices, [false]);
    assert.equal(f.state.prompts, 1);
    assert.deepEqual(f.reports.map(r => r.mode), ["manual", "manual", "scheduled", "requested"]);
    const [manual, retry, scheduled, requested] = f.reports;
    assert.deepEqual(retry, manual);
    assert.equal(manual.incidentId, reference);
    assert.equal(manual.online, false);
    assert.ok(manual.steps.some(s => s.code === "renderer.oom"));
    assert.ok(requested.requestId);
    assert.equal(requested.installId, manual.installId);
    assert.deepEqual(f.read().queue, []);
    for (const wire of f.requests.concat(readFileSync(f.file, "utf8"))) {
      for (const seed of seeds) assert.ok(!wire.includes(seed));
      assert.doesNotMatch(wire, /SEED|cookie|authorization|Bearer|file:|\.dmp|grantId/i);
    }
    for (const body of [manual, scheduled, requested]) {
      assert.equal(body.platform, platform);
      assert.ok(body.steps.some(s => s.code === "renderer.oom"));
      assert.deepEqual(Object.keys(body).sort(), [
        "arch", "at", "channel", "incidentId", "installId", "mode", "online", "platform",
        "requestId", "schema", "steps", "uploadId", "version",
      ]);
      t.diagnostic("capture " + JSON.stringify(body));
    }
    assert.ok(await resumed.consent(false));
    assert.equal(f.read(), null);
    assert.equal(await resumed.upload(), undefined);
    await resumed.finish(true);
    await f.boot("off");
    assert.equal(f.notices.length, 1);
  });
}

for (const choice of ["decline", "ignore"]) {
  it("audits " + choice + " without a report or repeat prompt", async t => {
    const f = await fixture(t);
    f.state.choice = choice;
    const client = await f.boot();
    await t.waitFor(() => assert.ok(f.read().history.some(h => h.action === choice)));
    await client.finish(true);
    await f.boot();
    assert.equal(f.requests.length, 1);
    assert.equal(f.reports.length, 0);
  });
}

it("requires a trusted, current, one-hour, device-bound, closed request", () => {
  const id = randomUUID();
  const valid = signed(id, 1);
  assert.ok(verifyPull(valid, publicKey, id, 2));
  for (const request of [signed(randomUUID(), 1), signed(id, 3), signed(id, 1, 2), signed(id, 1, 3600002),
    { ...valid, expires: 600002 }, { ...valid, command: "anything" }, { ...valid, scope: "files" },
    { ...valid, requestId: randomUUID() }, null]) assert.equal(verifyPull(request, publicKey, id, 2), undefined);
});

it("blocks missing and remote targets, policy veto and an explicit prior opt-out", async t => {
  const f = await fixture(t);
  assert.equal(TelemetryGate.desktop(f.root, true, f.host.version, false, f.host.product, false, () => true, f.host.uploads), undefined);
  assert.equal(startReports(f.host), undefined);
  assert.equal(startReports({ ...f.host, disabled: true }, undefined, undefined, f.target), undefined);
  assert.equal(startReports(f.host, undefined, undefined, { ...f.target, origin: "https://invalid.example" }), undefined);
  assert.deepEqual(readdirSync(f.root), []);
  const old = createJournal({ root: f.root, channel: "beta", target: "a".repeat(64), version: "1.0.0-beta.4", arch: "x64", chip: "x64" });
  old("allow", 1);
  old("revoke", 2);
  await f.boot("off");
  assert.deepEqual(f.notices, [true]);
  assert.deepEqual(f.requests, []);
});

it("reserves offline schedules, bounds storage and rejects a polluted replay", t => {
  const root = directory(t);
  const instance = { root, channel: "test", target: "b".repeat(64), version: "1.0.0", arch: "x64",
    chip: "x64", diagnostics: { platform: "win32", sentry: false } };
  const run = createJournal(instance);
  run("allow", 1);
  for (let i = 0; i < 80; i++) run("reload", 2);
  const due = 6 * 3600000 + 1;
  run({ op: "offline" }, due);
  assert.equal(run("next", due).upload.online, false);
  for (let i = 0; i < 3; i++) run({ op: "manual", online: false }, due);
  assert.equal(run({ op: "manual", online: false }, due), "full");
  const path = join(root, "health-test.json");
  const saved = JSON.parse(readFileSync(path, "utf8"));
  const report = saved.data.uploads.queue[0].report;
  assert.equal(report.steps.length, 64);
  assert.ok(JSON.stringify(report).length <= 16384);
  report.path = seeds[2];
  writeFileSync(path, JSON.stringify(saved));
  assert.throws(() => createJournal(instance)("open", due));
});

it("withdraws during a pending transport and drops the queue before restart", async t => {
  const f = await fixture(t);
  const started = Promise.withResolvers();
  f.host.uploads.fetch = async (url, init) => {
    if (url.endsWith("/poll")) return new Response(null, { status: 204 });
    started.resolve(init.signal);
    return new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(Error("closed"))));
  };
  const reports = await f.boot();
  assert.ok(await reports.upload());
  const signal = await started.promise;
  const stopped = reports.consent(false);
  assert.ok(signal.aborted);
  assert.ok(await stopped);
  assert.equal(f.read(), null);
});

it("honors persisted throttling, retry identity and expiration across restarts", t => {
  const root = directory(t);
  const host = { root, version: "1.0.0", channel: "stable", target: "c".repeat(64), arch: "arm64",
    chip: "arm64", diagnostics: { platform: "darwin", sentry: false } };
  const run = createJournal(host);
  run("allow", 1);
  run({ op: "manual", online: true }, 2);
  const { upload } = run("next", 2);
  run({ op: "ack", id: upload.uploadId, status: 429, retryAfterMs: 120_000 }, 3);
  run("exit", 4);
  const restart = createJournal(host);
  restart("open", 5);
  assert.deepEqual(restart("next", 5), { wait: 119998 });
  assert.deepEqual(restart("next", 120003).upload, upload);
  for (let i = 0; i < 10; i++) {
    const now = 120004 + i;
    const previous = JSON.parse(readFileSync(join(root, "health-stable.json"), "utf8")).data.uploads.queue[0];
    restart({ op: "ack", id: previous.report.uploadId, status: 204, retryAfterMs: 0 }, now);
    restart({ op: "manual", online: true }, now);
    const result = restart("next", now);
    if (i === 9) assert.ok(result.wait > 0);
    else assert.ok(result.upload);
  }
  restart({ op: "offline" }, 2 * 86400000);
  const saved = JSON.parse(readFileSync(join(root, "health-stable.json"), "utf8")).data.uploads;
  assert.deepEqual(saved.queue, []);
  assert.deepEqual(saved.steps, []);
});

it("shows the new notice to a legacy grantee before any traffic and never replays old faults", async t => {
  const f = await fixture(t);
  const old = createJournal({ root: f.root, channel: "beta", target: "d".repeat(64), version: "1.0.0-beta.4", arch: "x64", chip: "x64" });
  old("allow", 1);
  old("gpu.oom", 2);
  f.state.allow = false;
  await f.boot("off");
  assert.deepEqual(f.notices, [false]);
  assert.equal(f.read(), null);
  assert.deepEqual(f.requests, []);
});
