import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { hostErr, hostOk, isStorageKey, validateManifest } from "@opendesignai/contracts";
import manifest from "../../../open-design.json" with { type: "json" };
import { bindGameHost } from "../binding.ts";
import { createGameStorage, gameStorageConfig } from "./index.ts";
import { bridgeKey, targetKey } from "./keys.ts";
import { readStudioUiPreferences, writeStudioUiPreferences } from "./preferences.ts";
import * as cache from "./swrCache.ts";
import { captureStorageScope, notifyStorage, subscribeStorage, writeStorage } from "./boundary.ts";

const seed = "om.game-feed.seed.v1";
const audio = "om.game-feed.audio.v1";
const read = "motion.super-agent.read-result.chat-1";

function fixture(t) {
  const events = new EventTarget();
  const data = new Map();
  const calls = [];
  const listeners = new Set();
  let owner = '["a","team"]';
  let state = "signed-in";
  const account = {
    read: () => ({ state }),
    owner: () => owner, diskless: () => true,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };
  const sdk = { storage: {
    async get({ area, key }) {
      assert.ok(isStorageKey(key));
      calls.push(["get", area, key]);
      return hostOk({ value: data.get(area + ":" + key) ?? null });
    },
    async set({ area, key, value }) {
      assert.ok(isStorageKey(key));
      calls.push(["set", area, key]);
      data.set(area + ":" + key, value);
      return hostOk(null);
    },
    async remove({ area, key }) {
      calls.push(["remove", area, key]);
      data.delete(area + ":" + key);
      return hostOk(null);
    },
  } };
  return {
    data, calls, sdk, listeners, events,
    switchTo(next, status) { state = status ?? (next ? "signed-in" : "signed-out"); owner = next; for (const fn of listeners) fn(); },
    async mount() {
      const controller = new AbortController();
      const { signal } = controller;
      const storage = await createGameStorage(sdk, account, signal, events);
      bindGameHost({ storage, account, signal });
      t.after(() => controller.abort());
      return { storage, close: () => controller.abort() };
    },
  };
}

test("the manifest fragment excludes Motion claims and keeps areas and wildcard suffixes", async () => {
  const od = { ...manifest.od, storage: gameStorageConfig, capabilities: [...new Set([...manifest.od.capabilities, "storage@1"])] };
  assert.deepEqual(validateManifest({ ...manifest, od }), []);
  const { legacyKeys } = gameStorageConfig;
  assert.equal(legacyKeys.length, 33);
  assert.equal(targetKey("local", "openmotion.game.community.visitedPending"), "community.visited-pending");
  assert.equal(new Set(legacyKeys.map(({ area, key }) => area + key)).size, legacyKeys.length);
  for (const { area, key, legacy } of legacyKeys) {
    assert.ok(!["om-game-sidebar", "om-game-instructions", "hf-studio-ui-preferences"].includes(legacy));
    assert.equal(targetKey(area, legacy.replace("*", "test")), key.replace("*", "test"));
  }
  assert.throws(() => targetKey("local", seed));
  assert.throws(() => targetKey("session", "unknown"));
  const long = targetKey("session", "motion.super-agent.viewer-choice.cloud:a:team|7." + "x".repeat(120));
  assert.ok(isStorageKey(await bridgeKey(long)));
  assert.notEqual(await bridgeKey(long), await bridgeKey(long + "1"));
  assert.equal(bridgeKey(long), "encoded." + createHash("sha256").update(long).digest("hex"));
});

test("embedded Design state uses separate host areas without standalone migration claims", async t => {
  const f = fixture(t);
  f.data.set("local:design.migration-daemon-origin", "http://127.0.0.1:43110");
  const first = await f.mount();
  assert.equal(first.storage.read("local", "open-design:migration-daemon-origin"), "http://127.0.0.1:43110");
  first.storage.write("local", "od.cloud.state", "local value");
  first.storage.write("session", "od.cloud.state", "session value");
  await first.storage.flush();
  first.close();
  const next = await f.mount();
  assert.equal(next.storage.read("local", "od.cloud.state"), "local value");
  assert.equal(next.storage.read("session", "od.cloud.state"), "session value");
  assert.ok(!gameStorageConfig.legacyKeys.some(({ key }) => key.startsWith("design.")));
});

