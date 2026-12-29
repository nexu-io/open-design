/**
 * Shared canonical legacy-redirect rules consumed by:
 * 1. Cloud server HTTP redirects (`src/entrypoints/api.ts`)
 * 2. Merged-site pre-Hono middleware (`src/entrypoints/merged-site-middleware.ts`)
 * 3. Studio client SPA router redirects (`studio/src/router/LegacyQueryRedirect.tsx`)
 * 4. Auth recovery canonical return-path equivalence (`studio/src/motion/authRecoveryStore.ts`)
 *
 * Keeping all rules pure and centralized prevents server, client, and auth-return drift.
 */
import type { CapabilityDefinition } from './capability-registry.ts';
import { normalizeDesignScenario } from './design-project.ts';
import { gameBookmarkRedirect } from './spa-routes.ts';
import { creativeStudios, findLandingScene, findMediaStudio, findTechniqueStudio } from './studio-catalog.ts';

export type LegacyRedirectTier = 'permanent' | 'temporary';

export interface LegacyRedirectFlags {
  /** True on Cloud deployments (default `true` on server). When `false` (local desktop/dev), `/design*` redirects on `designStudioEnabled` alone while `/agent?mode=design` stays in local Super Agent. */
  readonly cloudDiskless?: boolean;
  /** True when Design Studio (`/studios/design`) is enabled. */
  readonly designStudioEnabled?: boolean;
  /** True when OpenDesign Cloud powers Design Studio (required on cloud to canonicalize `/design*` & `/agent?mode=design`). */
  readonly opendesignCloudEnabled?: boolean;
  /** True when Game Studio (`/studios/game`) is enabled. */
  readonly gameStudioEnabled?: boolean;
  /** True when OpenTV Cloud (`/studios/tv`) is enabled. */
  readonly opentvCloudEnabled?: boolean;
  /** True when Motion Lane owns `/motion` (exempts `/motion` and `/agent?mode=motion`). */
  readonly motionLane?: boolean;
  /** True when standalone Game Shell (`APP_GAME_SHELL_ENABLED` / `data-game-shell="1"`) is active (exempts `/agent?mode=game`). */
  readonly gameShellEnabled?: boolean;
  /** Optional runtime capability catalog for live GUI video/image scenes. */
  readonly capabilities?: readonly CapabilityDefinition[];
}

export interface LegacyRedirectMatch {
  /** Internal canonical pathname + search + hash (never merged-site prefixed). */
  readonly target: string;
  /** `'permanent'` => Tier A (301 or 302 during rollout); `'temporary'` => Tier B (always 302 + `Cache-Control: no-store`). */
  readonly tier: LegacyRedirectTier;
  /** Stable identifier for logging and unit tests. */
  readonly rule: string;
}

/**
 * Deprecated studio segments that must bypass the pre-Hono merged-site
 * `/studios/* -> mergedStudioPath` 302 rewrite so `/studio/studios/<id>` resolves
 * to its canonical destination in a single redirect hop.
 */
const DEPRECATED_MERGED_STUDIOS: ReadonlySet<string> = new Set([
  '3d',
  'shorts',
  'explainer',
  'marketing',
  'cinema',
  'sound',
]);

export function isDeprecatedMergedStudioSegment(segment: string): boolean {
  return DEPRECATED_MERGED_STUDIOS.has(segment);
}

/** Valid `/audio/:tab` tabs (1:1 parity with `SOUND_TABS` in `studio/src/motion/soundTabMeta.ts`). */
export const CANONICAL_SOUND_TAB_IDS = [
  'music',
  'sfx',
  'speech',
  'voice-clone',
  'voice-changer',
  'dubbing',
  'stems',
] as const;

const SOUND_TAB_SET: ReadonlySet<string> = new Set<string>(CANONICAL_SOUND_TAB_IDS);

const DESIGN_IMAGE_SCENES: ReadonlySet<string> = new Set<string>(
  findMediaStudio('design')?.scenes ?? ['text-to-image', 'image-edit', 'remove-background', 'image-blend', 'relight'],
);

