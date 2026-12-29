import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { hostErr, hostOk } from "@opendesignai/contracts";
import { build } from "vite";

test("the lazy remix module reads a new snapshot on remount and reports rejected themes", async t => {
  const root = resolve(import.meta.dirname, "../../..");
  const dir = mkdtempSync(join(root, ".game-remix-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.mjs");
  writeFileSync(entry, `
    export { bindGameHost } from "../src/host/binding.ts";
    export { createGameStorage } from "../src/host/storage/index.ts";
    export { captureStorageScope } from "../src/host/storage/boundary.ts";
    export { readStudioUiPreferences, writeStudioUiPreferences } from "../../../studio/src/utils/studioUiPreferences.ts";
    export { readBuildWait, writeBuildWait } from "../../../studio/src/super-agent/buildWaitStore.ts";
    export const load = () => import("../../../studio/src/motion/game/gameSkins.ts");
  `);
  const peers = join(dir, "fixture.mjs");
  writeFileSync(peers, `
    import { getGameHost } from "../src/host/binding.ts";
    export const bundledGames = [];
    export const gameApi = {};
    export const getCachedCloudDisklessMode = () => true;
    export const getCloudAuthHint = () => "signed-in";
    export const subscribeAccountChanged = listener => getGameHost().account.subscribe(listener);
  `);
  const result = await build({
    configFile: join(root, "vite.config.ts"), logLevel: "silent",
    resolve: { alias: [
      { find: /^\.\/gameCatalog$/, replacement: peers },
      { find: /^(?:\.\.\/){1,2}(?:utils\/cloudRuntime|gameHostBoundary\/account)$/, replacement: peers },
    ] },
    build: { lib: { entry }, outDir: dir, emptyOutDir: false },
  });
  const chunks = [result].flat().flatMap(item => item.output).filter(file => file.type === "chunk");
  for (const file of chunks) assert.doesNotMatch(file.code, /\blocalStorage\b|\bsessionStorage\b|document\.cookie/);
  const api = await import(pathToFileURL(join(dir, chunks.find(file => file.isEntry).fileName)));

  globalThis.window = new EventTarget();
  t.after(() => { delete globalThis.window; });
  const listeners = new Set();
  const account = { owner: () => "user", diskless: () => true, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); } };
  async function open(skinId, denyBuildWrites = false) {
    const controller = new AbortController();
    const { signal } = controller;
    const sdk = { storage: {
      async get({ key }) {
        return hostOk({ value: key === "remix.session.v3:cloud:user" ? JSON.stringify({ selections: { demo: { skinId, params: {} }, damaged: { skinId } } }) : null });
      },
      async set({ key }) { return key.startsWith("remix.ai-themes.") ? hostErr("QUOTA_EXCEEDED", "full") : hostOk(null); },
    } };
    const storage = await api.createGameStorage(sdk, account, signal);
    api.bindGameHost({ signal, account, storage: {
      ...storage,
      write(area, key, value) {
        if (denyBuildWrites && key.startsWith("opengame.build-wait.")) throw new Error("unavailable");
        storage.write(area, key, value);
      },
    } });
    return { skins: await api.load(), abort: () => controller.abort() };
  }
  const first = await open("one", true);
  api.writeBuildWait({ chatId: "previous", phase: "building", artifactId: null });
  assert.equal(api.readBuildWait().chatId, "previous");
  api.writeStudioUiPreferences({ superAgentFollowUpBehavior: "steer" });
  assert.equal(api.readStudioUiPreferences().superAgentFollowUpBehavior, "steer");
  assert.equal(first.skins.getRemixState().selections.demo.skinId, "one");
  assert.equal(first.skins.getRemixState().selections.damaged, undefined);
  const drawn = { id: "ai-1", templateId: "demo", name: "Blue", prompt: "Blue sky", assets: {}, createdAt: 1 };
  const scope = api.captureStorageScope();
  assert.equal(await scope.commit(() => first.skins.saveAiTheme(drawn)), false);
  assert.equal(first.skins.getRemixState().aiThemes["ai-1"].name, "Blue");
  first.abort();
  api.writeBuildWait({ chatId: "late", phase: "building", artifactId: null });
  assert.equal(listeners.size, 0);
  const second = await open("two");
  assert.equal(api.readBuildWait(), null);
  assert.equal(second.skins, first.skins);
  second.skins.setSkinSelection("other", { skinId: "three", params: {} });
  assert.equal(second.skins.getRemixState().selections.demo.skinId, "two");
  assert.equal(second.skins.getRemixState().selections.other.skinId, "three");
  assert.equal(await scope.commit(() => first.skins.saveAiTheme(drawn)), false);
  assert.deepEqual(second.skins.getRemixState().aiThemes, {});
  second.abort();
  assert.equal(listeners.size, 0);
});
