import assert from "node:assert/strict";
import { it } from "node:test";
import { JobReports } from "../dist/job-reports.js";
import { windowProgress } from "../dist/job-feedback.js";

const apps = "https://apps.open-design.ai/create/text-to-image",
  site = "https://open-design.ai/studio/create/text-to-image";
const marker = ["X-OD-Desktop-Privilege", "studio-v1"],
  html = ["Content-Type", "text/html; charset=utf-8"];
const running = { jobId: "opengame/image/1", seq: 1, state: "RUNNING", progress: 0.5 };
const done = { ...running, seq: 2, state: "SUCCEEDED", progress: 1 };
const ok = { ok: true, data: null };
function app(t) {
  const f = {
    now: 0,
    enabled: true,
    verified: true,
    notes: [],
    proof: [],
    forgotten: [],
    zh: false,
    policy: {
      source: "verified-envelopes",
      effectivePolicyDigest: "d",
      reportDocuments: [apps, site],
      privilegedDocuments: [],
    },
  };
  const reports = new JobReports({
    now: () => f.now,
    policy: () => f.policy,
    enabled: () => f.enabled,
    resumed: () => f.checking,
    polling: () => f.polling,
    chinese: () => f.zh,
    forget(_identity, id) { f.forgotten.push(id); },
    confirmed(identity, report) {
      f.proof.push([identity, report]);
      return f.verified;
    },
  });
  t.after(() => reports.revoke());
  function open(url = apps) {
    const view = {
      sender: {},
      mainFrame: {},
      phase: "Active",
      accountId: "a",
      workspaceId: "w",
      hydrationId: 1,
      partition: "studio",
      studio: true,
      safeMode: false,
      quitting: false,
      isolated: true,
      url,
    };
    const response = {
      sender: view.sender,
      frame: view.mainFrame,
      requestId: "r",
      partition: "studio",
      url,
      status: 200,
      mainDocument: true,
      fromCache: false,
      serviceWorkerControlled: false,
      trustedNetwork: true,
      headers: [marker, html],
    };
    const w = { view, response, focused: false, focusCount: 0, samples: [] };
    const reg = reports.register({
      view: () => view,
      focused: () => w.focused,
      verifyIdentity: async () => w.verified === undefined ? true : w.verified,
      focusOriginal: jobId => { w.focusCount++; w.selected = jobId; },
      rechecking: () => w.moving,
      progress: (values) => (w.samples = values),
      onInvalidate(fn) {
        w.clear = fn;
        return () => {};
      },
      notify(title, click) {
        const note = { title, click, closed: false };
        f.notes.push(note);
        return () => (note.closed = true);
      },
    });
    const load = () => {
      w.port = reg.begin("r")(response);
    };
    load();
    return Object.assign(w, {
      load,
      reg,
      send: (input = running) => w.port.invoke(view.sender, view.mainFrame, w.port.generation, input),
    });
  }
  return Object.assign(f, { open, reports });
}
async function denied(result, code = "FORBIDDEN", subcode = undefined) {
  const r = await result;
  assert.equal(r.ok, false);
  assert.equal(r.error.code, code);
  assert.equal(r.error.subcode, subcode);
}
it("requires exact signed top-level HTML evidence for the same navigation, frame, window and partition", async (t) => {
  const f = app(t),
    w = f.open();
  for (const patch of [
    { requestId: "old" },
    { sender: {} },
    { frame: {} },
    { partition: "other" },
    { url: site },
    { status: 302 },
    { mainDocument: false },
    { fromCache: true },
    { serviceWorkerControlled: true },
    { trustedNetwork: false },
    { headers: [html] },
    { headers: [marker] },
    { headers: [marker, ["Content-Type", "text/plain"]] },
    { headers: [html, ["X-OD-Privilege", "studio-v1"]] },
    { headers: [marker, html, [marker[0].toLowerCase(), marker[1]]] },
    { headers: [html, [marker[0], "studio-v1, studio-v1"]] },
  ]) {
    assert.equal(w.reg.begin("r")({ ...w.response, ...patch }), null);
  }
  for (const url of [
    apps + "/preview",
    apps + "?share",
    apps + "#preview",
    apps + "/../media",
    "https://apps.open-design.ai/auth",
    "https://open-design.ai/",
    "https://evil.invalid/media",
  ]) {
    assert.equal(f.open(url).port, null);
  }
  assert.deepEqual(await f.open(site).send(), ok);
  f.policy.source = "built-in";
  assert.equal(f.open().port, null);
});
it("uniformly denies non-Active, stale or unsafe views before touching input", async (t) => {
  const f = app(t);
  for (const patch of [
    ...["OfflineReadOnly", "SignedOut", "Draining", "Switching", "Hydrating"].map((phase) => ({ phase })),
    { accountId: "b" },
    { workspaceId: "x" },
    { hydrationId: 2 },
    { studio: false },
    { isolated: false },
    { quitting: true },
    { safeMode: true },
    { partition: "other" },
    { mainFrame: {} },
    { sender: {} },
    { url: site },
  ]) {
    const w = f.open();
    Object.assign(w.view, patch);
    let reads = 0;
    await denied(
      w.send({
        get jobId() {
          reads++;
          return "x";
        },
      }),
    );
    assert.equal(reads, 0);
    Object.assign(w.view, { phase: "Active" });
    await denied(w.send());
  }
  const w = f.open();
  await denied(w.port.invoke({}, w.view.mainFrame, w.port.generation, running));
  await denied(w.port.invoke(w.view.sender, {}, w.port.generation, running));
  f.policy.effectivePolicyDigest = "other";
  await denied(w.send());
});
it("revokes on navigation or switch start, including late commits, same URL reload and stale clicks", async (t) => {
  const f = app(t),
    w = f.open();
  await w.send();
  await w.send(done);
  const old = w.port;
  const commit = w.reg.begin("r");
  await denied(w.send());
  assert.ok(f.notes[0].closed);
  w.clear();
  assert.equal(commit(w.response), null);
  w.load();
  await denied(w.port.invoke(w.view.sender, w.view.mainFrame, old.generation, running));
  await denied(old.invoke(w.view.sender, w.view.mainFrame, old.generation, running));
  f.notes[0].click();
  assert.equal(w.focusCount, 0);
  await w.send();
  f.reports.revoke();
  assert.deepEqual(w.samples, []);
  await denied(w.send());
});
it("rejects extra fields, graphs and invalid scalars and rates before inspecting the 61st input", async (t) => {
  const f = app(t),
    w = f.open(),
    cycle = {};
  cycle.self = cycle;
  for (const patch of [
    { title: "x" },
    { url: "x" },
    { body: "x" },
    { workspaceId: "x" },
    { jobId: "" },
    { jobId: "opengame/audio/1" },
    { jobId: "a\x7f" },
    { jobId: "x".repeat(257) },
    { jobId: cycle },
    { state: "NEEDS_RESOLUTION" },
    { state: "SUCCEEDED" },
    { seq: -1 },
    { seq: 2 ** 53 },
    { seq: 0.5 },
    { progress: NaN },
    { progress: Infinity },
    { progress: -1 },
    { progress: 1.1 },
  ]) {
    await denied(w.send({ ...running, ...patch }), "INVALID_INPUT");
  }
  w.load();
  assert.deepEqual(await w.send(), ok);
  for (let i = 1; i < 60; i++) await denied(w.send());
  let reads = 0;
  await denied(
    w.send({
      get jobId() {
        reads++;
        return "x";
      },
    }),
    "QUOTA_EXCEEDED",
  );
  assert.equal(reads, 0);
  f.now = 1000;
  assert.deepEqual(await w.send({ ...running, seq: 2 }), ok);
});
it("limits each task across windows, reserves a terminal and deduplicates by host workspace", async (t) => {
  const f = app(t),
    a = f.open(),
    b = f.open();
  await a.send();
  await b.send({ ...running, seq: 2 });
  await denied(a.send({ ...running, seq: 3 }), "QUOTA_EXCEEDED");
  assert.deepEqual(await a.send({ ...done, seq: 4 }), ok);
  await b.send({ ...done, seq: 5, state: "FAILED" });
  assert.deepEqual(b.samples, []);
  assert.equal(f.notes.length, 1);
  b.view.workspaceId = "other";
  b.load();
  await b.send();
  await b.send(done);
  assert.equal(f.proof[1][0].workspaceId, "other");
  f.notes[0].click();
  f.notes[0].click();
  await Promise.resolve();
  assert.deepEqual([a.focusCount, b.focusCount], [1, 0]);
});
it("bounds live and retained tasks while allowing existing jobs to finish", async (t) => {
  const f = app(t),
    w = f.open();
  for (let i = 0; i < 16; i++) assert.deepEqual(await w.send({ ...running, jobId: "opengame/video/" + i }), ok);
  await denied(w.send(), "QUOTA_EXCEEDED", "jobs.capacity");
  await w.send({ ...done, jobId: "opengame/video/0" });
  assert.deepEqual(await w.send(), ok);
  w.load();
  for (let i = 0; i < 512; i++) {
    f.now += 100;
    assert.deepEqual(await w.send({ ...done, jobId: "opengame/video/" + i }), ok);
  }
  await denied(w.send(), "QUOTA_EXCEEDED", "jobs.capacity");
  await denied(w.send({ ...done, jobId: "opengame/video/0" }));
});
it("expires at 90 seconds without renewing duplicates and resumes only on higher sequences", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const f = app(t),
    w = f.open();
  await w.send();
  f.now = 89999;
  t.mock.timers.tick(89999);
  await w.send();
  assert.deepEqual(w.samples, [0.5]);
  f.now++;
  t.mock.timers.tick(1);
  assert.deepEqual(w.samples, []);
  await w.send();
  assert.deepEqual(w.samples, []);
  await w.send({ jobId: running.jobId, seq: 2, state: "QUEUED" });
  assert.deepEqual(w.samples, [undefined]);
  await w.send({ ...running, seq: 3, state: "INTERRUPTED_RETRYABLE" });
  assert.deepEqual(w.samples, []);
  f.now += 1000;
  await w.send({ ...running, seq: 4 });
  assert.deepEqual(w.samples, [0.5]);
});
it("locks terminal states before focus, opt-out and proof checks, and clears pending clicks", async (t) => {
  const f = app(t),
    w = f.open();
  await w.send(done);
  await w.send({ ...running, seq: 3 });
  assert.deepEqual(w.samples, []);
  for (const mode of ["focused", "disabled", "unverified", "cancelled"]) {
    w.load();
    w.focused = mode === "focused";
    f.enabled = mode !== "disabled";
    f.verified = mode !== "unverified";
    await w.send();
    await w.send({ ...done, state: mode === "cancelled" ? "CANCELLED" : "SUCCEEDED" });
    w.focused = false;
    f.enabled = f.verified = true;
    await w.send({ ...done, seq: 3 });
  }
  assert.equal(f.notes.length, 0);
  w.load();
  await w.send();
  await w.send(done);
  f.policy = null;
  f.notes[0].click();
  assert.equal(w.focusCount, 0);
});
it("coalesces for five seconds and shares three notifications per minute across outcomes, reloads and windows", async (t) => {
  const f = app(t),
    w = f.open();
  let id = 0;
  async function finish(win, state = "SUCCEEDED") {
    const jobId = "opengame/image/" + ++id;
    win.load();
    await win.send({ ...running, jobId });
    await win.send({ ...done, state, jobId });
  }
  await finish(w);
  f.now = 4999;
  await finish(w);
  assert.equal(f.notes.length, 1);
  f.now = 5000;
  await finish(w);
  f.zh = true;
  await finish(f.open(), "FAILED");
  await finish(f.open());
  assert.deepEqual(
    f.notes.map((n) => n.title),
    ["Task complete", "Task complete", "任务失败"],
  );
  f.now = 60000;
  await finish(f.open());
  assert.equal(f.notes.length, 4);
});
it("keeps downloads first, restores mean or indeterminate progress", () => {
  const values = [],
    bar = windowProgress((n) => values.push(n));
  bar.jobs([0, 0.5]);
  bar.downloads(0.75);
  bar.jobs([undefined, 1]);
  bar.downloads(-1);
  bar.jobs([]);
  assert.deepEqual(values, [0.25, 0.75, 0.75, 2, -1]);

});

