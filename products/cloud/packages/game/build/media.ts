import { readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { normalizePath, type Plugin } from "vite";
import type { Plugin as CssPlugin } from "postcss";
import valueParser from "postcss-value-parser";
import { mediaDigest } from "../../../shared/repository-media.ts";
import { COMMUNITY_MORE_GAMES, CURATED_COMMUNITY_SHOWCASE } from "../../../shared/community-games.ts";
import { inlineArtwork, mediaUrl, root } from "./media-path.ts";
import lock from "../media.lock.json" with { type: "json" };

const community = normalizePath(resolve(root, "studio/src/motion/game/community")) + "/";
const credited = new Set([...CURATED_COMMUNITY_SHOWCASE, ...COMMUNITY_MORE_GAMES].map(item => community + item.id + ".webp"));
const assets = new Map(lock.files.map(file => [normalizePath(resolve(root, file.path)), file]));

function lockedUrl(path: string) {
  const file = assets.get(normalizePath(path));
  if (!file) throw new Error("Unregistered Game media: " + path);
  const bytes = readFileSync(path);
  if (bytes.length !== file.bytes || mediaDigest(bytes) !== file.sha256 || file.url !== mediaUrl(file.path, file.sha256)) {
    throw new Error("Stale Game media lock: " + file.path);
  }
  return file.url;
}

export function gameMedia(): Plugin {
  return {
    name: "game:media",
    enforce: "pre",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "notices/media.lock.json", source: JSON.stringify(lock) });
    },
    load(id) {
      const [file, query] = id.split("?");
      if (!/\.(?:webp|svg|avif|m4a|webm|mp4)$/.test(file) || (query && !["url", "url&no-inline"].includes(query))) return;
      if (inlineArtwork.has(normalizePath(relative(root, file)))) return;
      // The community glob also sees retired covers with no corresponding card.
      if (file.startsWith(community) && !credited.has(file)) return "export default null;";
      this.addWatchFile(file);
      return "export default " + JSON.stringify(lockedUrl(file));
    },
  };
}

// Resolve against the declaring stylesheet before Vite library mode inlines it.
export function gameMediaCss(): CssPlugin {
  return {
    postcssPlugin: "game:media-css",
    Once(root) {
      root.walkDecls(decl => {
        // Only background images use the CDN. Let Vite inline masks.
        if (!/^background(?:-image)?$/i.test(decl.prop) || !decl.value.includes("url(")) return;
        const value = valueParser(decl.value);
        value.walk(node => {
          if (node.type !== "function" || node.value !== "url") return;
          const url = node.nodes[0];
          if (!url || !/^\.{1,2}\/.*\.(?:webp|svg|avif|m4a)$/.test(url.value)) return;
          const file = decl.source?.input.file;
          if (!file) throw decl.error("Missing Game media origin");
          url.value = lockedUrl(resolve(dirname(file), url.value));
        });
        decl.value = value.toString();
      });
    },
  };
}
