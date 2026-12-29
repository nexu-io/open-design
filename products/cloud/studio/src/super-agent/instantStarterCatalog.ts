import type { DesignScenarioId } from '../../../shared/design-project';
import type { SuperAgentIntent } from '../../../shared/super-agent';
import {
  DEFAULT_RANDOM_INSPIRATION_IDS,
  DESIGN_SCENARIO_INSPIRATIONS,
  HOME_PLACEHOLDER_IDS,
  HOME_PLACEHOLDER_PROMPTS,
  MOTION_PLACEHOLDER_PROMPTS,
  RANDOM_INSPIRATIONS,
  type PromptStarterStudio,
} from './studioPromptStarters';
import { DESIGN_MODULE_EXAMPLE_PROMPTS, type DesignDeckModuleId } from './DesignModuleDeck';
import type { SuperAgentCreationModeId } from './ModeResourceShowcase';

export type InstantStarterDeliverable =
  | {
      kind: 'design';
      templateId: string;
      scenario: DesignScenarioId;
      titleEn: string;
      modeId: SuperAgentCreationModeId;
      intent: SuperAgentIntent;
      stepEn: string;
      replyEn: string;
      customizePromptEn: string;
    }
  | {
      kind: 'motion';
      templateId: string;
      videoUrl: string;
      titleEn: string;
      modeId: SuperAgentCreationModeId;
      intent: SuperAgentIntent;
      stepEn: string;
      replyEn: string;
      customizePromptEn: string;
    }
  | {
      kind: 'game';
      gameId: string;
      orientation: 'portrait' | 'landscape';
      titleEn: string;
      modeId: SuperAgentCreationModeId;
      intent: SuperAgentIntent;
      stepEn: string;
      replyEn: string;
      customizePromptEn: string;
    }
  | {
      kind: 'text';
      poolKey: 'viral_ideas' | 'capabilities' | 'hook_breakdown';
      intent: SuperAgentIntent;
    };


export type StarterBindingSpec = {
  id: string;
  studio: PromptStarterStudio;
  /** Canonical EN / ZH source prompts to match against (also matched via i18n translateFn). */
  canonicalEn: string;
  canonicalZh?: string;
  deliverable: InstantStarterDeliverable;
};

const DESIGN_PITCH_DECK: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'deck-swiss-international',
  scenario: 'deck',
  titleEn: 'Demo Day Pitch Deck (8 Slides)',
  modeId: 'design',
  intent: 'slides',
  stepEn: 'Loading interactive Demo Day pitch deck template…',
  replyEn: 'Here is a live **Demo Day Fundraising Pitch Deck** in the preview pane on the right. Every slide uses clean executive hierarchy and is ready to customize with your own story and export to `.pptx`.',
  customizePromptEn: 'Customize this Demo Day pitch deck template with my own startup topic, metrics, and brand palette.',
};

const DESIGN_LIVE_DASHBOARD: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'live-dashboard',
  scenario: 'live-artifact',
  titleEn: 'SaaS Team & Revenue Live Dashboard',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading interactive SaaS live dashboard template…',
  replyEn: 'Your **interactive SaaS Team & Revenue Dashboard** is live on the right. Explore the KPI cards and charts directly, then plug in your own metrics or brand styling whenever you are ready.',
  customizePromptEn: 'Customize this live SaaS dashboard template with my own business KPIs, channels, and color theme.',
};

const DESIGN_XHS_CAROUSEL: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'card-xiaohongshu',
  scenario: 'mobile-app',
  titleEn: '4:5 Editorial Social Carousel Cards',
  modeId: 'design',
  intent: 'poster',
  stepEn: 'Loading 4:5 editorial social carousel template…',
  replyEn: 'Your **4:5 Editorial Social Carousel** is open on the right. Every card has balanced typography and safe margins ready for social publishing—swap in your own topic or product photos next.',
  customizePromptEn: 'Remix this 4:5 editorial social carousel with my own topic, headlines, and brand colors.',
};

const DESIGN_BRAND_SITE: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'velar-luxury-real-estate',
  scenario: 'prototype',
  titleEn: 'Minimalist Brand Launch Website',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading interactive brand launch website template…',
  replyEn: 'An **interactive minimalist brand launch site** is live on the right—scroll through the storytelling sections and animations, then swap in your brand name, product imagery, and CTA.',
  customizePromptEn: 'Customize this interactive brand website with my product name, story, visuals, and launch CTA.',
};

