// Chromium keeps its profile open until app exit on Windows. Let the parent clean
// sessionData after exit, separate from the fixture's disposable download folder.
import { app } from "electron";
import assert from "node:assert/strict";

const root = process.env.OD_SMOKE_ROOT;
assert.ok(root);
app.setPath("sessionData", root);
process.on("unhandledRejection", error => {
  const code = String(error?.code ?? "unknown").replace(/[^a-zA-Z0-9_]/g, "");
  const line = error?.stack?.match(/download-resume-smoke.mjs:(\d+)/)?.[1] ?? "unknown";
  console.log("FAIL resume." + code + "." + line);
  app.exit(1);
});
await import("../../download-resume-smoke.mjs");