test("Super Agent preferences merge only validated Game fields and survive remounts", async t => {
  const f = fixture(t);
  f.data.set("local:agent.preferences", JSON.stringify({
    superAgentFollowUpBehavior: "steer", superAgentPermissionMode: "invalid", timelineVisible: true,
  }));
  const first = await f.mount();
  assert.deepEqual(readStudioUiPreferences(), { superAgentFollowUpBehavior: "steer" });
  writeStudioUiPreferences({ superAgentPermissionMode: "on-request" });
  writeStudioUiPreferences({ superAgentAutoMultimodalGeneration: false, dockLayout: {} });
  await first.storage.flush();
  first.close();
  assert.doesNotThrow(() => writeStudioUiPreferences({ superAgentPermissionMode: "auto" }));
  await f.mount();
  const expected = {
    superAgentFollowUpBehavior: "steer", superAgentPermissionMode: "on-request", superAgentAutoMultimodalGeneration: false,
  };
  assert.deepEqual(readStudioUiPreferences(), expected);
  assert.deepEqual(JSON.parse(f.data.get("local:agent.preferences")), expected);
});

test("hydrate before import, enumerate after remount, refresh on focus and unsubscribe on abort", async t => {
  const f = fixture(t);
  f.data.set("session:remix.session.v3:cloud:a:team", "session A");
  f.data.set("local:build-wait.v1:a:team", "build A");
  const a = await f.mount();
  assert.equal(a.storage.read("local", "opengame.build-wait.v1:a:team"), "build A");
  assert.equal(a.storage.read("session", "og.remix-flow.session.v3:cloud:a:team"), "session A");
  writeStorage("local", read, "seen");
  writeStorage("local", "om.game-feed.reactions.v2:a:team", "votes");
  await a.storage.flush();
  a.close();
  assert.equal(f.listeners.size, 0);
  assert.throws(() => a.storage.write("session", seed, "stale"));
  const b = await f.mount();
  assert.deepEqual(b.storage.keys("local", "motion.super-agent."), [read]);
  const changes = [];
  const removed = Promise.withResolvers();
  const off = subscribeStorage("local", change => {
    changes.push(change);
    if (change.key === read && change.newValue === null) removed.resolve();
  });
  notifyStorage("local", read);
  f.data.delete("local:agent.read-result:chat-1");
  f.events.dispatchEvent(new Event("focus"));
  await removed.promise;
  assert.deepEqual(changes, [{ key: read, newValue: "seen" }, { key: read, newValue: null }]);
  off();
  f.calls.length = 0;
  f.switchTo('["b","team"]');
  await setImmediate();
  assert.equal(b.storage.read("local", "om.game-feed.reactions.v2:a:team"), null);
  assert.ok(!f.calls.some(([op, , key]) => op !== "remove" && key.endsWith(":a:team")));
  assert.ok(f.calls.some(([op, , key]) => op === "remove" && key === "feed.reactions.v2:a:team"));
  assert.deepEqual(b.storage.keys("local", "om.game-feed.reactions.v2:"), []);
  assert.equal(changes.length, 2);
});

const guide = "opengame.share-guide.seen.v1";

