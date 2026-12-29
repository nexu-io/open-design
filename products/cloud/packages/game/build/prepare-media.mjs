import assert from "node:assert/strict";
import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import sharp from "sharp";
import { normalizePath } from "vite";
import { mediaDigest } from "../../../shared/repository-media.ts";
import { COMMUNITY_MORE_GAMES, CURATED_COMMUNITY_SHOWCASE } from "../../../shared/community-games.ts";
import { inlineArtwork, mediaUrl, root } from "./media-path.ts";

const creators = new Map([...CURATED_COMMUNITY_SHOWCASE, ...COMMUNITY_MORE_GAMES].map(item => [item.id, item]));
// The same artwork can be both a genre cover and a figure.
const art = "studio/src/motion/game/art";
const creditedFigures = new Set(["horror", "platformer", "racing", "strategy"].map(genre =>
  mediaDigest(readFileSync(resolve(root, art, `genre-figure-${genre}.webp`)))));
const sources = [
  "packages/design-system/{providers,providers/models,platforms,brand}/*.svg",
  "studio/src/motion/game/{art,community}/*.webp",
  "studio/src/super-agent/art/{brass-screw,pegboard,wooden-plank}.webp",
  "studio/src/super-agent/starter-thumbs/{apex-drift-3d,archero-bow-legend,ninja-parkour-run,watermelon-merge-3d}.webp",
];
const videoTypes = { webm: "video/webm", mp4: "video/mp4" };

function licenseSource(path, sha256) {
  if (path.includes("/starter-thumbs/")) {
    const id = basename(path, ".webp");
    return "Starter thumbnail, see template cover in templates/games/" + id + "/provenance.json";
  }
  if (path.startsWith("templates/")) {
    const source = path.replace("cover.webp", "provenance.json");
    const { files } = JSON.parse(readFileSync(resolve(root, source), "utf8"));
    const cover = files.find(file => file.path === "cover.webp");
    assert.equal(cover.sha256, sha256, source);
    return cover.license + " in " + source;
  }
  for (const family of ["providers", "platforms"]) {
    if (path.startsWith("packages/design-system/" + family + "/")) return "packages/design-system/" + family + "/NOTICE.md";
  }
  if (path.includes("/brand/")) return "packages/design-system/brand/BRANDKIT.md";
  if (path.includes("/community/")) {
    const creator = creators.get(basename(path, ".webp"));
    return creator ? "Creator credit only: " + creator.author + " " + creator.postUrl : null;
  }
  if (path.startsWith(art + "/") && creditedFigures.has(sha256)) {
    return "LICENSE and " + art + "/SOURCES.md";
  }
  return "LICENSE (repository default)";
}

const output = process.argv[2];
const files = [];
for (const path of globSync(sources, { cwd: root }).map(normalizePath).sort()) {
  if (inlineArtwork.has(path)) continue;
  const data = readFileSync(resolve(root, path));
  const sha256 = mediaDigest(data);
  const license = licenseSource(path, sha256);
  if (!license) continue;
  const url = mediaUrl(path, sha256);
  const video = videoTypes[path.split(".").pop()];
  if (video) {
    // Sharp does not read video. The promo layout sizes each clip from its poster.
    files.push({ path, sha256, bytes: data.length, contentType: video, license, url });
    continue;
  }
  const { width, height, format } = await sharp(data).metadata();
  assert.ok(width && height && (format === "svg" || format === "webp"), path);
  const contentType = format === "svg" ? "image/svg+xml" : "image/webp";
  files.push({ path, sha256, bytes: data.length, contentType, width, height, license, url });
}
const manifest = { schemaVersion: 1, files };
const lock = resolve(import.meta.dirname, "../media.lock.json");
if (output) {
  assert.deepEqual(manifest, JSON.parse(readFileSync(lock, "utf8")), "Refresh and review the Game media lock first");
  for (const { path, url } of files) {
    const target = resolve(output, new URL(url).pathname.slice(1));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(resolve(root, path)));
  }
  writeFileSync(resolve(output, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
} else {
  writeFileSync(lock, JSON.stringify(manifest, null, 2) + "\n");
}