it("observes native navigation start, crashes, switch start and close and removes listeners", async () => {
  const { EventEmitter } = await import("node:events");
  const { reportWindow } = await import("../dist/job-window.js");
  const session = {},
    sender = Object.assign(new EventEmitter(), {
      isDestroyed: () => false,
      session,
      mainFrame: {},
      getURL: () => site,
    });
  const actions = [],
    note = Object.assign(new EventEmitter(), {
      show: () => actions.push("note"),
      close: () => actions.push("close"),
    });
  const win = Object.assign(new EventEmitter(), {
    webContents: sender,
    isDestroyed: () => false,
    isMinimized: () => true,
    restore: () => actions.push("restore"),
    show: () => actions.push("show"),
    focus: () => actions.push("focus"),
  });
  let switchStart,
    clears = 0;
  const binding = reportWindow(
    win,
    {
      session,
      partition: "p",
      workspace: () => "host",
      probing: url => url === "od-close://local/active",
      isolated: () => true,
      state: () => ({
        session: { phase: "Active", activeAccountId: "a", hydrationId: 1 },
        boot: { safeModeActive: false },
        quit: { phase: "Idle" },
      }),
      onSwitchStart(fn) {
        switchStart = fn;
        return () => (switchStart = undefined);
      },
      notification: () => note,
      reveal() {},
      async verifyIdentity() { return true; },
    },
    windowProgress(() => {}),
  );
  assert.equal(binding.view().workspaceId, "host");
  sender.session = {};
  assert.equal(binding.view(), null);
  const off = binding.onInvalidate(() => clears++);
  sender.emit("did-start-navigation", { isMainFrame: false });
  sender.emit("did-start-navigation", { isMainFrame: true, url: "od-close://local/active" });
  assert.equal(clears, 0);
  for (const isSameDocument of [false, true])
    sender.emit("did-start-navigation", { isMainFrame: true, isSameDocument, url: "od-close://local/other" });
  sender.emit("render-process-gone");
  switchStart();
  win.emit("closed");
  off();
  assert.equal(clears, 4); // The desktop controller handles same-document moves.
  assert.equal(switchStart, undefined);
  assert.deepEqual(sender.eventNames(), []);
  const close = binding.notify("Task complete", binding.focusOriginal);
  note.emit("click");
  close();
  note.emit("click");
  assert.deepEqual(actions, ["note", "restore", "show", "focus", "close"]);
  for (const event of ["failed", "close"]) {
    const dismiss = binding.notify("Task complete", assert.fail);
    note.emit(event, {});
    note.emit("click");
    dismiss();
  }
});

