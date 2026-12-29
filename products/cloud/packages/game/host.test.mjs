import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { get } from "node:http";
import { buffer } from "node:stream/consumers";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { build, createServer, loadConfigFromFile } from "vite";
import { communityGames } from "../../shared/community-games.ts";
import { isDisplayableCommunityItem } from "../../shared/game-community-feed.ts";
import { isLegacyInput } from "./build/legacy-inputs.ts";
import { readHostMappings, resolveHost } from "./build/resolve-host.ts";
import { bindGameHost, getGameHost, isCurrentGameHost } from "./src/host/binding.ts";
import { getGameRoot } from "./src/host/chrome/boundary.ts";

test("Game development, npm and hosted builds expose the displayable Community IDs before the feed loads", async () => {
  const feed = JSON.parse(readFileSync(resolve("../../shared/game-community-feed.json"), "utf8"));
  const expected = feed.filter(isDisplayableCommunityItem).map(item => item.id);
  assert.ok(expected.length > 0);
  const canonical = communityGames.map(game => game.id);
  assert.ok(canonical.includes("community-little-prince"));
  for (const mode of ["development", "production", "hosted"]) {
    const dev = mode === "development";
    const { config } = await loadConfigFromFile({ command: dev ? "serve" : "build", mode },
      resolve(dev ? "vite.dev.config.ts" : "vite.config.ts"));
    assert.equal(config.define.__COMMUNITY_GAME_IDS__, JSON.stringify(canonical), mode);
    assert.equal(config.define.__GAME_COMMUNITY_ITEM_IDS__, JSON.stringify(expected), mode);
  }
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "game-host-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("a binding belongs to one live mount and cannot release its successor", () => {
  const first = new AbortController();
  const a = { root: {}, signal: first.signal };
  const b = { root: {}, signal: new AbortController().signal };
  assert.throws(getGameHost, /not mounted/);
  const off = bindGameHost(a);
  assert.equal(getGameRoot(), a.root);
  assert.throws(() => bindGameHost(b), /already mounted/);
  assert.equal(getGameHost(), a);
  first.abort();
  assert.throws(() => bindGameHost(a), { name: "AbortError" });
  const release = bindGameHost(b);
  off();
  assert.equal(isCurrentGameHost(a), false);
  assert.equal(isCurrentGameHost(b), true);
  assert.equal(getGameRoot(), b.root);
  release();
  release();
  assert.throws(getGameHost, /not mounted/);
});

