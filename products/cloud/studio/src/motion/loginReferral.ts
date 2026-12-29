import { LANDING_UTM_KEYS, readLoginInvitation } from '../../../tracking/landing-attribution.ts';
import { sanitizeV2ShortText } from '../../../tracking/v2/contract.ts';

export type LoginCampaign = Partial<Record<typeof LANDING_UTM_KEYS[number] | 'referral_code' | 'shareId' | 'channel', string>>;

export function hasCampaign(params: URLSearchParams) {
  return params.has('ref') || LANDING_UTM_KEYS.some(key => params.has(key));
}

// An empty campaign is a new, unattributed landing. Only a missing campaign continues the visit.
export function readLoginCampaign(source: unknown): LoginCampaign | undefined {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return;
  if (source instanceof URLSearchParams && !hasCampaign(source)) return;
  const field = (key: typeof LANDING_UTM_KEYS[number]) => {
    if (source instanceof URLSearchParams) {
      const values = source.getAll(key);
      return values.length === 1 ? values[0] : undefined;
    }
    const value = (source as Record<string, unknown>)[key];
    return typeof value === 'string' ? value : undefined;
  };
  const clean: LoginCampaign = {};
  const invitation = readLoginInvitation(source as Record<string, unknown>);
  if (invitation) {
    clean.referral_code = invitation.ref;
    if (invitation.shareId) clean.shareId = invitation.shareId;
    if (invitation.channel) clean.channel = invitation.channel;
  }
  for (const key of LANDING_UTM_KEYS) {
    const value = field(key);
    if (!value || /[\x00-\x1f\x7f?#]|\b(?:access[_-]token|id[_-]token|api[_-]key|password|secret)\s*=/i.test(value)) continue;
    const utm = sanitizeV2ShortText(value, 150);
    if (utm) clean[key] = utm;
  }
  return clean;
}

export function appendLoginCampaign(params: URLSearchParams, campaign?: LoginCampaign | URLSearchParams) {
  // An explicit handoff owns the entire group, including its missing fields.
  const source = readLoginCampaign(params) ?? readLoginCampaign(campaign);
  replaceLoginCampaign(params, source);
}

export function replaceLoginCampaign(params: URLSearchParams, source?: LoginCampaign) {
  for (const key of [...LANDING_UTM_KEYS, 'ref', 'shareId', 'channel'] as const) {
    const value = source?.[key === 'ref' ? 'referral_code' : key];
    if (value) {
      if (params.get(key) !== value || params.getAll(key).length !== 1) params.set(key, value);
    } else if (params.has(key)) params.delete(key);
  }
}
