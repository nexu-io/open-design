import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, createReadStream, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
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

export async function installer(target, native = false, edge = false, wakeId) {
  const mac = process.platform === "darwin";
  const supplied = !native && !edge && process.env.OD_PACKAGE_PATH;
  if (supplied || (!native && !edge && process.env.OD_PACKAGE_SHA256)) {
    const path = await verify("out/rehearsal", { path: supplied, sha256: process.env.OD_PACKAGE_SHA256 });
    return [mac ? "--dmg" : "--exe", path];
  }
  const out = resolve("out/rehearsal");
  mkdirSync(out, { recursive: true });
  execFileSync(process.execPath, ["packaging/internal/build.mjs", target], {
    env: { ...process.env, OD_INTERNAL_OUT: out }, timeout: 600000, stdio: "ignore",
  });
  process.env.OD_INTERNAL_OUT = out;
  const stage = join(out, "installer");
  if (native && mac) return [];
  if (mac) {
    const { buildDmg } = await import("../../packaging/rehearsal/dmg.mjs");
    const image = join(out, "internal.dmg");
    buildDmg({ app: join(stage, "payload/OpenDesign.app"), image, work: out, arch: process.arch,
      version: JSON.parse(readFileSync("apps/desktop/package.json")).version, seal() {},
      run: (cmd, ...args) => execFileSync(cmd, args, { encoding: "utf8", timeout: 180000 }) });
    if (edge) {
      process.env.OD_MAC_DMG = image;
      return [];
    }
    return ["--dmg", image];
  }
  const { prepare, build } = await import("../../packaging/rehearsal/windows.mjs");
  const { inventory } = await import("../../packaging/internal/inventory.mjs");
  function unsigned(dir, version) {
    const payload = join(dir, "payload");
    const file = join(payload, "resources/app/package.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file)), version }));
    writeFileSync(join(dir, "files.json"), JSON.stringify(inventory(payload)));
    prepare(dir, process.env.COMPILER, undefined, { fixture: true });
    build(dir, { SIGNTOOL: "signtool.exe" }, () => {});
  }
  if (wakeId) {
    if (process.env.RUNNER_ENVIRONMENT !== "github-hosted" || !/^[0-9a-f-]{36}$/.test(wakeId)) throw Error("Invalid fixture");
    const app = join(stage, "payload/resources/app");
    const observer = readFileSync("apps/desktop/tests/regression/journey/windows/wake-observe.mjs", "utf8");
    writeFileSync(join(app, "wake-observe.mjs"), observer.replace("@RUN@", wakeId));
    const entry = join(app, "internal.mjs");
    writeFileSync(entry, "import './wake-observe.mjs';\n" + readFileSync(entry, "utf8"));
  }
  if (!native) {
    // Same code, two fixture versions. Never use these as historical release evidence.
    const previous = join(out, "previous");
    cpSync(stage, previous, { recursive: true });
    unsigned(previous, "1.0.0-beta.3");
  }
  unsigned(stage, "1.0.0-beta.4");
  if (native || edge) return [];
  // The installer build already checked this archive against the pinned Electron digest.
  const stock = join(out, "stock");
  execFileSync("7z.exe", ["x", "-y", join(out, "runtime/electron.zip"), "-o" + stock],
    { timeout: 60000, stdio: "ignore" });
  return ["--fixture", "--mutations", "--smoke", "--electron", join(stock, "electron.exe")];
}
