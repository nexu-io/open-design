import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import postcss from "postcss";
import { build } from "vite";
import media from "../../../media.lock.json" with { type: "json" };
import { productCss } from "../../../build/product-css.ts";
import { isLegacyInput } from "../../../build/legacy-inputs.ts";
import { bundledGames, loadBundledCatalog, loadBundledGames, loadBundledGameHtml } from "./catalog.ts";

test("product styles scope every selector and isolate animation and property names", async () => {
  const input = `
    @property --progress { syntax: "<number>"; initial-value: 0; inherits: false; }
    @keyframes slide { from { --progress: 0; } to { --progress: 1; } }
    :root, body:hover, .tile { opacity: var(--progress); animation: slide 1s linear; }
    [data-od-product="game"] .already { animation-name: slide; }
    @media (width > 30em) { html .title { font-family: var(--font, slide); } }
  `;
  const { css } = await postcss([productCss()]).process(input, { from: undefined });
  assert.match(css, /@property --game-progress/);
  assert.match(css, /@keyframes game-slide \{ from \{ --game-progress: 0/);
  assert.match(css, /opacity: var\(--game-progress\); animation: game-slide 1s linear/);
  assert.match(css, /animation-name: game-slide/);
  assert.match(css, /font-family: var\(--font, slide\)/);
  assert.equal(css.match(/data-od-product/g).length, 5);
  assert.equal(css.match(/data-motion-ui/g).length, 3);
  assert.doesNotMatch(css, /:root|\bbody\b|\bhtml\b/);
});

test("only exact reviewed inputs enter the graph and local templates cannot be substituted", async () => {
  const motion = resolve("../../studio/src/motion");
  assert.equal(isLegacyInput(join(motion, "gameAssetPreview/formats.ts")), false);
  assert.equal(isLegacyInput(join(motion, "gameAssetPreview/extra.ts")), true);
  assert.equal(isLegacyInput(join(motion, "bf-upgrade-background.webp")), true);
  assert.equal(isLegacyInput(join(motion, "bf-upgrade-background.ts")), true);
  assert.equal(isLegacyInput(join(motion, "editorTracking.ts")), true);
  assert.equal(isLegacyInput(join(motion, "studioTracking.ts")), true);
  assert.deepEqual(bundledGames, []);
  assert.equal(await loadBundledGames(), bundledGames);
  assert.deepEqual(await loadBundledCatalog(), { bundledGames, loadBundledGameHtml });
  await assert.rejects(loadBundledGameHtml("bundled:example"), /Failed to load templates/);
});

test("the loading animation uses an inline wordmark for its WebGL texture", async () => {
  const entry = resolve("../design-system/loading.ts");
  const [result] = await build({ logLevel: "silent", build: { lib: { entry, formats: ["es"] }, write: false } });
  const chunk = result.output.find(item => item.type === "chunk" && item.isEntry);
  assert.match(chunk.code, /texImage2D/);
  assert.ok(chunk.code.includes("data:image/svg+xml"), "The canvas source must be origin-clean");
  assert.ok(!media.files.some(item => item.path === "packages/design-system/brand/loading-wordmark.svg"));
});

test("Game pins external artwork and ships attribution and inert brief data", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "game-artwork-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.ts");
  const briefs = resolve("../../shared/community-game-briefs.json");
  writeFileSync(entry, [
    'export { designSystemAsset } from "' + resolve("../design-system/index.js") + '";',
    'export { default as briefs } from "' + briefs + '";',
    'export { loadBundledCatalog, loadBundledGames } from "' + resolve("../../studio/src/motion/game/loadBundledCatalog.ts") + '";',
    'export const load = () => import("' + resolve("../../studio/src/motion/game/gameBundledCatalog.ts") + '");',
  ].join("\n"));
  const [result] = await build({ logLevel: "silent", build: { lib: { entry, formats: ["es"] }, write: false } });
  const files = result.output.filter((item) => item.type === "asset");
  const chunks = result.output.filter((item) => item.type === "chunk");
  assert.ok(!files.some(item => item.fileName.endsWith(".svg")));
  for (const path of ["platforms/meta.svg", "providers/models/flux.svg"]) {
    const asset = media.files.find(item => item.path === "packages/design-system/" + path);
    assert.ok(chunks.some(item => item.code.includes(asset.url)), path);
  }
  for (const path of ["brand/loading-mark.svg", "brand/openmotion-logo.svg", "providers/opendesign.svg"]) {
    assert.ok(!media.files.some(item => item.path === "packages/design-system/" + path), path);
  }
  assert.ok(chunks.some(item => item.code.includes("data:image/svg+xml")));
  for (const path of ["platforms/NOTICE.md", "providers/NOTICE.md"]) {
    const source = readFileSync(resolve("../design-system", path));
    assert.ok(files.some((item) => source.equals(Buffer.from(item.source))), path);
  }
  assert.ok(files.some((item) => readFileSync(briefs).equals(Buffer.from(item.source))));
  for (const chunk of chunks) {
    assert.ok(!Object.keys(chunk.modules).some((name) => name.includes("/templates/games/")));
    assert.doesNotMatch(chunk.code, /stack-the-moon/);
  }
});

