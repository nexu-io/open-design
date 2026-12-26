// Invoke the installed, verified beta's own updater against its unmodified feed.
// No test signing key, custom transport or application-side injection.
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFileSync } from "node:fs";

const [bundle, dataRoot, version] = process.argv.slice(2);
const root = join(bundle, "Contents/Resources/app");
const load = name => import(pathToFileURL(join(root, name)));
const { source } = await load("dist/update-source.js");
const { stageUpdate, prepareMacUpdate, locateUpdateBackup } =
  await load("node_modules/@open-design/desktop-adapters/dist/index.js");
assert.equal(source.url, "https://github.com/nexu-io/open-design/releases/download/desktop-next-updates/");
const current = JSON.parse(readFileSync(join(root, "package.json"))).version;
const target = { platform: "darwin", arch: process.arch, version: current };
const signal = AbortSignal.timeout(180000);
const team = "236R69AWW2";
const identifier = "io.open-design.desktop.next.test";
const staged = await stageUpdate(source, target, dataRoot, signal, item => item.version === version);
assert(staged);
try {
  const prepared = await prepareMacUpdate(staged.file, staged.item, bundle, current, team, identifier, dataRoot, signal);
  await prepared.install();
  const backup = await locateUpdateBackup({ ...target, version, dataRoot, team, identifier,
    execPath: join(bundle, "Contents/MacOS/OpenDesign") }, signal);
  assert.equal(backup?.previous, current);
} finally { await staged.dispose(); }
