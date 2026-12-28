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
  generatedAt: '2026-12-28',
  windowDays: 28,
  weights: { users: 0.6, runs: 0.4 },
  minUsers: 20,
  count: 26,
};

// Plugin id -> blended popularity score in [0, 1], most-popular first.
export const PLUGIN_POPULARITY: Readonly<Record<string, number>> = {
  'example-web-prototype': 1.0,
  'example-simple-deck': 0.7994,
  'example-web-clone': 0.7257,
  'example-mobile-app': 0.5913,
  'video-template-video-seedance-three-kingdoms-lyubu-yuanmen-archery': 0.5783,
  'example-critique': 0.5703,
  'video-template-seedance-2-0-15-second-cinematic-japanese-romance-short-film': 0.5691,
  'example-open-design-landing': 0.5529,
  'example-velar-luxury-real-estate': 0.5496,
  'video-template-3d-animated-boy-building-lego': 0.5441,
  'example-live-artifact': 0.5336,
  'image-template-vr-headset-exploded-view-poster': 0.5254,
  'example-dashboard': 0.4954,
  'image-template-social-media-post-vintage-sign-painter-sketch': 0.4863,
  'image-template-social-media-post-psg-transfer-announcement-poster': 0.4799,
  'example-webgl-experience': 0.4789,
  'example-motion-ui-morph': 0.4734,
  'video-template-cinematic-east-asian-woman-hand-dance': 0.4686,
  'example-gamified-app': 0.4664,
  'example-kanban-board': 0.4646,
  'video-template-luxury-supercar-cinematic-narrative': 0.4592,
  'example-video-hyperframes': 0.4586,
  'example-webgl-caustic-pool': 0.4568,
  'example-webgl-depth-gallery': 0.4533,
  'image-template-profile-avatar-cyberpunk-anime-portrait-with-neon-face-text': 0.4346,
  'example-audio-jingle': 0.432,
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
