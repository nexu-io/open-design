// Channel-root installation identity.
//
// `installationId` was historically stored in `<dataRoot>/app-config.json`,
// which lives at `<userData>/namespaces/<namespace>/data/app-config.json`
// in packaged builds. Two reinstall scenarios then silently rotated the
// id:
//
//   1. **Namespace churn.** If a packaged build bakes a different
//      `namespace` token than the previous version, the daemon writes to
//      a different `<namespace>/data/` subtree and the old installationId
//      is invisible. The user shows up in PostHog as a brand-new person.
//
//   2. **Clean reinstall.** Even when the namespace is stable, anything
//      that wipes `<userData>/namespaces/<ns>/data/` (a future installer
//      that resets per-namespace data, a manual `rm -rf`) takes the id
//      down with it.
//
// To preserve person continuity across both, we mirror the id into a
// stable file at the **channel root** — one level above the namespaces
// directory — and treat that file as authoritative on read. The legacy
// app-config.json field is still written so any code path that reads it
// directly (legacy / future fallbacks) keeps seeing the same value.
//
// Locations:
//
//   packaged (mac):    ~/Library/Application Support/Open Design Prerelease/installation.json
//   packaged (win):    %APPDATA%/Open Design Prerelease/installation.json
//   packaged (linux):  $XDG_CONFIG_HOME/Open Design Prerelease/installation.json
//   tools-dev / OSS:   <dataDir>/installation.json  (no namespace concept; fall back to dataDir)
//
// `OD_INSTALLATION_DIR` is the env override. Packaged sidecars.ts sets it
// to the channel root explicitly; everything else falls back to dataDir
// (where it sits next to app-config.json and behaves like the legacy
// path — fine for dev because dev doesn't have namespace churn).

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * Wire shape persisted at `<installationDir>/installation.json`.
 * Kept intentionally narrow: only fields that need to survive a
 * namespace-scoped data-dir wipe belong here.
 */
export interface InstallationFile {
  installationId?: string;
  acquisitionAttribution?: AcquisitionAttribution | null;
  acquisitionResetAt?: string;
  pendingAttribution?: PendingAttribution;
  attributionClaimedAt?: string;
  attributionClaimResultAt?: string;
}

export interface PendingAttribution {
  token: string;
  source: string;
  capturedAt: string;
  rawUrl?: string;
  platform?: string;
}

export interface AcquisitionAttribution {
  token?: string;
  downloadSource?: string;
  landingPage?: string;
  pageName?: string;
  referrer?: string;
  installSource?: string;
  installCommand?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  capturedAt: string;
}

const ACQUISITION_RECEIPT_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const ACQUISITION_RECEIPT_FILE = 'install-attribution.json';
const ACQUISITION_LABELS = [
  'downloadSource', 'pageName', 'installSource', 'utmSource', 'utmMedium', 'utmCampaign', 'utmContent', 'utmTerm',
] as const;

export function cleanAttributionValue(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.replace(/\p{Cc}/gu, '').trim();
  return cleaned && Buffer.byteLength(cleaned, 'utf8') <= 256 ? cleaned : undefined;
}

function cleanAcquisitionUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  // Accept an HTTP URL or a previously sanitized host + pathname.
  if (!/^https?:\/\//i.test(raw) && !/^[\w-]+(?:\.[\w-]+)+(?:[:/?#]|$)/.test(raw)) return undefined;
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (!url.hostname.includes('.')) return undefined;
    return cleanAttributionValue(`${url.host}${url.pathname}`);
  } catch {
    return undefined;
  }
}