it("requires Active and both host identifiers inside the authorization chokepoint itself", async () => {
  const { authorizeCapabilityCall, consumeAuthorizedCall, ViewRateLimiter } = await import("@open-design/desktop-core");
  const { defineCapability, JobReportSchema } = await import("@open-design/bridge-contract");
  const { z } = await import("zod");
  const cap = defineCapability({
    name: "jobs.v1.report", allowedRoles: ["studio-main"], rateLimitClass: "standard",
    inputSchema: JobReportSchema, outputSchema: z.null(), async handle() { return null; },
  }, consumeAuthorizedCall);
  const policy = { source: "verified-envelopes", privilegedDocuments: [], reportDocuments: [site], effectivePolicyDigest: "d" };
  const raw = {
    caller: { kind: "web-frame", viewRole: "studio-main", frameToken: "frame", docGeneration: 1 },
    origin: "https://open-design.ai", pathname: "/studio/create/text-to-image", edgePrivilegeHeader: "studio-v1",
    accountId: "a", workspaceId: "w", isPrivilegedView: true, isMainFrame: true, safeMode: false,
    sessionPhase: "Active", rawInput: running, monotonicNowMs: 0,
  };
  const admit = patch => authorizeCapabilityCall(cap, {...raw,...patch},policy,new ViewRateLimiter());
  for (const patch of [{accountId:null},{workspaceId:null},{edgePrivilegeHeader:null},{isMainFrame:false},
    {sessionPhase:"Switching"},{sessionPhase:"SignedOut"},{sessionPhase:"OfflineReadOnly"}]) {
    await denied(admit(patch));
  }
  const result = admit({});
  assert.ok(result.ok);
  assert.equal(await cap.handle(result.call),null);
  await assert.rejects(cap.handle(result.call));
});

