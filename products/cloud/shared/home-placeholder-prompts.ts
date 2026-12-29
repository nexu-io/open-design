import type { SuperAgentHandoffPayload } from './capability-hub.ts';

type HomePlaceholderMode = NonNullable<SuperAgentHandoffPayload['mode']>;

/**
 * Shared Super Agent ("Create") and Explore rotating placeholder prompts.
 * Localized across all supported locales in studio/src/i18n/super-agent-ui/*.json.
 * Kept free of media asset imports so lightweight shells (like HomeLanding) can share it directly.
 */
export const HOME_PLACEHOLDER_PROMPTS: readonly string[] = [
  'Build an 8-slide Demo Day pitch deck with key metrics (PPTX exportable)',
  'Build an interactive dark SaaS team & revenue dashboard with charts',
  'Design a 4:5 editorial social carousel: 5 practical AI tips to use today',
  'Make a 12s sleek product highlight motion video for flagship headphones',
  'Make a 12s 9:16 vertical product promo reel with punchy kinetic captions',
  'Build a playable Gold Miner arcade game with claw physics and combo scores',
  'Design an interactive minimalist brand website with scroll storytelling',
  'Make a 15s editorial animated data story video with smooth chart reveals',
  'Not sure what to make? Give me 3 quick, high-impact starter ideas to pick from',
];

/** Mode hints paired 1:1 with HOME_PLACEHOLDER_PROMPTS for Explore handoffs. */
export const HOME_PLACEHOLDER_MODES: readonly (HomePlaceholderMode | undefined)[] = [
  'deck',
  'design',
  'design',
  'motion',
  'motion',
  'game',
  'website',
  'motion',
  undefined,
];