function parseAcquisitionAttribution(raw: unknown): AcquisitionAttribution | undefined {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const capturedAt = cleanAttributionValue(obj.capturedAt);
  if (!capturedAt || !Number.isFinite(Date.parse(capturedAt))) return undefined;
  const result: AcquisitionAttribution = { capturedAt };
  const token = cleanAttributionValue(obj.token);
  if (token && /^[A-Za-z0-9_-]{8,160}$/.test(token)) result.token = token;
  const landingPage = cleanAcquisitionUrl(obj.landingPage);
  if (landingPage) result.landingPage = landingPage;
  const referrer = cleanAcquisitionUrl(obj.referrer);
  if (referrer) result.referrer = referrer;
  const installCommand = cleanAttributionValue(obj.installCommand);
  if (installCommand && /^[A-Za-z0-9][\w.-]*(?::[\w.-]+)?$/.test(installCommand)) result.installCommand = installCommand;
  for (const key of ACQUISITION_LABELS) {
    const value = cleanAttributionValue(obj[key]);
    if (value) result[key] = value;
  }
  return Object.keys(result).length > 1 ? result : undefined;
}

export function acquisitionFromDownload(
  download: PendingAttribution,
  properties?: Record<string, unknown>,
): AcquisitionAttribution {
  const platform = download.platform;
  const installCommand = platform === 'macos' || platform === 'windows' || platform === 'linux'
    ? `desktop_installer_${platform}`
    : undefined;
  return parseAcquisitionAttribution({
    token: download.token,
    downloadSource: download.source,
    capturedAt: download.capturedAt,
    installCommand,
    landingPage: cleanAcquisitionUrl(properties?.od_landing_page) ?? cleanAcquisitionUrl(properties?.od_landing_url),
    pageName: properties?.od_page_name,
    referrer: properties?.od_referrer,
    utmSource: properties?.od_utm_source,
    utmMedium: properties?.od_utm_medium,
    utmCampaign: properties?.od_utm_campaign,
    utmContent: properties?.od_utm_content,
    utmTerm: properties?.od_utm_term,
  }) ?? { capturedAt: download.capturedAt };
}

function mergeAcquisitionAttribution(
  existing: AcquisitionAttribution | null | undefined,
  incoming: AcquisitionAttribution,
): AcquisitionAttribution {
  if (!existing || (!existing.token && !existing.landingPage)) return incoming;
  const sameTouch = existing.token
    ? existing.token === incoming.token
    : !incoming.token && existing.landingPage === incoming.landingPage;
  // Ledger enrichment for the same download can fill fields that arrived later.
  return sameTouch ? { ...incoming, ...existing } : existing;
}

function acquisitionReceiptPaths(home: string): [string, string] {
  return [
    join(home, '.open-design', ACQUISITION_RECEIPT_FILE),
    join(home, '.config', 'vela', ACQUISITION_RECEIPT_FILE),
  ];
}

function parseAcquisitionResetAt(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;
  if (!iso.test(value) || !Number.isFinite(Date.parse(value))) return undefined;
  // Date.parse can normalize an impossible date into the following month.
  const date = value.slice(0, 10);
  return new Date(date).toISOString().startsWith(date) ? value : undefined;
}

export function isAcquisitionReset(installation: InstallationFile, capturedAt: string): boolean {
  return installation.acquisitionResetAt !== undefined
    && Date.parse(capturedAt) <= Date.parse(installation.acquisitionResetAt);
}

function readAcquisitionReceipt(file: string, now: number): AcquisitionAttribution | undefined {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown> | null;
    if (raw?.v !== 1) return undefined;
    const acquisition = parseAcquisitionAttribution({
      ...raw,
      token: raw.token ?? raw.downloadToken,
      landingPage: raw.landingPage ?? raw.sourcePage,
    });
    if (!acquisition) return undefined;
    const age = now - Date.parse(acquisition.capturedAt);
    return age >= 0 && age <= ACQUISITION_RECEIPT_MAX_AGE ? acquisition : undefined;
  } catch {
    return undefined;
  }
}