it("rejects duplicate or regressing sequences and terminal replays", async t => {
  const f = app(t), w = f.open();
  assert.deepEqual(await w.send(), ok);
  await denied(w.send());
  await denied(w.send({ ...running, seq: 0 }));
  assert.deepEqual(await w.send(done), ok);
  await denied(w.send({ ...done, seq: 3 }));
  assert.equal(f.notes.length, 1);
});

it("drops a delayed confirmation if the original account or grant changed", async t => {
  for (const reason of ["deliver", "switch", "workspace", "revoke", "opt-out", "foreground", "close"]) {
    const f = app(t), w = f.open(), pending = Promise.withResolvers();
    f.verified = pending.promise;
    await w.send();
    const ack = await Promise.race([w.send(done), new Promise(resolve => setImmediate(resolve))]);
    assert.deepEqual(ack, ok);
    await denied(w.send({ ...done, seq: 3 }));
    assert.equal(f.proof.length, 1);
    if (reason === "workspace") w.view.workspaceId = "changed";
    if (reason === "close") w.reg.dispose();
    if (reason === "switch") w.view.hydrationId++;
    if (reason === "revoke") f.reports.revoke();
    if (reason === "opt-out") f.enabled = false;
    if (reason === "foreground") w.focused = true;
    pending.resolve(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(f.notes.length, reason === "deliver" ? 1 : 0);
  }
});

it("retires evidence after 90 seconds even if the expiry callback is delayed", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const tick of [true, false]) {
    const f = app(t), w = f.open();
    await w.send();
    f.now = 90_000;
    if (tick) {
      t.mock.timers.tick(f.now);
      assert.deepEqual(f.forgotten, [running.jobId]);
    }
    assert.deepEqual(await w.send(done), ok);
    assert.deepEqual(f.proof, []);
    assert.deepEqual(f.notes, []);
    assert.deepEqual(f.forgotten, [running.jobId]);
  }
});