test("sign-out removes the departing owner's private data but keeps device and guest state", async t => {
  const f = fixture(t);
  const privateKeys = [
    "local:share-guide.seen.v1", "local:build-wait.v1:a:team", "local:remix.copy.v2:cloud:a:team",
    "local:remix.ai-themes.v1:cloud:a:team", "session:remix.session.v3:cloud:a:team",
    "local:feed.reactions.v2:a:team", "local:feed.reactions.v2:prior", "local:agent.read-result:chat-1",
  ];
  for (const key of privateKeys) f.data.set(key, "private");
  f.data.set("local:agent.index.v1:a:team", JSON.stringify([read]));
  f.data.set("local:feed.reactions.index.v1", JSON.stringify(["om.game-feed.reactions.v2:prior"]));
  const keep = ["local:feed.audio.v1", "local:agent.preferences", "local:remix.copy.v2:cloud:guest",
    "local:remix.ai-themes.v1:cloud:guest", "local:build-wait.v1:b:team"];
  for (const key of keep) f.data.set(key, "keep");
  const { storage } = await f.mount();
  assert.equal(storage.read("local", guide), "private");
  f.switchTo(null);
  await storage.flush();
  f.events.dispatchEvent(new Event("focus"));
  await setImmediate();
  assert.equal(storage.read("local", guide), null);
  for (const key of [...privateKeys, "local:agent.index.v1:a:team", "local:feed.reactions.index.v1"]) {
    assert.equal(f.data.has(key), false, key);
  }
  for (const key of keep) assert.equal(f.data.get(key), "keep", key);
});

test("switching owners orders private cleanup after writes and before rehydrating shared keys", async t => {
  const f = fixture(t);
  const { storage } = await f.mount();
  const set = f.sdk.storage.set;
  const gate = Promise.withResolvers();
  f.sdk.storage.set = async params => { await gate.promise; return set(params); };
  storage.write("local", guide, "private");
  storage.write("local", read, "receipt");
  await setImmediate();
  f.data.set("local:build-wait.v1:b:team", "next");
  const observed = [];
  storage.subscribe("local", event => { if (event.key === guide) observed.push(event.newValue); });
  f.switchTo('["b","team"]');
  assert.equal(storage.read("local", guide), null);
  gate.resolve();
  await storage.flush();
  await setImmediate();
  assert.equal(storage.read("local", "opengame.build-wait.v1:b:team"), "next");
  assert.equal(storage.read("local", guide), null);
  assert.deepEqual(observed, []);
  assert.equal(f.data.has("local:agent.read-result:chat-1"), false);
  assert.equal(f.data.has("local:share-guide.seen.v1"), false);
});

test("a failed share guide removal stays hidden across rapid sign-in and can be retried", async t => {
  const f = fixture(t);
  f.data.set("local:share-guide.seen.v1", "private");
  const { storage } = await f.mount();
  const remove = f.sdk.storage.remove;
  f.sdk.storage.remove = params => params.key === "share-guide.seen.v1"
    ? hostErr("QUOTA_EXCEEDED", "unavailable") : remove(params);
  f.switchTo(null);
  f.switchTo('["b","team"]');
  await assert.rejects(storage.flush(), /writes failed/);
  f.events.dispatchEvent(new Event("focus"));
  await setImmediate();
  assert.equal(storage.read("local", guide), null);
  f.sdk.storage.remove = remove;
  await storage.flush({ retryFailed: true });
  assert.equal(f.data.has("local:share-guide.seen.v1"), false);
});

test("ordered writes report quota failures and ignore late reads after edits and account changes", async t => {
  const f = fixture(t);
  const { storage } = await f.mount();
  const original = f.sdk.storage.set;
  const gate = Promise.withResolvers();
  f.sdk.storage.set = async params => { await gate.promise; return original(params); };
  storage.write("session", seed, "one");
  storage.write("session", seed, null);
  storage.write("session", seed, "two");
  assert.equal(storage.read("session", seed), "two");
  await setImmediate();
  assert.equal(f.calls.filter(([op]) => op !== "get").length, 0);
  gate.resolve();
  await storage.flush();
  assert.equal(f.data.get("session:feed.seed.v1"), "two");
  assert.deepEqual(f.calls.slice(-3).map(([op]) => op), ["set", "remove", "set"]);
  f.sdk.storage.set = async () => hostErr("QUOTA_EXCEEDED", "full");
  storage.write("local", audio, "memory");
  await assert.rejects(storage.flush(), e => e.errors[0].cause === "QUOTA_EXCEEDED");
  assert.equal(storage.read("local", audio), "memory");
  assert.equal(storage.hasChanges(), true);
  await assert.rejects(storage.flush(), /writes failed/);
  await assert.rejects(storage.flush({ retryFailed: true }), /writes failed/);
  f.sdk.storage.set = original;
  await storage.flush({ retryFailed: true });
  assert.equal(f.data.get("local:feed.audio.v1"), "memory");
  assert.equal(storage.hasChanges(), false);
  f.data.set("local:feed.audio.v1", "external");
  f.events.dispatchEvent(new Event("focus"));
  await setImmediate();
  assert.equal(storage.read("local", audio), "external");
  f.sdk.storage.set = original;
  storage.write("local", audio, "saved");
  await storage.flush();
  for (const changeOwner of [false, true]) {
    const late = Promise.withResolvers();
    const get = f.sdk.storage.get;
    f.sdk.storage.get = () => late.promise;
    const pending = storage.hydrate("local", [read]);
    await setImmediate();
    f.sdk.storage.get = get;
    if (changeOwner) f.switchTo(null);
    else storage.write("local", read, "new");
    late.resolve(hostOk({ value: "old" }));
    await pending;
    await storage.flush();
    assert.equal(storage.read("local", read), changeOwner ? null : "new");
  }
});

