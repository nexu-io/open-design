import { resolve } from "node:path";
import { normalizePath, type Plugin } from "vite";

const agent = normalizePath(resolve(import.meta.dirname, "../../../studio/src/super-agent"));
const consumers = new Set([agent + "/ModeResourceShowcase.tsx", agent + "/studioPromptStarters.ts"]);
const omitted = "\0game:omitted-sample";

// Only the reviewed mixed-mode modules import these non-Game posters directly.
// Leave imports from every other consumer subject to the normal graph checks.
export function omitStudioSamples(): Plugin {
  return {
    name: "game:omit-studio-samples",
    enforce: "pre",
    resolveId(id, importer) {
      if (!importer) return;
      if (normalizePath(importer) === agent + "/modeResourceCards.ts") {
        return /^\.\.\/motion\/scene-art\/(?:apollo-11|speaker-room|speaker-studio)\.webp$/.test(id) ? omitted : undefined;
      }
      if (!consumers.has(normalizePath(importer))) return;
      // The media view uses these five covers only for Motion previews.
      if (normalizePath(importer) === agent + "/ModeResourceShowcase.tsx" &&
          /^\.\.\/scenario\/ad-templates\/(?:trend-glacier-sneaker|curated-s-fragrance-duo|trend-honey-oil-drip|tpl-northline-editorial-bag|curated-s-eyewear-film)\.webp$/.test(id)) return omitted;
      // The Create homepage is standalone-only. The Game tab uses its locked starter thumbnail.
      if (normalizePath(importer) === agent + "/studioPromptStarters.ts" &&
          (id === "../../../templates/games/apex-drift-3d/cover.webp" || id === "./starter-thumbs/velar.webp" ||
           id === "./art/home-launch.webp" || /^\.\/art\/example-(?:aesthetics|brand|detail)\.webp$/.test(id))) return omitted;
      if (/^\.\.\/(?:motion\/scene-art|scenario\/stage-art)\/[\w/-]+\.webp$/.test(id) ||
          id === "../motion/bf-upgrade-background.webp" ||
          id === "../motion/black-friday-modal/magi2-planet-poster.webp" ||
          id === "./starter-thumbs/launch-film.webp" || id === "./starter-thumbs/brand-site.webp") return omitted;
    },
    load(id) {
      if (id === omitted) return 'export default "";';
    },
  };
}