export function readAcquisitionAttribution(
  installationDir: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): AcquisitionAttribution | undefined {
  const installation = installationDir ? readInstallationFileSync(installationDir) : {};
  const installed = installation.acquisitionAttribution ?? undefined;
  try {
    const now = Date.now();
    for (const file of acquisitionReceiptPaths(attributionHome(env))) {
      const receipt = readAcquisitionReceipt(file, now);
      if (!receipt || isAcquisitionReset(installation, receipt.capturedAt)) continue;
      if (!installed?.token) return { ...installed, ...receipt };
      if (receipt.token && receipt.token !== installed.token) return installed;
      return { ...receipt, ...installed };
    }
  } catch {
    // The installation record is still available if receipt lookup fails.
  }
  return installed;
}

function attributionHome(env: NodeJS.ProcessEnv): string {
  return env.HOME || env.USERPROFILE || homedir();
}

export function resolveInstallationDir(dataDir: string): string {
  const env = process.env.OD_INSTALLATION_DIR;
  if (env && env.length > 0) return env;
  return dataDir;
}

function installationFilePath(installationDir: string): string {
  return join(installationDir, 'installation.json');
}

function parseInstallationFile(raw: string): InstallationFile {
  const parsed: unknown = JSON.parse(raw);
  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {};
  }
  const obj = parsed as Record<string, unknown>;
  const out: InstallationFile = {};
  if (typeof obj.installationId === 'string' && obj.installationId.length > 0) {
    out.installationId = obj.installationId;
  }
  const pending = parsePendingAttribution(obj.pendingAttribution);
  if (pending) out.pendingAttribution = pending;
  const acquisition = parseAcquisitionAttribution(obj.acquisitionAttribution);
  if (acquisition) out.acquisitionAttribution = acquisition;
  const resetAt = parseAcquisitionResetAt(obj.acquisitionResetAt);
  if (resetAt) out.acquisitionResetAt = resetAt;
  if (typeof obj.attributionClaimedAt === 'string' && obj.attributionClaimedAt.length > 0) {
    out.attributionClaimedAt = obj.attributionClaimedAt;
  }
  if (typeof obj.attributionClaimResultAt === 'string' && obj.attributionClaimResultAt.length > 0) {
    out.attributionClaimResultAt = obj.attributionClaimResultAt;
  }
  return out;
}

function parsePendingAttribution(raw: unknown): PendingAttribution | null {
  if (raw == null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.token !== 'string' || obj.token.length === 0) return null;
  if (typeof obj.source !== 'string' || obj.source.length === 0) return null;
  if (typeof obj.capturedAt !== 'string' || obj.capturedAt.length === 0) return null;
  const pending: PendingAttribution = {
    token: obj.token,
    source: obj.source,
    capturedAt: obj.capturedAt,
  };
  if (typeof obj.rawUrl === 'string' && obj.rawUrl.length > 0) pending.rawUrl = obj.rawUrl;
  if (typeof obj.platform === 'string' && obj.platform.length > 0) pending.platform = obj.platform;
  return pending;
}

export async function readInstallationFile(
  installationDir: string,
): Promise<InstallationFile> {
  try {
    return parseInstallationFile(
      await readFile(installationFilePath(installationDir), 'utf8'),
    );
  } catch {
    // ENOENT, malformed JSON, permission denied, EIO — treat as empty so the
    // fallback path through app-config.json keeps the daemon alive.
    return {};
  }
}

// Synchronous mirror of readInstallationFile for callers on a sync path (e.g.
// building the spawn env for the vela CLI). Same parse + same fail-soft.
export function readInstallationFileSync(
  installationDir: string,
): InstallationFile {
  try {
    return parseInstallationFile(
      readFileSync(installationFilePath(installationDir), 'utf8'),
    );
  } catch {
    return {};
  }
}

// Serialize read/modify/write operations on each installation file.
const writeLocks = new Map<string, Promise<unknown>>();

