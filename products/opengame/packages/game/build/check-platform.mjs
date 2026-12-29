import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function unpackGame(directory) {
  const [archive] = JSON.parse(execFileSync("npm", ["pack", "./out/npm", "--json", "--pack-destination", directory],
    { encoding: "utf8", maxBuffer: 4 * 1024 * 1024 }));
  const tarball = join(directory, archive.filename);
  execFileSync("tar", ["-xzf", tarball, "-C", directory]);
  return { archive, tarball, root: join(directory, "package") };
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error("Pass the path to an od-platform checkout");
  const platform = resolve(process.argv[2]);
  const cli = fileURLToPath(new URL("./dist/od-app.js", import.meta.resolve("@opendesignai/dev-runtime/package.json")));
  const dir = mkdtempSync(join(tmpdir(), "game-platform-"));
  try {
    const { archive, root } = unpackGame(dir);
    // Resolve negotiated peers from the parent without adding files to the extracted package.
    symlinkSync(resolve("node_modules"), join(dir, "node_modules"), "junction");
    function run(command, ...flags) {
      const { status, stdout, stderr, error } = spawnSync(process.execPath,
        [cli, command, "--manifest", "open-design.json", ...flags],
        { cwd: root, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
      if (error) throw error;
      if (status !== 0) process.exitCode = 1;
      return { status, stdout: stdout.replaceAll(dir, "<unpack>"), stderr: stderr.replaceAll(dir, "<unpack>") };
    }
    console.log(JSON.stringify({
      integrity: archive.integrity,
      check: run("check", "--tier", "L2"),
      register: run("register", "--platform", platform, "--check"),
    }, null, 2));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
