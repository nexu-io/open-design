import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { rewriteCliArgsForDefaultStart } from "../src/cli-args.js";
import { platformDiagnostic, registerSigningCleanup, runPlatform } from "../src/platform.js";

const toolsDevRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("tools-dev CLI argument rewriting", () => {
  it("preserves global help before applying the default start command", () => {
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--help"]), ["--help"]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["-h"]), ["-h"]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--namespace", "demo", "--help"]), ["--namespace", "demo", "--help"]);
  });

  it("inserts the default start command without stealing option values", () => {
    assert.deepEqual(rewriteCliArgsForDefaultStart([]), ["start"]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--namespace", "demo", "--json"]), [
      "start",
      "--namespace",
      "demo",
      "--json",
    ]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--env-file=local.env", "--web-port", "17573"]), [
      "start",
      "--env-file=local.env",
      "--web-port",
      "17573",
    ]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--parent-pid", "42", "--json"]), [
      "start",
      "--parent-pid",
      "42",
      "--json",
    ]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--namespace", "demo", "daemon"]), [
      "--namespace",
      "demo",
      "start",
      "daemon",
    ]);
  });

  it("preserves explicit commands", () => {
    assert.deepEqual(rewriteCliArgsForDefaultStart(["status", "--json"]), ["status", "--json"]);
    assert.deepEqual(rewriteCliArgsForDefaultStart(["--namespace", "demo", "logs"]), ["--namespace", "demo", "logs"]);
  });

  it("keeps platform fixtures separate from daemon configuration", () => {
    const run = (...args: string[]) => spawnSync(process.execPath,
      ["--import", "tsx", "--", "src/index.ts", "run", "platform", ...args],
      { cwd: toolsDevRoot, encoding: "utf8" });
    for (const args of [
      ["--prod"], ["--daemon-port", "1234"], ["--env-file", "local.env"],
      ["--namespace", "demo"], ["--tools-dev-root", "demo"], ["--json"],
    ]) {
      const result = run(...args, "--platform-root", "missing-checkout");
      assert.equal(result.status, 1);
      assert.match(result.stderr, /only supports --platform-root and --web-port/, args.join(" "));
    }
    for (const list of ["game", "design,game", "design,game,motion,other"]) {
      const invalid = run("--apps", list, "--platform-root", "missing-checkout");
      assert.equal(invalid.status, 1);
      assert.match(invalid.stderr, /Use --apps design or --apps design,game,motion/);
    }
    const all = run("--apps", "design,game,motion", "--platform-root", "missing-checkout");
    assert.match(all.stderr, /ERR_MODULE_NOT_FOUND.*Build od-platform/);
    const badPort = run("--web-port", "65536");
    assert.equal(badPort.status, 1);
    assert.match(badPort.stderr, /--web-port must be an integer/);
    const missing = run("--platform-root", "missing-checkout");
    assert.equal(missing.status, 1);
    assert.match(missing.stderr, /ERR_MODULE_NOT_FOUND.*Build od-platform/);
    assert.doesNotMatch(missing.stderr, /missing-checkout/);
  });

  it("does not require --env-file when parsing shared command options", () => {
    const result = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts", "status", "not-an-app"], {
      cwd: toolsDevRoot,
      encoding: "utf8",
    });

    assert.equal(result.status, 1);
    assert.match(result.stderr, /unsupported tools-dev app: not-an-app/);
    assert.doesNotMatch(result.stderr, /option `--env-file <path>` value is missing/);
  });
});

describe("local platform signing cleanup", () => {
  it("removes the key before asynchronous teardown even if the terminal closes immediately", async () => {
    const before = process.listeners("exit");
    const cleanup = new AsyncDisposableStack();
    const stop = new AbortController();
    const events: string[] = [];
    registerSigningCleanup(stop.signal, cleanup, () => { events.push("key"); });
    cleanup.defer(() => { events.push("container"); });
    stop.abort();
    assert.deepEqual(events, ["key"]);
    assert.deepEqual(process.listeners("exit"), before);
    await cleanup.disposeAsync();
    assert.deepEqual(events, ["key", "container"]);
  });

  it("retries a failed early removal during disposal", async () => {
    const before = process.listeners("exit");
    const cleanup = new AsyncDisposableStack();
    const stop = new AbortController();
    let attempts = 0;
    registerSigningCleanup(stop.signal, cleanup, () => {
      if (++attempts === 1) throw new Error("interrupted");
    });
    stop.abort();
    await cleanup.disposeAsync();
    assert.equal(attempts, 2);
    assert.deepEqual(process.listeners("exit"), before);
  });
});

describe("local platform diagnostics", () => {
  it("identifies the required runtime when the checkout only supports Design", async t => {
    const checkout = await mkdtemp(path.join(tmpdir(), "local-platform-"));
    t.after(() => rm(checkout, { recursive: true, force: true }));
    const dist = path.join(checkout, "packages/dev-runtime/dist");
    await mkdir(dist, { recursive: true });
    await writeFile(path.join(dist, "vite.js"), "export function odDevShell() {}");
    await writeFile(path.join(dist, "index.js"),
      "export function createLocalDesignKey() {} export function startLocalMotionSession() {}");
    await assert.rejects(runPlatform(checkout, 18746, "design,game,motion"),
      /Missing buildLocalStudios.*od-platform #401.*docs\/cloud-branch\.md/);
  });

  it("reports the failing module without exposing its error text or checkout path", async t => {
    const checkout = await mkdtemp(path.join(tmpdir(), "local-platform-"));
    t.after(() => rm(checkout, { recursive: true, force: true }));
    const dist = path.join(checkout, "packages/dev-runtime/dist");
    await mkdir(dist, { recursive: true });
    await writeFile(path.join(dist, "vite.js"), "export function odDevShell() {}");
    await writeFile(path.join(dist, "index.js"), 'throw new SyntaxError("private diagnostic");');
    await assert.rejects(runPlatform(checkout, 18746), (error: Error) => {
      assert.match(error.message, /index\.js \(SyntaxError\)/);
      assert.doesNotMatch(error.message, /private diagnostic|local-platform-/);
      return true;
    });
  });

  it("preserves the negotiation result and replaces the incompatible installation hint", () => {
    const result = "[od-dev-runtime] WARN: load\nversionMismatch: true";
    const message = result + "\nAlign versions with npm install -D @opendesignai/dev-runtime@alpha.";
    assert.ok(platformDiagnostic(message).startsWith(result));
    assert.match(platformDiagnostic(message), /docs\/cloud-branch\.md/);
    assert.doesNotMatch(platformDiagnostic(message), /npm install/);
    assert.equal(platformDiagnostic("unrelated warning"), "unrelated warning");
  });
});
