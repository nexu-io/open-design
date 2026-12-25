import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { prepareWindowsUpdate, updateFailureKind } from "../dist/index.js";

it("rejects a placeholder Windows publisher before offering installation and leaves the app intact", async t => {
  if (childProcess.spawnSync("pwsh", ["-Version"]).error?.code === "ENOENT") return t.skip("PowerShell unavailable");
  const root = await mkdtemp(join(tmpdir(), "windows-preflight-"));
  const exe = join(root, "OpenDesign Next Test.exe");
  const app = join(root, "resources/app");
  const version = "1.0.0-beta.1";
  await mkdir(join(app, "distributions"), { recursive: true });
  await writeFile(exe, "internal app");
  await writeFile(join(app, "package.json"), JSON.stringify({ name: "opendesign-next-test", version }));
  const manifest = join(app, "distributions/opendesign.json");
  const placeholder = JSON.stringify({ signing: { winPublisher: "CN=Open Design Inc." } });
  await writeFile(manifest, placeholder);

  // Run the real preflight in PowerShell against a disposable installation.
  const original = childProcess.execFile;
  const system = process.env.SystemRoot;
  t.after(() => {
    childProcess.execFile = original;
    syncBuiltinESMExports();
    if (system === undefined) delete process.env.SystemRoot;
    else process.env.SystemRoot = system;
  });
  process.env.SystemRoot ??= root;
  const signature = `
    function Get-AuthenticodeSignature {
      $cert = [pscustomobject]@{ Issuer = 'Certum fixture'; Subject = 'CN=Reviewed Publisher' }
      $cert | Add-Member ScriptMethod GetNameInfo { 'Reviewed Publisher' }
      return @{ Status = 'Valid'; TimeStamperCertificate = $true; SignerCertificate = $cert }
    }
  `;
  const run = (_tool: string, args: string[], { env }: { env: NodeJS.ProcessEnv }) => {
    const script = args.pop()!.replace(/^\$root = .*$/m, "$root = $env:TEST_ROOT");
    return promisify(original)("pwsh", [...args, signature + script], {
      env: { ...process.env, OD_CURRENT_EXE: exe, OD_SETUP: env.OD_SETUP, OD_CURRENT_VERSION: version, TEST_ROOT: root },
    });
  };
  Object.assign(childProcess, { execFile: Object.assign(() => assert.fail(), { [promisify.custom]: run }) });
  syncBuiltinESMExports();
  await assert.rejects(prepareWindowsUpdate(join(root, "Setup.exe"), {
    product: "opendesign-next-test", platform: "win32", arch: "x64", version: "1.0.0-beta.2",
    size: 1, sha256: "0".repeat(64), notBeforeMs: 0, notAfterMs: Date.now() + 60000,
  }, version), error => updateFailureKind(error) === "reinstall");
  assert.equal(await readFile(exe, "utf8"), "internal app");
  assert.equal(await readFile(manifest, "utf8"), placeholder);
});
