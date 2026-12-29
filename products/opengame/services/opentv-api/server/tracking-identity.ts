/**
 * Persistence helpers for `~/.opentv/tracking-identity.json` and startup install UTM.
 * Preserves per-profile `installation_id` and immutable first-touch attribution
 * with atomic, fail-closed file safety.
 */

import { randomUUID } from 'node:crypto';
import {
  existsSync,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { REPO_ROOT } from './paths.ts';
import {
  hasUtmParams,
  parseUtmSource,
  sanitizeUtmTouch,
  TRACKING_UUID_RE,
  type UtmTouch,
} from '../../../packages/opentv-shared/tracking-config.ts';
import type { TrackingIdentity } from './tracking-inputs.ts';
export type { TrackingIdentity } from './tracking-inputs.ts';

export function readJsonFileSafe<T>(filePath: string): T | null {
  try {
    if (!existsSync(filePath)) return null;
    return JSON.parse(readFileSync(filePath, 'utf8')) as T;
  } catch {
    // fail-open: corrupt or unreadable tracking metadata files fall back safely.
    return null;
  }
}

function normalizeStoredIdentity(raw: unknown): TrackingIdentity | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.installation_id !== 'string' || !TRACKING_UUID_RE.test(record.installation_id)) {
    return null;
  }
  const utmSource =
    record.utm_source === undefined || record.utm_source === null
      ? null
      : parseUtmSource(record.utm_source);
  if (record.utm_source !== undefined && record.utm_source !== null && utmSource === null) {
    return null;
  }
  const createdAt =
    typeof record.created_at === 'string' && Number.isFinite(Date.parse(record.created_at))
      ? record.created_at
      : new Date().toISOString();
  const optionalUtm = sanitizeUtmTouch({
    utm_medium: record.utm_medium,
    utm_campaign: record.utm_campaign,
    utm_content: record.utm_content,
    utm_term: record.utm_term,
    ref: record.ref,
  });
  return Object.freeze({
    installation_id: record.installation_id,
    utm_source: utmSource,
    ...(optionalUtm?.utm_medium ? { utm_medium: optionalUtm.utm_medium } : {}),
    ...(optionalUtm?.utm_campaign ? { utm_campaign: optionalUtm.utm_campaign } : {}),
    ...(optionalUtm?.utm_content ? { utm_content: optionalUtm.utm_content } : {}),
    ...(optionalUtm?.utm_term ? { utm_term: optionalUtm.utm_term } : {}),
    ...(optionalUtm?.ref ? { ref: optionalUtm.ref } : {}),
    created_at: createdAt,
  });
}

export function identityToUtmTouch(identity: TrackingIdentity | null | undefined): UtmTouch | null {
  if (!identity) return null;
  return sanitizeUtmTouch({
    utm_source: identity.utm_source ?? undefined,
    utm_medium: identity.utm_medium ?? undefined,
    utm_campaign: identity.utm_campaign ?? undefined,
    utm_content: identity.utm_content ?? undefined,
    utm_term: identity.utm_term ?? undefined,
    ref: identity.ref ?? undefined,
    captured_at: identity.created_at,
  });
}

export function resolveStartupInstallUtm(
  configDir: string,
  env: Readonly<Record<string, string | undefined>>,
): UtmTouch | null {
  const fromEnv = sanitizeUtmTouch({
    utm_source: env.OPENTV_UTM_SOURCE,
    utm_medium: env.OPENTV_UTM_MEDIUM,
    utm_campaign: env.OPENTV_UTM_CAMPAIGN,
    utm_content: env.OPENTV_UTM_CONTENT,
    utm_term: env.OPENTV_UTM_TERM,
    ref: env.OPENTV_UTM_REF,
  });
  if (hasUtmParams(fromEnv)) return fromEnv;

  const markerCandidates = [
    env.OPENTV_INSTALL_ATTRIBUTION_FILE?.trim(),
    path.join(configDir, 'install-attribution.json'),
    path.join(REPO_ROOT, 'shared', 'install-attribution.json'),
  ].filter((p): p is string => Boolean(p));

  for (const markerPath of markerCandidates) {
    const parsed = readJsonFileSafe<Record<string, unknown>>(markerPath);
    if (!parsed) continue;
    const fromMarker = sanitizeUtmTouch({
      utm_source: parsed.utm_source,
      utm_medium: parsed.utm_medium,
      utm_campaign: parsed.utm_campaign,
      utm_content: parsed.utm_content,
      utm_term: parsed.utm_term,
      ref: parsed.ref,
    });
    if (hasUtmParams(fromMarker)) return fromMarker;
  }

  return null;
}

