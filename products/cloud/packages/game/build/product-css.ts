import type { AtRule, Plugin } from "postcss";
import selectorParser from "postcss-selector-parser";
import valueParser from "postcss-value-parser";
import tokens from "../../design-system/tokens.json" with { type: "json" };

// @ts-ignore TypeScript 7 calls the Selector type in postcss-selector-parser circular (TS5115); 5.9 accepts it.
const scope = selectorParser().astSync(':where([data-od-product="game"])').first.first;
const host = selectorParser().astSync("[data-motion-ui]").first.first;

// Import shared recipes in their original order without the rest of Studio
// (account, settings, navigation chrome, media workbenches and scrollbars).
const controls = new Set([
  "avatar", "badge", "button", "choice-tile", "control-row", "creation-icon", "creation-wave",
  "dialog", "empty", "eyebrow", "field", "filter-pill", "icon-button", "label", "menu-label",
  "menu-panel", "muted", "nav-item", "opendesign-mark", "parameter-choices", "parameter-popover",
  "platform-icon", "provider-avatar", "search-field", "segmented", "select", "selection-panel",
]);

function retainControls(layer: AtRule) {
  layer.walkAtRules(/keyframes$/, (rule) => {
    if (rule.params !== "om-creation-wave") rule.remove();
  });
  layer.walkRules((rule) => {
    if (rule.parent?.type === "atrule" && /keyframes$/.test(rule.parent.name)) return;
    if (rule.some(node => node.type === "decl" && node.prop === "--design-card")) return;
    const selectors = rule.selectors.filter(selector => {
      if (layer.params === "game-home-controls") return selector.startsWith("[data-motion-studio] .om-button");
      if (selector.startsWith("[data-menu-panel]")) return true;
      const name = selector.match(/\.om-([\w-]+)/)?.[1];
      if (name) return controls.has(name) || name.startsWith("select-") || name.startsWith("choice-tile-");
      return /:focus-visible|\.hf-od-field|\.studio-tooltip/.test(selector);
    });
    if (selectors.length) rule.selectors = selectors;
    else rule.remove();
  });
  if (layer.nodes) layer.replaceWith(...layer.nodes);
}

const promoMaterialFallbacks: Record<string, string> = {
  "promo-vivid-bg": `radial-gradient(ellipse 114% 78% at 50% 112%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-glow"]}, ${tokens.shared["promo-green-halo"]}) 90%, transparent) 0%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-mid"]}, ${tokens.shared["promo-green-glow"]}) 68%, transparent) 28%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-base"]}, ${tokens.shared["promo-green-mid"]}) 32%, transparent) 56%, transparent 94%), linear-gradient(180deg, light-dark(${tokens.shared["promo-green-light-soft"]}, ${tokens.shared["promo-green-dark-card"]}) 20%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-base"]}, ${tokens.shared["promo-green-deep"]}) 64%, transparent) 60%, light-dark(${tokens.shared["promo-green-light-vivid-base"]}, ${tokens.shared["promo-green-glow"]}) 100%)`,
  "promo-strip-bg": `radial-gradient(ellipse 108% 60% at 50% 112%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-glow"]}, ${tokens.shared["promo-green-halo"]}) 72%, transparent) 0%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-mid"]}, ${tokens.shared["promo-green-glow"]}) 42%, transparent) 32%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-base"]}, ${tokens.shared["promo-green-mid"]}) 16%, transparent) 60%, transparent 86%), linear-gradient(180deg, light-dark(${tokens.shared["neutral-n0"]}, ${tokens.shared["promo-green-dark-base"]}) 30%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-soft"]}, ${tokens.shared["promo-green-glow"]}) 20%, light-dark(${tokens.shared["promo-green-light-soft"]}, ${tokens.shared["promo-green-dark-base"]})) 66%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-base"]}, ${tokens.shared["promo-green-glow"]}) 36%, light-dark(${tokens.shared["promo-green-light-base"]}, ${tokens.shared["promo-green-dark-base"]})) 100%)`,
  "promo-max-card-bg": `radial-gradient(ellipse 116% 56% at 50% 104%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-glow"]}, ${tokens.shared["promo-green-halo"]}) 90%, transparent) 0%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-mid"]}, ${tokens.shared["promo-green-glow"]}) 70%, transparent) 28%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-base"]}, ${tokens.shared["promo-green-mid"]}) 38%, transparent) 54%, transparent 92%), linear-gradient(180deg, light-dark(${tokens.shared["neutral-n0"]}, ${tokens.shared["promo-green-dark-card"]}) 44%, color-mix(in srgb, light-dark(${tokens.shared["promo-green-light-soft"]}, ${tokens.shared["promo-green-deep"]}) 52%, transparent) 72%, light-dark(${tokens.shared["promo-green-light-vivid-base"]}, ${tokens.shared["promo-green-glow"]}) 100%)`,
};

