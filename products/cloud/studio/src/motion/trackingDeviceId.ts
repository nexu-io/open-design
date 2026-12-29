const STORAGE_KEY = 'openmotion:tracking:device_id';
const DEVICE_COOKIE_NAME = 'od_device_id';
const ONE_YEAR_SEC = 365 * 24 * 60 * 60;
const DEVICE_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

let cachedDeviceId: string | null = null;
let rotationDisabled = false;

function sanitizeDeviceId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return DEVICE_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function readCookieDeviceId(): string | null {
  try {
    if (typeof document === 'undefined' || typeof document.cookie !== 'string') return null;
    const prefix = `${DEVICE_COOKIE_NAME}=`;
    const match = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    if (!match) return null;
    return sanitizeDeviceId(decodeURIComponent(match.slice(prefix.length)));
  } catch {
    return null;
  }
}

function writeCookieDeviceId(value: string): void {
  try {
    if (typeof document === 'undefined' || typeof window === 'undefined') return;
    const hostname = window.location?.hostname ?? '';
    const domain = /(^|\.)open-design\.ai$/i.test(hostname) ? '; Domain=open-design.ai' : '';
    const secure = window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${DEVICE_COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; Max-Age=${ONE_YEAR_SEC}; SameSite=Lax${domain}${secure}`;
  } catch {
    // Cookie persistence is best-effort.
  }
}

function clearCookieDeviceId(): void {
  try {
    if (typeof document === 'undefined') return;
    document.cookie = `${DEVICE_COOKIE_NAME}=; Path=/; Max-Age=0; SameSite=Lax`;
  } catch {
    // Ignore cookie cleanup errors.
  }
}

function readStoredDeviceId(): string | null {
  const fromCookie = readCookieDeviceId();
  if (fromCookie) return fromCookie;
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    return sanitizeDeviceId(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return null;
  }
}

function writeStoredDeviceId(value: string): void {
  writeCookieDeviceId(value);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(STORAGE_KEY, value);
    }
  } catch {
    // Ignore storage quota or restricted-mode errors.
  }
}

function removeStoredDeviceId(): void {
  clearCookieDeviceId();
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore storage cleanup errors.
  }
}

/**
 * In OpenDesign Tracking v2 (`cloud_web`), `od_device_id` MUST remain persistent across
 * sign-out and account switch so pre-login/post-login funnels join cleanly.
 */
export function setDeviceIdRotationDisabled(disabled: boolean): void {
  rotationDisabled = Boolean(disabled);
}

export function isDeviceIdRotationDisabled(): boolean {
  return rotationDisabled;
}

/**
 * Returns a persistent browser-scoped `device_id`.
 * Syncs with `.open-design.ai` root-domain `od_device_id` cookie + localStorage.
 */
export function getBrowserTrackingDeviceId(): string {
  const stored = readStoredDeviceId();
  if (stored) {
    cachedDeviceId = stored;
    writeStoredDeviceId(stored);
    return stored;
  }
  if (cachedDeviceId) {
    writeStoredDeviceId(cachedDeviceId);
    return cachedDeviceId;
  }
  const generated = crypto.randomUUID();
  cachedDeviceId = generated;
  writeStoredDeviceId(generated);
  return generated;
}

/**
 * Adopts an externally persisted SDK device ID (e.g. Tracert `$device_id`) if no local ID exists yet,
 * keeping PostHog and Tracert anonymous browser IDs aligned when both sinks are active.
 */
export function syncBrowserTrackingDeviceId(candidate: unknown): void {
  const valid = sanitizeDeviceId(candidate);
  if (!valid) return;
  if (!readStoredDeviceId() && !cachedDeviceId) {
    cachedDeviceId = valid;
    writeStoredDeviceId(valid);
  }
}

/**
 * Rotates the browser anonymous `device_id` (legacy desktop/local mode only).
 * Under Tracking v2 (`rotationDisabled = true`), preserves the existing `od_device_id`.
 */
export function rotateBrowserTrackingDeviceId(replacement?: unknown): string {
  if (rotationDisabled) {
    return getBrowserTrackingDeviceId();
  }
  const next = sanitizeDeviceId(replacement) ?? crypto.randomUUID();
  cachedDeviceId = next;
  writeStoredDeviceId(next);
  return next;
}

export function resetBrowserTrackingDeviceIdForTests(): void {
  cachedDeviceId = null;
  rotationDisabled = false;
  removeStoredDeviceId();
}