test("SWR is memory-only, invalidates private entries on account changes and expires with the mount", async t => {
  const f = fixture(t);
  const first = await f.mount();
  const epoch = cache.getPrivateCacheEpoch();
  const storageEpoch = cache.getPrivateStorageEpoch();
  const invalidated = t.mock.fn();
  t.after(cache.subscribePrivateStorageInvalidation(invalidated));
  assert.ok(cache.isCurrentPrivateStorageEpoch(storageEpoch));
  const before = f.calls.length;
  const owners = [];
  const off = cache.subscribePrivateAccountChanged(() => owners.push(cache.getPrivateSwrIdentity()));
  cache.writeSwrCache("private", "catalogue", "a");
  cache.writeSwrCache("public", "gallery", "public");
  assert.equal(cache.readSwrCache("private", "catalogue"), "a");
  assert.equal(f.calls.length, before);
  f.switchTo(null);
  off();
  assert.deepEqual(owners, [null]);
  assert.equal(invalidated.mock.callCount(), 1);
  assert.equal(cache.isCurrentPrivateStorageEpoch(storageEpoch), false);
  assert.ok(cache.getPrivateCacheEpoch() > epoch);
  assert.equal(cache.readSwrCache("private", "catalogue"), null);
  assert.equal(cache.readSwrCache("public", "gallery"), "public");
  const guestEpoch = cache.getPrivateStorageEpoch();
  first.close();
  assert.equal(cache.isCurrentPrivateStorageEpoch(guestEpoch), false);
  await f.mount();
  assert.equal(cache.readSwrCache("public", "gallery"), null);
  assert.equal(f.calls.some(([op]) => op === "set"), false);
  assert.ok(!f.calls.some(([, , key]) => key.includes("catalogue") || key.includes("gallery")));
});

test("storage invalidation distinguishes departing accounts from guest sign-in and mount changes", async t => {
  const f = fixture(t);
  const changes = [];
  const initial = cache.getPrivateAccountLeaveEpoch();
  t.after(cache.subscribePrivateStorageInvalidation(leaving => changes.push(leaving)));
  const first = await f.mount();
  f.switchTo('["b","team"]');
  f.switchTo(null);
  assert.equal(cache.getPrivateAccountLeaveEpoch(), initial + 2);
  f.switchTo('["c","team"]');
  f.switchTo('["c","team"]');
  await first.storage.flush();
  first.close();
  assert.deepEqual(changes, [false, true, true, false, false]);
  assert.equal(cache.getPrivateAccountLeaveEpoch(), initial + 2);
});

test("a drawn theme waits for quota admission and late draws cannot write across owners or mounts", async t => {
  const f = fixture(t);
  const first = await f.mount();
  const scope = captureStorageScope();
  const key = "og.remix-flow.ai-themes.v1:cloud:a:team";
  const save = () => {
    writeStorage("local", key, "theme");
    return first.storage.read("local", key) === "theme";
  };
  f.sdk.storage.set = async () => hostErr("QUOTA_EXCEEDED", "full");
  assert.equal(await scope.commit(save), false);
  assert.equal(first.storage.read("local", key), "theme");
  const late = () => assert.fail("a stale result should never invoke the writer");
  f.switchTo(null);
  f.switchTo('["a","team"]');
  assert.equal(await scope.commit(late), false);
  const next = captureStorageScope();
  first.close();
  await f.mount();
  assert.equal(await next.commit(late), false);
});