const ADS_TECHNIQUES: ReadonlySet<string> = new Set<string>(
  findTechniqueStudio('ads')?.techniques ?? [],
);

const KNOWN_STUDIO_TECHNIQUES: ReadonlySet<string> = new Set<string>(
  creativeStudios.flatMap(studio => (studio.surface === 'techniques' ? studio.techniques : [])),
);

const STUDIO_SCENES_BY_ID: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  creativeStudios
    .filter(studio => studio.scenes.length > 0)
    .map(studio => [
      studio.id,
      studio.id === 'sound'
        ? new Set<string>([...studio.scenes, ...CANONICAL_SOUND_TAB_IDS])
        : new Set<string>(studio.scenes),
    ]),
);

const DEPRECATED_REDIRECT_STUDIO_TARGETS: Readonly<Record<string, { target: string; rule: string }>> = {
  '3d': { target: '/explore/3d-motion', rule: 'studio-3d' },
  shorts: { target: '/studios/motion', rule: 'studio-shorts' },
  explainer: { target: '/studios/motion', rule: 'studio-explainer' },
};

function normalizePath(pathname: string): string {
  if (!pathname || pathname === '/') return '/';
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

function isSafePathSegment(value: string): boolean {
  if (!value || value === '.' || value === '..') return false;
  if (/[\\/?#]/.test(value)) return false;
  for (const ch of value) {
    if (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127) return false;
  }
  return true;
}

/**
 * Rebuild a query string while deleting or replacing only the named keys and preserving
 * original parameter ordering, encoding, and duplicate attribution keys for all other fields.
 */
function rebuildSearch(
  rawSearch: string,
  options: {
    readonly deleteKeys?: ReadonlySet<string>;
    readonly setParams?: ReadonlyArray<readonly [string, string]>;
  } = {},
): string {
  const { deleteKeys, setParams } = options;
  const fields = rawSearch.replace(/^\?/, '').split('&').filter(field => {
    if (!field) return false;
    if (!deleteKeys && !setParams?.length) return true;
    const key = new URLSearchParams(field).keys().next().value;
    if (key === undefined) return true;
    if (deleteKeys?.has(key)) return false;
    if (setParams?.some(([name]) => name === key)) return false;
    return true;
  });
  if (setParams) {
    for (const [key, value] of setParams) {
      fields.push(new URLSearchParams([[key, value]]).toString());
    }
  }
  return fields.length > 0 ? `?${fields.join('&')}` : '';
}

function resolveVideoLandingScene(
  scene: string,
  capabilities?: readonly CapabilityDefinition[],
): string {
  const matched = findLandingScene(scene, capabilities);
  return matched && matched.modality === 'video' ? matched.id : 'text-to-video';
}

function canRedirectDesignPath(flags: LegacyRedirectFlags): boolean {
  return Boolean(flags.designStudioEnabled && (flags.cloudDiskless === false || flags.opendesignCloudEnabled));
}

function canRedirectAgentDesignMode(flags: LegacyRedirectFlags): boolean {
  return Boolean(flags.designStudioEnabled && flags.opendesignCloudEnabled);
}

/**
 * True ONLY when a `/studios/...` path (relative to the merged-site page prefix) is guaranteed
 * to match an unconditional Tier A legacy redirect and should skip the pre-Hono
 * `/studios/* -> mergedStudioPath` 302 rewrite so Hono resolves it in a single hop.
 */
export function isDeprecatedMergedStudioPath(relativePathname: string): boolean {
  const normalized = normalizePath(relativePathname);
  if (normalized.includes('//') || !normalized.startsWith('/studios/')) return false;
  const parts = normalized.slice(1).split('/').map(decodeSegment);
  if (parts.length < 2 || parts.length > 3) return false;
  const studioId = parts[1];
  if (parts.length === 2) {
    return DEPRECATED_MERGED_STUDIOS.has(studioId);
  }
  const third = parts[2];
  if (studioId === 'cinema' || studioId === 'sound') return true;
  if (studioId === 'design' && third === 'projects') return true;
  return Boolean(STUDIO_SCENES_BY_ID.get(studioId)?.has(third));
}

/**
 * True when a `/studios/design/<htmlScenario>` path targets a Tier B HTML design scenario
 * (such as `prototype`, `deck`, or `slides`) so prefixed merged-site requests
 * `/studio/studios/design/<htmlScenario>` can redirect in a single hop when design flags
 * are enabled without letting unprefixed requests bypass the `/studio` prefix boundary.
 */
export function isStudioDesignHtmlScenarioPath(relativePathname: string): boolean {
  const normalized = normalizePath(relativePathname);
  if (normalized.includes('//') || !normalized.startsWith('/studios/design/')) return false;
  const parts = normalized.slice(1).split('/').map(decodeSegment);
  return parts.length === 3 && Boolean(normalizeDesignScenario(parts[2]));
}

/**
 * Resolve a legacy or deprecated internal route to its canonical internal destination.
 * Returns `null` when the route is already canonical, unknown (404), or guarded by an active
 * Tier B exemption or disabled feature flag.
 */
export function resolveLegacyRedirect(
  pathname: string,
  search = '',
  hash = '',
  flags: LegacyRedirectFlags = {},
): LegacyRedirectMatch | null {
  const normalized = normalizePath(pathname);
  if (normalized === '/' || normalized.includes('//')) return null;

  const parts = normalized.slice(1).split('/').map(decodeSegment);
  const [head, second, third] = parts;
  const query = new URLSearchParams(search);

  // ---------------------------------------------------------------------------
  // Tier A — Unconditional Permanent Deprecations (301 or 302 during rollout)
  // ---------------------------------------------------------------------------

  // `/studios/marketing` -> `/studios/ads` (or `/skills/<skill>` if `?skill=<valid>` is not in `ads.techniques`)
  if (parts.length === 2 && head === 'studios' && second === 'marketing') {
    const rawSkill = query.get('skill')?.trim();
    if (rawSkill && KNOWN_STUDIO_TECHNIQUES.has(rawSkill) && !ADS_TECHNIQUES.has(rawSkill)) {
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['skill']) });
      return {
        target: `/skills/${encodeURIComponent(rawSkill)}${nextSearch}${hash}`,
        tier: 'permanent',
        rule: 'studio-marketing-skill',
      };
    }
    return {
      target: `/studios/ads${search}${hash}`,
      tier: 'permanent',
      rule: 'studio-marketing',
    };
  }

  // `/studios/3d` -> `/explore/3d-motion`, `/studios/shorts` & `/studios/explainer` -> `/studios/motion`
  // When a valid technique `?skill=<valid>` is present, preserve intent by routing to `/skills/<skill>`.
  if (parts.length === 2 && head === 'studios' && Object.hasOwn(DEPRECATED_REDIRECT_STUDIO_TARGETS, second)) {
    const rawSkill = query.get('skill')?.trim();
    if (rawSkill && KNOWN_STUDIO_TECHNIQUES.has(rawSkill)) {
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['skill']) });
      return {
        target: `/skills/${encodeURIComponent(rawSkill)}${nextSearch}${hash}`,
        tier: 'permanent',
        rule: `${DEPRECATED_REDIRECT_STUDIO_TARGETS[second].rule}-skill`,
      };
    }
    const entry = DEPRECATED_REDIRECT_STUDIO_TARGETS[second];
    return {
      target: `${entry.target}${search}${hash}`,
      tier: 'permanent',
      rule: entry.rule,
    };
  }

  // `/cinema`, `/studios/cinema`, `/cinema/:scene`, `/studios/cinema/:scene` -> `/create/:resolvedScene`
  if (head === 'cinema' && parts.length <= 2) {
    const scene = parts.length === 2 ? resolveVideoLandingScene(second, flags.capabilities) : 'text-to-video';
    return {
      target: `/create/${encodeURIComponent(scene)}${search}${hash}`,
      tier: 'permanent',
      rule: parts.length === 2 ? 'cinema-scene' : 'cinema-root',
    };
  }
  if (head === 'studios' && second === 'cinema' && parts.length <= 3) {
    const scene = parts.length === 3 ? resolveVideoLandingScene(third, flags.capabilities) : 'text-to-video';
    return {
      target: `/create/${encodeURIComponent(scene)}${search}${hash}`,
      tier: 'permanent',
      rule: parts.length === 3 ? 'studio-cinema-scene' : 'studio-cinema-root',
    };
  }

  // `/scenarios` (exact directory ONLY — KEEP `/scenarios/:slug` intact!) -> `/studios/ads`
  if (parts.length === 1 && head === 'scenarios') {
    return {
      target: `/studios/ads${search}${hash}`,
      tier: 'permanent',
      rule: 'scenarios-hub',
    };
  }

  // `/sound`, `/studios/sound`, `/sound/:tab`, `/studios/sound/:tab` -> `/audio` or `/audio/:tab`
  if (head === 'sound' && parts.length <= 2) {
    const hasValidTab = parts.length === 2 && SOUND_TAB_SET.has(second);
    const nextSearch = hasValidTab ? rebuildSearch(search, { deleteKeys: new Set(['home']) }) : search;
    const targetPath = hasValidTab ? `/audio/${encodeURIComponent(second)}` : '/audio';
    return {
      target: `${targetPath}${nextSearch}${hash}`,
      tier: 'permanent',
      rule: parts.length === 2 ? 'sound-tab' : 'sound-root',
    };
  }
  if (head === 'studios' && second === 'sound' && parts.length <= 3) {
    const hasValidTab = parts.length === 3 && SOUND_TAB_SET.has(third);
    const nextSearch = hasValidTab ? rebuildSearch(search, { deleteKeys: new Set(['home']) }) : search;
    const targetPath = hasValidTab ? `/audio/${encodeURIComponent(third)}` : '/audio';
    return {
      target: `${targetPath}${nextSearch}${hash}`,
      tier: 'permanent',
      rule: parts.length === 3 ? 'studio-sound-tab' : 'studio-sound-root',
    };
  }

  // `/models/hub/:id` -> `/model-hub/:id`
  if (parts.length === 3 && head === 'models' && second === 'hub' && isSafePathSegment(third)) {
    return {
      target: `/model-hub/${encodeURIComponent(third)}${search}${hash}`,
      tier: 'permanent',
      rule: 'models-hub',
    };
  }

  // `/design/projects` and `/studios/design/projects` (EXACT, NO `:projectId`!) -> `/assets`
  // CRITICAL: if `?designProject=<id>` is present, redirect to `/design/projects/<id>`, NOT `/assets`.
  if (
    (parts.length === 2 && head === 'design' && second === 'projects')
    || (parts.length === 3 && head === 'studios' && second === 'design' && third === 'projects')
  ) {
    const queryProjectId = query.get('designProject')?.trim();
    if (queryProjectId && isSafePathSegment(queryProjectId)) {
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['designProject']) });
      return {
        target: `/design/projects/${encodeURIComponent(queryProjectId)}${nextSearch}${hash}`,
        tier: 'permanent',
        rule: 'design-projects-query-id',
      };
    }
    return {
      target: `/assets${search}${hash}`,
      tier: 'permanent',
      rule: 'design-projects-index',
    };
  }

  // `/design/<imageScene>` and `/studios/design/<imageScene>` -> `/create/<imageScene>`
  if (parts.length === 2 && head === 'design' && DESIGN_IMAGE_SCENES.has(second)) {
    return {
      target: `/create/${encodeURIComponent(second)}${search}${hash}`,
      tier: 'permanent',
      rule: 'design-image-scene',
    };
  }

  // Strict 3-segment closed-allowlist `/studios/:studioId/:scene` -> `/create/:scene`
  // Never collides with `/studios/tv/projects/...`, `/studios/game/play/...`, `/studios/game/editor/...`,
  // `/studios/game/app`, `/studios/game/explore`, `/studios/design/projects/:id`, `/studios/design`, `/studios/motion`.
  if (parts.length === 3 && head === 'studios') {
    const allowedScenes = STUDIO_SCENES_BY_ID.get(second);
    if (allowedScenes?.has(third)) {
      return {
        target: `/create/${encodeURIComponent(third)}${search}${hash}`,
        tier: 'permanent',
        rule: 'studio-scene',
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Tier B — Flag / Rollout / Auth / Param-Guarded Redirects (ALWAYS 302 no-store)
  // ---------------------------------------------------------------------------

  // `/short-drama` -> `/studios/tv` when OpenTV Cloud is enabled (flag-guarded, ALWAYS 302 no-store)
  if (parts.length === 1 && head === 'short-drama') {
    if (!flags.opentvCloudEnabled) return null;
    return {
      target: `/studios/tv${search}${hash}`,
      tier: 'temporary',
      rule: 'short-drama',
    };
  }

  // `/design`, `/design/prototype`, `/design/:htmlScenario` -> `/studios/design` (or `/studios/design?scene=:normalized`)
  // EXEMPT: `/design/projects/:projectId` (parts.length === 3), `/design/projects` (Tier A above), `/design/<imageScene>` (Tier A above).
  if (head === 'design' && parts.length <= 2) {
    if (parts.length === 1) {
      const queryProjectId = query.get('designProject')?.trim();
      if (queryProjectId && isSafePathSegment(queryProjectId)) {
        const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['designProject']) });
        return {
          target: `/design/projects/${encodeURIComponent(queryProjectId)}${nextSearch}${hash}`,
          tier: 'permanent',
          rule: 'design-root-query-project',
        };
      }
      if (!canRedirectDesignPath(flags)) return null;
      const rawScene = query.get('scene')?.trim();
      if (rawScene) {
        const normalizedScene = normalizeDesignScenario(rawScene);
        if (normalizedScene === 'prototype') {
          const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['scene']) });
          return {
            target: `/studios/design${nextSearch}${hash}`,
            tier: 'temporary',
            rule: 'design-root',
          };
        }
        if (normalizedScene && normalizedScene !== rawScene) {
          const nextSearch = rebuildSearch(search, { setParams: [['scene', normalizedScene]] });
          return {
            target: `/studios/design${nextSearch}${hash}`,
            tier: 'temporary',
            rule: 'design-root-scene',
          };
        }
      }
      return {
        target: `/studios/design${search}${hash}`,
        tier: 'temporary',
        rule: 'design-root',
      };
    }
    // parts.length === 2: HTML design scenario via normalizeDesignScenario
    const normalizedScene = normalizeDesignScenario(second);
    if (!normalizedScene || !canRedirectDesignPath(flags)) return null;
    if (normalizedScene === 'prototype') {
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['scene']) });
      return {
        target: `/studios/design${nextSearch}${hash}`,
        tier: 'temporary',
        rule: 'design-prototype',
      };
    }
    const nextSearch = rebuildSearch(search, { setParams: [['scene', normalizedScene]] });
    return {
      target: `/studios/design${nextSearch}${hash}`,
      tier: 'temporary',
      rule: 'design-scene',
    };
  }

  // `/studios/design/:htmlScenario` -> `/studios/design` (or `/studios/design?scene=:normalized`)
  // EXEMPT: `/studios/design/projects/:projectId` (parts.length === 4), `/studios/design/projects` (Tier A),
  // `/studios/design/<imageScene>` (Tier A), and disabled design flags.
  if (parts.length === 3 && head === 'studios' && second === 'design') {
    const normalizedScene = normalizeDesignScenario(third);
    if (!normalizedScene || !canRedirectDesignPath(flags)) return null;
    if (normalizedScene === 'prototype') {
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['scene']) });
      return {
        target: `/studios/design${nextSearch}${hash}`,
        tier: 'temporary',
        rule: 'studio-design-prototype',
      };
    }
    const nextSearch = rebuildSearch(search, { setParams: [['scene', normalizedScene]] });
    return {
      target: `/studios/design${nextSearch}${hash}`,
      tier: 'temporary',
      rule: 'studio-design-scene',
    };
  }

  // `/motion` -> `/studios/motion` (EXEMPT when motionLane is enabled)
  if (parts.length === 1 && head === 'motion') {
    if (flags.motionLane) return null;
    return {
      target: `/studios/motion${search}${hash}`,
      tier: 'temporary',
      rule: 'motion-root',
    };
  }

  // `/agent?mode=design|motion|game|tv` -> `/studios/design|motion|game|tv`
  // EXEMPT ALL 5:
  // (1) `?chat=` non-empty OR `/agent/:chatId` (parts.length !== 1)
  // (2) `?prompt=` non-empty
  // (3) target studio feature flag disabled
  // (4) `APP_GAME_SHELL_ENABLED` / `gameShellEnabled()` for `mode=game`
  // (5) other `mode=` values (and `mode=design&scene=image` or unrecognized scene)
  if (parts.length === 1 && head === 'agent') {
    if (query.getAll('chat').some(value => value.trim()) || query.getAll('prompt').some(value => value.trim())) return null;
    const mode = query.get('mode')?.trim();
    if (!mode) return null;

    if (mode === 'game') {
      if (!flags.gameStudioEnabled || flags.gameShellEnabled) return null;
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['mode']) });
      return {
        target: `/studios/game${nextSearch}${hash}`,
        tier: 'temporary',
        rule: 'agent-mode-game',
      };
    }

    if (mode === 'motion') {
      if (flags.motionLane) return null;
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['mode']) });
      return {
        target: `/studios/motion${nextSearch}${hash}`,
        tier: 'temporary',
        rule: 'agent-mode-motion',
      };
    }

    if (mode === 'tv') {
      if (!flags.opentvCloudEnabled) return null;
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['mode']) });
      return {
        target: `/studios/tv${nextSearch}${hash}`,
        tier: 'temporary',
        rule: 'agent-mode-tv',
      };
    }

    if (mode === 'design') {
      if (!canRedirectAgentDesignMode(flags)) return null;
      const rawScene = query.get('scene')?.trim();
      if (rawScene) {
        const normalizedScene = normalizeDesignScenario(rawScene);
        // Protect non-HTML design modules such as `scene=image` from redirecting into `/studios/design`.
        if (!normalizedScene) return null;
        if (normalizedScene === 'prototype') {
          const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['mode', 'scene']) });
          return {
            target: `/studios/design${nextSearch}${hash}`,
            tier: 'temporary',
            rule: 'agent-mode-design',
          };
        }
        const nextSearch = rebuildSearch(search, {
          deleteKeys: new Set(['mode']),
          setParams: [['scene', normalizedScene]],
        });
        return {
          target: `/studios/design${nextSearch}${hash}`,
          tier: 'temporary',
          rule: 'agent-mode-design',
        };
      }
      const nextSearch = rebuildSearch(search, { deleteKeys: new Set(['mode']) });
      return {
        target: `/studios/design${nextSearch}${hash}`,
        tier: 'temporary',
        rule: 'agent-mode-design',
      };
    }
  }

  return null;
}

