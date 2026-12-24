import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { text } from "node:stream/consumers";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { executeStorageEffects } from "@open-design/desktop-adapters";
import { bootstrapDesktopShell } from "../dist/main.js";

it("recovers A's late 409 by looking up r2 after B drains without rebinding", async t => {
  const root = mkdtempSync(join(tmpdir(), "bind-recovery-"));
  const artifact = join(root, "job");
  writeFileSync(artifact, "local edit");
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const requests: string[] = [];
  const submissions: string[] = [];
  let remote = "newer server edit";
  const server = createServer(async (req, res) => {
    const revision = req.headers["if-match"];
    requests.push(`${req.method} ${req.url} ${revision}`);
    if (req.method === "POST") {
      const content = await text(req);
      submissions.push(content);
      if (revision === "8") remote = content;
      received.resolve();
      await release.promise;
    }
    res.writeHead(req.url === "/A/r2" && revision === "7" ? 409 : 400).end();
  });
  t.after(() => {
    release.resolve();
    server.close();
    server.closeAllConnections();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = "http://127.0.0.1:" + address.port;
  async function request({ accountId, outboxId, bindRequestId, expectedRevision }, method = "GET") {
    const response = await fetch(`${origin}/${accountId}/${bindRequestId}`, {
      ...(method === "POST" ? { body: readFileSync(join(root, outboxId)) } : {}),
      method, headers: { "If-Match": expectedRevision },
    });
    return response.status;
  }
  const runtime = bootstrapDesktopShell(root, query => request(query));
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const { shellStore: store, getState } = runtime;
  const send = input => runtime.dispatch({ ...input, monotonicNowMs: Math.round(performance.now()) });
  async function activate(accountId: string) {
    let effects = send({ type: "ACCOUNT_SWITCH", targetAccountId: accountId });
    if (getState().session.phase === "Draining") {
      await executeStorageEffects(effects, store);
      effects = send({ type: "SESSION_DRAIN_COMPLETE" });
    }
    const load = effects.find(e => e.type === "HYDRATE_ACCOUNT");
    assert.ok(load);
    assert.deepEqual(await runtime.runAccountEffect(load), []);
    assert.equal(getState().session.activeAccountId, accountId);
    assert.equal(getState().session.phase, "Active");
  }
  async function advance(accountId, outboxId, event) {
    const [persist] = send({ type: "OUTBOX_EVENT", outboxId, event: { ...event, accountId } });
    assert.equal(persist.type, "PERSIST_OUTBOX");
    await runtime.runAccountEffect(persist);
  }

  await activate("A");
  await advance("A", "job", { kind: "START", bindRequestId: "r2", expectedRevision: "7" });
  await advance("A", "job", { kind: "VERIFIED_ON_DISK" });
  for (const kind of ["UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"]) {
    await advance("A", "job", { kind, uploadId: "upload" });
  }
  const binding = getState().outbox.entries.job;
  assert.equal(binding.phase, "BINDING");
  assert.deepEqual(store.getOutbox("job"), binding);
  const pending = request(binding, "POST");
  await received.promise;
  await activate("B");
  await advance("B", "other", { kind: "START", bindRequestId: "r2", expectedRevision: "1" });
  const before = getState().outbox;
  const snapshot = structuredClone(before);
  const diskB = store.loadOutbox("B");
  release.resolve();
  assert.equal(await pending, 409);
  assert.deepEqual(send({ type: "OUTBOX_EVENT", outboxId: "job", event: {
    kind: "BIND_409_CONFLICT", accountId: "A", bindRequestId: "r2",
  } }), []);
  assert.equal(getState().outbox, before);
  assert.deepEqual(getState().outbox, snapshot);
  assert.deepEqual(Object.keys(before.entries), ["other"]);
  assert.deepEqual(store.loadOutbox("A"), [binding]);
  assert.deepEqual(store.loadOutbox("B"), diskB);
  assert.deepEqual(requests, ["POST /A/r2 7"]);

  await activate("A");
  const conflict = { ...binding, rowVersion: binding.rowVersion + 1, phase: "NEEDS_RESOLUTION", jobState: "NEEDS_RESOLUTION", localArtifactRetained: true };
  assert.equal(getState().outbox.entries.job.phase, "NEEDS_RESOLUTION");
  assert.deepEqual(getState().outbox.entries, { job: conflict });
  assert.deepEqual(store.loadOutbox("A"), [conflict]);
  assert.deepEqual(store.loadOutbox("B"), diskB);
  await activate("B");
  await activate("A");
  assert.deepEqual(getState().outbox.entries, { job: conflict });
  assert.deepEqual(requests, ["POST /A/r2 7", "GET /A/r2 7"]);
  assert.deepEqual(submissions, ["local edit"]);
  assert.equal(readFileSync(artifact, "utf8"), "local edit");
  assert.equal(remote, "newer server edit");
});

it("ignores a late lookup after A is reactivated and the newer lookup fails", async t => {
  const root = mkdtempSync(join(tmpdir(), "bind-revoked-"));
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<number>();
  let calls = 0;
  const runtime = bootstrapDesktopShell(root, async () => {
    if (++calls > 1) throw new Error("offline");
    started.resolve();
    return late.promise;
  });
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const row = {
    accountId: "A", outboxId: "job", rowVersion: 1, phase: "BINDING", jobState: "RUNNING", uploadId: "upload",
    bindRequestId: "r2", expectedRevision: "7", localArtifactRetained: true,
  } as const;
  runtime.shellStore.upsertOutbox(row, 0);
  const send = input => runtime.dispatch({ ...input, monotonicNowMs: Math.round(performance.now()) });
  const [first] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" });
  const pending = runtime.runAccountEffect(first);
  await started.promise;
  for (const targetAccountId of ["B", "A"]) {
    await executeStorageEffects(send({ type: "ACCOUNT_SWITCH", targetAccountId }), runtime.shellStore);
    const load = send({ type: "SESSION_DRAIN_COMPLETE" }).find(e => e.type === "HYDRATE_ACCOUNT");
    assert.ok(load);
    await runtime.runAccountEffect(load);
  }
  late.resolve(409);
  await pending;
  assert.equal(calls, 2);
  assert.equal(runtime.getState().session.activeAccountId, "A");
  assert.deepEqual(runtime.getState().outbox.entries, { job: row });
  assert.deepEqual(runtime.shellStore.loadOutbox("A"), [row]);
});

it("checks r2 once when a canceled quit replays A's completed hydration", async t => {
  const root = mkdtempSync(join(tmpdir(), "bind-quit-"));
  const queries = [];
  const runtime = bootstrapDesktopShell(root, async query => {
    queries.push(query);
    return 409;
  });
  t.after(() => {
    runtime.appScope.dispose();
    rmSync(root, { recursive: true, force: true });
  });
  const { shellStore: store, getState } = runtime;
  const send = input => runtime.dispatch({ ...input, monotonicNowMs: Math.round(performance.now()) });
  const [first] = send({ type: "ACCOUNT_SWITCH", targetAccountId: "A" });
  await runtime.runAccountEffect(first);
  const request = { accountId: "A", outboxId: "job", bindRequestId: "r2", expectedRevision: "7" };
  for (const kind of ["START", "VERIFIED_ON_DISK", "UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"]) {
    const [persist] = send({ type: "OUTBOX_EVENT", outboxId: "job", event: { ...request, kind, uploadId: "up" } });
    await runtime.runAccountEffect(persist);
  }
  const binding = store.getOutbox("job");
  assert.equal(binding.phase, "BINDING");
  async function switchTo(targetAccountId: string) {
    await executeStorageEffects(send({ type: "ACCOUNT_SWITCH", targetAccountId }), store);
    const load = send({ type: "SESSION_DRAIN_COMPLETE" }).find(e => e.type === "HYDRATE_ACCOUNT");
    assert.ok(load);
    return load;
  }
  await runtime.runAccountEffect(await switchTo("B"));
  assert.equal(getState().session.activeAccountId, "B");
  assert.deepEqual(send({ type: "OUTBOX_EVENT", outboxId: "job", event: {
    kind: "BIND_409_CONFLICT", accountId: "A", bindRequestId: "r2",
  } }), []);
  const load = await switchTo("A");
  send({ type: "QUIT_REQUESTED", reason: "user-quit", webContentsIds: [] });
  const { attempt } = getState().quit;
  await runtime.runAccountEffect(load);
  assert.equal(getState().quit.phase, "FlushDrafts");
  assert.equal(getState().deferredCompletion?.input.type, "SESSION_HYDRATED");
  assert.deepEqual(store.getOutbox("job"), binding);
  const failure = { type: "QUIT_FLUSH_FAILED", attempt };
  assert.deepEqual(send({ ...failure, attempt: attempt - 1 }), []);
  assert.equal(getState().quit.phase, "FlushDrafts");
  assert.deepEqual(queries, []);
  assert.deepEqual(send(failure), []);
  assert.equal(getState().quit.phase, "Idle");
  assert.equal(getState().session.activeAccountId, "A");
  assert.equal(getState().session.phase, "Active");
  assert.deepEqual(send(failure), []);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(queries, [request]);
  const conflict = { ...binding, phase: "NEEDS_RESOLUTION", jobState: "NEEDS_RESOLUTION", rowVersion: binding.rowVersion + 1 };
  assert.deepEqual(getState().outbox.entries.job, conflict);
  assert.deepEqual(store.getOutbox("job"), conflict);
  assert.deepEqual(store.loadOutbox("B"), []);
});