test("an owner change during initialization finishes the new snapshot before import", async t => {
  const f = fixture(t);
  const initial = f.sdk.storage.get;
  const started = Promise.withResolvers();
  const result = Promise.withResolvers();
  f.sdk.storage.get = async params => {
    if (params.key !== "build-wait.v1:a:team") return initial(params);
    started.resolve();
    return result.promise;
  };
  const mounting = f.mount();
  await started.promise;
  f.data.set("local:build-wait.v1:b:team", "second");
  f.switchTo('["b","team"]');
  result.resolve(hostOk({ value: "first" }));
  const { storage } = await mounting;
  assert.equal(storage.read("local", "opengame.build-wait.v1:a:team"), null);
  assert.equal(storage.read("local", "opengame.build-wait.v1:b:team"), "second");
});

test("a new owner hydrates shared keys after a previous owner's pending writes", async t => {
  const f = fixture(t);
  const { storage } = await f.mount();
  const started = Promise.withResolvers();
  const gate = Promise.withResolvers();
  const set = f.sdk.storage.set;
  f.sdk.storage.set = async params => {
    started.resolve();
    await gate.promise;
    return set(params);
  };
  storage.write("local", audio, "latest");
  await started.promise;
  f.switchTo('["b","team"]');
  const refresh = storage.hydrate("local", [audio]);
  assert.equal(storage.read("local", audio), null);
  gate.resolve();
  await storage.flush();
  await refresh;
  assert.equal(storage.read("local", audio), "latest");
});

test("failed initialization releases account subscriptions", async t => {
  const f = fixture(t);
  f.sdk.storage.get = async () => hostErr("UNSUPPORTED", "no storage");
  await assert.rejects(f.mount(), /UNSUPPORTED/);
  assert.equal(f.listeners.size, 0);
});

test("the three-argument storage factory also works outside a browser", async t => {
  const f = fixture(t);
  const controller = new AbortController();
  const storage = await createGameStorage(f.sdk, {
    owner: () => '["a","team"]', diskless: () => true, subscribe: () => () => {},
  }, controller.signal);
  assert.ok(f.calls.some(([, , key]) => key === "agent.index.v1:a:team"));
  storage.write("session", seed, "node");
  await storage.flush();
  controller.abort();
});

test("unmount and remount invalidate retained previews even when another listener fails", async t => {
  const f = fixture(t);
  const first = await f.mount();
  const previewUrls = new Map([["demo", "private-preview"]]);
  const logger = t.mock.method(console, "error", () => {});
  const unsubscribe = cache.subscribePrivateCacheInvalidation(() => { throw new Error("broken listener"); });
  const clean = cache.subscribePrivateCacheInvalidation(() => previewUrls.clear());
  t.after(unsubscribe);
  t.after(clean);
  const epoch = cache.getPrivateCacheEpoch();
  first.close();
  assert.equal(previewUrls.size, 0);
  assert.ok(cache.getPrivateCacheEpoch() > epoch);
  f.switchTo('["b","team"]');
  previewUrls.set("demo", "late-preview");
  const second = await f.mount();
  assert.equal(previewUrls.size, 0);
  assert.equal(cache.getPrivateSwrIdentity(), "b:team");
  assert.equal(logger.mock.callCount(), 2);
  unsubscribe();
  clean();
  second.close();
});

