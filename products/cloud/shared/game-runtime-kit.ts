/**
 * Canonical registry of built-in OpenGame runtime kits installed directly on the server
 * (at project creation via `runtimeKits` or post-create via `acquire_catalog` with `game-kit:<id>`).
 * Browser-safe: zero Node built-in imports.
 */
import { ToolInputError } from './tool-input-error.ts';

export const GAME_RUNTIME_KIT_PREFIX = 'game-kit:' as const;

export const GAME_RUNTIME_KIT_IDS = [
  'one-hand-input',
  'safe-audio',
  'playable-shell',
  'three-3d',
  'characters-cc0',
] as const;

export type GameRuntimeKitId = (typeof GAME_RUNTIME_KIT_IDS)[number];

export type GameRuntimeKitSpec = {
  readonly id: GameRuntimeKitId;
  readonly catalogId: `${typeof GAME_RUNTIME_KIT_PREFIX}${GameRuntimeKitId}`;
  readonly title: string;
  readonly summary: string;
  readonly sourceKind: 'file' | 'folder';
  /** Path relative to `templates/game-kits/`. */
  readonly sourcePath: string;
  /** Destination file path (for `file`) or folder prefix (for `folder`) inside a game project. */
  readonly destPath: string;
  /** Canonical project-relative paths provided by this kit. */
  readonly files: readonly string[];
  /** Key module exports or assets for concise catalog metadata without returning source code. */
  readonly exports: readonly string[];
};

export const GAME_RUNTIME_KITS: readonly GameRuntimeKitSpec[] = Object.freeze([
  {
    id: 'one-hand-input',
    catalogId: 'game-kit:one-hand-input',
    title: 'One-Hand Input Kit',
    summary: 'Floating thumb joystick, swipe, and tap handler with keyboard/mouse fallback for portrait mini-games and playable ads.',
    sourceKind: 'file',
    sourcePath: 'arcade-2d/kits/OneHandInput.js',
    destPath: 'kits/OneHandInput.js',
    files: ['kits/OneHandInput.js'],
    exports: ['OneHandInput'],
  },
  {
    id: 'safe-audio',
    catalogId: 'game-kit:safe-audio',
    title: 'Safe Audio Kit',
    summary: 'First-gesture Web Audio manager with DynamicsCompressor anti-clipping, non-stacking BGM/SFX buses, and visibility/blur pause.',
    sourceKind: 'file',
    sourcePath: 'arcade-2d/kits/SafeAudioKit.js',
    destPath: 'kits/SafeAudioKit.js',
    files: ['kits/SafeAudioKit.js'],
    exports: ['SafeAudioKit'],
  },
  {
    id: 'playable-shell',
    catalogId: 'game-kit:playable-shell',
    title: 'Playable Ad Shell Kit',
    summary: 'Single-master config hydrator, MRAID dual-gate lifecycle, visibility/blur pause coordinator, and multi-network store CTA dispatcher.',
    sourceKind: 'file',
    sourcePath: 'arcade-2d/kits/PlayableShell.js',
    destPath: 'kits/PlayableShell.js',
    files: ['kits/PlayableShell.js'],
    exports: ['hydrateConfig', 'createPlayableShell'],
  },
  {
    id: 'three-3d',
    catalogId: 'game-kit:three-3d',
    title: 'Three.js 3D Runtime & Shared 3D Kits',
    summary: 'Offline vendored Three.js, GLTFLoader, SkeletonUtils, BufferGeometryUtils, and 5 shared 3D kits (VisualKit, VfxKit, GameFeel, CollisionProbe, HumanoidRigController) with licenses.',
    sourceKind: 'folder',
    sourcePath: 'vendor',
    destPath: 'vendor',
    files: [
      'vendor/three.module.min.js',
      'vendor/GLTFLoader.js',
      'vendor/SkeletonUtils.js',
      'vendor/BufferGeometryUtils.js',
      'vendor/VisualKit.js',
      'vendor/VfxKit.js',
      'vendor/GameFeel.js',
      'vendor/CollisionProbe.js',
      'vendor/HumanoidRigController.js',
      'vendor/LICENSE-three.txt',
      'vendor/LICENSE-GameFactory-3A.txt',
      'vendor/NOTICE-GameFactory-3A.md',
    ],
    exports: [
      'three.module.min.js',
      'GLTFLoader.js',
      'SkeletonUtils.js',
      'BufferGeometryUtils.js',
      'VisualKit.js',
      'VfxKit.js',
      'GameFeel.js',
      'CollisionProbe.js',
      'HumanoidRigController.js',
    ],
  },
  {
    id: 'characters-cc0',
    catalogId: 'game-kit:characters-cc0',
    title: 'CC0 Fantasy Characters (KayKit)',
    summary: 'Offline CC0 rigged fantasy humanoid GLBs (Knight.glb, Mage.glb) with LICENSE-KayKit.txt and README.md.',
    sourceKind: 'folder',
    sourcePath: 'characters',
    destPath: 'characters',
    files: [
      'characters/Knight.glb',
      'characters/Mage.glb',
      'characters/LICENSE-KayKit.txt',
      'characters/README.md',
    ],
    exports: ['Knight.glb', 'Mage.glb'],
  },
]);