const DESIGN_SWISS_DECK: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'deck-swiss-international',
  scenario: 'deck',
  titleEn: 'Swiss International Strategy Deck',
  modeId: 'design',
  intent: 'slides',
  stepEn: 'Loading Swiss International grid deck template…',
  replyEn: 'Opened the **Swiss International Strategy Deck** on the right. Browse the 16-column grid slides, then customize it with your actual deck outline.',
  customizePromptEn: 'Customize this Swiss International strategy deck with my presentation outline and key numbers.',
};

const DESIGN_SOCIAL_ANALYTICS: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'social-media-dashboard',
  scenario: 'prototype',
  titleEn: 'Social Growth & Analytics Dashboard',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading social growth analytics dashboard template…',
  replyEn: 'Your **Social Growth & Analytics Dashboard** is ready in the preview pane on the right. Inspect the channel metrics and charts, then tailor it to your channels.',
  customizePromptEn: 'Adapt this social analytics dashboard with my own social channels, metrics, and visual theme.',
};

const DESIGN_SOCIAL_CAROUSEL: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'social-carousel',
  scenario: 'mobile-app',
  titleEn: '3-Slide Editorial Social Carousel',
  modeId: 'design',
  intent: 'poster',
  stepEn: 'Loading 3-slide editorial social carousel template…',
  replyEn: 'Opened the **3-Slide Editorial Social Carousel** on the right. All copy and colors stay editable once you customize it for your brand.',
  customizePromptEn: 'Remix this 3-slide social carousel with my brand copy, product angle, and color palette.',
};

const DESIGN_SAAS_LANDING: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'saas-landing',
  scenario: 'prototype',
  titleEn: 'High-Converting SaaS Landing Page',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading responsive SaaS landing page template…',
  replyEn: 'Opened the **SaaS Product Landing Page** on the right with hero messaging, feature cards, and pricing CTA. Swap in your product details to make it yours.',
  customizePromptEn: 'Customize this SaaS landing page with my product positioning, features, and pricing tiers.',
};

const DESIGN_POSTER_HERO: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'poster-hero',
  scenario: 'poster',
  titleEn: 'Vertical 3:4 Launch Hero Poster',
  modeId: 'design',
  intent: 'poster',
  stepEn: 'Loading vertical 3:4 launch hero poster template…',
  replyEn: 'Your **Vertical 3:4 Launch Poster** is live on the right. Every headline and layout block can be tailored to your campaign or event.',
  customizePromptEn: 'Customize this vertical 3:4 launch poster with my event headline, dates, and visual theme.',
};

const DESIGN_MOBILE_APP: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'mobile-app',
  scenario: 'mobile-app',
  titleEn: 'Interactive Mobile App Prototype',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading interactive mobile app prototype template…',
  replyEn: 'Your **Interactive Mobile App Prototype** is live on the right. Explore the screens and micro-interactions, then tailor the flows and brand styling to your product.',
  customizePromptEn: 'Customize this mobile app prototype with my app flows, copy, and brand palette.',
};

const DESIGN_WEB_PROTOTYPE: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'web-prototype',
  scenario: 'web-clone',
  titleEn: 'Responsive Interactive Web Prototype',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading responsive web prototype template…',
  replyEn: 'Opened a **Responsive Web Prototype** on the right with editable layout sections and interactive controls. Swap in your brand copy and visuals to make it yours.',
  customizePromptEn: 'Customize this web prototype with my product sections, brand copy, and color theme.',
};

const DESIGN_DOCUMENT: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'resume-modern',
  scenario: 'document',
  titleEn: 'Print-Ready Editorial Document',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading print-ready editorial document template…',
  replyEn: 'Your **Editorial Document** is ready in the preview pane on the right. Review the typography and section hierarchy, then replace it with your own content.',
  customizePromptEn: 'Customize this editorial document template with my own content, metrics, and styling.',
};

const DESIGN_WEBGL: InstantStarterDeliverable = {
  kind: 'design',
  templateId: 'webgl-particle-galaxy',
  scenario: 'webgl',
  titleEn: 'Interactive 3D WebGL Hero Canvas',
  modeId: 'design',
  intent: 'website',
  stepEn: 'Loading interactive 3D WebGL hero template…',
  replyEn: 'Your **Interactive 3D WebGL Canvas** is live on the right—move your pointer across the stage to test the real-time shader response, then tune colors and motion for your brand.',
  customizePromptEn: 'Customize this interactive 3D WebGL scene with my brand colors, headline, and motion feel.',
};

