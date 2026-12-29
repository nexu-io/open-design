import { LANDING_ATTRIBUTION_KEYS, LANDING_UTM_KEYS, parseLandingAttribution, sanitizeLandingAttributionValue, type LandingAttribution } from './landing-attribution.ts';

const STORAGE_KEY = 'openmotion:tracking:landing_attribution';
let memory: LandingAttribution = {};
let pendingStorageWrite = false;

function readStoredAttribution(): LandingAttribution {
  // A failed write leaves the most recent (possibly newer than storage) state in memory.
  if (pendingStorageWrite) return memory;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    const record = raw ? JSON.parse(raw) : null;
    const stored: LandingAttribution = {};
    for (const key of LANDING_ATTRIBUTION_KEYS) {
      const value = sanitizeLandingAttributionValue(key, record?.[key]);
      if (value) stored[key] = value;
    }
    return stored;
  } catch {
    return memory;
  }
}

/**
 * Keep explicit landing parameters within this browser tab, across SPA navigation
 * and same-tab authentication redirects. A new UTM touch replaces the UTM group;
 * campaign and context are independently retained until a new value arrives.
 */
export function captureLandingAttribution(): LandingAttribution {
  if (typeof window === 'undefined' || !window.location) return {};
  const incoming = parseLandingAttribution(new URLSearchParams(window.location.search));
  const stored = readStoredAttribution();
  const result = { ...stored, ...incoming };
  if (LANDING_UTM_KEYS.some(key => incoming[key] !== undefined)) {
    for (const key of LANDING_UTM_KEYS) {
      if (incoming[key] === undefined) delete result[key];
    }
  }
  memory = result;
  if (pendingStorageWrite || LANDING_ATTRIBUTION_KEYS.some(key => result[key] !== stored[key])) {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(result));
      pendingStorageWrite = false;
    } catch {
      pendingStorageWrite = true;
    }
  }
  return result;
}

export function appendLandingAttribution(
  params: URLSearchParams,
  attribution = captureLandingAttribution(),
): void {
  for (const key of LANDING_ATTRIBUTION_KEYS) {
    const value = sanitizeLandingAttributionValue(key, attribution[key]);
    if (value) params.set(key, value);
  }
}

// A neutral pricing entry keeps the landing context and UTMs, including utm_campaign.
export function appendPricingAttribution(params: URLSearchParams, campaign?: boolean): void {
  appendLandingAttribution(params);
  if (campaign === false) params.delete('od_campaign_id');
}

export function currentTrackingContext(): string | undefined {
  return captureLandingAttribution().tracking_context;
}