const KIT_BY_ID = new Map<string, GameRuntimeKitSpec>(GAME_RUNTIME_KITS.map(kit => [kit.id, kit]));
const FILE_KIT_BY_LOWER_PATH = new Map<string, GameRuntimeKitSpec>();
for (const kit of GAME_RUNTIME_KITS) {
  if (kit.sourceKind === 'file') {
    FILE_KIT_BY_LOWER_PATH.set(kit.destPath.toLowerCase(), kit);
  }
}

export function isGameRuntimeKitId(value: unknown): value is GameRuntimeKitId {
  return typeof value === 'string' && KIT_BY_ID.has(value);
}

export function isGameRuntimeKitCatalogId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().startsWith(GAME_RUNTIME_KIT_PREFIX);
}

export function getGameRuntimeKit(id: GameRuntimeKitId): GameRuntimeKitSpec {
  const kit = KIT_BY_ID.get(id);
  if (!kit) {
    throw new ToolInputError(
      `Unknown game runtime kit "${String(id)}". Valid kits: ${GAME_RUNTIME_KIT_IDS.join(', ')}.`,
      'runtimeKits',
      'invalid_enum',
    );
  }
  return kit;
}

export function stripGameRuntimeKitPrefix(raw: string): string {
  const trimmed = raw.trim();
  return trimmed.startsWith(GAME_RUNTIME_KIT_PREFIX) ? trimmed.slice(GAME_RUNTIME_KIT_PREFIX.length) : trimmed;
}

export function parseGameRuntimeKitCatalogId(value: unknown, field = 'catalogId'): GameRuntimeKitId {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ToolInputError(
      `Expected a game runtime kit catalog ID (${GAME_RUNTIME_KIT_IDS.map(id => `${GAME_RUNTIME_KIT_PREFIX}${id}`).join(', ')}).`,
      field,
      'invalid_format',
    );
  }
  const trimmed = value.trim();
  if (!trimmed.startsWith(GAME_RUNTIME_KIT_PREFIX)) {
    throw new ToolInputError(
      `Game runtime kit catalogId must start with "${GAME_RUNTIME_KIT_PREFIX}" (got "${trimmed}").`,
      field,
      'invalid_format',
    );
  }
  const kitId = trimmed.slice(GAME_RUNTIME_KIT_PREFIX.length);
  if (!isGameRuntimeKitId(kitId)) {
    throw new ToolInputError(
      `Unknown game runtime kit "${trimmed}". Valid catalog IDs: ${GAME_RUNTIME_KIT_IDS.map(id => `${GAME_RUNTIME_KIT_PREFIX}${id}`).join(', ')}.`,
      field,
      'invalid_enum',
    );
  }
  return kitId;
}

/**
 * Normalizes an optional array of game runtime kit identifiers (accepting either bare IDs
 * such as `"three-3d"` or prefixed catalog IDs such as `"game-kit:three-3d"`), preserving order
 * and removing duplicates.
 */
export function normalizeGameRuntimeKits(raw: unknown, field = 'runtimeKits'): GameRuntimeKitId[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new ToolInputError(
      `${field} must be an array of runtime kit IDs (${GAME_RUNTIME_KIT_IDS.join(', ')}).`,
      field,
      'invalid_type',
    );
  }
  if (raw.length > GAME_RUNTIME_KIT_IDS.length * 2) {
    throw new ToolInputError(`${field} contains too many entries.`, field, 'invalid_format');
  }
  const seen = new Set<GameRuntimeKitId>();
  const out: GameRuntimeKitId[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string' || !entry.trim()) {
      throw new ToolInputError(
        `Each entry in ${field} must be a non-empty kit ID (${GAME_RUNTIME_KIT_IDS.join(', ')}).`,
        field,
        'invalid_type',
      );
    }
    const stripped = stripGameRuntimeKitPrefix(entry);
    if (!isGameRuntimeKitId(stripped)) {
      throw new ToolInputError(
        `Unknown game runtime kit "${entry}". Valid kits: ${GAME_RUNTIME_KIT_IDS.join(', ')}.`,
        field,
        'invalid_enum',
      );
    }
    if (!seen.has(stripped)) {
      seen.add(stripped);
      out.push(stripped);
    }
  }
  return out;
}

/**
 * Resolves `acquire_catalog` inputs targeting `game-kit:<id>` (single `catalogId` or batch `params.catalogIds`).
 * Returns `null` when the request does not target any `game-kit:*` entry so other catalog handlers run normally.
 */