test("the development shell serves only recognized local draft preview paths", async (t) => {
  const { createServer } = await import("vite");
  const { createServer: httpServer, get } = await import("node:http");
  const { once } = await import("node:events");
  const dev = await createServer({
    configFile: resolve("vite.dev.config.ts"),
    server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true },
    logLevel: "silent",
  });
  t.after(() => dev.close());
  const server = httpServer(dev.middlewares);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const request = async (path) => {
    const [response] = await once(get({
      host: "127.0.0.1", port: server.address().port, path, headers: { range: "bytes=0-31" },
    }), "response");
    const bytes = [];
    for await (const part of response) bytes.push(part);
    return { type: response.headers["content-type"], bytes: Buffer.concat(bytes) };
  };
  const result = await request("/game-preview-drafts/hero-screw-puzzle.mp4");
  assert.match(result.type, /video\/mp4/);
  const original = readFileSync(resolve("../../library/game-previews/hero-screw-puzzle.mp4"));
  assert.deepEqual(result.bytes, original.subarray(0, 32));
  const nested = await request("/game-preview-drafts/extra/hero-screw-puzzle.mp4");
  assert.notEqual(nested.type, "video/mp4");
});

test("the workspace can evaluate before brief demand and a failed read can retry", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "game-briefs-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const entry = join(dir, "entry.ts");
  writeFileSync(entry, [
    'export { prepareCommunityBriefs } from "' + resolve("src/host/chrome/briefs.ts") + '";',
    'export const load = () => import("' + resolve("../../shared/community-games.ts") + '");',
  ].join("\n"));
  await build({ logLevel: "silent", build: { outDir: join(dir, "dist"), lib: { entry, formats: ["es"] } } });
  const { prepareCommunityBriefs, load } = await import(pathToFileURL(join(dir, "dist/App.js")).href);
  const signal = new AbortController().signal;
  const { COMMUNITY_GAME_BRIEFS, hasCommunityShowcaseBrief } = await load();
  assert.deepEqual(Object.keys(COMMUNITY_GAME_BRIEFS), []);
  const unavailable = { request: async () => new Response(null, { status: 503 }) };
  await assert.rejects(prepareCommunityBriefs({ api: unavailable, signal }), /Failed to load templates/);
  assert.deepEqual(Object.keys(COMMUNITY_GAME_BRIEFS), []);
  const invalid = { request: async () => Response.json([]) };
  await assert.rejects(prepareCommunityBriefs({ api: invalid, signal }), /Invalid community template catalog/);
  assert.deepEqual(Object.keys(COMMUNITY_GAME_BRIEFS), []);
  const api = { request: t.mock.fn(async (url) => new Response(readFileSync(url))) };
  await Promise.all([prepareCommunityBriefs({ api, signal }), prepareCommunityBriefs({ api, signal })]);
  const original = JSON.parse(readFileSync(resolve("../../shared/community-game-briefs.json"), "utf8"));
  const id = Object.keys(original)[0];
  assert.equal(hasCommunityShowcaseBrief("community-" + id), true);
  assert.deepEqual(COMMUNITY_GAME_BRIEFS[id], original[id]);
  await assert.rejects(prepareCommunityBriefs({ api, signal: AbortSignal.abort() }), { name: "AbortError" });
  await prepareCommunityBriefs({ api, signal });
  assert.equal(api.request.mock.callCount(), 1);
});

test("nested styles inherit product scope and transition registered property names", async () => {
  const input = `
    @property --speed { syntax: "<number>"; initial-value: 0; inherits: false; }
    @KEYFRAMES show { from { --speed: 0; } }
    .outer { transition: --speed 1s; .inner { transition-property: --speed; } }
  `;
  const { css } = await postcss([productCss()]).process(input, { from: undefined });
  assert.match(css, /@KEYFRAMES game-show \{ from/);
  assert.equal(css.match(/data-od-product/g).length, 1);
  assert.match(css, /transition: --game-speed 1s/);
  assert.match(css, /transition-property: --game-speed/);
});

test("the CommonJS store shim receives the host React through an ESM import", async () => {
  const entry = resolve("../../node_modules/use-sync-external-store/cjs/use-sync-external-store-shim.production.js");
  const [result] = await build({ logLevel: "silent", build: { lib: { entry, formats: ["es"] }, write: false } });
  const chunk = result.output.find(item => item.type === "chunk" && item.isEntry);
  assert.ok(chunk.imports.includes("react"));
  assert.match(chunk.code, /import [^;]* from ["']react["']/);
  assert.ok(!Object.keys(chunk.modules).some(name => name.includes("/node_modules/react/")));
  assert.doesNotMatch(chunk.code, /require\(["']react["']\)/);
});