type DesignDeliverable = Extract<InstantStarterDeliverable, { kind: 'design' }>;
function designTemplate(base: DesignDeliverable, templateId: string, scenario: DesignScenarioId = base.scenario): DesignDeliverable {
  return { ...base, templateId, scenario };
}

const DESIGN_MODULE_DELIVERABLES: Record<DesignDeckModuleId, DesignDeliverable> = {
  prototype: DESIGN_SAAS_LANDING,
  image: DESIGN_POSTER_HERO,
  'mobile-app': DESIGN_MOBILE_APP,
  deck: DESIGN_PITCH_DECK,
  poster: DESIGN_POSTER_HERO,
  'web-clone': DESIGN_WEB_PROTOTYPE,
  'live-artifact': DESIGN_LIVE_DASHBOARD,
  webgl: DESIGN_WEBGL,
  document: DESIGN_DOCUMENT,
};

const DESIGN_SCENARIO_DELIVERABLES: Record<string, readonly DesignDeliverable[]> = {
  general: [DESIGN_SAAS_LANDING, DESIGN_PITCH_DECK, DESIGN_MOBILE_APP, DESIGN_LIVE_DASHBOARD, DESIGN_POSTER_HERO, DESIGN_WEBGL],
  prototype: [
    DESIGN_BRAND_SITE,
    designTemplate(DESIGN_SAAS_LANDING, 'pricing-page', 'prototype'),
    DESIGN_SAAS_LANDING,
    designTemplate(DESIGN_WEB_PROTOTYPE, 'kanban-board', 'prototype'),
  ],
  image: [
    designTemplate(DESIGN_POSTER_HERO, 'hps-bauhaus', 'poster'),
    DESIGN_POSTER_HERO,
    designTemplate(DESIGN_POSTER_HERO, 'magazine-poster', 'poster'),
    DESIGN_POSTER_HERO,
  ],
  'mobile-app': [DESIGN_MOBILE_APP, DESIGN_MOBILE_APP, DESIGN_MOBILE_APP, DESIGN_MOBILE_APP],
  deck: [DESIGN_PITCH_DECK, DESIGN_SWISS_DECK, DESIGN_PITCH_DECK, DESIGN_SWISS_DECK],
  'web-clone': [
    DESIGN_SAAS_LANDING,
    DESIGN_WEB_PROTOTYPE,
    designTemplate(DESIGN_WEB_PROTOTYPE, 'docs-page', 'web-clone'),
    DESIGN_WEB_PROTOTYPE,
  ],
  'live-artifact': [DESIGN_LIVE_DASHBOARD, DESIGN_LIVE_DASHBOARD, DESIGN_SOCIAL_ANALYTICS, DESIGN_LIVE_DASHBOARD],
  document: [
    DESIGN_DOCUMENT,
    designTemplate(DESIGN_DOCUMENT, 'finance-report', 'document'),
    designTemplate(DESIGN_DOCUMENT, 'hr-onboarding', 'document'),
    designTemplate(DESIGN_DOCUMENT, 'docs-page', 'document'),
  ],
  poster: [
    DESIGN_POSTER_HERO,
    designTemplate(DESIGN_POSTER_HERO, 'magazine-poster', 'poster'),
    designTemplate(DESIGN_POSTER_HERO, 'magazine-poster', 'poster'),
    DESIGN_POSTER_HERO,
  ],
  webgl: [
    DESIGN_WEBGL,
    designTemplate(DESIGN_WEBGL, 'webgl-liquid-metal', 'webgl'),
    designTemplate(DESIGN_WEBGL, 'webgl-aurora-veil', 'webgl'),
    DESIGN_WEBGL,
  ],
};

const DESIGN_UI_BINDINGS: readonly StarterBindingSpec[] = [
  ...(Object.entries(DESIGN_MODULE_EXAMPLE_PROMPTS) as [DesignDeckModuleId, string][]).map(([moduleId, canonicalEn]) => ({
    id: `design_${moduleId.replace(/-/g, '_')}`,
    studio: 'design' as const,
    canonicalEn,
    deliverable: DESIGN_MODULE_DELIVERABLES[moduleId],
  })),
  ...Object.entries(DESIGN_SCENARIO_INSPIRATIONS).flatMap(([scenarioKey, pool]) => {
    const deliverables = DESIGN_SCENARIO_DELIVERABLES[scenarioKey] ?? [DESIGN_SAAS_LANDING];
    const cleanKey = scenarioKey.replace(/-/g, '_');
    return pool.en.map((canonicalEn, idx) => ({
      id: `design_sc_${cleanKey}_${idx + 1}`,
      studio: 'design' as const,
      canonicalEn,
      canonicalZh: pool.zh[idx],
      deliverable: deliverables[idx] ?? deliverables[0],
    }));
  }),
];

