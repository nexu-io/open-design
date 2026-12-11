import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { identity } from "./entrances.js";
import { digest } from "./transaction.js";
import type { Artifacts } from "./native.js";

// Local, explicitly selected compiler image; no feed, upload, or signing.
// Compile fixtures as Win32 NSIS PE executables from Linux/arm64.
function main() {
  const [source, output, compilerImage] = process.argv.slice(2);
  if (!source || !output || !compilerImage) throw new Error("Expected <windows source dir> <fresh output dir> <local NSIS compiler image>");
  const src = realpathSync(source);
  const out = resolve(output);
  mkdirSync(out);
  const artifacts: Partial<Artifacts> = { schema: 1 };
  const sha = (name: string) => digest(readFileSync(join(out, name)));
  function compile(script: string, defines: Record<string, string>) {
    execFileSync("docker", ["run", "--rm", "--network", "none", "--pull", "never", "-v", join(src, "nsis") + ":/src:ro",
      "-v", out + ":/out", compilerImage!, "makensis", "-NOCD", "-WX",
      ...Object.entries(defines).map(([key, value]) => "-D" + key + "=" + value), "/src/" + script], { stdio: "inherit" });
  }
  for (const version of ["old", "next"] as const) {
    const { exe, uninstall } = identity[version];
    compile("app.nsi", { OUTPUT: "/out/" + exe, VERSION: version });
    compile("uninstall.nsi", { OUTPUT: "/out/" + uninstall });
    const installer = version + "-stage.exe";
    compile("stage.nsi", { OUTPUT: "/out/" + installer, APPNAME: exe, APPFILE: "/out/" + exe,
      UNINSTALLNAME: uninstall, UNINSTALLFILE: "/out/" + uninstall });
    artifacts[version] = { installer: sha(installer), files: { [exe]: sha(exe), [uninstall]: sha(uninstall) } };
  }
  writeFileSync(join(out, "artifacts.json"), JSON.stringify(artifacts, null, 2) + "\n");
  const helper = join(out, "helper");
  mkdirSync(helper);
  for (const name of ["native.js", "entrances.js", "transaction.js"]) {
    copyFileSync(fileURLToPath(new URL("./" + name, import.meta.url)), join(helper, name));
  }
  copyFileSync(join(src, "native-bridge.ps1"), join(helper, "native-bridge.ps1"));
  writeFileSync(join(helper, "package.json"), '{"type":"module"}\n');
}
main();
