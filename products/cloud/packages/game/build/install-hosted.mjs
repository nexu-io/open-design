// Run in a clean checkout. Only the browser dependencies are needed for a
// hosted build. The standalone runtime still uses its normal SDK installation.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

// npm_execpath can also come from Yarn or pnpm. Standard Node installations
// include the npm CLI even where the executable on PATH is a Windows shim.
export function npmEntry(candidate) {
  if (candidate && isAbsolute(candidate) && basename(candidate) === "npm-cli.js") return candidate;
  return join(dirname(process.execPath),
    process.platform === "win32" ? "node_modules/npm/bin/npm-cli.js" : "../lib/node_modules/npm/bin/npm-cli.js");
}

function project(directory, standalone) {
  const read = name => JSON.parse(readFileSync(join(directory, name), "utf8"));
  const manifest = read("package.json");
  const lock = read("package-lock.json");
  for (const key of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    assert.deepEqual(manifest[key], lock.packages[""][key], "Outdated lockfile for " + manifest.name + " " + key);
  }
  if (standalone) {
    // The cloud SDKs are optional dependencies from a private registry; hosted builds never need them.
    for (const sdk of ["@powerformer-internal/pilot-sdk", "@powerformer-internal/shelf-sdk"]) {
      assert.ok(Object.hasOwn(manifest.optionalDependencies ?? {}, sdk), "Check the standalone SDK dependencies");
      delete manifest.optionalDependencies[sdk];
      delete lock.packages[""].optionalDependencies[sdk];
      delete lock.packages["node_modules/" + sdk];
    }
    for (const target of [manifest, lock.packages[""]]) {
      if (!Object.keys(target.optionalDependencies).length) delete target.optionalDependencies;
    }
  }
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!name || entry.inBundle) continue;
    assert.ok(entry.resolved?.startsWith("https://registry.npmjs.org/") && entry.integrity,
      "Hosted installation needs a public, integrity-locked dependency: " + name);
  }
  return { manifest, lock };
}

function install() {
  const root = resolve(import.meta.dirname, "../../..");
  const game = join(root, "packages/game");
  const modules = join(root, "node_modules");
  const gameModules = join(game, "node_modules");
  assert.ok(!existsSync(modules) && !existsSync(gameModules), "Use a clean checkout for hosted installation");
  const projects = [project(root, true), project(game, false)];
  const npm = npmEntry(process.env.npm_execpath);
  const staging = mkdtempSync(join(root, ".game-install-"));
  try {
    // Each staged project has its own manifest and empty npm configuration.
    // Keep public cache settings without inheriting registry overrides or auth.
    const allowed = /^(PATH|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|TMPDIR|TMP|TEMP|SystemRoot|windir|ComSpec|PATHEXT|LANG|LC_ALL|npm_config_cache|npm_config_offline)$/i;
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.test(key)));
    for (const key of ["userconfig", "globalconfig"]) {
      const path = join(staging, key + ".npmrc");
      writeFileSync(path, "");
      env["npm_config_" + key] = path;
    }
    const [rootStage, gameStage] = projects.map(({ manifest, lock }, index) => {
      const cwd = join(staging, index === 0 ? "root" : "game");
      mkdirSync(cwd);
      writeFileSync(join(cwd, "package.json"), JSON.stringify(manifest));
      writeFileSync(join(cwd, "package-lock.json"), JSON.stringify(lock));
      execFileSync(process.execPath, [npm, "ci", "--ignore-scripts", "--include=dev", "--include=optional",
        "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org/"], { cwd, env, stdio: "inherit" });
      assert.ok(!existsSync(join(cwd, "node_modules/@powerformer-internal")), "Unexpected standalone SDK");
      return join(cwd, "node_modules");
    });
    renameSync(rootStage, modules);
    try {
      renameSync(gameStage, gameModules);
    } catch (error) {
      renameSync(modules, rootStage);
      throw error;
    }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) install();
