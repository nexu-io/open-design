// Existing adapter rehearsal. Neither a production feed nor a feed override
// in the desktop app. Both installed and candidate bundles must be notarized.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { prepareMacUpdate, stageUpdate, locateUpdateBackup } from "@open-design/desktop-adapters";
import { loopback } from "../../../update-source.mjs";

const [installed, zip, version, dataRoot] = process.argv.slice(2);
const manifest = bundle => JSON.parse(readFileSync(join(bundle, "Contents/Resources/app/package.json")));
const current = manifest(installed).version;
const team = "236R69AWW2";
const identifier = "io.open-design.desktop.next.test";
const signal = AbortSignal.timeout(180000);
const server = await loopback(readFileSync(zip), version);
try {
  const target = { version: current, platform: "darwin", arch: process.arch };
  const staged = await stageUpdate(server.source, target, dataRoot, signal, () => true);
  assert(staged && server.requests() >= 2);
  try {
    const prepared = await prepareMacUpdate(staged.file, staged.item, installed, current, team, identifier, dataRoot, signal);
    await prepared.install();
    assert.equal(manifest(installed).version, version);
    const backup = await locateUpdateBackup({ ...target, version, execPath: join(installed, "Contents/MacOS/OpenDesign"),
      dataRoot, team, identifier }, signal);
    assert.equal(backup?.previous, current);
    assert.equal(manifest(backup.path).version, current);
  } finally { await staged.dispose(); }
} finally { server.close(); }
