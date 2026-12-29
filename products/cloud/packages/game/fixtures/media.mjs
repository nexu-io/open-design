import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import postcss from "postcss";
import { mediaOrigin } from "../../../shared/repository-media.ts";
import lock from "../media.lock.json" with { type: "json" };

export function checkArtwork(dist) {
  assert.deepEqual(JSON.parse(readFileSync(join(dist, "notices/media.lock.json"), "utf8")), lock);
  const files = readdirSync(dist, { recursive: true });
  const urls = new Set();
  const videos = new Set(lock.files.filter(file => file.contentType.startsWith("video/")).map(file => file.url));
  const maskSelectors = new Set();
  for (const name of files) {
    assert.doesNotMatch(name, /\.(?:svg|webp|avif|m4a|webm|mp4)$/);
    if (!/\.(?:js|css)$/.test(name)) continue;
    const text = readFileSync(join(dist, name), "utf8");
    if (name.endsWith(".css")) {
      postcss.parse(text).walkDecls(/^(?:-webkit-)?mask(?:-image)?$/, decl => {
        if (!decl.value.includes("url(")) return;
        assert.ok(!decl.value.includes(mediaOrigin), decl.prop);
        assert.match(decl.value, /url\(["']?data:image\/svg\+xml/);
        maskSelectors.add(decl.parent.selector);
      });
    }
    // Other catalogs also link videos on this origin. Only the locked promo clips are Game media.
    for (const [url, extension] of text.matchAll(/https:\/\/releases\.open-design\.ai\/open-game\/media\/sha256\/[\da-f]+\.(svg|webp|webm|mp4)/g)) {
      if (extension === "svg" || extension === "webp" || videos.has(url)) urls.add(url);
    }
  }
  const selectors = [...maskSelectors].join("\n");
  assert.match(selectors, /\.om-opendesign-mark\b/);
  assert.match(selectors, /\.om-game-board-thumb-placeholder\b/);
  assert.deepEqual(urls, new Set(lock.files.map(file => file.url)));
}
