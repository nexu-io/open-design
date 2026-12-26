// Stop this updater process after the durable recovery journal and before the atomic swap.
import assert from "node:assert/strict";
import { subscribe } from "node:diagnostics_channel";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareMacUpdate } from "@open-design/desktop-adapters";
import { inside } from "./sandbox.mjs";
import { target, next } from "./staging.mjs";

assert(process.platform === "darwin" && process.env.RUNNER_ENVIRONMENT === "github-hosted");
const [root, app, data, downloads, file, json] = process.argv.slice(2);
assert(realpathSync(root) === root && root.startsWith(realpathSync(tmpdir()) + "/od-edge-"));
for (const path of [app, data, downloads, file]) inside(root, path);
const item = JSON.parse(json);
assert.equal(item.version, next);
assert.equal(item.sha256, process.env.OD_MAC_NEW_SHA256);
const prepared = await prepareMacUpdate(file, item, app, target.version, "236R69AWW2",
  "io.open-design.desktop.next.test", data, AbortSignal.timeout(300000), downloads);
subscribe("tracing:child_process.spawn:start", ({ options }) => {
  if (options.file !== "/usr/bin/osascript" || !options.args.includes(app)) return;
  const journal = JSON.parse(readFileSync(join(data, "update-recovery.json"))).data;
  if (journal.pending && journal.previousInode === String(lstatSync(app, { bigint: true }).ino)) process.exit(86);
  process.exit(87);
});
await prepared.install();
throw Error("Expected swap boundary was not observed");