const MOTION_AUDIO: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'starter-audio',
  videoUrl: '/motion-starters/starter-audio.mp4',
  titleEn: 'Arc One · 12s Product Highlight Motion',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading Motion Studio starter film (Arc One · 12s)…',
  replyEn: 'Playing the **12s Product Highlight Motion** (`Arc One`) on the right. This is backed by an editable Motion timeline—customize the copy, product imagery, and pacing whenever you are ready.',
  customizePromptEn: 'Keep this 12s product highlight motion pacing and replace the copy, colors, and visuals with my own product.',
};

const MOTION_WALLET: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'starter-wallet',
  videoUrl: '/motion-starters/starter-wallet.mp4',
  titleEn: 'Pocket Pay · 12s 9:16 Vertical Promo',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading 9:16 vertical promo Motion starter (12s)…',
  replyEn: 'Playing the **12s 9:16 Vertical Promo Reel** on the right. Every headline card and transition stays editable once you customize it for your app or offer.',
  customizePromptEn: 'Keep this 12s 9:16 vertical promo timeline and customize it with my own product name, hook, and brand colors.',
};

const MOTION_NYT_GRAPH: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'nyt-graph',
  videoUrl: '/motion-starters/nyt-graph.mp4',
  titleEn: 'Editorial Data Story Motion (15s)',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading editorial animated data story project (15s)…',
  replyEn: 'Playing the **15s Editorial Data Story Motion** on the right. Swap in your own data series, headline, and callout annotations to produce a custom video.',
  customizePromptEn: 'Use this animated data story motion style with my own topic, numbers, and key takeaway annotations.',
};

const MOTION_SLIDES: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'starter-slides',
  videoUrl: '/motion-starters/starter-slides.mp4',
  titleEn: 'AI Slides · 15s Product Demo Motion',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading AI Slides 15s Motion starter…',
  replyEn: 'Playing the **15s AI Slides Product Demo** on the right. Replace the feature cards and captions with your product story to render your own clip.',
  customizePromptEn: 'Customize this 15s product slide demo motion with my own 3 feature highlights and brand name.',
};

const MOTION_SERUM: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'starter-serum',
  videoUrl: '/motion-starters/starter-serum.mp4',
  titleEn: 'Dew Lab · 12s Product Launch Motion',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading skincare launch Motion starter (12s)…',
  replyEn: 'Playing the **12s Product Launch Motion** (`Dew Lab`) on the right. Swap in your product name, hero ingredients or benefits, and color palette.',
  customizePromptEn: 'Adapt this 12s product launch motion template with my own product name, benefits, and palette.',
};

const MOTION_BOLD: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'starter-bold',
  videoUrl: '/motion-starters/starter-bold.mp4',
  titleEn: 'Big Type · 5s Kinetic Opener',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading 5s kinetic typography opener…',
  replyEn: 'Playing the **5s Bold Kinetic Typography Opener** on the right—swap in your opening hook lines and brand colors to export.',
  customizePromptEn: 'Keep this 5s bold kinetic typography beat and replace the text with my own headline and brand colors.',
};

const MOTION_SALSA: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'starter-salsa',
  videoUrl: '/motion-starters/starter-salsa.mp4',
  titleEn: 'Salsa Nights · 10s Event Promo Poster',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading 10s event promo motion poster…',
  replyEn: 'Playing the **10s Vibrant Event Promo Motion** on the right. Swap in your event name, date, and visual palette to make it yours.',
  customizePromptEn: 'Customize this 10s event promo motion poster with my event title, date, and colors.',
};

const MOTION_DECISION_TREE: InstantStarterDeliverable = {
  kind: 'motion',
  templateId: 'decision-tree',
  videoUrl: '/motion-starters/decision-tree.mp4',
  titleEn: 'Decision Tree · 10s Logic Explainer',
  modeId: 'motion',
  intent: 'video',
  stepEn: 'Loading 10s animated decision-tree explainer…',
  replyEn: 'Playing the **10s Animated Decision-Tree Explainer** on the right. Replace the branches and labels to explain your own workflow or product logic.',
  customizePromptEn: 'Customize this 10s animated decision tree with my own workflow steps and node labels.',
};

