/**
 * Schema validation and forward-compatible reader for `game.json` public ad placement manifests.
 * Enforces double-file isolation: public `game.json` may declare only semantic placements
 * (never channel names, AppIDs, or real ad unit / block / zone IDs).
 */
import type {
  AdKind,
  GameAdPlacement,
  GameAdsManifest,
} from '../../packages/opengame-sdk/src/modules/ads/types.ts';

export type { AdKind, GameAdPlacement, GameAdsManifest };

export const AD_PLACEMENT_ID_RE = /^[a-z][a-z0-9_-]{0,47}$/;
export const MAX_AD_PLACEMENTS = 32;
export const MAX_AD_PLACEMENT_LABEL_LENGTH = 80;
export const MAX_INTERSTITIAL_INTERVAL_SEC = 3600;

const VALID_AD_KINDS = new Set<AdKind>(['rewarded', 'interstitial', 'banner']);
const ALLOWED_MANIFEST_KEYS = new Set(['placements']);
const ALLOWED_PLACEMENT_KEYS = new Set(['id', 'kind', 'label', 'minIntervalSec']);

// Detect accidental leakage of real channel unit IDs or AppIDs inside public placement IDs/labels.
const FORBIDDEN_CREDENTIAL_RE = /\b(?:adunit-[a-z0-9_-]+|ca-(?:app-)?pub-\d+|wx[0-9a-f]{16}|int-\d+|tt[0-9a-f]{16})\b/i;

export type GameAdsManifestValidationResult =
  | { ok: true; value: GameAdsManifest }
  | { ok: false; errors: string[] };

export function validateGameAdsManifest(raw: unknown): GameAdsManifestValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['ads must be an object containing a placements array'] };
  }

  const record = raw as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (!ALLOWED_MANIFEST_KEYS.has(key)) {
      errors.push(
        `ads.${key} is not allowed in public game.json; keep channel credentials and adUnitId/blockId/zoneId inside publish/ads-config.json`,
      );
    }
  }

  if (!Array.isArray(record.placements)) {
    errors.push('ads.placements must be an array');
    return { ok: false, errors };
  }
  if (record.placements.length > MAX_AD_PLACEMENTS) {
    errors.push(`ads.placements may contain at most ${MAX_AD_PLACEMENTS} entries`);
  }

  const seenIds = new Set<string>();
  const placements: GameAdPlacement[] = [];

  for (const [index, entry] of record.placements.entries()) {
    const prefix = `ads.placements[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${prefix} must be an object`);
      continue;
    }
    const item = entry as Record<string, unknown>;
    for (const key of Object.keys(item)) {
      if (!ALLOWED_PLACEMENT_KEYS.has(key)) {
        errors.push(
          `${prefix}.${key} is not allowed in public game.json; only id, kind, label, and minIntervalSec may appear`,
        );
      }
    }

    const rawId = item.id;
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || !AD_PLACEMENT_ID_RE.test(id)) {
      errors.push(`${prefix}.id must match ${AD_PLACEMENT_ID_RE.source} (semantic placement name such as "revive")`);
    } else if (FORBIDDEN_CREDENTIAL_RE.test(id)) {
      errors.push(`${prefix}.id ("${id}") looks like a channel ad unit ID or AppID; use a channel-agnostic placement name`);
    } else if (seenIds.has(id)) {
      errors.push(`${prefix}.id ("${id}") is duplicated`);
    } else {
      seenIds.add(id);
    }

    const kind = item.kind as AdKind;
    if (typeof item.kind !== 'string' || !VALID_AD_KINDS.has(kind)) {
      errors.push(`${prefix}.kind must be one of rewarded, interstitial, banner`);
    }

    const rawLabel = item.label;
    const label = typeof rawLabel === 'string' ? rawLabel.trim() : '';
    if (!label || label.length > MAX_AD_PLACEMENT_LABEL_LENGTH) {
      errors.push(`${prefix}.label must be a non-empty string up to ${MAX_AD_PLACEMENT_LABEL_LENGTH} characters`);
    } else if (FORBIDDEN_CREDENTIAL_RE.test(label)) {
      errors.push(`${prefix}.label must not contain real ad unit IDs or AppIDs`);
    }

    let minIntervalSec: number | undefined;
    if (item.minIntervalSec !== undefined) {
      if (kind !== 'interstitial') {
        errors.push(`${prefix}.minIntervalSec is only supported on interstitial placements`);
      } else if (
        typeof item.minIntervalSec !== 'number'
        || !Number.isInteger(item.minIntervalSec)
        || item.minIntervalSec < 0
        || item.minIntervalSec > MAX_INTERSTITIAL_INTERVAL_SEC
      ) {
        errors.push(`${prefix}.minIntervalSec must be an integer between 0 and ${MAX_INTERSTITIAL_INTERVAL_SEC}`);
      } else {
        minIntervalSec = item.minIntervalSec;
      }
    }

    if (errors.length === 0) {
      placements.push({
        id,
        kind,
        label,
        ...(minIntervalSec !== undefined ? { minIntervalSec } : {}),
      });
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }
  return { ok: true, value: { placements } };
}

/** Validates and normalizes `ads` metadata, throwing a concise Error on invalid input. */
export function normalizeGameAdsManifest(raw: unknown): GameAdsManifest {
  const result = validateGameAdsManifest(raw);
  if (result.ok === false) {
    throw new Error(`Invalid metadata ads: ${result.errors[0]}`);
  }
  return result.value;
}

/**
 * Forward-compatible manifest reader supporting both current top-level `game.json.ads`
 * and `@opengame/sdk` consolidated `game.json.sdk.ads`.
 */
export function readGameAdsManifest(meta: unknown): GameAdsManifest | null {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return null;
  const record = meta as Record<string, unknown>;
  const sdk = record.sdk && typeof record.sdk === 'object' && !Array.isArray(record.sdk)
    ? (record.sdk as Record<string, unknown>)
    : null;
  const candidate = sdk?.ads ?? record.ads;
  if (candidate === undefined || candidate === null) return null;
  const validated = validateGameAdsManifest(candidate);
  return validated.ok ? validated.value : null;
}