it("retains active samples across signed same-scene aliases and checks the live path on every report", async t => {
  const { CapabilityIpcTransport } = await import("../dist/ipc-transport.js");
  const dispatch = t.mock.method(CapabilityIpcTransport.prototype, "dispatch");
  for (const base of ["https://open-design.ai/studio", "https://apps.open-design.ai"]) {
    for (const [alias, scene] of [["design", "image-edit"], ["cinema", "image-to-video"]]) {
      const f = app(t);
      const from = base + "/" + alias + "/" + scene;
      const to = base + "/create/" + scene;
      f.policy.reportDocuments = [from, to];
      const w = f.open(from);
      w.view.documentUrl = from;
      w.load();
      assert.deepEqual(await w.send(), ok);
      w.view.url = to;
      assert.ok(w.port.valid());
      assert.deepEqual(w.samples, [0.5]);
      assert.deepEqual(await w.send(done), ok);
      const [, envelope] = dispatch.mock.calls.at(-1).arguments;
      assert.equal(envelope.origin + envelope.pathname, to);
      assert.equal(f.notes.length, 1);
      await denied(w.send({ ...done, seq: 3 }));
      assert.equal(f.notes.length, 1);
    }
  }
});

it("rejects an unsigned alias, a different scene, origin, frame, document or identity and clears samples", async t => {
  const alias = "https://open-design.ai/studio/design/text-to-image";
  for (const patch of [
    { url: alias }, // The alias is built in, but absent from this signed grant.
    { url: "https://open-design.ai/studio/create/image-edit" },
    { url: "https://open-design.ai/studio/assets" },
    { url: apps }, { mainFrame: {} }, { documentUrl: site + "?new" },
    { hydrationId: 2 }, { workspaceId: "other" }, { accountId: "other" },
  ]) {
    const f = app(t);
    f.policy.reportDocuments.push("https://open-design.ai/studio/create/image-edit");
    const w = f.open(site);
    w.view.documentUrl = site;
    w.load();
    await w.send();
    Object.assign(w.view, patch);
    await denied(w.send(done));
    assert.deepEqual(w.samples, []);
    assert.equal(f.notes.length, 0);
    Object.assign(w.view, { url: site });
    assert.equal(w.port.valid(), false);
  }
});

