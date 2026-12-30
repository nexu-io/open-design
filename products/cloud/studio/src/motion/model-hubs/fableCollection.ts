import { FABLE_5_2_PATTERN, resolveFableAgentSelection, type FableAgentSelectionMatch } from './fableAgentSelection';
export { resolveFableAgentSelection, type FableAgentSelectionMatch } from './fableAgentSelection';
import type { GameCard, GameGenre } from '../../../../shared/game-contract';
import type { LocalAgent } from '../../../../shared/local-agents';
import type { AccountSummary, ProviderConnection } from '../../../../shared/provider-directory';
import { hostedGamePreviewUrl } from '../hostedGamePreviews';
import { readAccountPlan } from '../entitlementAttribution';
import { communityGames, coverUrl } from '../game/gameCatalogRuntime';

/** Canonical route slug and attribution id for the Fable 5.2 curated showcase hub. */
export const FABLE_5_2_HUB_ID = 'fable-5-2' as const;

/**
 * Curated embeddable community creations made with Claude Fable 5.2.
 * All entries come from the verified CC0 `awesome-fable-5.2` catalog and existing
 * OpenGame Fable 5.2 showcase works with explicit `@author` and `postUrl` credits.
 */
export const FABLE_5_2_GAME_IDS = [
  'community-omw-castle-valley',
  'community-mist-locked-mountain-gate',
  'community-crosstown',
  'community-lanternfall',
  'community-sr-71-teardown',
  'community-brushwild',
  'community-thunder-valley',
  'community-cayley-flight',
  'community-indiranagar',
  'community-cozy-lisbon',
  'community-windblown',
  'community-lanterntown',
  'community-voidlight-depths',
  'community-er-6-terrain-explorer',
  'community-cinderwatch',
  'community-red-clay-chase',
  'community-little-city',
  'community-ship-42-catch',
  'community-fire-in-ice',
  'community-cloud-stunt-3d',
  'community-dread-and-district',
  'community-fall-line',
  'community-lumenwake',
  'community-hidden-layers',
  'community-market-order',
  'community-code-planet',
  'community-sky-islands',
  'community-tachyon-sprint',
  'community-firefly-jar',
  'community-feed-the-backrooms',
  'community-xiyou-x',
  'community-hitofude',
] as const;

export const FABLE_HERO_GAME_IDS = [
  'community-omw-castle-valley',
  'community-mist-locked-mountain-gate',
  'community-lanternfall',
] as const;

export interface FableSpotlightItem {
  game: GameCard;
  cover: string;
  previewUrl?: string;
}

export type FableCategoryId = 'all' | 'story' | 'casual' | 'racing' | 'shooter' | 'horror';

export const FABLE_CATEGORY_LABELS: Readonly<Record<FableCategoryId, string>> = {
  all: 'All',
  story: '3D Worlds & Story',
  casual: 'Sims & Casual',
  racing: 'Racing & Flight',
  shooter: 'Action & Shooter',
  horror: 'Horror',
};

/** Resolve curated Fable 5.2 playable games in showcase display order. */
export function getFableCollectionGames({ requireModelLabel = false } = {}): GameCard[] {
  const byId = new Map(communityGames.map(game => [game.id, game]));
  return FABLE_5_2_GAME_IDS
    .map(id => byId.get(id))
    .filter((game): game is GameCard => Boolean(
      game?.external?.embeddable && (!requireModelLabel || FABLE_5_2_PATTERN.test(game.external.model ?? '')),
    ));
}

/** Resolve cover images and optional hosted MP4 previews for the stacked collection preview deck. */
export function getFableSpotlightCovers(games: readonly GameCard[] = getFableCollectionGames()): FableSpotlightItem[] {
  const byId = new Map(games.map(game => [game.id, game]));
  const picked = FABLE_HERO_GAME_IDS
    .map(id => byId.get(id))
    .filter((game): game is GameCard => Boolean(game && coverUrl(game)));
  const fallback = games.filter(game => coverUrl(game));
  const ordered = picked.length === 3 ? picked : fallback.slice(0, 3);
  return ordered.map(game => ({
    game,
    cover: coverUrl(game)!,
    previewUrl: hostedGamePreviewUrl(game.id),
  }));
}