function resolvePromoFallback(role: string): string | null {
  if (Object.hasOwn(tokens.shared, role)) {
    return tokens.shared[role as keyof typeof tokens.shared];
  }
  if (Object.hasOwn(tokens.themes.light, role) && Object.hasOwn(tokens.themes.dark, role)) {
    const light = tokens.themes.light[role as keyof typeof tokens.themes.light];
    const dark = tokens.themes.dark[role as keyof typeof tokens.themes.dark];
    return `light-dark(${light}, ${dark})`;
  }
  if (Object.hasOwn(promoMaterialFallbacks, role)) {
    return promoMaterialFallbacks[role]!;
  }
  return null;
}

export function productCss(): Plugin {
  return {
    postcssPlugin: "game:product-css",
    Once(root) {
      root.walkAtRules("layer", (rule) => {
        if (rule.params === "theme") rule.walkDecls(/^--timeline-/, decl => { decl.remove(); });
        if (rule.params === "game-controls" || rule.params === "game-home-controls") retainControls(rule);
      });
      const names = new Map<string, string>();
      root.walkAtRules((rule) => {
        // Tailwind's legacy @property fallback emits a universal reset.
        if (rule.name === "layer" && rule.params === "properties") {
          rule.remove();
          return;
        }
        if (/^(?:-webkit-)?keyframes$/i.test(rule.name)) names.set(rule.params, "game-" + rule.params);
        else if (rule.name === "property") names.set(rule.params, "--game-" + rule.params.slice(2));
        else return;
        rule.params = names.get(rule.params)!;
      });
      root.walkDecls((decl) => {
        if (names.has(decl.prop)) decl.prop = names.get(decl.prop)!;
        if (!decl.value.includes("var(") && !/(?:^|-)(?:animation(?:-name)?|transition(?:-property)?)$/i.test(decl.prop)) return;
        const animation = /(?:^|-)animation(?:-name)?$/i.test(decl.prop);
        const parsed = valueParser(decl.value);
        parsed.walk((node) => {
          // The shell alias table lacks these newer roles. Use the shared,
          // theme, or promo material design source until the shell supplies them.
          if (node.type === "function" && node.value === "var" && node.nodes.length === 1) {
            const role = node.nodes[0].value.match(/^--motion-(creation-home-[\w-]+|yearend-arcade-[\w-]+|promo-[\w-]+|radius-step-16|weight-step-650)$/)?.[1];
            const fallback = role ? resolvePromoFallback(role) : null;
            if (fallback) {
              node.nodes.push(...valueParser(", " + fallback).nodes);
              return false;
            }
          }
          if (node.type !== "word" || !names.has(node.value)) return;
          if (animation || node.value.startsWith("--")) node.value = names.get(node.value)!;
        });
        decl.value = parsed.toString();
      });
      root.walkRules((rule) => {
        for (let parent = rule.parent; parent && parent.type !== "root"; parent = parent.parent) {
          if (parent.type === "rule" || (parent.type === "atrule" && /keyframes$/i.test(parent.name))) return;
        }
        // Studio owns the document reset and first paint. Keep those off the mounted root.
        if (rule.source?.input.file?.replaceAll("\\", "/").endsWith("/design-system/loading.css") &&
            /#root|^html\b|^body\b/.test(rule.selector)) {
          rule.remove();
          return;
        }
        const selectors = selectorParser().astSync(rule.selector);
        selectors.walkPseudos((node) => {
          if (node.value === ":root") node.replaceWith(host.clone());
        });
        selectors.walkTags((node) => {
          if (node.value === "html" || node.value === "body") node.replaceWith(host.clone());
        });
        selectors.each((selector) => {
          const first = selector.first;
          if (first.type === "nesting" || first.toString() === scope.toString()) return;
          if (first.type === "attribute" && first.attribute === "data-od-product" &&
              first.operator === "=" && first.value === "game") return;
          selector.prepend(selectorParser.combinator({ value: " " }));
          selector.prepend(scope.clone());
        });
        rule.selector = selectors.toString();
      });
    },
  };
}
