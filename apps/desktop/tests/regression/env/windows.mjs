import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appId, internalName, displayName } from "../../../dist/next-identity.js";

const setup = "OpenDesign-Setup.exe";
const main = internalName + ".exe";
const uninstall = "Uninstall " + main;
const receipt = "next-beta-files.json";

// Minimal length-prefixed payload from the rehearsal installer format.
// No stub is executed. Only the staged PS entry point reads these bytes.
function stageSetup(stage, bytes) {
  const digest = data => createHash("sha256").update(data).digest("hex");
  const removal = Buffer.from("fixture");
  const manifest = Buffer.from(JSON.stringify({ [main]: digest(bytes), [uninstall]: digest(removal) }));
  const chunks = [bytes, removal, manifest].flatMap(data => {
    const length = Buffer.alloc(4);
    length.writeInt32LE(data.length);
    return [length, data];
  });
  writeFileSync(join(stage, setup), Buffer.concat(chunks));
  writeFileSync(join(stage, "identity.json"), JSON.stringify({
    internalName, appId, version: "1.0.0-beta.4", display: displayName,
    files: [main], offset: 0, receipt, fixture: true,
  }));
  for (const file of ["beta.nsi", "registration.ps1", "transaction.ps1", "link.cs", "setup-files.ps1"])
    copyFileSync(join(import.meta.dirname, "../../../../../packaging/rehearsal", file), join(stage, file));
}


function install(mode, stage) {
  const ps = join(process.env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
  const bytes = Buffer.alloc(131073, 7);
  stageSetup(stage, bytes);
  const key = "HKCU:\\Software\\od-env-" + randomUUID();
  const registration = join(stage, "registration.ps1");
  const source = readFileSync(registration, "utf8");
  const start = source.indexOf("$programs =");
  const end = source.indexOf("$receipt =");
  if (start < 0 || end < start) throw Error("Unrecognized setup");
  const programs = mode === "long-path" ? ["Programs", ...Array(5).fill("a".repeat(43))].join("\\") : "Programs";
  for (const dir of [programs, "OneDrive - Fixture/Desktop", "Redirected Start"]) mkdirSync(join(stage, dir), { recursive: true });
  writeFileSync(registration, source.slice(0, start) + `
$programs = Join-Path $stage '${programs}'
$root = Join-Path $programs $name
$exe = Join-Path $root "$name.exe"
$uninstall = Join-Path $root "Uninstall $name.exe"
$key = '${key}'
$runKey = "$key\\Run"
$links = @((Join-Path $stage 'OneDrive - Fixture/Desktop/OpenDesign.lnk'),(Join-Path $stage 'Redirected Start/OpenDesign.lnk'))
` + source.slice(end));
  const env = { ...process.env };
  if (mode === "path") env.PATH = stage;
  if (mode === "module-path") env.PSModulePath = stage;
  const policy = ["AllSigned", "Restricted"].includes(mode) ? mode : "RemoteSigned";
  const prelude = {
    constrained: "$ExecutionContext.SessionState.LanguageMode='ConstrainedLanguage';",
    tls: "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12;",

  }[mode] ?? "";
  const options = { env: { ...env, OD_TEST_SOURCE: join(stage, setup) }, cwd: stage, timeout: 120000, stdio: "ignore" };
  const invoke = (file, command) => spawnSync(file, ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", policy,
    "-Command", "$ErrorActionPreference='Stop';" + command], options);
  try {
    const result = invoke(mode === "disabled" ? join(stage, "absent.exe") : ps,
      mode === "locked" ? `
        $lock = [IO.File]::Open($env:OD_TEST_SOURCE,'Open','Read','None')
        try {
          & "$PSHOME/powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File ./setup-files.ps1 install $env:OD_TEST_SOURCE
          exit $LASTEXITCODE
        } finally { $lock.Dispose() }
      ` : prelude + "& ./setup-files.ps1 install $env:OD_TEST_SOURCE");
    if (result.status !== 0) {
      if (result.error && result.error.code !== "ENOENT") return "Installer probe timed out or unavailable";
      const nsi = readFileSync(join(stage, "beta.nsi"), "utf8");
      const message = nsi.match(/LangString Failed .*LANG_ENGLISH.*$/m)?.[0] ?? "";
      const guidance = mode === "locked" ? /in use|lock|close/i : mode === "long-path" ? /shorter|length/i : /powershell|policy|administrator/i;
      if (!guidance.test(message)) return "Setup failed without relevant guidance (" + mode + ")";
      return;
    }
    const check = invoke(ps, "$stage=$PWD.Path; . ./registration.ps1; Confirm-Registration; " +
      "foreach($link in $links){ if(!(Test-BetaLink $link)){throw 'shortcut'} }");
    if (check.status !== 0 || !readFileSync(join(stage, programs, main.slice(0, -4), main)).equals(bytes))
      return "Wrong installed bytes, registration or shortcut";
  } finally {
    const reg = join(process.env.SystemRoot, "System32/reg.exe");
    const hive = key.replace("HKCU:", "HKCU");
    const registry = args => spawnSync(reg, args, { timeout: 15000, stdio: "ignore" }).status;
    const exists = registry(["query", hive]);
    if (exists !== 1 && (exists !== 0 || registry(["delete", hive, "/f"]) !== 0))
      throw Error("Fixture cleanup failed");
  }
}

export function register(add) {
  for (const mode of ["redirected", "AllSigned", "Restricted", "constrained", "disabled", "path", "module-path", "tls", "locked", "long-path"]) {
    add("setup-" + mode, "install", { mode, installer: "staged", folders: "redirected" },
      "Installed bytes and both shortcut targets match or setup explains the obstacle", () => {
        const stage = mkdtempSync(join(tmpdir(), "od-env-"));
        try { return install(mode, stage); }
        finally { rmSync(stage, { recursive: true, force: true, maxRetries: 3 }); }
      });
  }
}