export function fableCategoryForGenre(genre: GameGenre): Exclude<FableCategoryId, 'all'> {
  switch (genre) {
    case 'shooter':
    case 'platformer':
      return 'shooter';
    case 'racing':
      return 'racing';
    case 'horror':
      return 'horror';
    case 'story':
      return 'story';
    case 'casual':
    default:
      return 'casual';
  }
}

export function fableDisplayModel(game: GameCard): string {
  const raw = game.external?.model?.trim();
  if (!raw || raw === 'Unknown') return 'Claude Fable 5.2';
  return raw;
}

const FABLE_BYOK_PROVIDER_IDS = ['anthropic', 'claude-code', 'openrouter'] as const;
export type FableAccessKind =
  | 'loading'
  | 'cloud-ready'
  | 'plan-upgrade-with-local'
  | 'plan-upgrade-required'
  | 'reauth-required'
  | 'authorizing'
  | 'local-ready'
  | 'byok-ready'
  | 'local-agent-upgradeable'
  | 'setup-required';

export interface FableAccessState {
  kind: FableAccessKind;
  canBuildDirectly: boolean;
  requiresSignIn: boolean;
  requiresUpgradeGate: boolean;
  localSelection: FableAgentSelectionMatch | null;
}

function hasConfiguredByokProvider(providers: readonly ProviderConnection[] | null | undefined): boolean {
  if (!providers?.length) return false;
  return FABLE_BYOK_PROVIDER_IDS.some(id => providers.some(p => p.id === id && p.available));
}

/**
 * Derive dynamic Fable 5.2 readiness and next-step guidance from the user's real
 * OpenDesign account/plan, configured providers (BYOK), and installed local agents.
 */
export function resolveFableAccessState({
  account,
  accountError = false,
  agents,
  providers,
}: {
  account: AccountSummary | null | undefined;
  accountError?: boolean;
  agents: readonly LocalAgent[] | null | undefined;
  providers?: readonly ProviderConnection[] | null;
}): FableAccessState {
  const localSelection = resolveFableAgentSelection(agents ?? []);
  const hasByokProvider = hasConfiguredByokProvider(providers);
  const hasDirectFable = Boolean(localSelection?.exactFable || hasByokProvider);

  if (!account && !accountError) {
    return {
      kind: 'loading',
      canBuildDirectly: true,
      requiresSignIn: false,
      requiresUpgradeGate: false,
      localSelection,
    };
  }

  if (account?.state === 'signed-in') {
    const plan = readAccountPlan(account);
    const needsUpgrade = plan === 'free' || plan === 'go';
    if (!needsUpgrade) {
      return {
        kind: 'cloud-ready',
        canBuildDirectly: true,
        requiresSignIn: false,
        requiresUpgradeGate: false,
        localSelection,
      };
    }
    if (hasDirectFable) {
      return {
        kind: 'plan-upgrade-with-local',
        canBuildDirectly: true,
        requiresSignIn: false,
        requiresUpgradeGate: false,
        localSelection,
      };
    }
    return {
      kind: 'plan-upgrade-required',
      canBuildDirectly: false,
      requiresSignIn: false,
      requiresUpgradeGate: true,
      localSelection,
    };
  }

  if (account?.state === 'reauth-required') {
    return {
      kind: 'reauth-required',
      canBuildDirectly: hasDirectFable,
      requiresSignIn: !hasDirectFable,
      requiresUpgradeGate: false,
      localSelection,
    };
  }

  if (account?.state === 'authorizing') {
    return {
      kind: 'authorizing',
      canBuildDirectly: hasDirectFable,
      requiresSignIn: !hasDirectFable,
      requiresUpgradeGate: false,
      localSelection,
    };
  }

  if (localSelection?.exactFable) {
    return {
      kind: 'local-ready',
      canBuildDirectly: true,
      requiresSignIn: false,
      requiresUpgradeGate: false,
      localSelection,
    };
  }

  if (hasByokProvider) {
    return {
      kind: 'byok-ready',
      canBuildDirectly: true,
      requiresSignIn: false,
      requiresUpgradeGate: false,
      localSelection,
    };
  }

  if (localSelection) {
    return {
      kind: 'local-agent-upgradeable',
      canBuildDirectly: true,
      requiresSignIn: false,
      requiresUpgradeGate: false,
      localSelection,
    };
  }

  return {
    kind: 'setup-required',
    canBuildDirectly: false,
    requiresSignIn: true,
    requiresUpgradeGate: false,
    localSelection,
  };
}