export function readTrackingIdentitySync(configDir: string): TrackingIdentity | null {
  const filePath = path.join(configDir, 'tracking-identity.json');
  return normalizeStoredIdentity(readJsonFileSafe<unknown>(filePath));
}

export function serializeIdentityPayload(identity: TrackingIdentity): string {
  return JSON.stringify(
    {
      installation_id: identity.installation_id,
      utm_source: identity.utm_source,
      ...(identity.utm_medium ? { utm_medium: identity.utm_medium } : {}),
      ...(identity.utm_campaign ? { utm_campaign: identity.utm_campaign } : {}),
      ...(identity.utm_content ? { utm_content: identity.utm_content } : {}),
      ...(identity.utm_term ? { utm_term: identity.utm_term } : {}),
      ...(identity.ref ? { ref: identity.ref } : {}),
      created_at: identity.created_at,
    },
    null,
    2,
  );
}

export function writeIdentityFileExclusive(
  filePath: string,
  identity: TrackingIdentity,
): TrackingIdentity {
  const configDir = path.dirname(filePath);
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    writeFileSync(tmpPath, serializeIdentityPayload(identity), { mode: 0o600, flag: 'wx' });
    try {
      linkSync(tmpPath, filePath);
      return identity;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') {
        const winner = readTrackingIdentitySync(configDir);
        if (winner) return winner;
      }
      renameSync(tmpPath, filePath);
      return identity;
    }
  } catch {
    // fail-open: telemetry disk persistence must never break app startup.
    return identity;
  } finally {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // cleanup
    }
  }
}

export function replaceIdentityFileAtomic(filePath: string, identity: TrackingIdentity): boolean {
  const configDir = path.dirname(filePath);
  const tmpPath = `${filePath}.${randomUUID()}.tmp`;
  try {
    mkdirSync(configDir, { recursive: true, mode: 0o700 });
    writeFileSync(tmpPath, serializeIdentityPayload(identity), { mode: 0o600, flag: 'wx' });
    renameSync(tmpPath, filePath);
    return true;
  } catch {
    // fail-open: telemetry disk persistence must never break setup flows.
    return false;
  } finally {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // cleanup
    }
  }
}

export function loadOrCreateTrackingIdentity(
  configDir: string,
  startupUtm: UtmTouch | null,
): TrackingIdentity {
  const existing = readTrackingIdentitySync(configDir);
  if (existing) return existing;

  const filePath = path.join(configDir, 'tracking-identity.json');
  const created: TrackingIdentity = Object.freeze({
    installation_id: randomUUID(),
    utm_source: startupUtm?.utm_source ?? null,
    ...(startupUtm?.utm_medium ? { utm_medium: startupUtm.utm_medium } : {}),
    ...(startupUtm?.utm_campaign ? { utm_campaign: startupUtm.utm_campaign } : {}),
    ...(startupUtm?.utm_content ? { utm_content: startupUtm.utm_content } : {}),
    ...(startupUtm?.utm_term ? { utm_term: startupUtm.utm_term } : {}),
    ...(startupUtm?.ref ? { ref: startupUtm.ref } : {}),
    created_at: new Date().toISOString(),
  });
  return writeIdentityFileExclusive(filePath, created);
}
