import assert from "node:assert/strict";
import { unpackGame } from "./build/check-platform.mjs";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import pkg from "./package.json" with { type: "json" };

test("the Game tarball includes the runtime, registration and complete audited source tree", t => {
  const dir = mkdtempSync(join(tmpdir(), "game-pack-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { archive, tarball, root } = unpackGame(dir);
  assert.equal(archive.integrity, "sha512-" + createHash("sha512").update(readFileSync(tarball)).digest("base64"));
  const read = file => readFileSync(join(root, file));
  const packed = JSON.parse(read("package.json"));
  assert.equal(packed.exports["./App"], "./dist/App.js");
  assert.deepEqual(packed.exports, pkg.exports);
  assert.deepEqual(packed.peerDependencies, pkg.peerDependencies);
  assert.deepEqual(read("open-design.json"), readFileSync("open-design.json"));
  assert.deepEqual(read("product.json"), readFileSync("product.json"));
  assert.deepEqual(read("LICENSE"), readFileSync("../../LICENSE"));
  assert.equal(packed.license, "Apache-2.0");
  const product = JSON.parse(read("product.json"));
  assert.equal(product.pin.version, packed.version);
  assert.equal(JSON.parse(read("open-design.json")).version, packed.version);
  assert.match(packed.version, /^\d+\.\d+\.\d+-alpha\.[1-9]\d*$/);
  assert.equal(product.delivery, "bundled");
  assert.equal(product.aliases.od_origin, product.aliases.sourceProduct);
  const paths = ["package.json", "open-design.json", "product.json", "LICENSE"];
  for (const file of readdirSync("dist", { recursive: true, withFileTypes: true })) {
    if (!file.isFile()) continue;
    const name = join(file.parentPath, file.name).replaceAll("\\", "/");
    paths.push(name);
    assert.deepEqual(read(name), readFileSync(name), name);
  }
  const { sources } = JSON.parse(readFileSync("out/npm/sources.json", "utf8"));
  assert.ok(sources["studio/src/super-agent/SuperAgentWorkspace.tsx"]);
  for (const [name, hash] of Object.entries(sources)) {
    const path = "src/" + name;
    paths.push(path);
    assert.equal(createHash("sha256").update(read(path)).digest("hex"), hash, path);
  }
  assert.deepEqual(archive.files.map(file => file.path).sort(), paths.sort());
});

test("the local audit records the original workspace and resolved imports", () => {
  const read = file => readFileSync(join("out/npm", file));
  const { sources, media, graph, dependencies, chunks } = JSON.parse(read("sources.json"));
  const entry = "packages/game/src/App.tsx";
  const workspace = "packages/game/src/GameWorkspace.tsx";
  const agent = "studio/src/super-agent/SuperAgentWorkspace.tsx";
  assert.ok(chunks["App.js"].includes(entry));
  assert.ok(graph[entry].lazy.includes(workspace));
  assert.ok(graph[workspace].imports.includes(agent));
  assert.ok(sources[agent]);
  assert.ok(sources["packages/game/src/game.css"]);
  for (const [id, { source, imports, lazy }] of Object.entries(graph)) {
    if (source) assert.ok(sources[source] || media[source] || dependencies[source], id);
    for (const edge of [...imports, ...lazy]) assert.ok(graph[edge], edge);
  }
  for (const [name, hash] of Object.entries(media)) {
    assert.match(name, /\.(?:avif|webp|svg|m4a|webm|mp4)$/i);
    assert.equal(createHash("sha256").update(readFileSync(join("../..", name))).digest("hex"), hash, name);
  }
  for (const [name, hash] of Object.entries(sources)) {
    const bytes = read("src/" + name);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), hash, name);
    if (!name.startsWith("virtual/")) assert.deepEqual(bytes, readFileSync(join("../..", name)), name);
  }
});

test("home runs the Lexical input without the workspace command plugins or toast catalogue", () => {
  const { graph } = JSON.parse(readFileSync("out/npm/sources.json", "utf8"));
  const seen = new Set();
  function visit(id) {
    if (seen.has(id)) return;
    seen.add(id);
    for (const dependency of graph[id].imports) visit(dependency);
  }
  visit("packages/game/src/App.tsx");
  visit("packages/game/src/GameHome.tsx");
  assert.ok(seen.has("studio/src/super-agent/ComposerPromptEditor.tsx"));
  const deferred = [
    "studio/src/super-agent/ConversationPromptEditor.tsx",
    "studio/src/super-agent/SuperAgentWorkspace.tsx",
    "studio/src/hooks/useToast.ts",
  ];
  for (const path of deferred) assert.ok(!seen.has(path), path);
  visit("packages/game/src/GameWorkspace.tsx");
  for (const path of deferred) assert.ok(seen.has(path), path);
});