// Use the real port and ACK path. Substitute only the isolated-world read/write.
async function channelAck(w, input) {
  const { attachJobChannel } = await import("../dist/job-channel.js");
  const messages = [JSON.stringify({ id: 1, input })];
  let ack;
  const sender = w.view.sender;
  sender.mainFrame = w.view.mainFrame;
  sender.mainFrame.executeJavaScript = async () => true;
  sender.executeJavaScriptInIsolatedWorld = async (_, [{ code }]) => {
    if (code.endsWith("?.read()")) return messages.shift();
    const args = code.match(/\?\.ack\((.*)\)$/);
    if (args) {
      const [, ok, retryable] = JSON.parse("[" + args[1] + "]");
      ack = { ok, retryable };
    }
    return true;
  };
  await new Promise(resolve => attachJobChannel(sender, w.port, resolve));
  return ack;
}

it("marks the one-second view limit retryable and accepts the same terminal exactly once later", async t => {
  const f = app(t), w = f.open();
  await w.send();
  for (let i = 1; i < 60; i++) await denied(w.send());
  assert.deepEqual(await channelAck(w, done), { ok: false, retryable: true });
  assert.equal(f.notes.length, 0);
  f.now = 1000;
  assert.deepEqual(await channelAck(w, done), { ok: true, retryable: false });
  assert.deepEqual(await channelAck(w, done), { ok: false, retryable: false });
  assert.equal(f.notes.length, 1);
});

it("distinguishes a short per-job throttle from replay and capacity on the job channel", async t => {
  const f = app(t), w = f.open();
  await w.send();
  await w.send({ ...running, seq: 2 });
  const third = { ...running, seq: 3 };
  assert.deepEqual(await channelAck(w, third), { ok: false, retryable: true });
  f.now = 1001;
  assert.deepEqual(await channelAck(w, third), { ok: true, retryable: false });
  assert.deepEqual(await channelAck(w, third), { ok: false, retryable: false });
  for (let i = 0; i < 15; i++) await w.send({ ...running, jobId: "opengame/video/" + i });
  assert.deepEqual(await channelAck(w, { ...running, jobId: "opengame/video/full" }), { ok: false, retryable: false });
});

it("accepts a higher terminal sequence after the view throttle and notifies only once", async t => {
  const f = app(t), w = f.open();
  assert.deepEqual(await w.send(), ok);
  for (let i = 1; i < 60; i++) await denied(w.send());
  assert.deepEqual(await channelAck(w, done), { ok: false, retryable: true });
  assert.equal(f.notes.length, 0);
  f.now = 1100;
  const retry = { ...done, seq: 3 };
  assert.deepEqual(await channelAck(w, retry), { ok: true, retryable: false });
  assert.deepEqual(await channelAck(w, { ...done, seq: 4 }), { ok: false, retryable: false });
  assert.deepEqual(f.proof.map(([, report]) => report), [retry]);
  assert.equal(f.notes.length, 1);
});

