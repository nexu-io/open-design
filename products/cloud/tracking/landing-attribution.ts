import { sanitizeV2EntityId } from './v2/contract.ts';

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

/** A share and its distribution channel only identify the invitation on the same link. */
export function readLoginInvitation(params: URLSearchParams | Record<string, unknown>) {
  const field = (key: 'ref' | 'shareId' | 'channel') => {
    if (params instanceof URLSearchParams) {
      const values = params.getAll(key);
      return values.length === 1 ? values[0].trim() : undefined;
    }
    const value = params[key === 'ref' ? 'referral_code' : key];
    return typeof value === 'string' ? value.trim() : undefined;
  };
  const code = (value?: string) => value && /^[A-Za-z0-9_.-]{1,128}$/.test(value) ? sanitizeV2EntityId(value) : undefined;
  const ref = code(field('ref'));
  if (!ref) return;
  const shareId = code(field('shareId'));
  const channel = field('channel');
  return {
    ref, ...(shareId && { shareId }),
    ...(channel && ['copy', 'social', 'qr', 'unknown'].includes(channel) && { channel }),
  };
}
