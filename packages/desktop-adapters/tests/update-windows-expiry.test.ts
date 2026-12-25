import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { it } from "node:test";
import { promisify } from "node:util";

it("passes the stricter expiry to the Windows helper and restores before reopening on expiry", async t => {
  const root = process.env.SystemRoot;
  const { spawn, execFile } = childProcess;
  t.after(() => {
    if (root === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = root;
    Object.assign(childProcess, { spawn, execFile });
    syncBuiltinESMExports();
  });
  process.env.SystemRoot = "fixture";
  const calls: Array<{ script: string; expiry: string }> = [];
  Object.assign(childProcess, {
    execFile: Object.assign(() => assert.fail(), { [promisify.custom]: async () => {} }),
    spawn(_file: string, args: string[], { env }: { env: Record<string, string> }) {
      calls.push({ script: args.at(-1)!, expiry: env.OD_EXPIRY });
      const helper = Object.assign(new EventEmitter(), { unref() {} });
      queueMicrotask(() => helper.emit("spawn"));
      return helper;
    },
  });
  syncBuiltinESMExports();
  const { prepareWindowsUpdate } = await import("../dist/updater/windows.js");
  const now = Date.now();
  const install = await prepareWindowsUpdate("fixture.exe", {
    platform: "win32", arch: "x64", product: "opendesign-next-test", version: "1.0.0-beta.4",
    size: 1, sha256: "0".repeat(64), notBeforeMs: now - 1, notAfterMs: now + 60000,
  }, "1.0.0-beta.3");
  await assert.rejects(install(now), /Update expired/);
  assert.equal(calls.length, 0);
  await install(now + 30000);
  await install(now + 90000);
  assert.deepEqual(calls.map(c => c.expiry), [String(now + 30000), String(now + 60000)]);
  assert.match(calls[0].script, /CheckExpiry \}\s+MoveDirectory \$root \$backup[\s\S]+CheckExpiry \}\s+\$child = Start-Process/);
  assert.match(calls[0].script, /MoveDirectory \$backup \$root[\s\S]+CheckVersion \$env:OD_CURRENT_VERSION[\s\S]+Start-Process -FilePath \$exe[\s\S]+not installed/);
});