it("accepts a newer progress or terminal report in place of a throttled job update", async t => {
  for (const latest of [{ ...running, progress: 0.8, seq: 4 }, { ...done, seq: 4 }]) {
    const f = app(t), w = f.open();
    assert.deepEqual(await w.send(), ok);
    assert.deepEqual(await w.send({ ...running, seq: 2 }), ok);
    assert.deepEqual(await channelAck(w, { ...running, seq: 3 }), { ok: false, retryable: true });
    f.now = 1100;
    assert.deepEqual(await channelAck(w, latest), { ok: true, retryable: false });
    if (latest.state === "RUNNING") {
      assert.deepEqual(w.samples, [0.8]);
      assert.deepEqual(await w.send({ ...done, seq: 5 }), ok);
    }
    assert.deepEqual(await channelAck(w, { ...done, seq: 6 }), { ok: false, retryable: false });
    assert.equal(f.proof.length, 1);
    assert.equal(f.notes.length, 1);
  }
});

it("requires a higher sequence after an accepted active report loses its receipt", async t => {
  const f = app(t), w = f.open();
  // Only the host sees the first acceptance. The page has an unknown outcome.
  assert.deepEqual(await w.send(running), ok);
  f.now = 1100;
  assert.deepEqual(await channelAck(w, running), { ok: false, retryable: false });
  assert.deepEqual(await channelAck(w, { ...running, seq: 2 }), { ok: true, retryable: false });
  assert.deepEqual(await channelAck(w, { ...done, seq: 3 }), { ok: true, retryable: false });
  assert.equal(f.notes.length, 1);
});

it("rejects both sequence choices after an accepted terminal loses its receipt", async t => {
  const f = app(t), w = f.open();
  assert.deepEqual(await w.send(), ok);
  assert.deepEqual(await w.send(done), ok);
  assert.equal(f.notes.length, 1);
  f.now = 1100;
  for (const seq of [done.seq, done.seq + 1]) {
    assert.deepEqual(await channelAck(w, { ...done, seq }), { ok: false, retryable: false });
  }
  assert.equal(f.proof.length, 1);
  assert.equal(f.notes.length, 1);
});

it("waits for policy and workspace checks on a delivered click even after opt-out", async t => {
  for (const change of ["none", "workspace", "policy", "document", "identity"]) {
    const f = app(t), w = f.open();
    await w.send();
    await w.send(done);
    const check = Promise.withResolvers(), move = Promise.withResolvers();
    f.enabled = false;
    f.checking = check.promise;
    f.notes[0].click();
    f.notes[0].click();
    w.moving = move.promise;
    f.checking = undefined;
    check.resolve();
    await Promise.resolve();
    assert.equal(w.focusCount, 0);
    if (change === "identity") w.verified = false;
    if (change === "workspace") w.view.workspaceId = "new";
    if (change === "policy") f.policy = null;
    if (change === "document") w.load();
    w.moving = undefined;
    move.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(w.focusCount, change === "none" ? 1 : 0);
    assert.equal(w.selected, change === "none" ? running.jobId : undefined);
  }
});

it("acknowledges reports during routine polling but waits for the fresh grant on click", async t => {
  for (const withdraw of [false, true]) {
    const f = app(t), w = f.open();
    const poll = Promise.withResolvers();
    f.polling = poll.promise;
    assert.deepEqual(await w.send(), ok);
    assert.deepEqual(await w.send(done), ok);
    f.notes[0].click();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(w.focusCount, 0);
    if (withdraw) f.policy = null;
    f.polling = undefined;
    poll.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(w.focusCount, withdraw ? 0 : 1);
  }
});

it("suppresses delivery when the shared login changed in another window or cannot be checked", async t => {
  for (const identity of [false, null]) {
    const f = app(t), original = f.open(), sibling = f.open();
    await original.send();
    const confirmation = Promise.withResolvers();
    f.verified = confirmation.promise;
    const terminal = original.send(done);
    sibling.view.workspaceId = "changed";
    original.verified = identity;
    confirmation.resolve(true);
    await terminal;
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(original.view.workspaceId, "w");
    assert.equal(f.notes.length, 0);
  }
});

it("does not notify or request evidence for a terminal-only history row", async t => {
  const f = app(t), w = f.open();
  assert.deepEqual(await w.send(done), ok);
  assert.deepEqual(f.proof, []);
  assert.deepEqual(f.notes, []);
});