const GAME_GOLD_MINER: InstantStarterDeliverable = {
  kind: 'game',
  gameId: 'gold-miner',
  orientation: 'landscape',
  titleEn: 'Gold Miner Classic (Playable)',
  modeId: 'game',
  intent: 'game',
  stepEn: 'Loading playable Gold Miner template sandbox…',
  replyEn: 'Your playable **Gold Miner Classic** prototype is live on the right—click directly inside the game canvas to test the claw physics! Ready to swap the theme, art style, or scoring rules?',
  customizePromptEn: 'Remix this Gold Miner game template with a fresh visual theme, custom power-ups, and faster combo pacing.',
};

const GAME_ARCHERO: InstantStarterDeliverable = {
  kind: 'game',
  gameId: 'archero-bow-legend',
  orientation: 'portrait',
  titleEn: 'Archero Bow Legend (Playable)',
  modeId: 'game',
  intent: 'game',
  stepEn: 'Loading playable 2D archer roguelike sandbox…',
  replyEn: 'Your playable **Archero Bow Legend** roguelike is live on the right—try dodging and shooting right now, then customize the hero, dungeon theme, or upgrade skills.',
  customizePromptEn: 'Remix Archero Bow Legend into my own theme with new enemy waves and custom upgrade skills.',
};

const GAME_ROGUE_HORDE: InstantStarterDeliverable = {
  kind: 'game',
  gameId: 'rogue-horde-vanguard',
  orientation: 'portrait',
  titleEn: 'Rogue Horde Vanguard (Playable)',
  modeId: 'game',
  intent: 'game',
  stepEn: 'Loading playable 2D bullet-dodge survivor sandbox…',
  replyEn: 'Your playable **2D Bullet-Dodge Roguelike** (`Rogue Horde Vanguard`) is live on the right—play a wave immediately, then remix the character art, weapons, or arena.',
  customizePromptEn: 'Remix this 2D bullet-dodge roguelike with my own character theme, weapon upgrades, and difficulty curve.',
};

const GAME_HIT_BRICK: InstantStarterDeliverable = {
  kind: 'game',
  gameId: 'classic-hit-brick',
  orientation: 'portrait',
  titleEn: 'Neon Hit Brick (Playable)',
  modeId: 'game',
  intent: 'game',
  stepEn: 'Loading playable Neon Hit Brick arcade sandbox…',
  replyEn: 'Your playable **Neon Hit Brick** arcade demo is live on the right—drag to bounce and test the combos, then tell me how you want to restyle levels or power-ups.',
  customizePromptEn: 'Remix Neon Hit Brick with my own color theme, custom brick patterns, and multi-ball power-ups.',
};

const GAME_KITTY_FISHING: InstantStarterDeliverable = {
  kind: 'game',
  gameId: 'kitty-fishing-bay',
  orientation: 'portrait',
  titleEn: 'Kitty Fishing Bay (Playable)',
  modeId: 'game',
  intent: 'game',
  stepEn: 'Loading playable Kitty Fishing Bay sandbox…',
  replyEn: 'Your playable **Kitty Fishing Bay** mini-game is live on the right—cast your line directly in the preview, then customize the collectibles, scenery, or progression.',
  customizePromptEn: 'Remix Kitty Fishing Bay with new collectible fish species, custom boat upgrades, and day/night scenery.',
};