test("retrying failed storage writes never overwrites a newer edit or follows a different owner", async t => {
  const f = fixture(t);
  const { storage } = await f.mount();
  const original = f.sdk.storage.set;
  const states = [];
  const off = storage.subscribeChanges(() => states.push(storage.hasChanges()));
  f.sdk.storage.set = async () => hostErr("QUOTA_EXCEEDED", "full");
  storage.write("local", audio, "failed");
  await assert.rejects(storage.flush(), /writes failed/);
  assert.equal(states.at(-1), true);
  f.sdk.storage.set = original;
  storage.write("local", audio, "replacement");
  await storage.flush({ retryFailed: true });
  assert.equal(f.data.get("local:feed.audio.v1"), "replacement");
  assert.equal(states.at(-1), false);

  f.sdk.storage.set = async () => hostErr("QUOTA_EXCEEDED", "full");
  storage.write("local", audio, "other account");
  await assert.rejects(storage.flush(), /writes failed/);
  f.switchTo(null);
  f.sdk.storage.set = original;
  await storage.flush({ retryFailed: true });
  assert.equal(f.data.get("local:feed.audio.v1"), "replacement");
  assert.equal(storage.hasChanges(), false);
  off();
});

test("unmount retries a quota failure that settles during the flush exactly once", async t => {
  const f = fixture(t);
  const { storage } = await f.mount();
  const original = f.sdk.storage.set;
  const gate = Promise.withResolvers();
  let attempts = 0;
  f.sdk.storage.set = params => ++attempts === 1 ? gate.promise : original(params);
  storage.write("local", audio, "off");
  const flush = storage.flush({ retryFailed: true });
  gate.resolve(hostErr("QUOTA_EXCEEDED", "full"));
  await flush;
  assert.equal(attempts, 2);
  assert.equal(f.data.get("local:feed.audio.v1"), "off");
  assert.equal(storage.hasChanges(), false);
});

const retry = "om:sa-workspace-retry";
const retryTarget = "session:agent.workspace-retry";
const retryRecord = JSON.stringify({ user: "a", workspace: "next", route: "/", expires: Date.now() + 60000, text: "private brief" });

for (const next of [null, '["b","next"]']) {
  test("workspace retry is retired after a delayed write when switching to " + next, async t => {
    const f = fixture(t);
    const { storage } = await f.mount();
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    const set = f.sdk.storage.set;
    f.sdk.storage.set = async input => {
      if (input.key === "agent.workspace-retry") {
        started.resolve();
        await release.promise;
      }
      return set(input);
    };
    storage.write("session", retry, retryRecord);
    await started.promise;
    f.switchTo(next);
    f.switchTo('["c","third"]');
    release.resolve();
    await storage.flush();
    assert.equal(f.data.has(retryTarget), false);
    assert.equal(storage.read("session", retry), null);
  });

  test("a cold mount never exposes a previous retry to " + next, async t => {
    const f = fixture(t);
    f.data.set(retryTarget, retryRecord);
    f.switchTo(next);
    const { storage } = await f.mount();
    await storage.flush();
    assert.equal(storage.read("session", retry), null);
    assert.equal(f.data.has(retryTarget), false);
  });
}

test("a workspace switch keeps a queued retry for the same user until it is consumed once", async t => {
  const f = fixture(t);
  const { storage, close } = await f.mount();
  storage.write("session", retry, retryRecord);
  f.switchTo('["a","next"]');
  await storage.flush();
  close();
  const next = await f.mount();
  assert.equal(next.storage.read("session", retry), retryRecord);
  next.storage.write("session", retry, null);
  await next.storage.flush();
  assert.equal(f.data.has(retryTarget), false);
});

test("an unavailable account defers workspace retry hydration until identity is confirmed", async t => {
  const f = fixture(t);
  f.data.set(retryTarget, retryRecord);
  f.switchTo(null, "unavailable");
  const { storage } = await f.mount();
  assert.equal(storage.read("session", retry), null);
  assert.equal(f.data.get(retryTarget), retryRecord);
  f.switchTo('["a","next"]');
  await setImmediate();
  assert.equal(storage.read("session", retry), retryRecord);
});

test("another workspace does not load the retry or discard it before the intended workspace opens", async t => {
  const f = fixture(t);
  f.data.set(retryTarget, retryRecord);
  const { storage } = await f.mount();
  assert.equal(storage.read("session", retry), null);
  assert.equal(f.data.get(retryTarget), retryRecord);
});
