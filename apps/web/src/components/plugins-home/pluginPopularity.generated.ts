// AUTO-GENERATED — DO NOT EDIT BY HAND.
//
// Blended template popularity, used to order the plugin/example grid and the
// Home rail so the templates users actually reach for lead each category and
// sub-category (OPEND-449). Higher score = more popular; range [0, 1].
//
// How it is built (deterministic, creds-free transform):
//   score = 0.6 * norm(log1p(distinctUsers)) + 0.4 * norm(log1p(runs))
//   • window: trailing 28 days of `run_finished` events (by plugin_id)
//   • distinct users are the anti-gaming signal; runs add engagement depth
//   • log1p tames the head-template scale gap; min-max normalized over the
//     live-catalog template set so both metrics land in [0, 1]
//   • RETIRED plugins (absent from the live catalog) are dropped
//   • templates with no renderable preview are EXCLUDED — mode-seed entries
//     (e.g. the generic Live Artifact / HyperFrames options) live in the
//     composer mode picker, not the gallery, so usage must not float them up
//   • templates below 20 distinct users are OMITTED so thin-sample
//     tail templates keep their curated/visual fallback order
//
// Regenerate with: pnpm exec tsx scripts/refresh-plugin-popularity.ts --write
// Refreshed weekly by .github/workflows/refresh-plugin-popularity.yml.
// See pluginPopularity.RUNBOOK.md here.

export interface PluginPopularityMeta {
  readonly generatedAt: string;
  readonly windowDays: number;
  readonly weights: { readonly users: number; readonly runs: number };
  readonly minUsers: number;
  readonly count: number;
}

export const PLUGIN_POPULARITY_META: PluginPopularityMeta = {
  generatedAt: '2026-12-21',
  windowDays: 28,
  weights: { users: 0.6, runs: 0.4 },
  minUsers: 20,
  count: 34,
};

// Plugin id -> blended popularity score in [0, 1], most-popular first.
export const PLUGIN_POPULARITY: Readonly<Record<string, number>> = {
  'example-web-prototype': 1.0,
  'example-simple-deck': 0.8175,
  'example-web-clone': 0.737,
  'video-template-video-seedance-three-kingdoms-lyubu-yuanmen-archery': 0.5887,
  'example-critique': 0.5879,
  'video-template-seedance-2-0-15-second-cinematic-japanese-romance-short-film': 0.5795,
  'example-mobile-app': 0.5743,
  'example-open-design-landing': 0.5707,
  'example-velar-luxury-real-estate': 0.5407,
  'image-template-vr-headset-exploded-view-poster': 0.5387,
  'example-live-artifact': 0.5336,
  'video-template-3d-animated-boy-building-lego': 0.5272,
  'example-webgl-experience': 0.5139,
  'video-template-cinematic-east-asian-woman-hand-dance': 0.4972,
  'example-kanban-board': 0.4963,
  'example-motion-ui-morph': 0.4963,
  'example-dashboard': 0.4911,
  'image-template-social-media-post-vintage-sign-painter-sketch': 0.4848,
  'example-webgl-depth-gallery': 0.4828,
  'image-template-social-media-post-psg-transfer-announcement-poster': 0.4808,
  'example-gamified-app': 0.4731,
  'example-video-hyperframes': 0.4659,
  'example-motion-claude-design-team': 0.4631,
  'example-webgl-caustic-pool': 0.4614,
  'video-template-luxury-supercar-cinematic-narrative': 0.4517,
  'example-audio-jingle': 0.4488,
  'image-template-profile-avatar-cyberpunk-anime-portrait-with-neon-face-text': 0.4488,
  'example-fs-creative-voltage': 0.4455,
  'example-pm-spec': 0.4412,
  'example-webgl-aurora-veil': 0.4299,
  'example-resume-modern': 0.4272,
  'example-fs-editorial-forest': 0.4231,
  'example-image-poster': 0.4051,
  'example-social-carousel': 0.3863,
};

// Templates with no renderable preview — suppressed from the visual gallery
// grid so they never show as an empty letter card. They still reach users
// through the composer's mode picker. Repo-derived (baked manifest + on-disk
// `od.preview` entry existence), refreshed alongside the scores above.
export const PLUGIN_NO_PREVIEW: readonly string[] = [
  'example-dcf-valuation',
  'example-design-brief',
  'example-hatch-pet',
  'example-html-ppt',
  'example-hyperframes',
  'example-last30days',
  'example-pptx-html-fidelity-audit',
  'example-x-research',
];
