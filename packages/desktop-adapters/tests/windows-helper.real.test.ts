import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { launchWindowsHelper, windowsEnvironment } from "../dist/updater/windows.js";
import { updateFailureKind } from "../dist/index.js";

const windows = process.platform === "win32";

it("runs the Windows update helper after the launching process exits with literal paths",
  { skip: !windows }, t => runHelper(t, 0));
it("keeps running for at least five seconds after the parent exits immediately on acknowledgement",
  { skip: !windows }, t => runHelper(t, 5));

async function runHelper(t: TestContext, seconds: number) {
  const root = await mkdtemp(join(tmpdir(), "OD 中文 & %TEMP% !PATH! "));
  const setup = join(root, "更新 & %WINDIR% !TEMP!.exe");
  const result = join(root, "result");
  const gate = join(root, "parent-exited");
  const log = join(root, "inner.log");
  t.after(async () => {
    try { if (existsSync(log)) console.log(await readFile(log, "utf8")); }
    finally { await rm(root, { recursive: true, force: true }); }
  });
  // Only the outer test can release this gate, after observing the parent's exit.
  const script = `
    $ErrorActionPreference = 'Stop'
    trap { [IO.File]::AppendAllText($env:OD_LOG, $_.Exception.ToString()); exit 1 }
    $entered = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
    $started = ([DateTimeOffset][Diagnostics.Process]::GetCurrentProcess().StartTime).ToUnixTimeMilliseconds()
    $origin = [long]$env:OD_START
    [IO.File]::WriteAllText($env:OD_LOG, "inner process started +$($started - $origin) ms, script entered +$($entered - $origin) ms")
    WaitForCommit
    $until = [DateTime]::UtcNow.AddSeconds(10)
    while (![IO.File]::Exists($env:OD_GATE)) {
      if ([DateTime]::UtcNow -ge $until) { throw 'Missing exit gate' }
      [Threading.Thread]::Sleep(50)
    }
    [Threading.Thread]::Sleep(${seconds * 1000})
    # Time the old lookup against the surviving Node observer after handoff.
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $observer = Get-Process -Id ([int]$env:OD_OBSERVER)
    [void]$observer.Handle
    [IO.File]::AppendAllText($env:OD_LOG, ", Get-Process control $($watch.ElapsedMilliseconds) ms")
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ConsoleProbe {
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
}
'@
    if ([ConsoleProbe]::IsWindowVisible([ConsoleProbe]::GetConsoleWindow())) { throw 'Visible console' }
    [IO.File]::WriteAllText($env:OD_RESULT + '.tmp', $env:USERPROFILE + [char]10 + $env:OD_SETUP)
    [IO.File]::Move($env:OD_RESULT + '.tmp', $env:OD_RESULT)
  `;
  const adapter = new URL("../dist/updater/windows.js", import.meta.url);
  const { stdout } = await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
    import { writeSync } from "node:fs";
    import { launchWindowsHelper } from "${adapter.href}";
    const start = Date.now();
    const trace = event => writeSync(1, event + " +" + (Date.now() - start) + " ms\\n");
    process.env.OD_START = String(start);
    process.env.OD_PARENT = String(process.pid);
    try {
      const helper = await launchWindowsHelper(process.env, ${JSON.stringify(script)}, undefined, undefined, trace);
      trace("ready");
      await helper.commit(Date.now() + 60000);
      process.exit(0);
    } catch (error) {
      writeSync(2, error.stack);
      process.exit(1);
    }
  `], {
    timeout: 45000, windowsHide: true,
    env: {
      ...windowsEnvironment(), USERPROFILE: root,
      OD_SETUP: setup, OD_GATE: gate, OD_RESULT: result, OD_LOG: log, OD_OBSERVER: String(process.pid),
    },
  }).catch(error => {
    console.error(error.stdout, error.stderr);
    throw error;
  });
  console.log(stdout.trim());
  assert.match(stdout, /^acknowledged \+\d+ ms$/m);
  const exited = performance.now();
  await writeFile(gate, "");
  while (!existsSync(result) && performance.now() - exited < 90000) await delay(50);
  assert.ok(existsSync(result), "Windows PowerShell did not write a result after parent exit");
  assert.ok(performance.now() - exited >= seconds * 1000);
  assert.equal(await readFile(result, "utf8"), root + "\n" + setup);
}

const slow = "[Threading.Thread]::Sleep(2000); WaitForCommit";
for (const [name, script, timeout] of [
  ["immediate exit", "exit 0", 30000],
  ["readiness timeout", slow, 200],
] as const) {
  it("rejects Windows helper " + name, { skip: !windows }, async () => {
    const events: string[] = [];
    await assert.rejects(launchWindowsHelper(windowsEnvironment(), script, undefined, timeout, event => events.push(event)),
      error => updateFailureKind(error) === "launch");
    assert.equal(events.at(-1), name === "immediate exit" ? "outer exit 0" : name, events.join("\n"));
  });
}

it("cancels the Windows helper before readiness", { skip: !windows }, async () => {
  const controller = new AbortController();
  await assert.rejects(launchWindowsHelper(windowsEnvironment(), slow, controller.signal, undefined, event => {
    if (event === "outer process started") controller.abort();
  }), error => error === controller.signal.reason);
});
