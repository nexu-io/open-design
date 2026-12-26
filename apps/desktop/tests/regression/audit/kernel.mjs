import assert from "node:assert/strict";
import { dispatchKernel, createInitialKernelState } from "@open-design/desktop-core";
import { HardenedSqliteStore, executeStorageEffects } from "@open-design/desktop-adapters";
import { join } from "node:path";

export async function kernel(key, root) {
  let state = createInitialKernelState({ shellVersion: "1.0.0-beta.4", currentArch: "x64" });
  let clock = 0;
  function send(type, fields = {}) {
    const [next, effects] = dispatchKernel(state, { type, monotonicNowMs: ++clock, ...fields });
    state = next;
    return effects;
  }
  const login = targetAccountId => send("ACCOUNT_SWITCH", { targetAccountId });
  const hydrate = (hydrationId, outbox = []) => send("SESSION_HYDRATED", { accountId: "a", hydrationId, outbox });
  const quit = ids => send("QUIT_REQUESTED", { reason: "auto-update", webContentsIds: ids });
  const task = (kind, extra) => send("OUTBOX_EVENT", {
    outboxId: "work", event: { kind, accountId: "a", ...extra },
  });
  login("a");
  const first = state.session.hydrationId;
  if (key === "flush") {
    quit([]);
    hydrate(first);
    assert.equal(state.session.phase, "Hydrating");
    send("QUIT_FLUSH_FAILED", { attempt: state.quit.attempt });
    assert.equal(state.session.activeAccountId, "a");
    assert.equal(state.quit.pendingUpdateInstall, false);
    assert.equal(state.quit.phase, "Idle");
    assert.equal(state.deferredCompletion, null);
    assert.deepEqual(hydrate(first), []);
    return;
  }
  if (key === "late-login") {
    login("b"); login("a");
    hydrate(first);
    assert.equal(state.session.activeAccountId, null);
    hydrate(state.session.hydrationId);
    assert.equal(state.session.activeAccountId, "a");
    return;
  }
  hydrate(first);
  if (key === "deadline" || key === "late-ack") {
    quit([42]);
    const attempt = state.quit.attempt;
    if (key === "late-ack") {
      send("WEBCONTENTS_UNLOAD_ACK", { attempt, vetoed: true, webContentsId: 42 });
      quit([42]);
      assert.notEqual(state.quit.attempt, attempt);
    } else clock = state.quit.consentDeadlineMs - 1;
    assert.deepEqual(send("WEBCONTENTS_UNLOAD_ACK", { attempt, webContentsId: 42, vetoed: false }), []);
    assert.deepEqual(state.quit.pendingWebContentsIds, [42]);
    return;
  }
  if (key === "reenter") {
    quit([]);
    const stage = stage => send("QUIT_STAGE_COMPLETE", { stage, attempt: state.quit.attempt });
    stage("flush-drafts"); stage("drain-io");
    assert.deepEqual(send("QUIT_REQUESTED", { reason: "user-quit", webContentsIds: [5] }), []);
    const done = stage("stop-processes");
    assert.equal(done.length, 1);
    assert.equal(done[0].type, "QUIT_AND_INSTALL");
    assert.equal(done[0].installUpdate, true);
    assert.deepEqual(stage("stop-processes"), []);
    return;
  }
  const start = () => task("START", { bindRequestId: "first", expectedRevision: "one" });
  const initial = start();
  if (key === "offline") {
    send("NETWORK_STATUS", { online: false });
    assert.equal(state.session.phase, "OfflineReadOnly");
    send("NETWORK_STATUS", { online: true });
    assert.equal(state.session.activeAccountId, "a");
    assert.equal(state.outbox.entries.work.phase, "EXECUTING");
    return;
  }
  assert.ok(["bind", "replay"].includes(key));
  const all = [...initial, ...task("VERIFIED_ON_DISK")];
  for (const event of ["UPLOAD_INIT", "UPLOAD_COMMIT_STARTED", "UPLOAD_COMMIT_202", "FINALIZED"]) {
    all.push(...task(event, { uploadId: "local" }));
  }
  assert.equal(state.outbox.entries.work.phase, "BINDING");
  if (key === "bind") {
    task("BIND_409_CONFLICT", { bindRequestId: "first" });
    assert.equal(state.outbox.entries.work.phase, "NEEDS_RESOLUTION");
    task("USER_REBIND", { nextBindRequestId: "second", nextRevision: "two" });
    assert.deepEqual(task("BIND_OK", { bindRequestId: "first" }), []);
    const row = state.outbox.entries.work;
    assert.equal(row.phase, "BINDING");
    assert.equal(row.bindRequestId, "second");
    assert.equal(row.localArtifactRetained, true);
    return;
  }
  all.push(...task("BIND_OK", { bindRequestId: "first" }));
  const file = join(root, "jobs.sqlite");
  const store = HardenedSqliteStore.open(file);
  try { await executeStorageEffects(all, store); } finally { store.close(); }
  const reopened = HardenedSqliteStore.open(file);
  try {
    login(null); send("SESSION_DRAIN_COMPLETE"); login("a");
    hydrate(state.session.hydrationId, reopened.loadOutbox("a"));
    assert.deepEqual(start(), []);
    await assert.rejects(executeStorageEffects(initial, reopened), /Stale/);
    assert.deepEqual(reopened.loadOutbox("a").map(r => r.phase), ["SUCCEEDED"]);
  } finally { reopened.close(); }
}
