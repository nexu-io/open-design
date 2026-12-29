import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkArtwork } from "../../../fixtures/media.mjs";
import { downloadVerifiedBytes, mediaOrigin, mediaPrefix } from "../../../../../shared/repository-media.ts";
import lock from "../../../media.lock.json" with { type: "json" };

test("media aliases keep the attribution of the original artwork", () => {
  const figure = lock.files.find(file => file.path.endsWith("/genre-figure-strategy.webp"));
  const cover = lock.files.find(file => file.path.endsWith("/genre-strategy.webp"));
  assert.equal(cover.url, figure.url);
  assert.match(cover.license, /art\/SOURCES\.md/);
  const licenses = new Map();
  for (const { url, license, path } of lock.files) {
    if (licenses.has(url)) assert.equal(license, licenses.get(url), path);
    licenses.set(url, license);
  }
});

test("the npm build references the staged media objects and no inline Studio samples", async t => {
  const output = mkdtempSync(join(tmpdir(), "game-media-"));
  t.after(() => rmSync(output, { recursive: true, force: true }));
  execFileSync(process.execPath, ["build/prepare-media.mjs", output]);
  const staged = JSON.parse(readFileSync(join(output, "manifest.json"), "utf8"));
  assert.deepEqual(staged, lock);
  const dist = dirname(fileURLToPath(import.meta.resolve("@opendesignai/game/App")));
  checkArtwork(dist);
  const fetcher = async url => new Response(readFileSync(join(output, new URL(url).pathname)));
  for (const file of staged.files) {
    const ext = { "image/webp": "webp", "video/webm": "webm", "video/mp4": "mp4" }[file.contentType] ?? "svg";
    assert.equal(file.url, mediaOrigin + "/" + mediaPrefix + file.sha256 + "." + ext);
    // Sharp cannot measure video. Promo clips take their size from the poster.
    assert.ok((ext === "webm" || ext === "mp4" || (file.width > 0 && file.height > 0)) && file.license);
    await downloadVerifiedBytes(file.url, { ...file, fetcher });
  }
});