export const INSTANT_BINDINGS: readonly StarterBindingSpec[] = [
  // ── Creation Home 9 placeholders (Plan X — IDs aligned 1:1 with HOME_PLACEHOLDER_IDS) ──
  { id: HOME_PLACEHOLDER_IDS[0], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[0], deliverable: DESIGN_PITCH_DECK },
  { id: HOME_PLACEHOLDER_IDS[1], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[1], deliverable: DESIGN_LIVE_DASHBOARD },
  { id: HOME_PLACEHOLDER_IDS[2], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[2], deliverable: DESIGN_XHS_CAROUSEL },
  { id: HOME_PLACEHOLDER_IDS[3], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[3], deliverable: MOTION_AUDIO },
  { id: HOME_PLACEHOLDER_IDS[4], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[4], deliverable: MOTION_WALLET },
  { id: HOME_PLACEHOLDER_IDS[5], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[5], deliverable: GAME_GOLD_MINER },
  { id: HOME_PLACEHOLDER_IDS[6], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[6], deliverable: DESIGN_BRAND_SITE },
  { id: HOME_PLACEHOLDER_IDS[7], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[7], deliverable: MOTION_NYT_GRAPH },
  { id: HOME_PLACEHOLDER_IDS[8], studio: 'default', canonicalEn: HOME_PLACEHOLDER_PROMPTS[8], deliverable: { kind: 'text', poolKey: 'viral_ideas', intent: 'chat' } },

  // ── Creation Home Random Inspirations (10 items — IDs aligned 1:1 with DEFAULT_RANDOM_INSPIRATION_IDS) ──
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[0], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[0], canonicalZh: RANDOM_INSPIRATIONS.default.zh[0], deliverable: { kind: 'text', poolKey: 'viral_ideas', intent: 'chat' } },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[1], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[1], canonicalZh: RANDOM_INSPIRATIONS.default.zh[1], deliverable: { kind: 'text', poolKey: 'capabilities', intent: 'chat' } },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[2], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[2], canonicalZh: RANDOM_INSPIRATIONS.default.zh[2], deliverable: { kind: 'text', poolKey: 'hook_breakdown', intent: 'chat' } },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[3], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[3], canonicalZh: RANDOM_INSPIRATIONS.default.zh[3], deliverable: DESIGN_SWISS_DECK },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[4], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[4], canonicalZh: RANDOM_INSPIRATIONS.default.zh[4], deliverable: DESIGN_SOCIAL_ANALYTICS },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[5], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[5], canonicalZh: RANDOM_INSPIRATIONS.default.zh[5], deliverable: DESIGN_SOCIAL_CAROUSEL },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[6], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[6], canonicalZh: RANDOM_INSPIRATIONS.default.zh[6], deliverable: DESIGN_SAAS_LANDING },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[7], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[7], canonicalZh: RANDOM_INSPIRATIONS.default.zh[7], deliverable: MOTION_SLIDES },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[8], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[8], canonicalZh: RANDOM_INSPIRATIONS.default.zh[8], deliverable: MOTION_SERUM },
  { id: DEFAULT_RANDOM_INSPIRATION_IDS[9], studio: 'default', canonicalEn: RANDOM_INSPIRATIONS.default.en[9], canonicalZh: RANDOM_INSPIRATIONS.default.zh[9], deliverable: GAME_ROGUE_HORDE },

  // ── Game Studio (top 5 bound 1:1 to bundled playable templates) ──
  { id: 'game_ri_gold_miner', studio: 'game', canonicalEn: RANDOM_INSPIRATIONS.game.en[0], canonicalZh: RANDOM_INSPIRATIONS.game.zh[0], deliverable: GAME_GOLD_MINER },
  { id: 'game_ri_archero', studio: 'game', canonicalEn: RANDOM_INSPIRATIONS.game.en[1], canonicalZh: RANDOM_INSPIRATIONS.game.zh[1], deliverable: GAME_ARCHERO },
  { id: 'game_ri_rogue_horde', studio: 'game', canonicalEn: RANDOM_INSPIRATIONS.game.en[2], canonicalZh: RANDOM_INSPIRATIONS.game.zh[2], deliverable: GAME_ROGUE_HORDE },
  { id: 'game_ri_hit_brick', studio: 'game', canonicalEn: RANDOM_INSPIRATIONS.game.en[3], canonicalZh: RANDOM_INSPIRATIONS.game.zh[3], deliverable: GAME_HIT_BRICK },
  { id: 'game_ri_kitty_fishing', studio: 'game', canonicalEn: RANDOM_INSPIRATIONS.game.en[4], canonicalZh: RANDOM_INSPIRATIONS.game.zh[4], deliverable: GAME_KITTY_FISHING },

  // ── Motion Studio (3 placeholders + top 8 inspirations bound 1:1 to local MP4 starters) ──
  { id: 'motion_ph_audio', studio: 'motion', canonicalEn: MOTION_PLACEHOLDER_PROMPTS[0], deliverable: MOTION_AUDIO },
  { id: 'motion_ph_wallet', studio: 'motion', canonicalEn: MOTION_PLACEHOLDER_PROMPTS[1], deliverable: MOTION_WALLET },
  { id: 'motion_ph_nyt', studio: 'motion', canonicalEn: MOTION_PLACEHOLDER_PROMPTS[2], deliverable: MOTION_NYT_GRAPH },
  { id: 'motion_ri_bold', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[0], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[0], deliverable: MOTION_BOLD },
  { id: 'motion_ri_slides', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[1], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[1], deliverable: MOTION_SLIDES },
  { id: 'motion_ri_serum', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[2], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[2], deliverable: MOTION_SERUM },
  { id: 'motion_ri_salsa', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[3], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[3], deliverable: MOTION_SALSA },
  { id: 'motion_ri_decision', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[4], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[4], deliverable: MOTION_DECISION_TREE },
  { id: 'motion_ri_audio', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[5], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[5], deliverable: MOTION_AUDIO },
  { id: 'motion_ri_wallet', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[6], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[6], deliverable: MOTION_WALLET },
  { id: 'motion_ri_nyt', studio: 'motion', canonicalEn: RANDOM_INSPIRATIONS.motion.en[7], canonicalZh: RANDOM_INSPIRATIONS.motion.zh[7], deliverable: MOTION_NYT_GRAPH },

  // ── Design Studio (UI module examples + all scenario inspiration pools + fallback random inspirations) ──
  ...DESIGN_UI_BINDINGS,
  { id: 'design_ri_swiss_deck', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[0], canonicalZh: RANDOM_INSPIRATIONS.design.zh[0], deliverable: DESIGN_SWISS_DECK },
  { id: 'design_ri_live_dashboard', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[1], canonicalZh: RANDOM_INSPIRATIONS.design.zh[1], deliverable: DESIGN_LIVE_DASHBOARD },
  { id: 'design_ri_xhs_carousel', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[2], canonicalZh: RANDOM_INSPIRATIONS.design.zh[2], deliverable: DESIGN_XHS_CAROUSEL },
  { id: 'design_ri_saas_landing', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[3], canonicalZh: RANDOM_INSPIRATIONS.design.zh[3], deliverable: DESIGN_SAAS_LANDING },
  { id: 'design_ri_poster_hero', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[4], canonicalZh: RANDOM_INSPIRATIONS.design.zh[4], deliverable: DESIGN_POSTER_HERO },
  { id: 'design_ri_pitch_deck', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[6], canonicalZh: RANDOM_INSPIRATIONS.design.zh[6], deliverable: DESIGN_PITCH_DECK },
  { id: 'design_ri_social_analytics', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[7], canonicalZh: RANDOM_INSPIRATIONS.design.zh[7], deliverable: DESIGN_SOCIAL_ANALYTICS },
  { id: 'design_ri_social_carousel', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[8], canonicalZh: RANDOM_INSPIRATIONS.design.zh[8], deliverable: DESIGN_SOCIAL_CAROUSEL },
  { id: 'design_ri_brand_site', studio: 'design', canonicalEn: RANDOM_INSPIRATIONS.design.en[9], canonicalZh: RANDOM_INSPIRATIONS.design.zh[9], deliverable: DESIGN_BRAND_SITE },
];


