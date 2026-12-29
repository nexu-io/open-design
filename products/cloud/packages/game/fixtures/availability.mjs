import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeHost } from "@opendesignai/contracts/testing";
import { act } from "react";

export function checkAvailability({ browser, entry, manifest }) {
  const home = "/studios/game";
  test("a saved catalog presentation cannot reopen the mounted viewer or restore a catalog tab", async t => {
    const id = "eeeeeeee-aaaa-bbbb-cccc-222222222222";
    const { document } = browser(t, home + "?chat=" + id);
    const element = document.body.appendChild(document.createElement("div"));
    const host = createFakeHost({ product: manifest.name, state: { account: { state: "signed-in", user: { id: "owner" } } } });
    const conversation = {
      id, title: "Game draft", state: "idle", createdAt: 1, updatedAt: 2, approvals: [],
      messages: [{
        id: "presentation:model-catalog", role: "assistant", status: "completed",
        text: "", artifactIds: ["model-catalog"], createdAt: 2,
      }],
      artifacts: [
        { id: "game", kind: "game-project", projectId: "game", title: "Game draft", createdAt: 1, updatedAt: 1 },
        { id: "file", kind: "workspace-file", title: "notes.txt", filePath: "notes.txt", createdAt: 1, updatedAt: 1 },
        { id: "model-catalog", kind: "model-catalog", title: "Game asset catalog", createdAt: 2, updatedAt: 2,
          presentedAt: 2, assetPresentationAt: 2 },
      ],
      activeArtifactId: "model-catalog",
    };
    const requests = [];
    const fetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const path = new URL(input instanceof Request ? input.url : input, document.baseURI).pathname;
      requests.push(path);
      if (path.endsWith("/super-agent/chats/" + id)) return Response.json({ conversation });
      return fetch(input, init);
    });
    const { mount } = await import(entry);
    let handle;
    await act(async () => { handle = await mount(element, host.context()); });
    try {
      const button = label => element.querySelector('button[aria-label="' + label + '"]');
      assert.ok(!element.querySelector(".om-sa-viewer"), "the catalog must not open the viewer");
      await act(async () => button("Artifact Viewer").click());
      assert.ok(element.querySelector(".om-sa-workspace-file-view"));
      assert.doesNotMatch(element.textContent, /Game asset catalog/);
      await act(async () => button("Switch preview tab or enter URL").click());
      await act(async () => document.querySelector(".om-sa-game-newtab-action").click());
      assert.ok(element.querySelector(".om-sa-newtab-shortcuts"));
      assert.doesNotMatch(element.textContent, /Game asset catalog/);
      assert.ok(!requests.some(path => path.includes("/model-catalog/")));
    } finally {
      await act(async () => handle.unmount());
    }
  });

  const routes = [home, home + "?mode=game"];
  const sendSelector = "[data-game-home] [data-primary], .om-sa-send-btn";
  for (const returnTo of routes) for (const recovery of ["retry", "event"]) {
    test(`a redirect draft survives an unavailable session and restores once after ${recovery} at ${returnTo}`, async t => {
      const { document } = browser(t, returnTo);
      const element = document.body.appendChild(document.createElement("div"));
      const text = "Make a winter platformer";
      const savedAt = Date.now();
      const draft = JSON.stringify({ text, modeId: "game", savedAt, returnTo });
      const pendingIntent = {
        action: "game_draft", returnTo, idempotencyKey: "game:redirect", data: { draft, savedAt, owner: null },
      };
      const host = createFakeHost({
        product: manifest.name, state: { account: { state: "unavailable" }, pendingIntent },
      });
      const { mount } = await import(entry);
      const editor = () => element.querySelector('[contenteditable="true"]');
      const clears = () => host.calls.filter(call => call.method === "clearPendingIntent").length;
      for (let cycle = 0; cycle < 2; cycle++) {
        let handle;
        await act(async () => { handle = await mount(element, host.context()); });
        try {
          assert.ok(!editor().textContent.includes(text));
          if (cycle === 0) {
            assert.deepEqual(host.state.pendingIntent, pendingIntent);
            assert.equal(clears(), 0);
            const retry = () => element.querySelector(sendSelector).click();
            await act(async () => { retry(); });
            assert.equal(clears(), 0);
            host.state.account = recovery === "retry"
              ? { state: "signed-in", user: { id: "owner" } } : { state: "signed-out" };
            await act(async () => {
              if (recovery === "retry") retry();
              else host.emit("session@1", "accountChanged", host.state.account);
            });
            for (let i = 0; i < 50 && element.querySelector("[data-game-home]"); i++) {
              await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
            }
            assert.equal(editor().textContent, text);
            await act(async () => { host.emit("session@1", "accountChanged", host.state.account); });
            assert.equal(host.state.pendingIntent, null);
          }
          assert.equal(clears(), 1);
        } finally {
          await act(async () => handle.unmount());
        }
        assert.equal(host.activeSubscriptions(), 0);
      }
    });
  }

  for (const plan of ["go", "plus"]) {
    function scenario(name, check) {
      test(`Pilot ${plan}: ${name}`, async t => {
        const view = browser(t, "/studios/game?mode=game");
        const { document } = view;
        const element = document.body.appendChild(document.createElement("div"));
        const host = createFakeHost({
          product: manifest.name,
          state: { account: { state: "signed-in", user: { id: "first" } }, billing: { available: true, plan: "free" } },
        });
        const directory = unlocked => {
          const models = [{ id: "provider/base", label: "Base Chat", default: true }];
          if (unlocked) models.push({ id: "provider/extra", label: "Extra Chat" });
          return Response.json({
            deploymentMode: "cloud", defaultRuntimeId: "service:pilot", localDirectAvailable: false, tokens: [],
            runtimes: [{
              id: "service:pilot", kind: "remote-service", name: "Cloud", status: "online", runnableAgentIds: ["pilot"],
              agents: [{ id: "pilot", label: "Cloud", installed: true, auth: "signed-in", models,
                previewModels: unlocked ? [] : [{ provider: "provider", id: "extra", label: "Extra Chat", minPlan: plan }] }],
            }],
          });
        };
        const fetch = globalThis.fetch;
        const requests = [];
        t.mock.method(globalThis, "fetch", async (input, init) => {
          const path = new URL(input instanceof Request ? input.url : input, document.baseURI).pathname;
          if (!path.endsWith("/agent-runtimes")) return fetch(input, init);
          const request = Promise.withResolvers();
          requests.push(request);
          return requests.length === 1 ? directory(false) : request.promise;
        });
        const { mount } = await import(entry);
        const trigger = () => element.querySelector(".om-sa-model-trigger");
        const open = () => act(async () => { if (trigger().getAttribute("aria-expanded") !== "true") trigger().click(); });
        const locked = () => document.querySelector("[data-locked] [role=option]");
        const list = () => document.querySelector(".om-sa-model-list");
        const reads = count => assert.equal(requests.length, count);
        const summary = next => act(async () => { host.emit("billing@1", "summaryChanged", { available: true, plan: next }); });
        const focus = () => act(async () => { view.dispatchEvent(new view.Event("focus")); });
        const respond = (number, unlocked) => act(async () => {
          requests[number - 1].resolve(unlocked === 503 ? new Response(null, { status: 503 }) : directory(unlocked));
        });
        const change = signedIn => act(async () => {
          host.state.billing = { available: true, plan: "free" };
          host.emit("session@1", "accountChanged", signedIn ? { state: "signed-in", user: { id: "second" } } : { state: "signed-out" });
        });
        const loading = () => {
          assert.doesNotMatch(list().textContent, /Extra Chat/);
          assert.ok(list().querySelector(".om-sa-model-loading"));
        };
        const available = () => {
          assert.equal(Boolean(locked()), false);
          assert.match(list().textContent, /Extra Chat/);
        };
        const close = async () => {
          await act(async () => { locked().click(); });
          assert.equal(trigger().getAttribute("aria-expanded"), "false");
        };
        let handle;
        await act(async () => { handle = await mount(element, host.context()); });
        try {
          reads(1);
          await open();
          assert.match(locked().textContent, /Extra Chat/);
          await check({ t, open, close, locked, list, reads, summary, focus, respond, change, loading, available });
        } finally {
          await act(async () => handle.unmount());
        }
      });
    }

    scenario("a closed Pilot picker unlocks on the first open", async ({ open, close, summary, reads, focus, respond, available, change, locked }) => {
      await close();
      await summary("free");
      await focus();
      reads(1);
      await summary(plan);
      await respond(2, true);
      await focus();
      await open();
      available();
      await summary(plan);
      reads(2);
      await change(true);
      await respond(3, false);
      reads(3);
      await open();
      assert.match(locked().textContent, /Extra Chat/);
    });

    scenario("a closed picker waits for the upgraded directory on first open", async ({ close, summary, focus, open, loading, respond, available, reads }) => {
      await close();
      await summary(plan);
      await focus();
      await open();
      loading();
      await respond(2, true);
      available();
      reads(2);
    });

    scenario("a fast confirmation covers the immediate visible return", async ({ summary, respond, focus, available, reads }) => {
      await summary(plan);
      await respond(2, true);
      await focus();
      available();
      reads(2);
    });

    for (const order of ["plan first", "focus pending", "focus completed"]) {
      scenario(`an open picker reconciles returns with ${order}`, async ({ summary, focus, reads, respond, available, locked, loading }) => {
        if (order !== "plan first") {
          await focus();
          reads(2);
          if (order === "focus completed") await respond(2, false);
          assert.match(locked().textContent, /Extra Chat/);
        }
        await summary(plan);
        await focus();
        const total = order === "plan first" ? 2 : 3;
        reads(total);
        loading();
        await respond(total, true);
        if (order === "focus pending") await respond(2, false);
        available();
        await summary(plan);
        reads(total);
      });
    }

    for (const failure of ["upgrade", "downgrade", "timeout"]) {
      scenario(`a failed ${failure} discards previous permissions and can recover`, async ({ t, summary, reads, respond, list, focus, available, locked, close, open }) => {
        const downgrade = failure === "downgrade";
        if (downgrade) {
          await summary(plan);
          await respond(2, true);
          available();
        } else {
          await close();
        }
        const timers = new Map();
        const cancel = globalThis.clearTimeout;
        const schedule = globalThis.setTimeout;
        t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) => {
          if (ms === 1500 || (failure === "timeout" && ms === 15000)) {
            timers.set(callback, ms);
            return callback;
          }
          return schedule(callback, ms, ...args);
        });
        t.mock.method(globalThis, "clearTimeout", timer => {
          if (!timers.delete(timer)) cancel(timer);
        });
        const tick = ms => act(async () => {
          const due = [...timers].filter(([, delay]) => delay === ms);
          assert.ok(due.length, `expected a ${ms} ms timer`);
          for (const [callback] of due) {
            timers.delete(callback);
            callback();
          }
        });
        const next = downgrade ? "free" : plan;
        const first = downgrade ? 3 : 2;
        await summary(next);
        if (!downgrade) await focus();
        reads(first);
        if (failure === "timeout") await tick(15000);
        else await respond(first, 503);
        await focus();
        reads(first);
        await tick(1500);
        reads(first + 1);
        if (failure === "timeout") await tick(15000);
        else await respond(first + 1, 503);
        await summary(next);
        if (failure === "timeout") {
          await focus();
          reads(first + 2);
          await respond(first + 2, true);
          await open();
          available();
          return;
        }
        await open();
        assert.doesNotMatch(list().textContent, /Extra Chat/);
        const retry = list().querySelector(".om-sa-model-unavailable button");
        assert.ok(retry);
        reads(first + 1);
        if (downgrade) await act(async () => { retry.click(); });
        else await focus();
        reads(first + 2);
        await respond(first + 2, !downgrade);
        if (downgrade) assert.match(locked().textContent, /Extra Chat/);
        else available();
      });
    }

    for (const signedIn of [true, false]) {
      scenario(`a pending upgrade cannot survive ${signedIn ? "account switch" : "sign-out"}`, async ({ summary, change, reads, respond, open, locked }) => {
        await summary(plan);
        reads(2);
        await change(signedIn);
        reads(3);
        await respond(3, false);
        await respond(2, true);
        await open();
        assert.match(locked().textContent, /Extra Chat/);
        reads(3);
      });
    }
  }

  const capabilities = [...manifest.od.capabilities, ...manifest.od.optionalCapabilities];
  for (const mode of ["missing", "degraded"]) {
    const offer = id => mode === "missing"
      ? { capabilities: capabilities.filter(value => value !== id) }
      : { status: { [id]: "degraded" } };

    for (const route of routes) test(`a ${mode} session offers retry without discarding the composer at ${route}`, async t => {
      const { document } = browser(t, route);
      const element = document.body.appendChild(document.createElement("div"));
      const host = createFakeHost({
        product: manifest.name, ...offer("session@1"), state: { account: { state: "unavailable" } },
      });
      const { mount } = await import(entry);
      let handle;
      await act(async () => { handle = await mount(element, host.context()); });
      try {
        const action = () => element.querySelector(sendSelector);
        const label = () => action()?.getAttribute("aria-label") ?? action()?.textContent;
        assert.equal(!!element.querySelector("[data-game-home]"), route === home);
        const editor = element.querySelector('[contenteditable="true"]');
        assert.ok(editor);
        assert.equal(label(), "Retry");
        assert.equal(action().disabled, false);
        host.state.account = { state: "signed-out" };
        await act(async () => { action().click(); });
        assert.equal(label(), mode === "missing" ? "Retry" : "Sign in to send");
        assert.equal(element.querySelector('[contenteditable="true"]'), editor);
        assert.ok(!host.calls.some(call => call.method === "requestSignIn"));
        assert.ok(!host.calls.some(call => call.capability === "billing@1"));
      } finally {
        await act(async () => handle.unmount());
      }
      assert.equal(host.activeSubscriptions(), 0);
    });

    const billingTest = `a ${mode} billing capability keeps the signed-in composer usable`;
    test(billingTest, t => checkBilling(t, true));
    if (mode === "degraded") {
      test("billing recovery cannot show the campaign while Pilot is offline", t => checkBilling(t, false));
    }

    async function checkBilling(t, online) {
      const { document } = browser(t, "/studios/game?mode=game");
      const element = document.body.appendChild(document.createElement("div"));
      t.mock.method(Date, "now", () => Date.parse("2026-12-15T12:00:00Z"));
      const host = createFakeHost({
        product: manifest.name, ...offer("billing@1"),
        state: { account: { state: "signed-in", user: { id: "owner" } }, billing: { available: false } },
      });
      // The release server otherwise returns 503 for API routes, leaving readiness to a retry timer.
      const fetch = globalThis.fetch;
      t.mock.method(globalThis, "fetch", async (input, init) => {
        const path = new URL(input instanceof Request ? input.url : input, document.baseURI).pathname;
        if (!path.endsWith("/agent-runtimes")) return fetch(input, init);
        return Response.json({
          deploymentMode: "cloud", defaultRuntimeId: "service:pilot", localDirectAvailable: false, tokens: [],
          runtimes: [{
            id: "service:pilot", kind: "remote-service", name: "Cloud", status: online ? "online" : "offline",
            runnableAgentIds: online ? ["pilot"] : [],
            agents: [{ id: "pilot", label: "Cloud", installed: true, auth: "signed-in",
              models: online ? [{ id: "provider/chat", label: "Fixture Chat", default: true }] : [] }],
          }],
        });
      });
      const { mount } = await import(entry);
      let handle;
      await act(async () => { handle = await mount(element, host.context()); });
      try {
        assert.equal(element.querySelector(".om-sa-send-btn")?.getAttribute("aria-label"), "Send");
        await act(async () => { element.querySelector(".om-sa-model-trigger").click(); });
        const upgrade = () => document.querySelector(".om-sa-model-yearend-cta");
        assert.equal(upgrade(), null);
        await act(async () => { host.emit("billing@1", "summaryChanged", { available: true, plan: "free" }); });
        if (online) {
          assert.match(document.querySelector(".om-sa-model-list").textContent, /Fixture Chat/);
          assert.equal(Boolean(upgrade()), mode === "degraded");
        } else {
          assert.match(document.querySelector(".om-sa-model-list").textContent, /Cloud models are temporarily unavailable/);
          assert.equal(upgrade(), null);
        }
        await act(async () => { host.emit("billing@1", "summaryChanged", { available: false }); });
        assert.equal(upgrade(), null);
        const calls = host.calls.filter(call => call.capability === "billing@1");
        if (mode === "missing") assert.deepEqual(calls, []);
        else {
          assert.ok(calls.some(call => call.method === "getSummary"));
          assert.ok(calls.some(call => call.kind === "subscribe"));
        }
        assert.equal(host.state.billingFlows.length, 0);
      } finally {
        await act(async () => handle.unmount());
      }
      assert.equal(host.activeSubscriptions(), 0);
    }
  }
}