export function resolveAcquireGameKitRequest(
  rawCatalogId: unknown,
  params?: Record<string, unknown>,
): { catalogId: string; kitIds: GameRuntimeKitId[] } | null {
  const rawBatch = params?.catalogIds;
  const hasTopCatalogId = typeof rawCatalogId === 'string' && rawCatalogId.trim().length > 0;
  const topCatalogId = hasTopCatalogId ? rawCatalogId.trim() : undefined;
  const topIsGameKit = topCatalogId ? topCatalogId.startsWith(GAME_RUNTIME_KIT_PREFIX) : false;

  if (rawBatch !== undefined) {
    if (!Array.isArray(rawBatch) || rawBatch.length === 0) {
      if (topIsGameKit) {
        throw new ToolInputError('params.catalogIds must be a non-empty array of game-kit:<id> values.', 'params', 'invalid_format');
      }
      return null;
    }
    const anyBatchGameKit = rawBatch.some(item => isGameRuntimeKitCatalogId(item));
    if (!topIsGameKit && !anyBatchGameKit) return null;
    if (topCatalogId && !topIsGameKit) {
      throw new ToolInputError(
        'Cannot mix non-game-kit catalogId with game-kit:* entries in params.catalogIds.',
        'catalogId',
        'invalid_combination',
      );
    }
    const combined: unknown[] = [...(topCatalogId ? [topCatalogId] : []), ...rawBatch];
    const seen = new Set<GameRuntimeKitId>();
    const kitIds: GameRuntimeKitId[] = [];
    for (const item of combined) {
      const kitId = parseGameRuntimeKitCatalogId(item, 'params');
      if (!seen.has(kitId)) {
        seen.add(kitId);
        kitIds.push(kitId);
      }
    }
    return { catalogId: `${GAME_RUNTIME_KIT_PREFIX}${kitIds[0]}`, kitIds };
  }

  if (!topIsGameKit || !topCatalogId) return null;
  const kitId = parseGameRuntimeKitCatalogId(topCatalogId, 'catalogId');
  return { catalogId: `${GAME_RUNTIME_KIT_PREFIX}${kitId}`, kitIds: [kitId] };
}

/**
 * Maps a project-relative path (such as `./kits/OneHandInput.js`, `vendor/VisualKit.js`,
 * or `./characters/Knight.glb`) to the built-in runtime kit that provides it, if any.
 */
export function findGameRuntimeKitForPath(rawPath: string): GameRuntimeKitSpec | undefined {
  const cleaned = rawPath
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/|\/)+/, '');
  if (!cleaned) return undefined;
  const lower = cleaned.toLowerCase();
  const exactFileKit = FILE_KIT_BY_LOWER_PATH.get(lower);
  if (exactFileKit) return exactFileKit;
  if (lower.startsWith('vendor/')) return KIT_BY_ID.get('three-3d');
  if (lower.startsWith('characters/')) {
    const charactersKit = KIT_BY_ID.get('characters-cc0')!;
    if (charactersKit.files.some(file => file.toLowerCase() === lower) || /^characters\/[^/]+\.glb$/i.test(cleaned)) {
      return charactersKit;
    }
  }
  return undefined;
}

export function formatMissingRuntimeKitHint(kit: GameRuntimeKitSpec): string {
  return `Install built-in runtime kit "${kit.catalogId}" directly into this project via acquire_catalog(catalogId="${kit.catalogId}", params={ projectId }) or pass runtimeKits=["${kit.id}"] on project create.`;
}

export type GameRuntimeKitCatalogSummary = {
  id: GameRuntimeKitId;
  catalogId: `${typeof GAME_RUNTIME_KIT_PREFIX}${GameRuntimeKitId}`;
  title: string;
  summary: string;
  files: string[];
  exports: string[];
  installHint: string;
};

export function summarizeGameRuntimeKit(kit: GameRuntimeKitSpec): GameRuntimeKitCatalogSummary {
  return {
    id: kit.id,
    catalogId: kit.catalogId,
    title: kit.title,
    summary: kit.summary,
    files: [...kit.files],
    exports: [...kit.exports],
    installHint: `Install server-side via create(runtimeKits=["${kit.id}"]) or opendesign_asset_write(action="acquire_catalog", catalogId="${kit.catalogId}", params={ projectId }). Never copy-paste kit source.`,
  };
}

export function listGameRuntimeKits(): GameRuntimeKitCatalogSummary[] {
  return GAME_RUNTIME_KITS.map(summarizeGameRuntimeKit);
}

/**
 * Returns concise metadata (with ZERO raw source bytes) for a `kits/...` catalog query,
 * replacing the legacy raw-source copy-paste path.
 */
export function describeGameRuntimeKitReference(referencePath: string): GameRuntimeKitCatalogSummary {
  const cleaned = referencePath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  const exact = GAME_RUNTIME_KITS.find(
    kit => kit.sourceKind === 'file' && kit.destPath === cleaned,
  );
  if (!exact) {
    throw new ToolInputError(
      `Unknown game runtime kit reference "${referencePath}". Install built-in kits server-side using IDs: ${GAME_RUNTIME_KIT_IDS.join(', ')}.`,
      'referencePath',
      'invalid_enum',
    );
  }
  return summarizeGameRuntimeKit(exact);
}
