import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { createPortal } from 'react-dom';
import {
  memo,
  Fragment,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import { currentProductId, type ProductId } from '../../../shared/product-identity';
import { useI18n, type Translate } from '../i18n/I18n';
import styles from './ExploreYearEndArcadeHero.module.css';
import arcadeCleanPlate from './scene-art/yearend-arcade-clean-plate.webp';
import arcadeLeftRig from './scene-art/yearend-arcade-left-rig.webp';
import arcadeRightHand from './scene-art/yearend-arcade-right-hand.webp';
import type { ArcadeDirection } from './ArcadeNeonChompGame';
import { lazyWithChunkReload } from '../utils/chunkReload';

const LazyArcadeNeonChompGame = lazyWithChunkReload(() =>
  import('./ArcadeNeonChompGame').then(module => ({ default: module.ArcadeNeonChompGame })),
);
import {
  YEAR_END_CAMPAIGN,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  readYearEndCountdown,
  yearEndHeroActive,
} from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import {
  MAGI2_MODAL_OPEN_EVENT,
  isMagi2ModalOpen,
  shouldSkipExploreHeroIntro,
} from './magi2LaunchModalConfig';
import { trackMotion } from './tracking';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import { isKnownCloudGuest, useCloudDisklessMode } from '../utils/cloudRuntime';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { clearAuthPendingDraft, isHomeBriefDraftAction, matchesAuthReturnPath, readAuthPendingDraft } from './authRecoveryStore';
import { readInitialPendingBrief, usePendingBriefAutoResume } from './usePendingBriefAutoResume';
import { homeBriefHandoff } from './superAgentHandoff';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { RiCloseLine } from 'open-design-ui/icons';

const FLOATING_PROMPT_DISMISSED_KEY = 'opengame.explore.floating-prompt.dismissed';

function readFloatingPromptDismissed(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage?.getItem(FLOATING_PROMPT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

function writeFloatingPromptDismissed(): void {
  try {
    window.sessionStorage?.setItem(FLOATING_PROMPT_DISMISSED_KEY, '1');
  } catch {
    // Ignore restricted storage contexts.
  }
}

const WIPE_DELAY_MS = 1420;
const UI_REVEAL_DELAY_MS = 1540;
const PARALLAX_READY_DELAY_MS = 1980;
const WIPE_BEAM_DURATION_MS = 440;
const HAND_CONTACT_DELAY_MS = 155;

type ArcadeButtonTone = 'red' | 'purple';

type ArcadeButtonSpec = {
  id: string;
  tone: ArcadeButtonTone;
  cx: number;
  cy: number;
  w: number;
  h: number;
  handTx: number;
  handTy: number;
  handRot: number;
};

/** Pixel-measured cap ellipses on the 1376x768 control deck paired with subtle, grounded wrist-press arcs (cqi). */
const ARCADE_DECK_BUTTONS: readonly ArcadeButtonSpec[] = [
  { id: 'top-left-red', tone: 'red', cx: 59.16, cy: 83.25, w: 4.9, h: 2.35, handTx: -0.95, handTy: 1.05, handRot: -2.8 },
  { id: 'top-mid-purple', tone: 'purple', cx: 69.25, cy: 83.25, w: 4.95, h: 2.35, handTx: -0.25, handTy: 0.78, handRot: -1.85 },
  { id: 'top-right-red', tone: 'red', cx: 79.05, cy: 83.3, w: 5.05, h: 2.4, handTx: 0.75, handTy: 0.72, handRot: -1.4 },
  { id: 'bot-left-purple', tone: 'purple', cx: 66.06, cy: 86.25, w: 5.75, h: 2.75, handTx: -0.35, handTy: 1.38, handRot: -2.55 },
  { id: 'bot-mid-red', tone: 'red', cx: 76.15, cy: 86.28, w: 5.8, h: 2.8, handTx: 0.45, handTy: 1.18, handRot: -1.95 },
  { id: 'bot-right-purple', tone: 'purple', cx: 84.25, cy: 86.28, w: 5.8, h: 2.8, handTx: 1.05, handTy: 1.15, handRot: -1.35 },
] as const;

/** Only the 3 ergonomic buttons directly under the resting index/middle/ring fingers are used for automatic presses. */
const CHANNEL_TRIGGER_BUTTONS: readonly number[] = [4, 3, 1, 4];

type RightHandMotionState = {
  /** 'idle' -> resting hover; 'press' -> smooth wrist travel downward; 'contact' -> switch illuminated & held */
  phase: 'idle' | 'press' | 'contact';
  buttonIdx: number | null;
  seq: number;
};

const COSMOS_STARS: readonly { x: number; y: number; r: number; o: number; c: string; layer: 0 | 1 }[] = [
  // Left deep-space flank (organic astrophotography distribution: faint dust pinpoints + sparse crisp stars)
  { x: 24, y: 38, r: 0.65, o: 0.36, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 48, y: 74, r: 0.9, o: 0.58, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 72, y: 26, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 96, y: 58, r: 1.15, o: 0.72, c: 'var(--motion-yearend-arcade-headline)', layer: 1 },
  { x: 118, y: 92, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 142, y: 42, r: 0.8, o: 0.5, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 168, y: 76, r: 0.55, o: 0.28, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 194, y: 34, r: 1.05, o: 0.66, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 218, y: 66, r: 0.65, o: 0.38, c: 'var(--motion-yearend-arcade-orchid)', layer: 0 },
  { x: 246, y: 28, r: 0.75, o: 0.46, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 274, y: 54, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 304, y: 22, r: 0.85, o: 0.44, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 36, y: 128, r: 0.7, o: 0.42, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 64, y: 156, r: 1.1, o: 0.68, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 88, y: 118, r: 0.55, o: 0.28, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 114, y: 148, r: 0.8, o: 0.48, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 152, y: 126, r: 0.6, o: 0.36, c: 'var(--motion-yearend-arcade-headline)', layer: 0 },
  { x: 184, y: 154, r: 1.25, o: 0.78, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 214, y: 118, r: 0.65, o: 0.38, c: 'var(--motion-yearend-arcade-orchid)', layer: 0 },
  { x: 242, y: 146, r: 0.75, o: 0.45, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 268, y: 108, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 18, y: 196, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 52, y: 222, r: 0.85, o: 0.52, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 84, y: 188, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 0 },
  { x: 126, y: 216, r: 1.05, o: 0.64, c: 'var(--motion-yearend-arcade-headline)', layer: 1 },
  { x: 162, y: 196, r: 0.65, o: 0.38, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 198, y: 228, r: 0.8, o: 0.5, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 232, y: 192, r: 0.55, o: 0.32, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 258, y: 236, r: 0.9, o: 0.54, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 34, y: 274, r: 0.75, o: 0.44, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 74, y: 298, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 108, y: 264, r: 0.95, o: 0.58, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 148, y: 288, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 186, y: 272, r: 0.75, o: 0.44, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 224, y: 296, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 58, y: 342, r: 0.7, o: 0.36, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 116, y: 334, r: 0.55, o: 0.28, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 168, y: 346, r: 0.8, o: 0.4, c: 'var(--motion-yearend-arcade-headline)', layer: 0 },
  { x: 92, y: 378, r: 0.6, o: 0.24, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 28, y: 326, r: 0.55, o: 0.26, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  // Fine dust cluster left
  { x: 78, y: 84, r: 0.45, o: 0.24, c: 'var(--motion-yearend-arcade-orchid)', layer: 0 },
  { x: 134, y: 68, r: 0.45, o: 0.26, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 164, y: 104, r: 0.45, o: 0.22, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 98, y: 174, r: 0.45, o: 0.26, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 146, y: 172, r: 0.45, o: 0.22, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 208, y: 178, r: 0.5, o: 0.28, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 64, y: 248, r: 0.45, o: 0.24, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 174, y: 246, r: 0.45, o: 0.26, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 132, y: 312, r: 0.45, o: 0.22, c: 'var(--motion-yearend-arcade-orchid)', layer: 0 },
  { x: 242, y: 78, r: 0.5, o: 0.28, c: 'var(--motion-yearend-arcade-white)', layer: 1 },

  // Right deep-space flank
  { x: 1136, y: 24, r: 0.8, o: 0.44, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 0 },
  { x: 1168, y: 58, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1196, y: 32, r: 1.05, o: 0.66, c: 'var(--motion-yearend-arcade-headline)', layer: 0 },
  { x: 1228, y: 72, r: 0.65, o: 0.38, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1258, y: 40, r: 0.85, o: 0.54, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1288, y: 84, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1318, y: 34, r: 1.15, o: 0.74, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1352, y: 66, r: 0.7, o: 0.44, c: 'var(--motion-yearend-arcade-orchid)', layer: 0 },
  { x: 1384, y: 28, r: 0.8, o: 0.48, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1414, y: 62, r: 0.6, o: 0.36, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 0 },
  { x: 1178, y: 112, r: 0.7, o: 0.42, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1212, y: 144, r: 0.55, o: 0.32, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 1246, y: 118, r: 1.25, o: 0.78, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1278, y: 156, r: 0.65, o: 0.4, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 0 },
  { x: 1314, y: 128, r: 0.85, o: 0.54, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1348, y: 162, r: 0.6, o: 0.36, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1378, y: 116, r: 1.0, o: 0.64, c: 'var(--motion-yearend-arcade-headline)', layer: 0 },
  { x: 1408, y: 148, r: 0.75, o: 0.46, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1164, y: 188, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 0 },
  { x: 1204, y: 214, r: 0.9, o: 0.56, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1238, y: 186, r: 0.55, o: 0.3, c: 'var(--motion-yearend-arcade-orchid)', layer: 0 },
  { x: 1274, y: 222, r: 1.1, o: 0.68, c: 'var(--motion-yearend-arcade-headline)', layer: 1 },
  { x: 1308, y: 196, r: 0.65, o: 0.38, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1344, y: 228, r: 0.85, o: 0.52, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1386, y: 198, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1418, y: 234, r: 0.95, o: 0.58, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 1188, y: 268, r: 0.75, o: 0.44, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1226, y: 294, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 1264, y: 264, r: 0.95, o: 0.56, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1302, y: 298, r: 0.65, o: 0.36, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 1 },
  { x: 1338, y: 274, r: 0.8, o: 0.46, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1374, y: 306, r: 0.6, o: 0.34, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1406, y: 282, r: 0.75, o: 0.42, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1216, y: 338, r: 0.65, o: 0.32, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1278, y: 344, r: 0.55, o: 0.28, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 1332, y: 348, r: 0.8, o: 0.38, c: 'var(--motion-yearend-arcade-headline)', layer: 0 },
  { x: 1388, y: 342, r: 0.6, o: 0.3, c: 'var(--motion-yearend-arcade-white)', layer: 1 },
  { x: 1358, y: 382, r: 0.55, o: 0.22, c: 'var(--motion-yearend-arcade-badge-fg)', layer: 0 },
  // Fine dust cluster right
  { x: 1192, y: 84, r: 0.45, o: 0.26, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1268, y: 68, r: 0.45, o: 0.24, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 1332, y: 92, r: 0.45, o: 0.26, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1226, y: 168, r: 0.45, o: 0.24, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1294, y: 174, r: 0.5, o: 0.28, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1364, y: 144, r: 0.45, o: 0.24, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
  { x: 1244, y: 242, r: 0.45, o: 0.26, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1318, y: 248, r: 0.45, o: 0.24, c: 'var(--motion-yearend-arcade-orchid)', layer: 1 },
  { x: 1396, y: 256, r: 0.45, o: 0.22, c: 'var(--motion-yearend-arcade-white)', layer: 0 },
  { x: 1254, y: 316, r: 0.45, o: 0.22, c: 'var(--motion-yearend-arcade-orchid-bright)', layer: 1 },
] as const;

type ArcadeChannel = {
  id: string;
  hudLabel: string;
  l1: string;
  l2: string;
  subKey: string;
  headlineKey: string;
};

const ARCADE_CHANNELS: readonly ArcadeChannel[] = [
  {
    id: 'year-end-60',
    hudLabel: 'UP TO 60% OFF',
    l1: 'YEAR END',
    l2: '60% OFF',
    subKey: 'Year-End countdown',
    headlineKey: 'Build a [[playable game]] from one prompt · <<8 flagships up to 365 days unlimited>>',
  },
  {
    id: 'nano-banana-happywan',
    hudLabel: 'NANO BANANA 3 · HAPPYWAN UNLIMITED',
    l1: 'NANO BANANA 3 · HAPPYWAN',
    l2: 'UNLIMITED',
    subKey: 'Limited countdown',
    headlineKey: '[[Nano Banana 3]] image gen · [[HappyWan]] video · <<up to 365 days unlimited>>',
  },
  {
    id: 'play-remix-studio',
    hudLabel: 'PLAY & REMIX',
    l1: 'PLAY & REMIX',
    l2: 'GAME STUDIO',
    subKey: 'Limited countdown',
    headlineKey: '[[1-click remix]] trending games · Characters, worlds & trailers <<in one studio>>',
  },
  {
    id: 'plans-from-7',
    hudLabel: 'FROM $7/MO',
    l1: 'YEAR-END PASS',
    l2: 'FROM $7/MO',
    subKey: 'Year-End lowest price',
    headlineKey: 'Go from [[$7/mo]], Pro / Max / Ultra <<up to 60% off>> · All studios included',
  },
] as const;

type HeroStarterIdea = {
  id: string;
  labelKey: string;
  promptKey: string;
};

const HERO_STARTER_IDEAS: readonly HeroStarterIdea[] = [
  {
    id: 'pixel-platformer',
    labelKey: 'Pixel platformer',
    promptKey: 'Build a retro pixel side-scrolling platformer with double jump, coin combos, secret blocks, and a final boss',
  },
  {
    id: 'neon-racer',
    labelKey: '3D neon racer',
    promptKey: 'Build a 3D neon cyberpunk street racing game with nitro drift, glowing highway curves, and lap timer',
  },
  {
    id: 'garden-td',
    labelKey: 'Garden tower defense',
    promptKey: 'Build a colorful cartoon garden tower defense game with upgradeable plants, wave bosses, and sun energy',
  },
] as const;

const HERO_SURPRISE_PROMPT_KEYS: readonly string[] = [
  ...HERO_STARTER_IDEAS.map(item => item.promptKey),
  'Build a cozy cafe merge puzzle game with cute pastry orders, combo boosts, and shop upgrades',
  'Build a neon space rogue-lite bullet-hell shooter with weapon upgrades, shield dashes, and boss waves',
] as const;

/**
 * Resolve localized campaign hero copy for OpenGame (Year-End Up to 60% OFF · 8 Flagships Unlimited) and OpenMotion.
 */
export function resolveYearEndArcadeHeroCopy(t: Translate, productId: ProductId = currentProductId()) {
  const shared = {
    sectionLabel: t('Year-End Sale flagship unlimited hero'),
    campaign: 'Year-End Sale',
    serifLead: '7 Days',
    serifItalic: 'Unlimited',
    offerNote: t('Up to 60% off annual'),
    primaryCta: t('Claim Up to 60% Off'),
    scrollHintAria: t('Collapse hero to explore'),
    promptPlaceholder: t('Describe the game you want to build (e.g. pixel platformer, 3D racer)...'),
    promptSubmit: t('Start creating'),
    switchChannelAria: t('Switch Year-End perk channel'),
    crtScreenTitle: t('Click to switch campaign perk channel'),
  };
  if (productId === 'opengame') {
    return {
      ...shared,
      sectionLabel: t('Year-End Sale game studio hero'),
      serifLead: 'YEAR END',
      serifItalic: '60% OFF',
      cnHeadline: t('8 flagships unlimited up to 365 days for game art, trailers & code'),
      modalities: [
        t('Unlimited Nano Banana 3, GPT Image 2.6 Flare & Seedream 5.5'),
        t('Unlimited GLM-5.4 & MiniMax M4'),
      ] as readonly string[],
      primaryCta: t('Up to 60% Off'),
      offerNote: '',
    };
  }
  return {
    ...shared,
    cnHeadline: t('Unlimited GPT Image 2.0, Nano Banana 2 & Seedream 5.5'),
    modalities: [t('Unlimited DeepSeek V4.1 Flash'), t('Go Pro & Go Max only · images need annual')] as readonly string[],
  };
}

function renderFormattedHeadline(text: string) {
  const tokens = text.split(/(\[\[[^\]]+\]\]|<<[^>]+>>)/g);
  return tokens.map((part, idx) => {
    if (part.startsWith('[[') && part.endsWith(']]')) {
      return <span key={idx} className={styles.hlOrch}>{part.slice(2, -2)}</span>;
    }
    if (part.startsWith('<<') && part.endsWith('>>')) {
      return <span key={idx} className={styles.hlLime}>{part.slice(2, -2)}</span>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

function renderDisplayLines(l1: string, l2: string) {
  const leadClass = l1.length >= 16
    ? `${styles.crtDisplayLine} ${styles.crtDisplayLineLeadTight}`
    : styles.crtDisplayLine;
  const secondaryClass = l2.length >= 10
    ? `${styles.crtDisplayLine} ${styles.crtDisplayLineSecondary} ${styles.crtDisplayLineCompact}`
    : l2.length >= 9
      ? `${styles.crtDisplayLine} ${styles.crtDisplayLineSecondary} ${styles.crtDisplayLineMedium}`
      : `${styles.crtDisplayLine} ${styles.crtDisplayLineSecondary}`;
  return (
    <>
      <span className={leadClass}>{l1}</span>
      <span className={secondaryClass}>{l2}</span>
    </>
  );
}

/** Isolated millisecond-precision LCD countdown so 1s / 60fps ms ticks never re-render the arcade stage. */
const ArcadeCountdown = memo(function ArcadeCountdown({
  playing,
  onExpire,
}: {
  playing: boolean;
  onExpire?: () => void;
}) {
  const { t } = useI18n();
  const [time, setTime] = useState(() => readYearEndCountdown());
  const msRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!playing) return;
    const tick = () => {
      if (!yearEndHeroActive()) {
        onExpire?.();
        return;
      }
      const next = readYearEndCountdown();
      setTime(prev => (prev.datetime === next.datetime ? prev : next));
    };
    const timer = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(timer);
  }, [onExpire, playing]);

  useEffect(() => {
    if (!playing) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let rafId = 0;
    let inView = true;
    let lastDraw = 0;
    const MS_FRAME_INTERVAL = 95;
    const shouldRun = () => inView && (typeof document === 'undefined' || !document.hidden);

    const tickMs = (now: number) => {
      rafId = 0;
      if (!shouldRun()) return;
      if (now - lastDraw >= MS_FRAME_INTERVAL) {
        lastDraw = now;
        if (msRef.current) {
          const ms = 999 - (Date.now() % 1000);
          msRef.current.textContent = `.${String(ms).padStart(3, '0')}`;
        }
      }
      rafId = window.requestAnimationFrame(tickMs);
    };

    const syncLoop = () => {
      if (shouldRun()) {
        if (!rafId) rafId = window.requestAnimationFrame(tickMs);
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const el = msRef.current;
    const observer = el && typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(entries => {
          inView = Boolean(entries[0]?.isIntersecting);
          syncLoop();
        })
      : null;
    if (el) observer?.observe(el);
    document.addEventListener('visibilitychange', syncLoop);
    syncLoop();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer?.disconnect();
      document.removeEventListener('visibilitychange', syncLoop);
    };
  }, [playing]);

  const countdownAria = t('Year-End round ends in {hours} hours {minutes} minutes {seconds} seconds', {
    hours: time.hours,
    minutes: time.minutes,
    seconds: time.seconds,
  });

  return (
    <time
      className={styles.crtTimerPill}
      dateTime={time.datetime}
      role="timer"
      aria-live="off"
      aria-label={countdownAria}
    >
      <span>{`${time.hours}:${time.minutes}:${time.seconds}`}</span>
      <span ref={msRef} className={styles.crtTimerMs} aria-hidden="true">.420</span>
    </time>
  );
});

/**
 * `onMarkCheckoutReturn` is supplied by the Explore owner that stays mounted outside React 19.2
 * `<Activity>`, so a claim made here still refreshes after Explore is hidden. Without it the hero
 * owns its own listener, which keeps standalone usage and tests working.
 */
export function ExploreYearEndArcadeHero({
  active = true,
  onExpire,
  onMarkCheckoutReturn,
  onStartGame,
  onSubmitCloudBrief,
  onOpenGameStudio,
}: {
  active?: boolean;
  onExpire?: () => void;
  onMarkCheckoutReturn?: (entryId: string) => void;
  onStartGame?: (prompt?: string) => void;
  onSubmitCloudBrief?: (handoff: SuperAgentHandoffPayload) => void;
  onOpenGameStudio?: () => void;
} = {}) {
  const { locale, t } = useI18n();
  const cloud = useCloudDisklessMode();
  const chrome = useOptionalWorkspaceChrome();
  const script = locale.startsWith('zh') ? 'zh' : (locale === 'ja' || locale === 'ko') ? 'cjk' : 'latin';
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [startedInstant] = useState(() => (
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
    shouldSkipExploreHeroIntro()
  ));
  const [magi2ModalOpen, setMagi2ModalOpen] = useState(() => isMagi2ModalOpen());
  const [collapsed, setCollapsed] = useState(() => startedInstant || isMagi2ModalOpen());
  const [introActivated, setIntroActivated] = useState(() => active);
  const introActivatedRef = useRef(active);
  const [wiped, setWiped] = useState(() => startedInstant || isMagi2ModalOpen());
  const [uiVisible, setUiVisible] = useState(() => startedInstant || isMagi2ModalOpen());
  const [wipeSweeping, setWipeSweeping] = useState(false);
  const [channelIdx, setChannelIdx] = useState(0);
  const [hasSwitchedChannel, setHasSwitchedChannel] = useState(false);
  const [crtHovered, setCrtHovered] = useState(false);
  const [promptFocused, setPromptFocused] = useState(false);
  const [promptValue, setPromptValue] = useState(() => readInitialPendingBrief(cloud));
  usePendingBriefAutoResume({
    enabled: cloud, chrome, draft: promptValue,
    backup: { active, composer: 'home', setDraft: setPromptValue },
    page: 'explore', studio: 'super_agent', viewKeyPrefix: 'explore_brief_autosend',
    onResume: (trimmed, key) => { setPromptValue(''); if (onSubmitCloudBrief) onSubmitCloudBrief(homeBriefHandoff(trimmed, key)); else onStartGame?.(trimmed); },
  });
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [emptyNudge, setEmptyNudge] = useState(false);
  const [heroPromptScrolledOut, setHeroPromptScrolledOut] = useState(false);
  const [dockDismissed, setDockDismissed] = useState(() => readFloatingPromptDismissed());
  const [dockIdeasOpen, setDockIdeasOpen] = useState(false);
  const [dockEmptyNudge, setDockEmptyNudge] = useState(false);
  const [dockPortalHost, setDockPortalHost] = useState<HTMLElement | null>(null);
  const [rightHandMotion, setRightHandMotion] = useState<RightHandMotionState>({ phase: 'idle', buttonIdx: null, seq: 0 });
  const [hoveredButtonIdx, setHoveredButtonIdx] = useState<number | null>(null);

  const heroRef = useRef<HTMLElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const promptWrapRef = useRef<HTMLDivElement>(null);
  const promptInputRef = useRef<HTMLInputElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const dockScrimRef = useRef<HTMLDivElement>(null);
  const dockWrapRef = useRef<HTMLDivElement>(null);
  const dockInputRef = useRef<HTMLInputElement>(null);
  const dockFocusedRef = useRef(false);
  const dockProgressRef = useRef(0);
  const dockTargetRef = useRef(0);
  const dockAnimRafRef = useRef(0);
  const dockLastFrameRef = useRef(0);
  const dockSettleTimerRef = useRef<number | null>(null);
  const lastIdeaKeyRef = useRef<string | null>(null);
  const nudgeTimerRef = useRef<number | null>(null);
  const nudgeRafRef = useRef<number>(0);
  const dockNudgeTimerRef = useRef<number | null>(null);
  const dockNudgeRafRef = useRef<number>(0);
  const parallaxReadyRef = useRef(startedInstant && !isMagi2ModalOpen());
  const introTimersRef = useRef<number[]>([]);
  const sweepTimerRef = useRef<number | null>(null);
  const wipeRafRef = useRef<number>(0);
  const rightHandTimersRef = useRef<number[]>([]);
  const idleLoopTimerRef = useRef<number | null>(null);
  const idleButtonCursorRef = useRef<number>(0);
  const pulseSeqRef = useRef<number>(0);

  const clearRightHandTimers = useCallback(() => {
    for (const id of rightHandTimersRef.current) {
      window.clearTimeout(id);
    }
    rightHandTimersRef.current = [];
  }, []);

  /** One calm, deliberate wrist press: smooth travel down -> neon contact bloom & hold -> unhurried lift back. */
  const triggerCalmButtonPress = useCallback((buttonIdx: number, options: { delayMs?: number; holdMs?: number } = {}) => {
    clearRightHandTimers();
    const delayMs = Math.max(0, options.delayMs ?? 0);
    const holdMs = options.holdMs ?? 240;

    const tPress = window.setTimeout(() => {
      setRightHandMotion(prev => ({
        phase: 'press',
        buttonIdx,
        seq: prev.seq,
      }));
    }, delayMs);

    const tContact = window.setTimeout(() => {
      const pulseId = ++pulseSeqRef.current;
      setRightHandMotion({
        phase: 'contact',
        buttonIdx,
        seq: pulseId,
      });
    }, delayMs + HAND_CONTACT_DELAY_MS);

    const tRelease = window.setTimeout(() => {
      setRightHandMotion(prev => ({
        phase: 'idle',
        buttonIdx: null,
        seq: prev.seq,
      }));
    }, delayMs + HAND_CONTACT_DELAY_MS + holdMs);

    rightHandTimersRef.current = [tPress, tContact, tRelease];
  }, [clearRightHandTimers]);

  const clearIntroTimers = useCallback(() => {
    for (const id of introTimersRef.current) {
      window.clearTimeout(id);
    }
    introTimersRef.current = [];
  }, []);

  const triggerWipeBeam = useCallback(() => {
    if (sweepTimerRef.current !== null) {
      window.clearTimeout(sweepTimerRef.current);
      sweepTimerRef.current = null;
    }
    if (wipeRafRef.current) {
      window.cancelAnimationFrame(wipeRafRef.current);
      wipeRafRef.current = 0;
    }
    setWipeSweeping(false);
    wipeRafRef.current = window.requestAnimationFrame(() => {
      wipeRafRef.current = 0;
      setWipeSweeping(true);
      sweepTimerRef.current = window.setTimeout(() => {
        setWipeSweeping(false);
        sweepTimerRef.current = null;
      }, WIPE_BEAM_DURATION_MS);
    });
  }, []);

  useEffect(() => () => {
    if (wipeRafRef.current) window.cancelAnimationFrame(wipeRafRef.current);
    if (sweepTimerRef.current !== null) window.clearTimeout(sweepTimerRef.current);
    clearRightHandTimers();
    if (idleLoopTimerRef.current !== null) window.clearTimeout(idleLoopTimerRef.current);
  }, [clearRightHandTimers]);

  // Sync with the MAGI-2 launch modal: immediately settle into revealed state and pause motion while open.
  useEffect(() => {
    const syncModalOpen = (open: boolean) => {
      setMagi2ModalOpen(open);
      if (open) {
        clearIntroTimers();
        clearRightHandTimers();
        setRightHandMotion(prev => ({ phase: 'idle', buttonIdx: null, seq: prev.seq }));
        setCollapsed(true);
        setWiped(true);
        setUiVisible(true);
        parallaxReadyRef.current = false;
      }
    };
    if (isMagi2ModalOpen()) syncModalOpen(true);
    const onModalChange = (event: Event) => {
      const detail = (event as CustomEvent<{ open?: boolean }>).detail;
      const open = typeof detail?.open === 'boolean' ? detail.open : isMagi2ModalOpen();
      syncModalOpen(open);
    };
    window.addEventListener(MAGI2_MODAL_OPEN_EVENT, onModalChange);
    return () => window.removeEventListener(MAGI2_MODAL_OPEN_EVENT, onModalChange);
  }, [clearIntroTimers, clearRightHandTimers]);

  useEffect(() => {
    if (!active || introActivatedRef.current) return;
    introActivatedRef.current = true;
    setIntroActivated(true);
  }, [active]);

  // Mode A one-breath entrance choreography: pull-back -> cyber hand trigger combo -> 1420ms CRT wipe -> UI reveal
  useEffect(() => {
    if (!introActivated || startedInstant || magi2ModalOpen) return;
    clearIntroTimers();
    parallaxReadyRef.current = false;
    if (sceneRef.current) {
      sceneRef.current.style.transform = 'translate3d(0,0,0) rotateX(0deg) rotateY(0deg)';
    }

    // One deliberate, cinematic red-button press as the camera settles, landing cleanly into the 1420ms CRT wipe
    triggerCalmButtonPress(4, { delayMs: 980, holdMs: 360 });

    const tWipe = window.setTimeout(() => {
      setWipeSweeping(true);
      setWiped(true);
      sweepTimerRef.current = window.setTimeout(() => {
        setWipeSweeping(false);
        sweepTimerRef.current = null;
      }, WIPE_BEAM_DURATION_MS);
    }, WIPE_DELAY_MS);

    const tUi = window.setTimeout(() => {
      setUiVisible(true);
    }, UI_REVEAL_DELAY_MS);

    const tParallax = window.setTimeout(() => {
      parallaxReadyRef.current = true;
    }, PARALLAX_READY_DELAY_MS);

    introTimersRef.current = [tWipe, tUi, tParallax];
    return () => {
      clearIntroTimers();
      clearRightHandTimers();
      if (sweepTimerRef.current !== null) {
        window.clearTimeout(sweepTimerRef.current);
        sweepTimerRef.current = null;
      }
    };
  }, [clearIntroTimers, clearRightHandTimers, introActivated, magi2ModalOpen, startedInstant, triggerCalmButtonPress]);

  const [visible, setVisible] = useState(() => !document.hidden);
  useEffect(() => {
    const hero = heroRef.current;
    if (!hero || !active) return;
    let inView = true;
    const update = () => setVisible(inView && !document.hidden);
    const observer = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(entries => {
      inView = entries[entries.length - 1].isIntersecting;
      update();
    });
    observer?.observe(hero);
    document.addEventListener('visibilitychange', update);
    update();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);

  const playing = active && visible && !magi2ModalOpen;

  const selectChannel = useCallback((nextIdx: number) => {
    const normalized = ((nextIdx % ARCADE_CHANNELS.length) + ARCADE_CHANNELS.length) % ARCADE_CHANNELS.length;
    setChannelIdx(normalized);
    setHasSwitchedChannel(true);
    if (!wiped) {
      clearIntroTimers();
      setWiped(true);
      setUiVisible(true);
      parallaxReadyRef.current = true;
    }
    triggerWipeBeam();
  }, [clearIntroTimers, triggerWipeBeam, wiped]);

  const handleCrtActivate = useCallback((method: 'pointer' | 'keyboard' = 'pointer', skipHandTrigger = false) => {
    // While Neon Chomp owns the screen, Enter / Space restart the game; they must not switch the hidden channel.
    if (easterEggActiveRef.current) return;
    if (!wiped) {
      clearIntroTimers();
      if (!skipHandTrigger) {
        triggerCalmButtonPress(4, { holdMs: 220 });
      }
      triggerWipeBeam();
      setWiped(true);
      setUiVisible(true);
      parallaxReadyRef.current = true;
    } else {
      const nextIdx = (channelIdx + 1) % ARCADE_CHANNELS.length;
      if (!skipHandTrigger) {
        triggerCalmButtonPress(CHANNEL_TRIGGER_BUTTONS[nextIdx] ?? 4, { holdMs: 220 });
      }
      selectChannel(nextIdx);
    }
  }, [channelIdx, clearIntroTimers, selectChannel, triggerCalmButtonPress, triggerWipeBeam, wiped]);

  const handleCrtKeyDown = useCallback((event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      handleCrtActivate();
    }
  }, [handleCrtActivate]);

  const [easterEggActive, setEasterEggActive] = useState(false);
  const easterEggActiveRef = useRef(false);
  easterEggActiveRef.current = easterEggActive;

  // Auto-rotate Year-End perk channels inside the CRT + lower benefit headline once revealed.
  // Each channel transition is paced with one calm, deliberate right-hand press so screen and hardware feel linked.
  useEffect(() => {
    if (!playing || !wiped || easterEggActive || crtHovered || promptFocused || ideasOpen) return;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    const timer = window.setInterval(() => {
      const nextIdx = (channelIdx + 1) % ARCADE_CHANNELS.length;
      const triggerButton = CHANNEL_TRIGGER_BUTTONS[nextIdx] ?? 4;
      triggerCalmButtonPress(triggerButton, { holdMs: 240 });
      setChannelIdx(nextIdx);
      setHasSwitchedChannel(true);
      triggerWipeBeam();
    }, 4200);
    return () => window.clearInterval(timer);
  }, [channelIdx, crtHovered, easterEggActive, ideasOpen, playing, promptFocused, triggerCalmButtonPress, triggerWipeBeam, wiped]);

  // When auto-rotate is paused (e.g. hovering the CRT or focusing the prompt), keep an unhurried occasional tap every ~6.5s.
  useEffect(() => {
    const autoRotateRunning = playing && wiped && !easterEggActive && !crtHovered && !promptFocused && !ideasOpen;
    if (!playing || !wiped || easterEggActive || magi2ModalOpen || autoRotateRunning) {
      if (idleLoopTimerRef.current !== null) {
        window.clearTimeout(idleLoopTimerRef.current);
        idleLoopTimerRef.current = null;
      }
      return;
    }
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let cancelled = false;
    const scheduleNextTap = (delayMs: number) => {
      if (cancelled) return;
      idleLoopTimerRef.current = window.setTimeout(() => {
        if (cancelled) return;
        const idx = idleButtonCursorRef.current % CHANNEL_TRIGGER_BUTTONS.length;
        idleButtonCursorRef.current = idx + 1;
        triggerCalmButtonPress(CHANNEL_TRIGGER_BUTTONS[idx] ?? 3, { holdMs: 240 });
        scheduleNextTap(6200 + Math.floor(Math.random() * 2200));
      }, delayMs);
    };

    scheduleNextTap(5400);
    return () => {
      cancelled = true;
      if (idleLoopTimerRef.current !== null) {
        window.clearTimeout(idleLoopTimerRef.current);
        idleLoopTimerRef.current = null;
      }
    };
  }, [crtHovered, easterEggActive, ideasOpen, magi2ModalOpen, playing, promptFocused, triggerCalmButtonPress, wiped]);

  const handleArcadeButtonPress = useCallback((buttonIdx: number) => {
    triggerCalmButtonPress(buttonIdx, { holdMs: 230 });
    if (!easterEggActiveRef.current) {
      handleCrtActivate('pointer', true);
    }
  }, [handleCrtActivate, triggerCalmButtonPress]);

  // Gentle 3D parallax on pointer move after entrance completes (paused while playing CRT easter egg)
  const handlePointerMove = useCallback((event: PointerEvent<HTMLElement>) => {
    if (!parallaxReadyRef.current || !playing || easterEggActive) return;
    const heroEl = heroRef.current;
    const sceneEl = sceneRef.current;
    if (!heroEl || !sceneEl) return;
    const rect = heroEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((event.clientY - rect.top) / rect.height) * 2 - 1;
    sceneEl.style.setProperty('--scene-px', `${(-nx * 6).toFixed(1)}px`);
    sceneEl.style.setProperty('--scene-py', `${(-ny * 4).toFixed(1)}px`);
    sceneEl.style.setProperty('--scene-rx', `${(-ny * 1.8).toFixed(2)}deg`);
    sceneEl.style.setProperty('--scene-ry', `${(nx * 2.5).toFixed(2)}deg`);
  }, [easterEggActive, playing]);

  const handlePointerLeave = useCallback(() => {
    if (sceneRef.current) {
      sceneRef.current.style.setProperty('--scene-px', '0px');
      sceneRef.current.style.setProperty('--scene-py', '0px');
      sceneRef.current.style.setProperty('--scene-rx', '0deg');
      sceneRef.current.style.setProperty('--scene-ry', '0deg');
    }
  }, []);

  const localMarkHeroCheckoutReturn = useCheckoutReturnRefresh('explore', 'explore_bf_hero', undefined, {
    enabled: !onMarkCheckoutReturn,
  });
  const markHeroCheckoutReturn = onMarkCheckoutReturn ?? localMarkHeroCheckoutReturn;
  const heroReportedRef = useRef(false);
  useEffect(() => {
    if (!active || heroReportedRef.current) return;
    heroReportedRef.current = true;
    void trackMotion('surface_view', {
      page_name: 'explore',
      area: 'campaign_banner',
      element: 'banner',
      hook_id: 'explore_bf_hero',
      campaign_id: YEAR_END_CAMPAIGN,
      entry_id: entryId,
    });
    trackV2ElementViewed({
      page: 'explore',
      area: 'hero',
      element: 'banner',
      hook_id: 'campaign_cta',
      entry_id: entryId,
    });
  }, [active, entryId]);

  const pricingHref = campaignPricingUrl(locale, 'opengame_explore_bf_hero', entryId);
  const claimOffer = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markHeroCheckoutReturn(clickedId);
    const interactionMethod = event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
    trackV2ElementClicked({
      page: 'explore',
      area: 'hero',
      element: 'cta_primary',
      hook_id: 'campaign_cta',
      entry_id: clickedId,
    });
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_explore_bf_hero', clickedId, {
      persistAuthContext: true,
    });
    const report = (destination: UpgradeDestination) => void trackMotion('ui_click', {
      page_name: 'explore',
      area: 'campaign_banner',
      element: 'claim_offer',
      hook_id: 'explore_bf_hero',
      campaign_id: YEAR_END_CAMPAIGN,
      entry_id: clickedId,
      destination,
      interaction_method: interactionMethod,
    });
    if (cloud) report('landing_pricing');
    else routeUpgradeClick(event, 'opengame_explore_bf_hero', clickedId, { report });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };

  const [directionSignal, setDirectionSignal] = useState<{ dir: ArcadeDirection; seq: number } | null>(null);
  const [joystickState, setJoystickState] = useState<{ dragging: boolean; vx: number; vy: number; dir: ArcadeDirection | null }>({
    dragging: false,
    vx: 0,
    vy: 0,
    dir: null,
  });
  const [joystickHoverHint, setJoystickHoverHint] = useState(false);
  const [joystickNudge, setJoystickNudge] = useState(false);
  const keyStickTimerRef = useRef<number | null>(null);
  const hoverHintTimerRef = useRef<number | null>(null);
  const hoverNudgeTimerRef = useRef<number | null>(null);
  const joystickCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    joystickCleanupRef.current?.();
    if (keyStickTimerRef.current !== null) window.clearTimeout(keyStickTimerRef.current);
    if (hoverHintTimerRef.current !== null) window.clearTimeout(hoverHintTimerRef.current);
    if (hoverNudgeTimerRef.current !== null) window.clearTimeout(hoverNudgeTimerRef.current);
  }, []);

  const clearHoverInvite = useCallback(() => {
    if (hoverHintTimerRef.current !== null) {
      window.clearTimeout(hoverHintTimerRef.current);
      hoverHintTimerRef.current = null;
    }
    if (hoverNudgeTimerRef.current !== null) {
      window.clearTimeout(hoverNudgeTimerRef.current);
      hoverNudgeTimerRef.current = null;
    }
    setJoystickHoverHint(false);
    setJoystickNudge(false);
  }, []);

  const launchEasterEgg = useCallback((initialDir?: ArcadeDirection) => {
    clearHoverInvite();
    setWiped(true);
    setEasterEggActive(prev => {
      if (!prev) triggerWipeBeam();
      return true;
    });
    if (initialDir) {
      setDirectionSignal(prev => ({ dir: initialDir, seq: (prev?.seq ?? 0) + 1 }));
      setJoystickState(prev => ({ ...prev, dir: initialDir }));
    }
  }, [clearHoverInvite, triggerWipeBeam]);

  const exitEasterEgg = useCallback(() => {
    setEasterEggActive(false);
    triggerWipeBeam();
  }, [triggerWipeBeam]);

  const handleKeyFeedback = useCallback((dir: ArcadeDirection) => {
    const vec: Record<ArcadeDirection, { vx: number; vy: number }> = {
      left: { vx: -19, vy: 0 },
      right: { vx: 19, vy: 0 },
      up: { vx: 0, vy: -19 },
      down: { vx: 0, vy: 19 },
    };
    const { vx, vy } = vec[dir];
    setJoystickState({ dragging: false, vx, vy, dir });
    if (keyStickTimerRef.current !== null) window.clearTimeout(keyStickTimerRef.current);
    keyStickTimerRef.current = window.setTimeout(() => {
      setJoystickState(prev => (prev.dragging ? prev : { ...prev, vx: 0, vy: 0 }));
      keyStickTimerRef.current = null;
    }, 240);
  }, []);

  // Secret gamer trigger: while Explore hero is settled and no input/dialog/menu is open, Arrow keys boot Neon Chomp
  useEffect(() => {
    if (!playing || !wiped || easterEggActive) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }
      if (document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      let dir: ArcadeDirection | null = null;
      if (event.key === 'ArrowUp') dir = 'up';
      else if (event.key === 'ArrowDown') dir = 'down';
      else if (event.key === 'ArrowLeft') dir = 'left';
      else if (event.key === 'ArrowRight') dir = 'right';
      if (!dir) return;
      event.preventDefault();
      launchEasterEgg(dir);
      handleKeyFeedback(dir);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [easterEggActive, handleKeyFeedback, launchEasterEgg, playing, wiped]);

  // Keep cabinet steady (no 3D parallax wobble) while playing the CRT easter egg
  useEffect(() => {
    if (easterEggActive && sceneRef.current) {
      sceneRef.current.style.setProperty('--scene-px', '0px');
      sceneRef.current.style.setProperty('--scene-py', '0px');
      sceneRef.current.style.setProperty('--scene-rx', '0deg');
      sceneRef.current.style.setProperty('--scene-ry', '0deg');
    }
    if (!easterEggActive) {
      joystickCleanupRef.current?.();
      setJoystickState({ dragging: false, vx: 0, vy: 0, dir: null });
    }
  }, [easterEggActive]);

  const sendDirection = useCallback((dir: ArcadeDirection) => {
    launchEasterEgg(dir);
  }, [launchEasterEgg]);

  const handleJoystickPointerEnter = () => {
    if (easterEggActive || !wiped) return;
    clearHoverInvite();
    hoverHintTimerRef.current = window.setTimeout(() => {
      hoverHintTimerRef.current = null;
      setJoystickHoverHint(true);
      setJoystickNudge(true);
      hoverNudgeTimerRef.current = window.setTimeout(() => {
        hoverNudgeTimerRef.current = null;
        setJoystickNudge(false);
      }, 280);
    }, 350);
  };

  const handleJoystickPointerLeave = () => {
    clearHoverInvite();
  };

  const handleJoystickPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    joystickCleanupRef.current?.();

    const rect = event.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width * 0.5;
    const cy = rect.top + rect.height * 0.5;

    // Leashed analog anchor: steers past 10px, and leashes at 32px so rapid direction reversals feel effortless
    const anchor = {
      x: event.clientX,
      y: event.clientY,
      lastDir: null as ArcadeDirection | null,
    };

    const emitDir = (dir: ArcadeDirection, vx: number, vy: number) => {
      if (dir !== anchor.lastDir) {
        anchor.lastDir = dir;
        sendDirection(dir);
      }
      setJoystickState({ dragging: true, vx, vy, dir });
    };

    // Clicking an outer quadrant of the stick also steers immediately (4-way D-pad fallback)
    const tapDx = event.clientX - cx;
    const tapDy = event.clientY - cy;
    const tapLen = Math.hypot(tapDx, tapDy);
    if (tapLen > 16) {
      const tapDir: ArcadeDirection = Math.abs(tapDx) >= Math.abs(tapDy)
        ? (tapDx > 0 ? 'right' : 'left')
        : (tapDy > 0 ? 'down' : 'up');
      const clampedScale = Math.min(18, tapLen) / tapLen;
      emitDir(tapDir, tapDx * clampedScale, tapDy * clampedScale);
    } else {
      launchEasterEgg();
      setJoystickState(prev => ({ ...prev, dragging: true, vx: 0, vy: 0 }));
    }

    const onWindowMove = (moveEvent: globalThis.PointerEvent) => {
      const dx = moveEvent.clientX - anchor.x;
      const dy = moveEvent.clientY - anchor.y;
      const len = Math.hypot(dx, dy);

      // Leash anchor at 32px so sliding from Right -> Up or Left -> Down turns immediately
      if (len > 32) {
        anchor.x = moveEvent.clientX - (dx / len) * 32;
        anchor.y = moveEvent.clientY - (dy / len) * 32;
      }

      const clampedScale = len > 20 ? 20 / len : 1;
      const vx = dx * clampedScale;
      const vy = dy * clampedScale;

      if (len >= 10) {
        const dir: ArcadeDirection = Math.abs(dx) >= Math.abs(dy)
          ? (dx > 0 ? 'right' : 'left')
          : (dy > 0 ? 'down' : 'up');
        emitDir(dir, vx, vy);
      } else {
        setJoystickState(prev => ({ ...prev, dragging: true, vx, vy }));
      }
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', onWindowUp);
      window.removeEventListener('pointercancel', onWindowUp);
      joystickCleanupRef.current = null;
    };

    const onWindowUp = () => {
      cleanup();
      setJoystickState(prev => ({ ...prev, dragging: false, vx: 0, vy: 0 }));
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', onWindowUp);
    window.addEventListener('pointercancel', onWindowUp);
    joystickCleanupRef.current = cleanup;
  };

  const handleRemixEasterEgg = useCallback(() => {
    setEasterEggActive(false);
    const prompt = t('Build a retro neon maze chomp arcade game with glowing purple walls, power orbs, and chasing pixel drones');
    if (cloud && chrome?.startGuestSignIn && (chrome.guestMode || isKnownCloudGuest())) {
      setPromptValue(prompt);
      chrome.startGuestSignIn({ action: 'create_brief', instruction: prompt });
      return;
    }
    onStartGame?.(prompt);
  }, [chrome, cloud, onStartGame, t]);

  const applyDockProgressStyles = useCallback((progress: number) => {
    const clamped = Math.max(0, Math.min(1, progress));
    const scrimProgress = Math.max(0, Math.min(1, clamped * 1.25));
    const closeProgress = Math.max(0, Math.min(1, (clamped - 0.45) / 0.55));
    if (dockRef.current) {
      dockRef.current.style.setProperty('--dock-p', clamped.toFixed(4));
      dockRef.current.style.setProperty('--dock-close-p', closeProgress.toFixed(4));
    }
    if (dockScrimRef.current) {
      dockScrimRef.current.style.setProperty('--dock-p', scrimProgress.toFixed(4));
    }
  }, []);

  const animateDockToTarget = useCallback((nextTarget: number) => {
    const clampedTarget = Math.max(0, Math.min(1, nextTarget));
    dockTargetRef.current = clampedTarget;
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced || typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      if (dockAnimRafRef.current) {
        window.cancelAnimationFrame(dockAnimRafRef.current);
        dockAnimRafRef.current = 0;
      }
      dockProgressRef.current = clampedTarget;
      applyDockProgressStyles(clampedTarget);
      return;
    }
    if (dockAnimRafRef.current) return;
    dockLastFrameRef.current = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.064, Math.max(0.004, (now - dockLastFrameRef.current) / 1000));
      dockLastFrameRef.current = now;
      const target = dockTargetRef.current;
      const current = dockProgressRef.current;
      // Silk-smooth damped deceleration (~520ms entrance settle, ~280ms calm exit)
      const rate = target < current ? 11.5 : 6.2;
      const factor = 1 - Math.exp(-dt * rate);
      const next = current + (target - current) * factor;
      if (Math.abs(target - next) < 0.002) {
        dockProgressRef.current = target;
        applyDockProgressStyles(target);
        dockAnimRafRef.current = 0;
        return;
      }
      dockProgressRef.current = next;
      applyDockProgressStyles(next);
      dockAnimRafRef.current = window.requestAnimationFrame(step);
    };
    dockAnimRafRef.current = window.requestAnimationFrame(step);
  }, [applyDockProgressStyles]);

  useEffect(() => {
    setDockPortalHost(heroRef.current?.closest<HTMLElement>('.om-explore-host') ?? null);
  }, []);

  useEffect(() => {
    if (!active) {
      setIdeasOpen(false);
      setDockIdeasOpen(false);
      setHeroPromptScrolledOut(false);
      if (promptWrapRef.current) promptWrapRef.current.style.removeProperty('opacity');
      animateDockToTarget(0);
    }
  }, [active, animateDockToTarget]);

  useEffect(() => {
    const clearSettleTimer = () => {
      if (dockSettleTimerRef.current !== null) {
        window.clearTimeout(dockSettleTimerRef.current);
        dockSettleTimerRef.current = null;
      }
    };
    if (!active || dockDismissed || !uiVisible || magi2ModalOpen) {
      clearSettleTimer();
      setHeroPromptScrolledOut(false);
      setDockIdeasOpen(false);
      if (promptWrapRef.current) promptWrapRef.current.style.removeProperty('opacity');
      animateDockToTarget(0);
      return;
    }
    const target = promptWrapRef.current;
    if (!target) return;
    const scrollRoot = heroRef.current?.closest<HTMLElement>('.om-explore') ?? null;

    const syncFromGeometry = (rectBottom: number, rootTop: number, rootHeight: number, intersecting?: boolean) => {
      clearSettleTimer();
      if (rootHeight <= 0) {
        target.style.removeProperty('opacity');
        setHeroPromptScrolledOut(false);
        setDockIdeasOpen(false);
        animateDockToTarget(0);
        return;
      }
      const distPastTop = rootTop - rectBottom;
      // Subtle visual handoff: softly ease hero prompt opacity as it glides into the top edge
      if (distPastTop > -56 && distPastTop < 8) {
        const fadeOut = Math.max(0, Math.min(1, (distPastTop + 56) / 64));
        target.style.opacity = (1 - fadeOut * 0.65).toFixed(3);
      } else if (distPastTop <= -56) {
        target.style.removeProperty('opacity');
      } else {
        target.style.opacity = '0.35';
      }

      if (intersecting === true || distPastTop < 0) {
        setHeroPromptScrolledOut(false);
        setDockIdeasOpen(false);
        animateDockToTarget(0);
        return;
      }

      // Smooth scroll-coupled rise across 120px travel, then auto-settle to 1 if scrolling pauses mid-way
      const raw = Math.max(0, Math.min(1, distPastTop / 120));
      const eased = raw * raw * (3 - 2 * raw);
      const visible = distPastTop >= 6;
      setHeroPromptScrolledOut(visible);
      if (visible) setIdeasOpen(false);
      else setDockIdeasOpen(false);
      animateDockToTarget(Math.max(eased, visible ? 0.14 : 0));

      if (visible && eased < 0.99) {
        dockSettleTimerRef.current = window.setTimeout(() => {
          dockSettleTimerRef.current = null;
          animateDockToTarget(1);
        }, 140);
      }
    };

    const handleScroll = () => {
      const rect = target.getBoundingClientRect();
      const rootRect = scrollRoot ? scrollRoot.getBoundingClientRect() : null;
      const rootTop = rootRect ? rootRect.top : 0;
      const rootHeight = rootRect ? rootRect.height : window.innerHeight;
      syncFromGeometry(rect.bottom, rootTop, rootHeight);
    };

    const scrollTarget: HTMLElement | Window = scrollRoot ?? window;
    scrollTarget.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleScroll, { passive: true });

    let observer: IntersectionObserver | null = null;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver(
        entries => {
          const entry = entries[0];
          if (!entry) return;
          const rootTop = entry.rootBounds ? entry.rootBounds.top : 0;
          const rootHeight = entry.rootBounds ? entry.rootBounds.height : window.innerHeight;
          if (rootHeight <= 0) {
            target.style.removeProperty('opacity');
            setHeroPromptScrolledOut(false);
            setDockIdeasOpen(false);
            animateDockToTarget(0);
            return;
          }
          const scrolledPastTop = !entry.isIntersecting && entry.boundingClientRect.bottom <= rootTop + 12;
          if (!scrolledPastTop) {
            clearSettleTimer();
            target.style.removeProperty('opacity');
            setHeroPromptScrolledOut(false);
            setDockIdeasOpen(false);
            animateDockToTarget(0);
          } else {
            const distPastTop = Math.max(0, rootTop - entry.boundingClientRect.bottom);
            const raw = Math.max(0, Math.min(1, distPastTop / 120));
            const eased = raw * raw * (3 - 2 * raw);
            setHeroPromptScrolledOut(true);
            setIdeasOpen(false);
            animateDockToTarget(Math.max(eased, 0.2));
            clearSettleTimer();
            dockSettleTimerRef.current = window.setTimeout(() => {
              dockSettleTimerRef.current = null;
              animateDockToTarget(1);
            }, 140);
          }
        },
        { root: scrollRoot, threshold: [0, 0.25, 0.5, 1] },
      );
      observer.observe(target);
    }

    return () => {
      clearSettleTimer();
      target.style.removeProperty('opacity');
      scrollTarget.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleScroll);
      observer?.disconnect();
    };
  }, [active, animateDockToTarget, dockDismissed, magi2ModalOpen, uiVisible]);

  useEffect(() => () => {
    if (nudgeTimerRef.current !== null) window.clearTimeout(nudgeTimerRef.current);
    if (nudgeRafRef.current) window.cancelAnimationFrame(nudgeRafRef.current);
    if (dockNudgeTimerRef.current !== null) window.clearTimeout(dockNudgeTimerRef.current);
    if (dockNudgeRafRef.current) window.cancelAnimationFrame(dockNudgeRafRef.current);
    if (dockAnimRafRef.current) window.cancelAnimationFrame(dockAnimRafRef.current);
    if (dockSettleTimerRef.current !== null) window.clearTimeout(dockSettleTimerRef.current);
  }, []);

  useEffect(() => {
    if (!ideasOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (target && promptWrapRef.current?.contains(target)) return;
      setIdeasOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setIdeasOpen(false);
        promptInputRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [ideasOpen]);

  useEffect(() => {
    if (!dockIdeasOpen) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Node | null;
      if (target && dockWrapRef.current?.contains(target)) return;
      setDockIdeasOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setDockIdeasOpen(false);
        dockInputRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [dockIdeasOpen]);

  const triggerEmptyPromptNudge = useCallback(() => {
    if (nudgeTimerRef.current !== null) {
      window.clearTimeout(nudgeTimerRef.current);
      nudgeTimerRef.current = null;
    }
    if (nudgeRafRef.current) {
      window.cancelAnimationFrame(nudgeRafRef.current);
      nudgeRafRef.current = 0;
    }
    setEmptyNudge(false);
    nudgeRafRef.current = window.requestAnimationFrame(() => {
      nudgeRafRef.current = 0;
      setEmptyNudge(true);
      nudgeTimerRef.current = window.setTimeout(() => {
        setEmptyNudge(false);
        nudgeTimerRef.current = null;
      }, 780);
    });
  }, []);

  const triggerDockEmptyPromptNudge = useCallback(() => {
    if (dockNudgeTimerRef.current !== null) {
      window.clearTimeout(dockNudgeTimerRef.current);
      dockNudgeTimerRef.current = null;
    }
    if (dockNudgeRafRef.current) {
      window.cancelAnimationFrame(dockNudgeRafRef.current);
      dockNudgeRafRef.current = 0;
    }
    setDockEmptyNudge(false);
    dockNudgeRafRef.current = window.requestAnimationFrame(() => {
      dockNudgeRafRef.current = 0;
      setDockEmptyNudge(true);
      dockNudgeTimerRef.current = window.setTimeout(() => {
        setDockEmptyNudge(false);
        dockNudgeTimerRef.current = null;
      }, 780);
    });
  }, []);

  const handlePromptEdit = (event: ChangeEvent<HTMLInputElement>) => {
    setPromptValue(event.currentTarget.value);
    setIdeasOpen(false);
    setDockIdeasOpen(false);
  };

  const handleSelectStarterIdea = useCallback((promptKey: string) => {
    lastIdeaKeyRef.current = promptKey;
    setEmptyNudge(false);
    setDockEmptyNudge(false);
    setPromptValue(t(promptKey));
    const inputRef = dockIdeasOpen ? dockInputRef : promptInputRef;
    inputRef.current?.focus({ preventScroll: true });
  }, [dockIdeasOpen, t]);

  const handleSurpriseIdea = useCallback(() => {
    const choices = HERO_SURPRISE_PROMPT_KEYS.filter(key => key !== lastIdeaKeyRef.current);
    const promptKey = choices[Math.floor(Math.random() * choices.length)] ?? HERO_SURPRISE_PROMPT_KEYS[0];
    handleSelectStarterIdea(promptKey);
  }, [handleSelectStarterIdea]);

  const handleBrowseStudio = useCallback(() => {
    setIdeasOpen(false);
    setEmptyNudge(false);
    setDockIdeasOpen(false);
    setDockEmptyNudge(false);
    if (onOpenGameStudio) {
      onOpenGameStudio();
    } else {
      onStartGame?.(undefined);
    }
  }, [onOpenGameStudio, onStartGame]);

  const handlePromptSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = promptValue.trim();
    if (!trimmed) {
      if (promptValue) setPromptValue('');
      promptInputRef.current?.focus();
      setIdeasOpen(true);
      triggerEmptyPromptNudge();
      return;
    }
    setIdeasOpen(false);
    setEmptyNudge(false);
    setDockIdeasOpen(false);
    setDockEmptyNudge(false);
    if (cloud) {
      if (chrome?.startGuestSignIn && (chrome.guestMode || isKnownCloudGuest())) {
        chrome.startGuestSignIn({ action: 'create_brief', instruction: promptValue });
        return;
      }
      const pending = readAuthPendingDraft();
      const saved = isHomeBriefDraftAction(pending?.action) && matchesAuthReturnPath(pending?.returnTo ?? '') ? pending : null;
      if (saved) clearAuthPendingDraft();
      setPromptValue('');
      const handoff = homeBriefHandoff(trimmed, saved?.instruction?.trim() === trimmed ? saved.idempotencyKey : crypto.randomUUID());
      if (onSubmitCloudBrief) {
        onSubmitCloudBrief(handoff);
      } else {
        onStartGame?.(trimmed);
      }
      return;
    }
    setPromptValue('');
    onStartGame?.(trimmed);
  };

  const handleDockPromptSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = promptValue.trim();
    if (!trimmed) {
      if (promptValue) setPromptValue('');
      dockInputRef.current?.focus();
      setDockIdeasOpen(true);
      triggerDockEmptyPromptNudge();
      return;
    }
    setIdeasOpen(false);
    setEmptyNudge(false);
    setDockIdeasOpen(false);
    setDockEmptyNudge(false);
    if (cloud) {
      if (chrome?.startGuestSignIn && (chrome.guestMode || isKnownCloudGuest())) {
        chrome.startGuestSignIn({ action: 'create_brief', instruction: promptValue });
        return;
      }
      const pending = readAuthPendingDraft();
      const saved = isHomeBriefDraftAction(pending?.action) && matchesAuthReturnPath(pending?.returnTo ?? '') ? pending : null;
      if (saved) clearAuthPendingDraft();
      setPromptValue('');
      const handoff = homeBriefHandoff(trimmed, saved?.instruction?.trim() === trimmed ? saved.idempotencyKey : crypto.randomUUID());
      if (onSubmitCloudBrief) {
        onSubmitCloudBrief(handoff);
      } else {
        onStartGame?.(trimmed);
      }
      return;
    }
    setPromptValue('');
    onStartGame?.(trimmed);
  };

  const handleDismissFloatingDock = useCallback(() => {
    dockFocusedRef.current = false;
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl instanceof HTMLElement && dockRef.current?.contains(activeEl)) {
      activeEl.blur();
    }
    trackV2ElementClicked({
      page: 'explore',
      area: 'hero',
      element: 'dismiss',
      hook_id: 'campaign_cta',
      entry_id: entryId,
    });
    void trackMotion('ui_click', {
      page_name: 'explore',
      area: 'campaign_banner',
      element: 'close_banner',
      hook_id: 'explore_bf_hero',
      campaign_id: YEAR_END_CAMPAIGN,
      entry_id: entryId,
    });
    setDockIdeasOpen(false);
    setDockEmptyNudge(false);
    setDockDismissed(true);
    animateDockToTarget(0);
    writeFloatingPromptDismissed();
  }, [animateDockToTarget, entryId]);

  const copy = resolveYearEndArcadeHeroCopy(t);
  const activeChannel = ARCADE_CHANNELS[channelIdx] ?? ARCADE_CHANNELS[0];
  const instantMode = startedInstant || magi2ModalOpen;
  const floatingDockVisible = active && uiVisible && heroPromptScrolledOut && !dockDismissed && !magi2ModalOpen;

  useEffect(() => {
    if (floatingDockVisible) return;
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    const dockContainsActive = activeEl instanceof HTMLElement && Boolean(dockRef.current?.contains(activeEl));
    const restoreToHero =
      (dockFocusedRef.current || dockContainsActive) &&
      active &&
      !dockDismissed &&
      uiVisible &&
      !magi2ModalOpen;
    dockFocusedRef.current = false;
    if (restoreToHero) {
      promptInputRef.current?.focus({ preventScroll: true });
    } else if (dockContainsActive && activeEl instanceof HTMLElement) {
      activeEl.blur();
    }
  }, [active, dockDismissed, floatingDockVisible, magi2ModalOpen, uiVisible]);

  const floatingDockNode = (
    <>
      <div
        ref={dockScrimRef}
        className={styles.floatingPromptScrim}
        data-visible={floatingDockVisible ? 'true' : 'false'}
        aria-hidden="true"
      />

      <div
        ref={dockRef}
        className={styles.floatingPromptDock}
        data-explore-floating-prompt="true"
        data-visible={floatingDockVisible ? 'true' : 'false'}
        role="region"
        aria-label={t('Floating game prompt')}
        aria-hidden={!floatingDockVisible}
        inert={!floatingDockVisible}
        onFocusCapture={() => { dockFocusedRef.current = true; }}
        onBlurCapture={event => {
          const next = event.relatedTarget;
          if (!dockRef.current?.hasAttribute('inert') && !(next instanceof Node && dockRef.current?.contains(next))) {
            dockFocusedRef.current = false;
          }
        }}
      >
        <div className={styles.floatingPromptRow}>
          <div className={styles.floatingPromptWrap} ref={dockWrapRef}>
            {dockIdeasOpen && floatingDockVisible && (
              <div
                className={styles.floatingIdeasStrip}
                data-floating-ideas-popover="true"
                role="region"
                aria-label={t('Game starter ideas')}
              >
                <div className={styles.arcadeIdeasChips}>
                  {HERO_STARTER_IDEAS.map((idea, ideaIdx) => (
                    <Button
                      key={idea.id}
                      variant="plain"
                      type="button"
                      className={styles.arcadeIdeaChip}
                      data-floating-idea={idea.id}
                      onClick={() => handleSelectStarterIdea(idea.promptKey)}
                    >
                      {t(idea.labelKey)}
                    </Button>
                  ))}
                  <Button
                    variant="plain"
                    type="button"
                    className={`${styles.arcadeIdeaChip} ${styles.arcadeIdeaChipSurprise}`}
                    data-floating-idea="surprise"
                    onClick={handleSurpriseIdea}
                  >
                    <span aria-hidden="true">✦</span>
                    <span>{t('Random idea')}</span>
                  </Button>
                </div>
                {onOpenGameStudio && (
                  <Button
                    variant="plain"
                    type="button"
                    className={styles.arcadeIdeasStudioLink}
                    data-floating-ideas-studio="true"
                    onClick={handleBrowseStudio}
                  >
                    <span>{t('Game Studio')}</span>
                    <span aria-hidden="true">→</span>
                  </Button>
                )}
              </div>
            )}

            <form
              className={styles.floatingPromptForm}
              data-empty-nudge={dockEmptyNudge ? 'true' : undefined}
              data-ideas-open={dockIdeasOpen ? 'true' : undefined}
              onSubmit={handleDockPromptSubmit}
            >
              <Input
                ref={dockInputRef}
                className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus-within:ring-0"
                inputClassName={`${styles.arcadePromptInput} px-0`}
                type="text"
                tabIndex={floatingDockVisible ? 0 : -1}
                value={promptValue}
                onChange={handlePromptEdit}
                placeholder={copy.promptPlaceholder}
                aria-label={copy.promptPlaceholder}
              />
              <Button
                className={styles.floatingPromptGo}
                variant="plain"
                type="submit"
                tabIndex={floatingDockVisible ? 0 : -1}
              >
                {copy.promptSubmit}
              </Button>
            </form>
          </div>

          <Button
            variant="plain"
            type="button"
            className={styles.floatingPromptClose}
            data-floating-prompt-dismiss="true"
            tabIndex={floatingDockVisible ? 0 : -1}
            title={t('Dismiss floating game prompt')}
            aria-label={t('Dismiss floating game prompt')}
            onClick={handleDismissFloatingDock}
          >
            <RiCloseLine size={14} />
          </Button>
        </div>
      </div>
    </>
  );

  const activeButtonSpec = rightHandMotion.buttonIdx !== null
    ? ARCADE_DECK_BUTTONS[rightHandMotion.buttonIdx] ?? null
    : null;
  const rightHandTransform = !activeButtonSpec || rightHandMotion.phase === 'idle'
    ? 'translate3d(0, 0, 0) rotate(0deg)'
    : `translate3d(${activeButtonSpec.handTx.toFixed(2)}cqi, ${activeButtonSpec.handTy.toFixed(2)}cqi, 0) rotate(${activeButtonSpec.handRot.toFixed(2)}deg)`;

  return (
    <>
    <section
      ref={heroRef}
      className={styles.hero}
      data-bf-hero="true"
      data-arcade-hero="yearend-purple"
      data-hardware="arcade"
      data-script={script}
      data-intro-active={introActivated ? 'true' : 'false'}
      data-animating-intro={!instantMode ? 'true' : 'false'}
      data-playing={playing ? 'true' : 'false'}
      data-collapsed={collapsed ? 'true' : 'false'}
      data-instant={instantMode ? 'true' : undefined}
      data-ui={uiVisible ? 'visible' : 'hidden'}
      data-curtain={uiVisible ? 'open' : 'closed'}
      aria-label={copy.sectionLabel}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div className={styles.arcadeAmbient} aria-hidden="true" />

      {/* Atmospheric deep-space starfield & cosmic dust haze flanking the tapering arcade cabinet */}
      <div className={styles.cosmosBackdrop} aria-hidden="true">
        <svg
          className={styles.cosmosSvg}
          viewBox="0 0 1440 640"
          preserveAspectRatio="xMidYMid slice"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <defs>
            <radialGradient id="bfNebulaLeft" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--motion-yearend-arcade-extrude-1)" stopOpacity="0.14" />
              <stop offset="48%" stopColor="var(--motion-yearend-arcade-extrude-3)" stopOpacity="0.06" />
              <stop offset="100%" stopColor="var(--motion-yearend-arcade-ink-deep)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="bfNebulaRight" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--motion-yearend-arcade-orchid)" stopOpacity="0.16" />
              <stop offset="46%" stopColor="var(--motion-yearend-arcade-extrude-3)" stopOpacity="0.07" />
              <stop offset="100%" stopColor="var(--motion-yearend-arcade-ink-deep)" stopOpacity="0" />
            </radialGradient>
            <radialGradient id="bfStarGlow" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="var(--motion-yearend-arcade-white)" stopOpacity="0.52" />
              <stop offset="45%" stopColor="var(--motion-yearend-arcade-orchid)" stopOpacity="0.16" />
              <stop offset="100%" stopColor="var(--motion-yearend-arcade-orchid)" stopOpacity="0" />
            </radialGradient>
            <linearGradient id="bfMeteorFineL" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--motion-yearend-arcade-white)" stopOpacity="0" />
              <stop offset="72%" stopColor="var(--motion-yearend-arcade-orchid-bright)" stopOpacity="0.28" />
              <stop offset="100%" stopColor="var(--motion-yearend-arcade-white)" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="bfMeteorFineR" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="var(--motion-yearend-arcade-white)" stopOpacity="0" />
              <stop offset="70%" stopColor="var(--motion-yearend-arcade-orchid-bright)" stopOpacity="0.26" />
              <stop offset="100%" stopColor="var(--motion-yearend-arcade-white)" stopOpacity="0.68" />
            </linearGradient>
          </defs>

          {/* Subtle long-exposure cosmic nebula dust clouds in deep space */}
          <ellipse cx="110" cy="175" rx="230" ry="155" transform="rotate(-18 110 175)" fill="url(#bfNebulaLeft)" />
          <ellipse cx="1330" cy="185" rx="245" ry="165" transform="rotate(16 1330 185)" fill="url(#bfNebulaRight)" />

          {/* Optical diffraction halos on the 4 brightest distant stars */}
          <g className={styles.cosmosStarsTwinkle}>
            <circle cx="96" cy="58" r="5.5" fill="url(#bfStarGlow)" />
            <circle cx="184" cy="154" r="6.5" fill="url(#bfStarGlow)" />
            <circle cx="1246" cy="118" r="6.5" fill="url(#bfStarGlow)" />
            <circle cx="1318" cy="34" r="5.5" fill="url(#bfStarGlow)" />
          </g>

          {/* Multi-depth pinpoint starfield */}
          <g className={styles.cosmosStarsSlow}>
            {COSMOS_STARS.filter(star => star.layer === 0).map((star, i) => (
              <circle key={`s0-${i}`} cx={star.x} cy={star.y} r={star.r} fill={star.c} opacity={star.o} />
            ))}
          </g>
          <g className={styles.cosmosStarsTwinkle}>
            {COSMOS_STARS.filter(star => star.layer === 1).map((star, i) => (
              <circle key={`s1-${i}`} cx={star.x} cy={star.y} r={star.r} fill={star.c} opacity={star.o} />
            ))}
          </g>

          {/* Two hair-thin optical shooting star filaments */}
          <g className={styles.cosmosMeteors}>
            <line x1="66" y1="36" x2="152" y2="118" stroke="url(#bfMeteorFineL)" strokeWidth="0.9" strokeLinecap="round" />
            <circle cx="152" cy="118" r="1.2" fill="var(--motion-yearend-arcade-white)" opacity="0.72" />
            <line x1="1256" y1="42" x2="1338" y2="120" stroke="url(#bfMeteorFineR)" strokeWidth="0.85" strokeLinecap="round" />
            <circle cx="1338" cy="120" r="1.15" fill="var(--motion-yearend-arcade-headline)" opacity="0.68" />
          </g>
        </svg>
      </div>

      {/* Aspect-Locked Wide-Angle Modern Console Stage */}
      <div className={styles.arcadeStage}>
        <div className={styles.arcadeCamera}>
          <div ref={sceneRef} className={styles.arcadeScene}>
            <img
              className={styles.arcadePlate}
              src={arcadeCleanPlate}
              alt=""
              draggable={false}
              loading="eager"
              fetchPriority="high"
              decoding="async"
            />

            {/* Exact normalized silhouette clip for foreground hands & crimson joystick so CRT flashes stay physically behind them */}
            <svg className={styles.arcadeHandsClipDef} aria-hidden="true" width="0" height="0" focusable="false">
              <defs>
                <clipPath id="bfArcadeHandsClip" clipPathUnits="objectBoundingBox">
                  {/* Left hand + crimson joystick ball-top */}
                  <path d="M 0.16 0.60 C 0.195 0.585 0.228 0.576 0.262 0.574 C 0.278 0.573 0.290 0.578 0.300 0.594 C 0.311 0.612 0.319 0.634 0.324 0.656 C 0.326 0.668 0.323 0.677 0.318 0.682 C 0.325 0.698 0.331 0.718 0.331 0.731 C 0.330 0.740 0.323 0.743 0.314 0.741 C 0.318 0.754 0.320 0.768 0.318 0.785 L 0.16 0.785 Z" />
                  {/* Right hand + index/middle fingers */}
                  <path d="M 0.82 0.625 C 0.790 0.618 0.766 0.611 0.745 0.612 C 0.728 0.614 0.714 0.626 0.701 0.646 C 0.688 0.666 0.677 0.692 0.668 0.720 C 0.662 0.738 0.660 0.752 0.661 0.764 L 0.672 0.764 C 0.680 0.754 0.688 0.740 0.696 0.728 C 0.701 0.722 0.704 0.724 0.704 0.736 L 0.704 0.785 L 0.82 0.785 Z" />
                </clipPath>
              </defs>
            </svg>

            {/* Luminous Lavender-Orchid CRT Screen */}
            <div
              className={styles.crtPurpleScreen}
              data-arcade-hero-control="true"
              data-wiped={wiped ? 'true' : 'false'}
              role="button"
              tabIndex={0}
              title={copy.crtScreenTitle}
              aria-label={copy.crtScreenTitle}
              onClick={() => handleCrtActivate('pointer')}
              onKeyDown={handleCrtKeyDown}
              onMouseEnter={() => setCrtHovered(true)}
              onMouseLeave={() => setCrtHovered(false)}
            >
              {/* Layer 1: Pure cinema title card — LET'S PLAY A GAME */}
              <div className={styles.crtIntroScreen} aria-hidden={wiped}>
                <div className={`${styles.pixelWordStack} ${styles.crtIntroWordStack}`} lang="en">
                  <span className={`${styles.crtDisplayLine} ${styles.crtIntroLineLead}`}>LET&apos;S PLAY</span>
                  <span className={`${styles.crtDisplayLine} ${styles.crtDisplayLineSecondary} ${styles.crtIntroLineHero}`}>A GAME</span>
                </div>
              </div>

              {/* Layer 2: Active Year-End Channel + Live Millisecond Countdown */}
              {!easterEggActive && (
                <div className={styles.crtMainScreen}>
                  <span className={styles.crtTopMeta}>
                    <span className={styles.crtMetaLabel}>{t(activeChannel.subKey)}</span>
                    <span className={styles.crtMetaSep} aria-hidden="true" />
                    <ArcadeCountdown playing={playing} onExpire={onExpire} />
                  </span>
                  <div
                    key={activeChannel.id}
                    className={styles.pixelWordStack}
                    data-channel-swap={hasSwitchedChannel ? 'true' : undefined}
                    lang="en"
                  >
                    {renderDisplayLines(activeChannel.l1, activeChannel.l2)}
                  </div>
                  <a
                    className={styles.crtDashedStart}
                    data-arcade-hero-control="true"
                    href={pricingHref}
                    title={copy.primaryCta}
                    {...pricingLinkTargetProps()}
                    onClick={event => {
                      event.stopPropagation();
                      claimOffer(event);
                    }}
                    onAuxClick={event => {
                      event.stopPropagation();
                      if (event.button === 1) claimOffer(event);
                    }}
                    onKeyDown={event => event.stopPropagation()}
                    lang="en"
                  >
                    ▶ START
                  </a>
                </div>
              )}

              {/* Layer 3: Playable Neon Chomp Arcade Easter Egg inside the CRT glass */}
              {easterEggActive && (
                <Suspense fallback={null}>
                  <LazyArcadeNeonChompGame
                    directionSignal={directionSignal}
                    pricingHref={pricingHref}
                    pricingLinkProps={pricingLinkTargetProps()}
                    onClaimOffer={claimOffer}
                    onRemixGame={handleRemixEasterEgg}
                    onExit={exitEasterEgg}
                    onKeyFeedback={handleKeyFeedback}
                  />
                </Suspense>
              )}

              <div className={styles.crtIgnitionFlash} aria-hidden="true" />
              <div className={styles.crtBeam} aria-hidden="true" />
              <div
                className={wipeSweeping ? `${styles.crtWipeBeam} ${styles.crtWipeBeamSweeping}` : styles.crtWipeBeam}
                aria-hidden="true"
              />
            </div>

            {/* Volumetric backlit hardware lighting over the 6 physical arcade buttons (below foreground hands) */}
            <div className={styles.arcadeButtonsFxLayer} aria-hidden="true">
              {ARCADE_DECK_BUTTONS.map((btn, idx) => {
                const isPressed = rightHandMotion.phase === 'contact' && rightHandMotion.buttonIdx === idx;
                return (
                  <div
                    key={btn.id}
                    className={styles.arcadeButtonFxNode}
                    data-tone={btn.tone}
                    data-pressed={isPressed ? 'true' : 'false'}
                    data-hovered={hoveredButtonIdx === idx ? 'true' : 'false'}
                    style={{
                      left: `${btn.cx}%`,
                      top: `${btn.cy}%`,
                      width: `${btn.w}%`,
                      height: `${btn.h}%`,
                    }}
                  >
                    <span className={styles.arcadeButtonDeckSpill} />
                    <span className={styles.arcadeButtonSeamLeak} />
                    <span className={styles.arcadeButtonCapBacklight} />
                  </div>
                );
              })}
            </div>

            {/* Foreground hands & crimson joystick rendered ABOVE the CRT screen and button FX.
                Left hand + crimson joystick articulates on hover/play; right hand performs calm cyberpunk button presses. */}
            <img
              className={styles.arcadeLeftRigLayer}
              data-dragging={joystickState.dragging ? 'true' : undefined}
              src={arcadeLeftRig}
              alt=""
              aria-hidden="true"
              draggable={false}
              decoding="async"
              style={{
                transform: (() => {
                  if (!easterEggActive && joystickNudge) {
                    return 'translate3d(2px, 0px, 0) rotate(2.8deg)';
                  }
                  const nx = Math.max(-1, Math.min(1, joystickState.vx / 20));
                  const ny = Math.max(-1, Math.min(1, joystickState.vy / 20));
                  const rot = (nx * 10.5).toFixed(2);
                  const tx = (nx * 6).toFixed(1);
                  const ty = (ny * 8.5).toFixed(1);
                  const sx = (1 + ny * 0.024).toFixed(4);
                  const sy = (1 + ny * 0.056).toFixed(4);
                  return `translate3d(${tx}px, ${ty}px, 0) rotate(${rot}deg) scale(${sx}, ${sy})`;
                })(),
              }}
            />
            <div
              className={styles.arcadeRightHandWrap}
              data-idle-float={playing && !instantMode ? 'true' : 'false'}
              data-active-strike={rightHandMotion.phase !== 'idle' ? 'true' : 'false'}
              aria-hidden="true"
            >
              <img
                className={styles.arcadeRightHandLayer}
                data-phase={rightHandMotion.phase}
                data-pressing={rightHandMotion.phase === 'contact' ? 'true' : 'false'}
                data-strike-tone={activeButtonSpec?.tone}
                src={arcadeRightHand}
                alt=""
                aria-hidden="true"
                draggable={false}
                decoding="async"
                style={{ transform: rightHandTransform }}
              />
            </div>

            {/* Interactive transparent hotspots over the 6 right-side arcade buttons */}
            <div className={styles.arcadeButtonsHotspots}>
              {ARCADE_DECK_BUTTONS.map((btn, idx) => (
                <Button
                  key={btn.id}
                  variant="plain"
                  type="button"
                  tabIndex={-1}
                  className={styles.arcadeButtonHotspot}
                  data-arcade-hero-control="true"
                  data-arcade-deck-button={btn.id}
                  aria-label={copy.switchChannelAria}
                  style={{
                    left: `${btn.cx}%`,
                    top: `${btn.cy}%`,
                    width: `${btn.w + 1.4}%`,
                    height: `${btn.h + 2.2}%`,
                  }}
                  onPointerEnter={() => setHoveredButtonIdx(idx)}
                  onPointerLeave={() => setHoveredButtonIdx(prev => (prev === idx ? null : prev))}
                  onClick={event => {
                    event.stopPropagation();
                    handleArcadeButtonPress(idx);
                  }}
                />
              ))}
            </div>

            {/* Pure transparent joystick hotspot directly over the crimson joystick (joystick-only control) */}
            <Button
              variant="plain"
              type="button"
              className={styles.arcadeJoystickHotspot}
              data-arcade-easter-joystick="true"
              data-easter-playing={easterEggActive ? 'true' : 'false'}
              data-dragging={joystickState.dragging ? 'true' : 'false'}
              title={t('Nudge or drag joystick to play Neon Chomp')}
              aria-label={t('Nudge or drag joystick to play Neon Chomp')}
              onPointerEnter={handleJoystickPointerEnter}
              onPointerLeave={handleJoystickPointerLeave}
              onPointerDown={handleJoystickPointerDown}
              onClick={event => {
                if (event.detail === 0) launchEasterEgg();
              }}
            />

            {/* Whisper-quiet hover invite label right below the joystick base (hidden at rest & while playing) */}
            <span
              className={styles.arcadeJoystickInvite}
              data-visible={joystickHoverHint && !easterEggActive ? 'true' : 'false'}
              aria-hidden="true"
            >
              {t('Nudge joystick to play')}
            </span>
          </div>
        </div>
      </div>

      <div className={styles.arcadeVignette} aria-hidden="true" />

      {/* Simplified Airy Lower Control Deck */}
      <div className={styles.arcadeDeckOverlay} data-ideas-open={ideasOpen ? 'true' : undefined}>
        <h2
          key={activeChannel.id}
          className={styles.orchidHeadline}
          data-channel-swap={hasSwitchedChannel ? 'true' : undefined}
        >
          {renderFormattedHeadline(t(activeChannel.headlineKey))}
        </h2>

        <div className={styles.actionStrip}>
          <a
            className={styles.arcadeCta}
            data-arcade-hero-control="true"
            href={pricingHref}
            {...pricingLinkTargetProps()}
            onClick={claimOffer}
            onAuxClick={event => {
              if (event.button === 1) claimOffer(event);
            }}
          >
            <span>{copy.primaryCta}</span>
          </a>

          <div className={styles.arcadePromptWrap} ref={promptWrapRef}>
            {ideasOpen && (
              <div
                className={styles.arcadeIdeasStrip}
                data-hero-ideas-popover="true"
                role="region"
                aria-label={t('Game starter ideas')}
              >
                <div className={styles.arcadeIdeasChips}>
                  {HERO_STARTER_IDEAS.map((idea, ideaIdx) => (
                    <Button
                      key={idea.id}
                      variant="plain"
                      type="button"
                      className={styles.arcadeIdeaChip}
                      data-hero-idea={idea.id}
                      onClick={() => handleSelectStarterIdea(idea.promptKey)}
                    >
                      {t(idea.labelKey)}
                    </Button>
                  ))}
                  <Button
                    variant="plain"
                    type="button"
                    className={`${styles.arcadeIdeaChip} ${styles.arcadeIdeaChipSurprise}`}
                    data-hero-idea="surprise"
                    onClick={handleSurpriseIdea}
                  >
                    <span aria-hidden="true">✦</span>
                    <span>{t('Random idea')}</span>
                  </Button>
                </div>
                {onOpenGameStudio && (
                  <Button
                    variant="plain"
                    type="button"
                    className={styles.arcadeIdeasStudioLink}
                    data-hero-ideas-studio="true"
                    onClick={handleBrowseStudio}
                  >
                    <span>{t('Game Studio')}</span>
                    <span aria-hidden="true">→</span>
                  </Button>
                )}
              </div>
            )}

            <form
              className={styles.arcadePromptForm}
              data-empty-nudge={emptyNudge ? 'true' : undefined}
              data-ideas-open={ideasOpen ? 'true' : undefined}
              onSubmit={handlePromptSubmit}
            >
              <Input
                ref={promptInputRef}
                className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent shadow-none ring-0 focus-within:ring-0"
                inputClassName={`${styles.arcadePromptInput} px-0`}
                type="text"
                value={promptValue}
                onChange={handlePromptEdit}
                onFocus={() => setPromptFocused(true)}
                onBlur={() => setPromptFocused(false)}
                placeholder={copy.promptPlaceholder}
                aria-label={copy.promptPlaceholder}
              />
              <Button
                className={styles.arcadePromptGo}
                variant="plain"
                data-arcade-hero-control="true"
                type="submit"
              >
                {copy.promptSubmit}
              </Button>
            </form>
          </div>
        </div>
      </div>
    </section>

    {dockPortalHost ? createPortal(floatingDockNode, dockPortalHost) : floatingDockNode}
    </>
  );
}