test("public declarations only refer to host contracts", () => {
  const source = readFileSync("dist/App.d.ts", "utf8");
  assert.doesNotMatch(source, /studio|host\/|from ["']\./i);
  assert.match(source, /from "@opendesignai\/contracts"/);
});

const original = "studio/src/gameHostBoundary/chrome.ts";
const adapter = resolve("src/host/chrome/boundary.ts");

test("the dev shell resolves the lazy workspace and only redirects the mounted boundary", async (t) => {
  const server = await createServer({
    configFile: resolve("vite.dev.config.ts"),
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });
  t.after(() => server.close());
  const container = server.environments.client.pluginContainer;
  const importer = resolve("fixtures/workspace.ts");
  const result = await container.resolveId("../../../studio/src/gameHostBoundary/chrome", importer);
  assert.equal(result.id, adapter);
  const workspace = await container.resolveId("../../../studio/src/super-agent/SuperAgentWorkspace", importer);
  assert.equal(workspace.id, resolve("../../studio/src/super-agent/SuperAgentWorkspace.tsx"));
  for (const file of ["model-hubs/fableAgentSelection.ts", "studioProviders.ts"]) {
    const path = resolve("../../studio/src/motion", file);
    assert.ok(await server.transformRequest("/@fs/" + path.replaceAll("\\", "/")), file);
  }
  const cards = resolve("../../studio/src/super-agent/modeResourceCards.ts");
  for (const name of ["apollo-11", "speaker-room", "speaker-studio"]) {
    const sample = await container.resolveId("../motion/scene-art/" + name + ".webp", cards);
    assert.equal(sample.id, "\0game:omitted-sample");
  }
  const transformed = await server.transformRequest("/fixtures/workspace.ts");
  assert.match(transformed.code, /SuperAgentWorkspace\.tsx/);
});

test("the Game dev server serves guest promo media outside the package root", async (t) => {
  const server = await createServer({
    configFile: resolve("vite.dev.config.ts"),
    server: { port: 0, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });
  t.after(() => server.close());
  await server.listen();
  const poster = resolve("../../studio/public/editor-assets/epm-animated-ui-kit-poster.webp");
  const url = new URL("/@fs/" + poster.replaceAll("\\", "/"), server.resolvedUrls.local[0]);
  const response = await new Promise((resolve, reject) => get(url, resolve).on("error", reject));
  assert.equal(response.statusCode, 200);
  assert.deepEqual(await buffer(response), readFileSync(poster));
});

test("standalone, static and lazy imports resolve to the right files", async (t) => {
  const dir = fixture(t);
  const entry = join(dir, "entry.ts");
  const absolute = resolve("../..", original);
  writeFileSync(entry, 'export { getGameRoot } from "' + absolute + '";');
  const options = { logLevel: "silent", build: { lib: { entry, formats: ["es"] }, write: false } };
  const [standalone] = await build({ ...options, configFile: false });
  assert.ok(standalone.output[0].modules[absolute]);
  for (const source of [
    'export { getGameRoot } from "' + absolute + '";',
    'export const load = () => import("' + absolute.slice(0, -3) + '");',
  ]) {
    writeFileSync(entry, source);
    const [result] = await build(options);
    const modules = result.output.flatMap((chunk) => Object.keys(chunk.modules ?? {}));
    assert.ok(modules.includes(adapter));
    assert.ok(!modules.includes(absolute));
  }
  writeFileSync(entry, 'export const load = () => import("' + resolve("../../studio/src/motion/MotionApp.tsx") + '");');
  await assert.rejects(build(options), /Legacy Studio/);
});

test("lazy cloud Design projects use the Game host link without bundling Studio export tools", async (t) => {
  const entry = join(fixture(t), "entry.ts");
  const surface = resolve("../../studio/src/opendesign/OpenDesignStudioSurface");
  writeFileSync(entry, 'export const load = () => import("' + surface + '");');
  const [result] = await build({
    logLevel: "silent",
    build: { lib: { entry, formats: ["es"] }, write: false },
  });
  const modules = result.output.flatMap((chunk) => Object.keys(chunk.modules ?? {}));
  assert.ok(modules.includes(resolve("src/host/editor/views.tsx")));
  assert.ok(!modules.includes(surface + ".tsx"));
  assert.ok(!modules.some((file) => file.includes("/pptxgenjs/")));
});

test("mapping fragments reject duplicates, out-of-scope files and missing runtime exports", async (t) => {
  const dir = fixture(t);
  function fragment(name, from = original) {
    const folder = join(dir, name);
    mkdirSync(folder);
    writeFileSync(join(folder, "adapter.ts"), "export const other = 1;");
    const mapping = { from, to: "./adapter.ts", exports: ["getGameRoot"] };
    writeFileSync(join(folder, "mappings.ts"), "export default " + JSON.stringify([mapping]));
  }
  fragment("chrome");
  const plugin = await resolveHost(dir);
  await assert.rejects(build({
    configFile: false, plugins: [plugin], logLevel: "silent",
    build: { lib: { entry: join(dir, "chrome/adapter.ts"), formats: ["es"] }, write: false },
  }), /must export getGameRoot/);
  fragment("another");
  await assert.rejects(readHostMappings(dir), /Duplicate Game host mapping/);
  rmSync(join(dir, "another"), { recursive: true });
  fragment("other", "packages/game/src/host/types.ts");
  await assert.rejects(readHostMappings(dir), /Not a Studio dependency/);
});

test("an earlier abort listener can bind the next mount synchronously", () => {
  const first = new AbortController();
  const next = { signal: new AbortController().signal };
  let release;
  first.signal.addEventListener("abort", () => { release = bindGameHost(next); });
  const off = bindGameHost({ signal: first.signal });
  first.abort();
  off();
  assert.equal(getGameHost(), next);
  release();
});

async function checkAdapters(directory) {
  const mappings = await readHostMappings(directory);
  const adapters = new Set(Array.from(mappings.values(), (entry) => entry.to));
  assert.ok(adapters.size);
  // Each entry can be another adapter's dependency. Rolldown forbids treating
  // the same file as an external dependency and an entry in one build.
  for (const entry of adapters) {
    await build({
      configFile: false,
      logLevel: "silent",
      plugins: [resolveHost(directory)],
      build: {
        write: false,
        lib: { entry, formats: ["es"] },
        rolldownOptions: { external: (_id, importer) => Boolean(importer) },
      },
    });
  }
}

test("every registered adapter declares all mapped runtime exports", () => checkAdapters());

test("interdependent adapter entries still validate their own exports", async (t) => {
  const dir = fixture(t);
  const folder = join(dir, "pair");
  mkdirSync(folder);
  writeFileSync(join(folder, "mappings.ts"), "export default " + JSON.stringify([
    { from: original, to: "./first.ts", exports: ["first"] },
    { from: "studio/src/gameHostBoundary/account.ts", to: "./second.ts", exports: ["second"] },
  ]));
  writeFileSync(join(folder, "first.ts"), 'import { second } from "./second.ts"; export const first = () => second;');
  writeFileSync(join(folder, "second.ts"), 'import { first } from "./first.ts"; export const second = () => first;');
  await checkAdapters(dir);
  writeFileSync(join(folder, "second.ts"), 'export const other = 1;');
  await assert.rejects(checkAdapters(dir), /must export second/);
});

test("unmapped Studio host dependencies fail closed for static and lazy imports", async (t) => {
  const dir = fixture(t);
  const entry = join(dir, "probe.ts");
  const targets = [
    "index.ts", "i18n/I18n.tsx", "i18n/systemMessages.ts", "i18n/messages.ts", "i18n/manifest.ts", "i18n/localePreference.ts",
    "components/EditorShell.tsx", "components/webPublishClient.ts",
    ...["cloudRuntime", "platformHost", "legacyDesktopHost", "localConnectBridge",
      "workspaceLink", "workspaceHistory", "studioApiFetch", "studioUiPreferences"].map((name) => "utils/" + name + ".ts"),
  ];
  for (const [index, target] of targets.entries()) {
    const path = "./studio/src/" + target;
    mkdirSync(resolve(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), "export const leak = 1;");
    writeFileSync(entry, index % 2 ? 'export * from "' + path + '";' : 'export const load = () => import("' + path + '");');
    await assert.rejects(build({
      logLevel: "silent", build: { lib: { entry, formats: ["es"] }, write: false },
    }), /Legacy Studio, editor, auth, or campaign input/);
  }
});

test("the upload message helper is the only allowed Studio i18n leaf", async (t) => {
  const entry = join(fixture(t), "entry.ts");
  const options = { logLevel: "silent", build: { lib: { entry, formats: ["es"] }, write: false } };
  const i18n = resolve("../../studio/src/i18n");
  writeFileSync(entry, 'export * from "' + join(i18n, "assetUploadMessages.ts") + '";');
  const [result] = await build(options);
  assert.ok(result.output[0].modules[join(i18n, "assetUploadMessages.ts")]);
  for (const file of ["systemMessages.ts", "messages.ts", "manifest.ts"]) {
    // Production mappings can legitimately intercept these paths before load.
    assert.equal(isLegacyInput(join(i18n, file)), true, file);
  }
});

test("the development shell rejects CSS imports that bypass module loading", async (t) => {
  const root = realpathSync(fixture(t));
  writeFileSync(join(root, "open-design.json"), readFileSync("open-design.json"));
  mkdirSync(join(root, "studio/src/legacy-shell"), { recursive: true });
  writeFileSync(join(root, "studio/src/legacy-shell/old.css"), ".legacy { display: block; }");
  writeFileSync(join(root, "safe.css"), ".game { display: flex; }");
  writeFileSync(join(root, "probe.css"), '@import "./studio/src/legacy-shell/old.css";');
  const server = await createServer({
    root,
    configFile: resolve("vite.dev.config.ts"),
    server: { middlewareMode: true, watch: null, hmr: false, fs: { allow: [root] } },
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });
  t.after(() => server.close());
  assert.match((await server.transformRequest("/safe.css")).code, /display: flex/);
  await assert.rejects(server.transformRequest("/probe.css"), /Legacy Studio, editor, auth, or campaign input.*old\.css/s);
});

test("the year-end event builder gets the campaign identifier without loading the original module", async (t) => {
  const server = await createServer({
    configFile: resolve("vite.dev.config.ts"),
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });
  t.after(() => server.close());
  const result = await server.environments.client.pluginContainer.resolveId(
    "./campaignAttribution", resolve("../../studio/src/motion/yearEndTracking.ts"),
  );
  assert.equal(result.id, resolve("src/host/billing/campaignAttribution.ts"));
});
