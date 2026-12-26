import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, watch, renameSync, existsSync } from "node:fs";
import { join } from "node:path";
import { prepareMacUpdate, stageUpdate, locateUpdateBackup, UpdateExpiredError } from "@open-design/desktop-adapters";
import { loopback } from "../../../update-source.mjs";
import { target, next } from "./staging.mjs";
import { version } from "./native.mjs";
import { inside, snapshot } from "./sandbox.mjs";

const team = "236R69AWW2";
const identifier = "io.open-design.desktop.next.test";
const binary = app => join(app, "Contents/MacOS/OpenDesign");
export async function exercise(action, box, app, launch) {
  const { root, apps, downloads, data, temp, verify } = box;
  box.observe("feed");
  const second = join(temp, "OpenDesign.app");
  const untouched = action === "two-copies" && snapshot(binary(second));
  const signal = AbortSignal.timeout(600000);
  assert.equal(version(app), target.version);
  const bytes = readFileSync(process.env.OD_MAC_NEW_ZIP);
  const { checkDigest } = await import("../../journey/mac/checks.mjs");
  checkDigest(bytes, process.env.OD_MAC_NEW_SHA256);
  const server = await loopback(bytes, next);
  try {
    if (action === "signed-download" || action === "signed-verify") {
      const read = async (url, abort, consume) => {
        const response = await fetch(url, { signal: abort, redirect: "error" });
        if (url.endsWith(".json")) return consume(new Uint8Array(await response.arrayBuffer()));
        let first = true;
        for await (const chunk of response.body) {
          if (action === "signed-verify" && first) chunk[0] ^= 1;
          first = false;
          await consume(chunk);
          if (action === "signed-download") throw Object.assign(Error("Interrupted"), { code: "ECONNRESET" });
        }
      };
      const before = readdirSync(data);
      await assert.rejects(stageUpdate(server.source, target, data, signal, () => true, read),
        e => action === "signed-download" ? e.code === "ECONNRESET" : e.kind === "verification");
      assert.deepEqual(readdirSync(data), before);
      assert.equal(version(app), target.version);
      launch(app);
    }
    let staged = await stageUpdate(server.source, target, data, signal, () => true);
    assert(staged && server.requests() >= 2);
    const prepare = abort => prepareMacUpdate(staged.file, staged.item, app, target.version, team, identifier, data, abort, downloads);
    try {
      box.observe("interrupt-" + action);
      if (action === "unpack") {
        const controller = new AbortController();
        const watcher = watch(apps, { recursive: true }, (_, file) => {
          if (file?.startsWith(".od-rollback-") && file.includes("/OpenDesign.app/")) controller.abort();
        });
        try {
          const result = await prepare(AbortSignal.any([signal, controller.signal])).catch(error => {
            if (!controller.signal.aborted || error.name !== "AbortError") throw error;
          });
          if (result) {
            await result.discard();
            throw Object.assign(Error("Unpack completed before cancellation."), { blocked: true });
          }
        } finally { watcher.close(); }
      }
      if (action === "pre-swap") {
        const child = spawnSync(process.execPath, [join(import.meta.dirname, "interrupt.mjs"), root, app, data,
          downloads, staged.file, JSON.stringify(staged.item)], { timeout: 420000, killSignal: "SIGKILL", stdio: "pipe" });
        if (child.status !== 86) throw Object.assign(Error("Pre-swap child did not reach the journal boundary"),
          { code: "child-" + (child.signal ?? child.status), stderr: child.stderr });
        assert.equal(version(app), target.version);
        launch(app);
        verify();
      }
      if (action === "replace") {
        const candidate = await prepare(signal);
        try { await assert.rejects(candidate.install(Date.now() - 1), UpdateExpiredError); }
        finally { await candidate.discard(); }
      }
      if (["unpack", "replace"].includes(action)) {
        assert(!readdirSync(apps).some(n => n.startsWith(".od-rollback-")));
        assert.equal(version(app), target.version);
        launch(app);
      }
      if (["pre-swap", "unpack", "replace"].includes(action)) {
        // beta.2 runs cleanUpdateStaging on ready-to-show. A new check must fetch its own ZIP.
        const present = existsSync(staged.file);
        box.observe("old-zip-" + (present ? "present" : "swept"));
        await staged.dispose();
        const before = server.requests();
        staged = await stageUpdate(server.source, target, data, signal, () => true);
        assert(staged && existsSync(staged.file) && server.requests() >= before + 2);
      }
      box.observe("prepare-after-" + action);
      const prepared = await prepare(signal);
      box.observe("install-after-" + action);
      try { await prepared.install(); }
      finally { await prepared.discard(); }
    } finally { await staged?.dispose(); }
    box.observe("backup-after-" + action);
    assert.equal(version(app), next);
    const backup = await locateUpdateBackup({ ...target, version: next, execPath: binary(app), dataRoot: data,
      team, identifier }, signal);
    assert.equal(backup?.previous, target.version);
    assert.equal(version(inside(root, backup.path)), target.version);
    if (untouched) {
      assert.deepEqual(snapshot(binary(second)), untouched);
      assert.equal(version(second), target.version);
      launch(second);
    }
    if (action === "restart") {
      launch(app, true);
      verify();
    }
    launch(app);
    if (action === "rollback") {
      const preserved = join(apps, "preserved.app");
      assert(!existsSync(preserved));
      renameSync(inside(root, app), preserved);
      renameSync(inside(root, backup.path), app);
      assert.equal(version(app), target.version);
      launch(app);
    }
  } finally { server.close(); }
}
