import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { checkDirectMount } from "./fixtures/direct-mount.mjs";
import { checkArtwork } from "./fixtures/media.mjs";
import { checkHosted } from "./check-hosted.mjs";
import { sharedRange } from "./build/hosted.ts";
import { npmEntry } from "./build/install-hosted.mjs";
import media from "./media.lock.json" with { type: "json" };
import manifest from "./open-design.json" with { type: "json" };

checkDirectMount(new URL("./out/hosted/dist/App.js", import.meta.url));

const dist = join(import.meta.dirname, "out/hosted/dist");
test("the browser entry resolves without a CSS loader and keeps the npm declaration separate", async () => {
  const hosted = await import("./out/hosted/dist/App.js");
  assert.equal(typeof hosted.mount, "function");
  assert.deepEqual(Object.keys(hosted), ["mount"]);
  assert.match(readFileSync(join(import.meta.dirname, "dist/App.d.ts"), "utf8"), /function mount\(/);
  for (const family of ["platforms", "providers"]) {
    const original = join(import.meta.dirname, "../design-system", family, "NOTICE.md");
    assert.deepEqual(readFileSync(join(dist, "notices", family, "NOTICE.txt")), readFileSync(original));
  }
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "game-browser-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, ".vite"));
  const write = (file, source) => writeFileSync(join(dir, file), source);
  const imports = ["react", "react/jsx-runtime", "react-dom/client", "react-router", "@opendesignai/shell-sdk"];
  const shared = Object.fromEntries(imports.map(id => [id, sharedRange(id)]));
  const chunks = {
    "App.js": { file: "App.js", isEntry: true, imports: [], dynamicImports: ["lazy.js"], css: ["App.css"] },
    "lazy.js": { file: "lazy.js", imports: [], dynamicImports: [] },
  };
  const metadata = () => {
    write(".vite/manifest.json", JSON.stringify(chunks));
    write(".vite/game.json", JSON.stringify({ manifest, shared }));
  };
  metadata();
  write("App.js", imports.map(id => `import "${id}";`).join("\n") + '\nexport function mount() { return import("./lazy.js"); }');
  write("App.css", '[data-od-product="game"] .demo { display: flex }');
  write("lazy.js", "export const image = new URL('poster.svg', import.meta.url);");
  write("poster.svg", '<svg xmlns="http://www.w3.org/2000/svg"/>');
  return { dir, write, chunks, shared, metadata };
}

test("hosted metadata must describe the entire static and lazy graph and its peer ranges", async t => {
  const { dir, chunks, shared, metadata } = fixture(t);
  await checkHosted(dir);
  chunks["lazy.js"].isEntry = true;
  metadata();
  await assert.rejects(checkHosted(dir), /one Game entry/);
  delete chunks["lazy.js"].isEntry;
  chunks["App.js"].imports.push("missing.js");
  metadata();
  await assert.rejects(checkHosted(dir), /App.js imports/);
  chunks["App.js"].imports = [];
  shared.react = "1";
  metadata();
  await assert.rejects(checkHosted(dir), /shared imports/);
  shared.react = sharedRange("react");
  delete shared["react-dom/client"];
  metadata();
  await assert.rejects(checkHosted(dir), /shared imports/);
});

test("the hosted modules and stylesheet reference the shipped artwork lock", () => {
  checkArtwork(dist);
});

test("hosted builds reject embedded media in lazy modules and styles", async t => {
  const { dir, write } = fixture(t);
  const payload = "A".repeat(4096);
  for (const type of ["image/webp", "image/avif", "audio/mp4", "video/webm"]) {
    write("lazy.js", `export const sample = "data:${type};base64,${payload}";`);
    await assert.rejects(checkHosted(dir), /Inline Base64 media in .*lazy\.js/);
  }
  write("lazy.js", 'export const prefix = "data:image/png;base64,";');
  await checkHosted(dir);
  write("App.css", `[data-od-product="game"] .demo { background: url("data:image/png;base64,${payload}") }`);
  await assert.rejects(checkHosted(dir), /Inline Base64 media in .*App\.css/);
});

test("unsupported public files cannot be shipped through the gateway", async t => {
  const { dir, write } = fixture(t);
  write("sound.m4a", "audio");
  await checkHosted(dir);
  for (const file of ["App.d.ts", "App.js.map", "index.html", "source.mjs.map", "README.md", ".vite/unexpected.js"]) {
    write(file, "invalid");
    await assert.rejects(checkHosted(dir), /hosted (asset|path)/);
    rmSync(join(dir, file));
  }
});

test("hosted chunks and styles cannot reference missing assets, other roots or unknown peers", async t => {
  const { dir, write } = fixture(t);
  for (const [code, reason] of [
    ['import "./App.css";', /browser JS import/],
    ['import "react/private";', /Unsupported Game host import/],
    ['import("unknown");', /Unsupported Game host import/],
    ['import(candidate);', /Unexpected computed module/],
    ['import("./missing.js");', /Missing hosted resource/],
    ['new URL("../outside.svg", import.meta.url);', /Missing hosted resource/],
    ['new URL("/image.svg", import.meta.url);', /Non-relative/],
    ['new URL(candidate, import.meta.url);', /Unknown hosted asset/],
    ['new URL(`/image.svg`, import.meta.url);', /Non-relative/],
    ['const src = "/editor-assets/icon.svg";', /Legacy asset/],
    ['const src = "https://example.test/editor-assets/icon.svg";', /Legacy asset/],
    ['const src = `${origin}/editor-assets/icon.svg`;', /Legacy asset/],
  ]) {
    write("lazy.js", code);
    await assert.rejects(checkHosted(dir), reason);
  }
  write("lazy.js", 'export const reservedRoute = "/editor-assets";');
  await checkHosted(dir);
  const icon = media.files.find(file => file.contentType === "image/svg+xml");
  write("App.css", 'a { mask-image: url("' + icon.url + '") }');
  await assert.rejects(checkHosted(dir), /Non-relative/);
  write("App.css", 'a { background: url("https://releases.open-design.ai/open-game/media/sha256/' + "0".repeat(64) + '.svg") }');
  await assert.rejects(checkHosted(dir), /Non-relative/);
  write("App.css", 'a { background: url("/editor-assets/file.png") }');
  await assert.rejects(checkHosted(dir), /Non-relative/);
});

test("classic URL scripts cannot import even peers already used by the entry", async t => {
  const { dir, write } = fixture(t);
  write("lazy.js", 'export const helper = new URL("./helper.js", import.meta.url);');
  write("helper.js", "void 0;");
  await checkHosted(dir);
  for (const source of [
    'import "react";', 'import("react");', 'import("./lazy.js");', 'export * from "react";',
    "export const value = 1;", "export default 1;", "void import.meta.url;",
  ]) {
    write("helper.js", source);
    await assert.rejects(checkHosted(dir), /Module syntax in standalone script/);
  }
});

test("the model renderer cannot import a configurable Lottie loader", async t => {
  const { dir, write, chunks, metadata } = fixture(t);
  const file = "modelPreviewRenderer-test.js";
  chunks["lazy.js"].dynamicImports.push(file);
  chunks[file] = { file, imports: [], dynamicImports: [] };
  metadata();
  const load = 'return import(this.lottieLoaderUrl);';
  const renderer = `class Renderer { async getLottieLoader() { ${load} } }`;
  write("lazy.js", `export const load = () => import("./${file}");`);
  for (const source of [
    renderer,
    `class Renderer { [getLottieLoader]() { ${load} } }`,
    `class Renderer { other() { ${load} } }`,
    "class Renderer { getLottieLoader() { return import(this.other); } }",
    `class Renderer { getLottieLoader() { import(this.lottieLoaderUrl); ${load} } }`,
  ]) {
    write(file, source);
    await assert.rejects(checkHosted(dir), /Unexpected computed module/);
  }
  write(file, renderer);
  write("lazy.js", renderer);
  await assert.rejects(checkHosted(dir), /Unexpected computed module/);
});

test("the installer ignores npm_execpath from other package managers", () => {
  const fallback = npmEntry();
  for (const name of ["pnpm.cjs", "pnpm-cli.js", "yarn.js", "yarn.cjs", "npm.cmd"]) {
    assert.equal(npmEntry(join(tmpdir(), name)), fallback);
  }
  assert.equal(npmEntry("npm-cli.js"), fallback);
  const absolute = join(tmpdir(), "test npm", "npm-cli.js");
  assert.equal(npmEntry(absolute), absolute);
});

function installerFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "game install "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const game = join(root, "packages/game");
  mkdirSync(join(game, "build"), { recursive: true });
  const installer = join(game, "build/install-hosted.mjs");
  copyFileSync(join(import.meta.dirname, "build/install-hosted.mjs"), installer);
  for (const file of ["package.json", "package-lock.json"]) {
    copyFileSync(join(import.meta.dirname, "../..", file), join(root, file));
    copyFileSync(join(import.meta.dirname, file), join(game, file));
  }
  const npm = join(root, "npm-cli.js");
  const env = { npm_execpath: npm, PATH: "", HOME: root, npm_config_userconfig: join(root, ".npmrc") };
  writeFileSync(env.npm_config_userconfig, "offline=true\n");
  const run = () => execFileSync(process.execPath, [installer], { cwd: root, env, stdio: "pipe" });
  const assertClean = () => {
    assert.ok(!readdirSync(root).some(file => file.startsWith(".game-install-")));
    for (const dir of [root, game]) assert.ok(!existsSync(join(dir, "node_modules")));
  };
  return { root, game, npm, run, assertClean };
}

test("the clean installer calls npm directly with empty configuration for both dependency sets", t => {
  const { root, game, npm, run } = installerFixture(t);
  writeFileSync(npm, `
    import assert from "node:assert/strict";
    import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
    import { env } from "node:process";
    assert.equal(readFileSync(env.npm_config_userconfig, "utf8"), "");
    assert.equal(readFileSync(env.npm_config_globalconfig, "utf8"), "");
    assert.equal(process.argv[2], "ci");
    assert.ok(process.argv.includes("--ignore-scripts"));
    for (const file of ["package.json", "package-lock.json"]) {
      assert.ok(!readFileSync(file, "utf8").includes("@powerformer-internal/"));
    }
    mkdirSync("node_modules");
    writeFileSync("node_modules/installed", process.execPath);
  `);
  run();
  for (const dir of [root, game]) {
    assert.equal(readFileSync(join(dir, "node_modules/installed"), "utf8"), process.execPath);
  }
});

test("the installer rejects stale root dependencies before starting npm", t => {
  const { root, run, assertClean } = installerFixture(t);
  const file = join(root, "package.json");
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  manifest.devDependencies["unexpected-dependency"] = "1.0.0";
  writeFileSync(file, JSON.stringify(manifest));
  assert.throws(run, /Outdated lockfile/);
  assertClean();
});

test("a failed Game install leaves neither dependency directory behind", t => {
  const { npm, run, assertClean } = installerFixture(t);
  writeFileSync(npm, `
    import { mkdirSync, readFileSync } from "node:fs";
    mkdirSync("node_modules");
    if (JSON.parse(readFileSync("package.json", "utf8")).name === "@opendesignai/game") {
      throw new Error("Second install failed");
    }
  `);
  assert.throws(run, /Second install failed/);
  assertClean();
});
