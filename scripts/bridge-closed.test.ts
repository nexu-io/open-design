import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { pathToFileURL } from "node:url";
import { stage } from "../packaging/internal/stage.mjs";

it("stages no bridge preload or binding call, including the internal test entry", async t => {
  const root = mkdtempSync(join(tmpdir(), "closed-shell-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, "..");
  const app = join(root, "app");
  const shell = JSON.parse(readFileSync(join(repo, "apps/desktop/package.json"), "utf8"));
  stage(repo, app, shell.devDependencies.electron);
  copyFileSync(join(repo, "packaging/internal/internal.mjs"), join(app, "internal.mjs"));
  const dist = join(app, "dist");
  assert.ok(!existsSync(join(dist, "preload.js")));
  for (const file of ["electron.js", "payment-preload.cjs", "unsent-preload.cjs"]) {
    assert.ok(existsSync(join(dist, file)), file);
  }
  // Inspect every branch, including code guarded by argv, environment or local settings.
  for (const file of ["internal.mjs", ...readdirSync(dist, { recursive: true }).map(name => join("dist", name))]) {
    if (!/\.[cm]?js$/.test(file)) continue;
    const code = readFileSync(join(app, file), "utf8");
    assert.doesNotMatch(code, /contextBridge|exposeInMainWorld|createPreloadBridge|ipcRenderer/, file);
    const transport = file === join("dist", "ipc-transport.js");
    if (!transport) assert.doesNotMatch(code, /\bipcMain\b|od:capability:invoke/, file);
    // The transport declares a method for in-memory tests. No shipping code may reference it.
    const body = transport ? code.replace(/^[ \t]*bindIpcMain\(ipcMain, resolveEnvelope\) \{/m, "") : code;
    assert.doesNotMatch(body, /\bbindIpcMain\b/, file);
  }
  const { bootstrapDesktopShell } = await import(pathToFileURL(join(dist, "main.js")).href);
  const runtime = bootstrapDesktopShell(join(root, "data"));
  try {
    assert.equal(runtime.policy.source, "built-in");
    assert.deepEqual(runtime.transport.exportManifest().capabilities.map(cap => cap.name), ["host.info"]);
  } finally {
    runtime.appScope.dispose();
  }
});
