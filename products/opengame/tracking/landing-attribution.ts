/** Explicit incoming marketing fields allowed on upgrade and subscription links. */
export const LANDING_UTM_KEYS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
] as const;

export const LANDING_ATTRIBUTION_KEYS = [
  'od_campaign_id',
  ...LANDING_UTM_KEYS,
  'tracking_context',
] as const;

type LandingAttributionKey = typeof LANDING_ATTRIBUTION_KEYS[number];
export type LandingAttribution = Partial<Record<LandingAttributionKey, string>>;

export function sanitizeLandingAttributionValue(key: LandingAttributionKey, raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  if (key === 'tracking_context') return /^[0-9a-f-]{36}$/i.test(raw) ? raw : undefined;
  const value = raw.trim();
  return value && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value) ? value : undefined;
}

export function parseLandingAttribution(params: URLSearchParams): LandingAttribution {
  const result: LandingAttribution = {};
  for (const key of LANDING_ATTRIBUTION_KEYS) {
    const value = sanitizeLandingAttributionValue(key, params.get(key));
    if (value) result[key] = value;
  }
  return result;
}