export interface AuthReturnCanonicalOptions {
  /** Only equate `/short-drama` with `/studios/tv` when OpenTV Cloud is enabled. */
  readonly opentvCloudEnabled?: boolean;
  readonly capabilities?: readonly CapabilityDefinition[];
}

function serializeSortedSearch(params: URLSearchParams): string {
  const entries = [...params.entries()].sort((a, b) =>
    a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0]),
  );
  if (entries.length === 0) return '';
  return `?${new URLSearchParams(entries).toString()}`;
}

/**
 * Normalize an auth-return URL into a deterministic canonical `{ pathname, search, hash }`
 * tuple so legacy/canonical route redirects across OAuth login do not drop pending drafts or
 * trigger false `redirect_drift` telemetry.
 *
 * Resource identifiers (`/design/projects/:id`, `/agent/:chatId`, `?game=`, `?template=`,
 * `?scene=`, `?skill=`, `?model=`, `?view=`, `?tab=`, `?run=`, etc.) are always preserved.
 */
export function canonicalizeAuthReturnUrl(
  url: URL,
  options: AuthReturnCanonicalOptions = {},
): { readonly pathname: string; readonly search: string; readonly hash: string } {
  const cleaned = new URL(url.href);
  cleaned.searchParams.delete('auth_cancelled');
  let pathname = normalizePath(cleaned.pathname);
  let search = cleaned.search;
  const hash = cleaned.hash;

  // Enable Tier A + Tier B canonical alias matching while respecting all safety exemptions
  // (`?chat=`, `?prompt=`, `scene=image`, `/design/projects/:id`, `/scenarios/:id`, and `opentvCloud` for `/short-drama` & `/agent?mode=tv`).
  const canonicalFlags: LegacyRedirectFlags = {
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    gameStudioEnabled: true,
    opentvCloudEnabled: Boolean(options.opentvCloudEnabled),
    motionLane: false,
    gameShellEnabled: false,
    capabilities: options.capabilities,
  };

  for (let step = 0; step < 3; step += 1) {
    let nextHref: string | null = null;

    if (pathname === '/super-agent' || pathname.startsWith('/super-agent/')) {
      nextHref = `/agent${pathname.slice('/super-agent'.length)}${search}`;
    } else if (options.opentvCloudEnabled && pathname === '/short-drama') {
      nextHref = `/studios/tv${search}`;
    } else if (pathname.startsWith('/studios/design/projects/')) {
      const rest = pathname.slice('/studios/design/projects/'.length);
      if (rest && !rest.includes('/')) {
        nextHref = `/design/projects/${rest}${search}`;
      }
    } else if (pathname.startsWith('/studios/design/')) {
      const seg = decodeSegment(pathname.slice('/studios/design/'.length));
      if (seg && !seg.includes('/')) {
        const normalizedScene = normalizeDesignScenario(seg);
        if (normalizedScene === 'prototype') {
          nextHref = `/studios/design${rebuildSearch(search, { deleteKeys: new Set(['scene']) })}`;
        } else if (normalizedScene) {
          nextHref = `/studios/design${rebuildSearch(search, { setParams: [['scene', normalizedScene]] })}`;
        }
      }
    } else if (pathname === '/studios/design') {
      const params = new URLSearchParams(search);
      const rawScene = params.get('scene')?.trim();
      if (rawScene) {
        const normalizedScene = normalizeDesignScenario(rawScene);
        if (normalizedScene === 'prototype') {
          nextHref = `/studios/design${rebuildSearch(search, { deleteKeys: new Set(['scene']) })}`;
        } else if (normalizedScene && normalizedScene !== rawScene) {
          nextHref = `/studios/design${rebuildSearch(search, { setParams: [['scene', normalizedScene]] })}`;
        }
      }
    }

    if (!nextHref) {
      nextHref = gameBookmarkRedirect(pathname, search, '');
    }
    if (!nextHref) {
      nextHref = resolveLegacyRedirect(pathname, search, '', canonicalFlags)?.target ?? null;
    }
    if (!nextHref) break;

    const parsed = new URL(nextHref, 'https://canonical.invalid');
    const nextPath = normalizePath(parsed.pathname);
    const nextSearch = parsed.search;
    if (nextPath === pathname && nextSearch === search) break;
    pathname = nextPath;
    search = nextSearch;
  }

  return {
    pathname,
    search: serializeSortedSearch(new URLSearchParams(search)),
    hash,
  };
}
