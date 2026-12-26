import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createReadStream, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

// Supplied packages come from the caller's own run. Never accept a URL or fall back on a hash mismatch.
export async function verify(root, { path, sha256 }) {
  if (!/^[a-f0-9]{64}$/.test(sha256) || !path || isAbsolute(path)) throw Error("Expected relative package path and SHA-256");
  const file = realpathSync(join(root, path));
  const local = relative(realpathSync(root), file);
  if (local.startsWith("..") || isAbsolute(local)) throw Error("Package outside artifact");
  const hash = createHash("sha256");
  for await (const block of createReadStream(file)) hash.update(block);
  if (hash.digest("hex") !== sha256) throw Error("Package digest mismatch");
  return file;
}

export async function installer(target) {
  const mac = process.platform === "darwin";
  const supplied = process.env.OD_PACKAGES;
  if (supplied) {
    const path = await verify("packages-in", JSON.parse(supplied)[target]);
    return [mac ? "--dmg" : "--exe", path];
  }
  const out = resolve("out/rehearsal");
  mkdirSync(out, { recursive: true });
  execFileSync(process.execPath, ["packaging/internal/build.mjs", target], {
    env: { ...process.env, OD_INTERNAL_OUT: out }, timeout: 600000, stdio: "ignore",
  });
  const stage = join(out, "installer");
  if (mac) {
    const { buildDmg } = await import("../../packaging/rehearsal/dmg.mjs");
    const image = join(out, "internal.dmg");
    buildDmg({ app: join(stage, "payload/OpenDesign.app"), image, work: out, arch: process.arch,
      version: JSON.parse(readFileSync("apps/desktop/package.json")).version, seal() {},
      run: (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 180000 }) });
    return ["--dmg", image];
  }
  const { prepare, build } = await import("../../packaging/rehearsal/windows.mjs");
  prepare(stage, process.env.COMPILER, undefined, { fixture: true });
  build(stage, {}, () => {});
  return ["--fixture"];
}