/**
 * Patch shape for {@link writeInstallationFile}.
 *
 * Distinct from `Partial<InstallationFile>` because `exactOptionalPropertyTypes`
 * blocks `{ installationId: undefined }` and we explicitly need a way to
 * **clear** the id (Settings → "Delete my data", or an explicit null write
 * via `writeAppConfig`). The convention here:
 *
 *   - field present with a non-empty string  → assign the new value
 *   - field present with null / empty string → delete the field on disk
 *   - field absent                           → leave the existing value alone
 * The oldest pending claim is retained until it reaches a terminal result.
 * A result for another token cannot clear it.
 */
export type InstallationFilePatch = {
  installationId?: string | null;
  acquisitionAttribution?: AcquisitionAttribution | null;
  acquisitionResetAt?: string | null;
  pendingAttribution?: PendingAttribution | null;
  completedAttribution?: PendingAttribution;
  attributionClaimedAt?: string | null;
  attributionClaimResultAt?: string | null;
};

export function writeInstallationFile(
  installationDir: string,
  patch: InstallationFilePatch,
): Promise<InstallationFile> {
  const file = installationFilePath(installationDir);
  return serializeWrite(file, () => doWrite(installationDir, file, patch));
}

async function serializeWrite<T>(file: string, write: () => Promise<T>): Promise<T> {
  const prev = writeLocks.get(file) ?? Promise.resolve();
  const task = prev.catch(() => undefined).then(write);
  writeLocks.set(file, task);
  try {
    return await task;
  } finally {
    if (writeLocks.get(file) === task) writeLocks.delete(file);
  }
}

async function doWrite(
  installationDir: string,
  file: string,
  patch: InstallationFilePatch,
): Promise<InstallationFile> {
  const existing = await readInstallationFile(installationDir);
  // A ledger request may finish after the identity that started it was reset.
  // Check inside the write lock so a late response cannot restore old state.
  const claim = patch.acquisitionAttribution ?? patch.pendingAttribution ?? patch.completedAttribution;
  if (claim && isAcquisitionReset(existing, claim.capturedAt)) return existing;
  const next: InstallationFile = { ...existing };
  const resetAt = parseAcquisitionResetAt(patch.acquisitionResetAt);
  if (patch.acquisitionResetAt === null) delete next.acquisitionResetAt;
  else if (resetAt) next.acquisitionResetAt = resetAt;
  const acquisition = parseAcquisitionAttribution(patch.acquisitionAttribution);
  if (patch.acquisitionAttribution === null) {
    delete next.acquisitionAttribution;
  } else if (acquisition) {
    next.acquisitionAttribution = mergeAcquisitionAttribution(existing.acquisitionAttribution, acquisition);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'installationId')) {
    if (typeof patch.installationId === 'string' && patch.installationId.length > 0) {
      next.installationId = patch.installationId;
    } else {
      delete next.installationId;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'pendingAttribution')) {
    if (patch.pendingAttribution) {
      next.pendingAttribution ??= patch.pendingAttribution;
    } else {
      delete next.pendingAttribution;
    }
  }
  if (next.pendingAttribution && next.pendingAttribution.token === patch.completedAttribution?.token) {
    delete next.pendingAttribution;
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'attributionClaimedAt')) {
    if (typeof patch.attributionClaimedAt === 'string' && patch.attributionClaimedAt.length > 0) {
      next.attributionClaimedAt = patch.attributionClaimedAt;
    } else {
      delete next.attributionClaimedAt;
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'attributionClaimResultAt')) {
    if (typeof patch.attributionClaimResultAt === 'string' && patch.attributionClaimResultAt.length > 0) {
      next.attributionClaimResultAt = patch.attributionClaimResultAt;
    } else {
      delete next.attributionClaimResultAt;
    }
  }
  await writeJsonFile(file, next);
  return next;
}

async function writeJsonFile(file: string, value: object): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, JSON.stringify(value, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    await rename(temp, file);
  } catch (error) {
    await rm(temp, { force: true }).catch(() => undefined);
    throw error;
  }
}