export type LayerATextVariant = {
  replyEn: string;
  cardTitleEn: string;
  cardSubtitleEn: string;
  options: readonly {
    id: string;
    labelEn: string;
    descEn: string;
    promptEn: string;
    modeId: SuperAgentCreationModeId;
  }[];
};

export const LAYER_A_POOL: Record<'viral_ideas' | 'capabilities' | 'hook_breakdown', readonly LayerATextVariant[]> = {
  viral_ideas: [
    {
      replyEn: 'No assets needed yet — pick from these **3 proven, 2-minute** starting directions:\n\n1. **8-Slide Minimalist Pitch Deck** — Clean Swiss grid layout with native `.pptx` export.\n2. **12s Product Highlight Motion Film** — Crisp beat-synced captions on an editable Motion timeline.\n3. **Playable 2D Arcade Mini-Game** — Remixed from a proven 2D base with instant browser play.',
      cardTitleEn: 'Pick a direction to start building',
      cardSubtitleEn: 'Ideation is free — confirming starts real generation.',
      options: [
        {
          id: 'idea_ppt',
          labelEn: 'Build an 8-slide exportable pitch deck',
          descEn: 'Executive grid · PPTX exportable',
          promptEn: 'Build an 8-slide minimalist Swiss-grid product pitch deck covering problem, solution, traction, and roadmap (PPTX exportable).',
          modeId: 'design',
        },
        {
          id: 'idea_motion',
          labelEn: 'Create a 12s product highlight motion film',
          descEn: 'Editable Motion timeline · tweak copy anytime',
          promptEn: 'Create a 12-second sleek product highlight motion video with a bold kinetic opener and 3 benefit callout cards.',
          modeId: 'motion',
        },
        {
          id: 'idea_game',
          labelEn: 'Build a playable 2D arcade mini-game',
          descEn: 'Proven 2D base · instant browser play',
          promptEn: 'Build a playable 2D portrait bullet-dodge survivor mini-game with one-thumb movement and 3-choice wave upgrades.',
          modeId: 'game',
        },
      ],
    },
    {
      replyEn: 'Want your first deliverable **ready for growth, sales, or reporting**? Pick one of these 3:\n\n1. **4:5 Editorial Social Carousel** — Editable typography sized for social feeds.\n2. **Interactive Dark SaaS KPI Dashboard** — Live runnable charts & filters.\n3. **12s 9:16 Vertical Promo Reel** — Punchy 3s hook built for short-form video.',
      cardTitleEn: 'Choose a growth-ready deliverable',
      cardSubtitleEn: 'Pick one below or add your brand notes in the composer.',
      options: [
        {
          id: 'idea_carousel',
          labelEn: 'Design a 4:5 editorial social carousel',
          descEn: 'Editable typography · ready to post',
          promptEn: 'Design a 4-slide 4:5 editorial social carousel with a bold cover hook and editable content cards.',
          modeId: 'design',
        },
        {
          id: 'idea_dashboard',
          labelEn: 'Build an interactive dark SaaS dashboard',
          descEn: 'Runnable HTML · live charts',
          promptEn: 'Build a sleek dark SaaS revenue & retention analytics dashboard with KPI cards, trend charts, and time-range filters.',
          modeId: 'design',
        },
        {
          id: 'idea_vertical_video',
          labelEn: 'Make a 12s 9:16 vertical promo reel',
          descEn: '9:16 vertical · beat-synced captions',
          promptEn: 'Make a 12-second 9:16 vertical product promo reel with a 3-second pain-point hook and beat-synced feature cuts.',
          modeId: 'motion',
        },
      ],
    },
  ],
  capabilities: [
    {
      replyEn: 'In one sentence: **Ship editable, runnable deliverables — not just text advice.**\n\n- **Editable Decks & Social Cards**: Slide decks exportable to `.pptx` and 4:5 editorial carousels.\n- **Live Websites & Dashboards**: Interactive launch pages and SaaS KPI cockpits.\n- **Motion Films & Playable 2D Games**: Editable timelines and instant browser-playable prototypes.',
      cardTitleEn: 'Pick a 2-minute wow starter',
      cardSubtitleEn: 'Confirm below to generate your first custom deliverable.',
      options: [
        {
          id: 'cap_deck',
          labelEn: 'Build an 8-slide exportable pitch deck',
          descEn: 'Top-converting format · PPTX ready',
          promptEn: 'Create an 8-slide Swiss-grid product strategy presentation deck ready for PPTX export.',
          modeId: 'design',
        },
        {
          id: 'cap_site',
          labelEn: 'Build an interactive launch site or dashboard',
          descEn: 'Live responsive HTML preview',
          promptEn: 'Design a sleek minimalist product launch website with a bold hero, interactive feature cards, and waitlist CTA.',
          modeId: 'design',
        },
        {
          id: 'cap_motion',
          labelEn: 'Make a 12s product highlight motion clip',
          descEn: 'Editable timeline · crisp pacing',
          promptEn: 'Make a 12-second product launch highlight motion video with bold kinetic transitions.',
          modeId: 'motion',
        },
      ],
    },
  ],
  hook_breakdown: [
    {
      replyEn: 'Here is why top **launch films & casual 2D games** hook viewers in the first 5 seconds:\n\n- **0–2s (Contrast Hook)**: A bold single question on a clean dark canvas — or an immediate tactile hit in a 2D game.\n- **2–5s (Beat Cut & Payoff)**: Fast 0.4s cuts across visual highlights snapping cleanly into the real product UI or upgrade choice.',
      cardTitleEn: 'Pick a twist to recreate right now',
      cardSubtitleEn: 'Confirming launches a real build for your twist.',
      options: [
        {
          id: 'hb_motion_10s',
          labelEn: 'Recreate a 10s question + beat-cut opener',
          descEn: 'Editable Motion project',
          promptEn: 'Recreate a 10-second launch opener using a 0-2s bold question hook followed by beat-synced feature cuts.',
          modeId: 'motion',
        },
        {
          id: 'hb_vertical_reel',
          labelEn: 'Adapt into a 12s 9:16 vertical promo reel',
          descEn: 'Sized for Reels / TikTok / Shorts',
          promptEn: 'Create a 12-second 9:16 vertical promo reel opening with a 3-second hook and beat-synced captions.',
          modeId: 'motion',
        },
        {
          id: 'hb_game_loop',
          labelEn: 'Build an instant-action 2D arcade game',
          descEn: 'Immediate action + 3-choice upgrades',
          promptEn: 'Build a 2D portrait bullet-dodge mini-game with instant 3-second action feedback and 3-choice upgrades.',
          modeId: 'game',
        },
      ],
    },
  ],
};

