import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { launchWindowsHelper, windowsEnvironment } from "../dist/updater/windows.js";
import { updateFailureKind } from "../dist/index.js";

const windows = process.platform === "win32";

it("runs the Windows update helper after the launching process exits with literal paths", { skip: !windows }, async t => {
  const root = await mkdtemp(join(tmpdir(), "OD 中文 & %TEMP% !PATH! "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const setup = join(root, "更新 & %WINDIR% !TEMP!.exe");
  const result = join(root, "result");
  const gate = join(root, "parent-exited");
  // Only the outer test can release this gate, after observing the parent's exit.
  const script = `
    $ErrorActionPreference = 'Stop'
    $parent = Get-Process -Id ([int]$env:OD_PARENT)
    [void]$parent.Handle
    WaitForCommit
    if (!$parent.WaitForExit(10000)) { exit 1 }
    $until = [DateTime]::UtcNow.AddSeconds(10)
    while (![IO.File]::Exists($env:OD_GATE)) {
      if ([DateTime]::UtcNow -ge $until) { exit 1 }
      Start-Sleep -Milliseconds 50
    }
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public class ConsoleProbe {
  [DllImport("kernel32.dll")] public static extern IntPtr GetConsoleWindow();
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr window);
}
'@
    if ([ConsoleProbe]::IsWindowVisible([ConsoleProbe]::GetConsoleWindow())) { exit 1 }
    [IO.File]::WriteAllText($env:OD_RESULT + '.tmp', $env:USERPROFILE + [char]10 + $env:OD_SETUP)
    [IO.File]::Move($env:OD_RESULT + '.tmp', $env:OD_RESULT)
  `;
  const adapter = new URL("../dist/updater/windows.js", import.meta.url);
  await promisify(execFile)(process.execPath, ["--input-type=module", "-e", `
    import { launchWindowsHelper } from "${adapter.href}";
    process.env.OD_PARENT = String(process.pid);
    const helper = await launchWindowsHelper(process.env, ${JSON.stringify(script)});
    await helper.commit(Date.now() + 60000);
  `], {
    timeout: 15000, windowsHide: true,
    env: {
      ...windowsEnvironment(), USERPROFILE: root,
      OD_SETUP: setup, OD_GATE: gate, OD_RESULT: result,
    },
  });
  await writeFile(gate, "");
  const until = performance.now() + 10000;
  while (!existsSync(result) && performance.now() < until) await delay(50);
  assert.ok(existsSync(result), "Windows PowerShell did not write a result after parent exit");
  assert.equal(await readFile(result, "utf8"), root + "\n" + setup);
});

for (const [name, script, timeout] of [
  ["immediate exit", "exit 0", 5000],
  ["readiness timeout", "Start-Sleep -Seconds 2; WaitForCommit", 200],
] as const) {
  it("rejects Windows helper " + name, { skip: !windows }, async () => {
    const start = performance.now();
    await assert.rejects(launchWindowsHelper(windowsEnvironment(), script, undefined, timeout),
      error => updateFailureKind(error) === "launch");
    const elapsed = performance.now() - start;
    if (name === "readiness timeout") assert.ok(elapsed >= timeout - 10);
    else assert.ok(elapsed < timeout, "early exit should be detected before the timeout");
  });
}
