import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyToolFile } from "./preflight.js";
import { atomicJson, fixturePaths, oldId, origin, prepareDirectories, snapshotProjects, validateFixture, verifyBundle } from "./fixture.js";

const require = createRequire(import.meta.url);
const [artifactUrl, sha512, checker, preflightSha256, ffmpeg, ffmpegSha256, cloudOrigin = origin] = process.argv.slice(2);
if (process.platform !== "darwin" || process.arch !== "arm64" || !artifactUrl || !/^[0-9a-f]{128}$/.test(sha512 ?? "") || !checker || !ffmpeg || !/^[a-f0-9]{64}$/.test(preflightSha256 ?? "") || !/^[a-f0-9]{64}$/.test(ffmpegSha256 ?? "")) {
  throw new Error("Usage (macOS arm64): migration-demo:build <loopback ZIP URL> <SHA512 hex> <checker.cjs> <checker SHA256> <ffmpeg> <ffmpeg SHA256>");
}
const url = new URL(artifactUrl);
if (url.protocol !== "http:" || url.hostname !== "127.0.0.1" || url.username || url.password || url.hash || url.search) {
  throw new Error("Use a loopback fixture artifact URL");
}
verifyToolFile(checker, preflightSha256!);
verifyToolFile(ffmpeg, ffmpegSha256!);
const root = mkdtempSync(join(realpathSync(tmpdir()), "od-inplace-demo-"));
const nextProfile = mkdtempSync(join(realpathSync(tmpdir()), "openmotion-migration-demo-"));
const config = { schema: 1, installationId: randomUUID(), artifactUrl, sha512, node: realpathSync(process.execPath), nextProfile, cloudOrigin, preflightSha256, ffmpegSha256 };
atomicJson(join(root, "fixture.json"), config);
const paths = fixturePaths(root);
prepareDirectories(paths);
cpSync(checker, paths.checker);
cpSync(ffmpeg, paths.ffmpeg);
chmodSync(paths.ffmpeg, 0o700);
atomicJson(paths.preview, snapshotProjects(paths));
const installedElectron = require("electron") as string;
const electronBundle = dirname(dirname(dirname(installedElectron)));
execFileSync("/usr/bin/ditto", [electronBundle, paths.active]);
// pnpm's store can flatten Electron framework symlinks. Normalize only the
// disposable bundle, just as the packaged mac assembly does.
const frameworks = join(paths.active, "Contents", "Frameworks");
for (const name of readdirSync(frameworks).filter(x => x.endsWith(".framework"))) {
  const framework = join(frameworks, name);
  const versions = join(framework, "Versions");
  const versionNames = readdirSync(versions).filter(x => x !== "Current");
  if (versionNames.length !== 1) throw new Error("Unexpected Electron framework layout");
  const version = versionNames[0]!;
  const makeLink = (target: string, path: string) => {
    rmSync(path, { recursive: true, force: true });
    symlinkSync(target, path);
  };
  makeLink(version, join(versions, "Current"));
  for (const entry of readdirSync(join(versions, version))) {
    if (entry !== "_CodeSignature") makeLink("Versions/Current/" + entry, join(framework, entry));
  }
}

const resource = join(paths.active, "Contents", "Resources", "app");
mkdirSync(resource);
const from = dirname(fileURLToPath(import.meta.url));
for (const name of ["ui.js", "fixture.js", "preflight.js", "preload.cjs"]) cpSync(join(from, name), join(resource, name));
writeFileSync(join(resource, "package.json"), JSON.stringify({ name: "open-design-migration-demo", type: "module", main: "ui.js", version: "0.27.4" }));
for (const name of ["helper.js", "fixture.js", "cloud.js", "preflight.js"]) cpSync(join(from, name), join(root, name));
writeFileSync(join(root, "package.json"), JSON.stringify({ type: "module" }));
const plist = join(paths.active, "Contents", "Info.plist");
for (const [key, value] of Object.entries({ CFBundleIdentifier: oldId, CFBundleName: "Open Design Demo", CFBundleDisplayName: "Open Design Demo" })) {
  execFileSync("/usr/libexec/PlistBuddy", ["-c", "Set :" + key + " " + value, plist]);
}
execFileSync("/usr/bin/codesign", ["--force", "--deep", "--sign", "-", paths.active], { stdio: "pipe" });
verifyBundle(paths.active, oldId);
atomicJson(paths.registry, {
  dock: { path: paths.active, owner: oldId }, shortcut: { path: paths.active, owner: oldId }, protocols: { od: oldId },
});
validateFixture(root);
const quote = (s: string) => "'" + s.replace(/'/g, "'\\''") + "'";
for (const [file, action] of [["Open Current.command", "open-current"], ["Restore Old.command", "restore"]]) {
  writeFileSync(join(root, file), "#!/bin/sh\nexec " + [config.node, paths.helper, action, root].map(quote).join(" ") + "\n", { mode: 0o700 });
}
console.log(root);
