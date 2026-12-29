import type { V2ReferrerKind } from '../../../tracking/v2/enums.ts';
import { classifyReferrerKind, sanitizeV2ShortText } from '../../../tracking/v2/contract.ts';
import type { V2FirstTouch } from './trackingV2.ts';

const LEGACY_OD_ATTR_COOKIE = 'od_attr';
const LEGACY_REG_UTM_COOKIE = 'od_registration_utm';
const LEGACY_CREATOR_ATTR_COOKIE = 'od_creator_attr';
const INTERNAL_LANDING_UTM_SOURCE = 'od_landing';

const HOSTNAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

function readJsonCookie(name: string): Record<string, unknown> | undefined {
  if (typeof document === 'undefined') return undefined;
  try {
    const prefix = `${name}=`;
    const match = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    if (!match) return undefined;
    const raw = decodeURIComponent(match.slice(prefix.length));
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    // fail-open: malformed legacy cookie JSON must never block tracking
    return undefined;
  }
}

function cleanText(value: unknown): string | undefined {
  return typeof value === 'string' ? sanitizeV2ShortText(value, 128) : undefined;
}

function isInternalLandingUtmSource(value: string | undefined): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === INTERNAL_LANDING_UTM_SOURCE;
}

/**
 * Returns true when an existing `od_first_touch` record only reflects an internal
 * landing-to-studio hop (no share/referral and no external UTM) and can be safely
 * healed from an authoritative external first-touch root cookie (`od_attr`,
 * `od_registration_utm`, or `od_creator_attr`).
 */
function isInternalOnlyFirstTouch(firstTouch: V2FirstTouch | undefined): boolean {
  if (!firstTouch) return false;
  if (firstTouch.referrer_kind !== 'internal') return false;
  if (firstTouch.ref_share_id || firstTouch.ref_work_id || firstTouch.referral_code) return false;
  return !firstTouch.utm_source || isInternalLandingUtmSource(firstTouch.utm_source);
}

function parseCreatorCookieUtms(cookie: Record<string, unknown> | undefined): {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  at?: string;
} {
  if (!cookie) return {};
  const result: {
    utm_source?: string;
    utm_medium?: string;
    utm_campaign?: string;
    utm_content?: string;
    utm_term?: string;
    at?: string;
  } = {};
  if (typeof cookie.creatorLink === 'string') {
    try {
      const parsed = new URL(cookie.creatorLink);
      result.utm_source = cleanText(parsed.searchParams.get('utm_source'));
      result.utm_medium = cleanText(parsed.searchParams.get('utm_medium'));
      result.utm_campaign = cleanText(parsed.searchParams.get('utm_campaign'));
      result.utm_content = cleanText(parsed.searchParams.get('utm_content'));
      result.utm_term = cleanText(parsed.searchParams.get('utm_term'));
    } catch {
      // fail-open: malformed creatorLink URL must never block attribution fallback
    }
  }
  if (!result.utm_source) {
    result.utm_source = cleanText(cookie.creatorSource);
  }
  if (typeof cookie.creatorTouchedAt === 'string' && Number.isFinite(Date.parse(cookie.creatorTouchedAt))) {
    result.at = new Date(cookie.creatorTouchedAt).toISOString();
  }
  return result;
}

function classifyLegacyRefHost(refHost: string | undefined, internalHosts: readonly string[]): V2ReferrerKind | undefined {
  if (!refHost) return undefined;
  const trimmed = refHost.trim().toLowerCase();
  if (!trimmed || trimmed.length > 253 || !HOSTNAME_RE.test(trimmed)) return undefined;
  const kind = classifyReferrerKind(`https://${trimmed}/`, internalHosts);
  return kind !== 'direct' && kind !== 'internal' ? kind : undefined;
}

/**
 * Recovers external first-touch acquisition from legacy `.open-design.ai` root cookies
 * written by `od-landing` / `od-router` (`od_attr`, `od_registration_utm`, `od_creator_attr`)
 * when `od_first_touch` is missing or only captured an internal landing hop.
 *
 * Note: `od_attr.ref` stores the external `document.referrer` hostname (never a referral
 * invite code) and is therefore mapped strictly to `referrer_kind`, never `referral_code`.
 */
function readLegacyRootFirstTouch(
  internalHosts: readonly string[],
  fallbackIsoNow: string,
): V2FirstTouch | undefined {
  const odAttr = readJsonCookie(LEGACY_OD_ATTR_COOKIE);
  const regUtm = readJsonCookie(LEGACY_REG_UTM_COOKIE);
  const creator = parseCreatorCookieUtms(readJsonCookie(LEGACY_CREATOR_ATTR_COOKIE));

  const pickExternalSource = (...candidates: Array<string | undefined>): string | undefined =>
    candidates.find((val) => val && !isInternalLandingUtmSource(val));

  const odAttrSource = cleanText(odAttr?.s);
  const allowOdAttrUtm = !isInternalLandingUtmSource(odAttrSource);
  const regSource = cleanText(regUtm?.utmSource);
  const allowRegUtm = !isInternalLandingUtmSource(regSource);
  const creatorSource = creator.utm_source;
  const allowCreatorUtm = !isInternalLandingUtmSource(creatorSource);

  const utm_source = pickExternalSource(odAttrSource, regSource, creatorSource);
  const utm_medium =
    (allowOdAttrUtm ? cleanText(odAttr?.m) : undefined) ??
    (allowRegUtm ? cleanText(regUtm?.utmMedium) : undefined) ??
    (allowCreatorUtm ? creator.utm_medium : undefined);
  const utm_campaign =
    (allowOdAttrUtm ? cleanText(odAttr?.c) : undefined) ??
    (allowRegUtm ? cleanText(regUtm?.utmCampaign) : undefined) ??
    (allowCreatorUtm ? creator.utm_campaign : undefined);
  const utm_content =
    (allowOdAttrUtm ? cleanText(odAttr?.ct) : undefined) ??
    (allowRegUtm ? cleanText(regUtm?.utmContent) : undefined) ??
    (allowCreatorUtm ? creator.utm_content : undefined);
  const utm_term =
    (allowOdAttrUtm ? cleanText(odAttr?.tm) : undefined) ??
    (allowRegUtm ? cleanText(regUtm?.utmTerm) : undefined) ??
    (allowCreatorUtm ? creator.utm_term : undefined);

  const referrerKind = classifyLegacyRefHost(cleanText(odAttr?.ref), internalHosts);
  if (!utm_source && !utm_campaign && !referrerKind) return undefined;

  let at = fallbackIsoNow;
  if (typeof odAttr?.t === 'number' && Number.isFinite(odAttr.t) && odAttr.t > 0) {
    const parsedDate = new Date(odAttr.t);
    if (Number.isFinite(parsedDate.getTime())) at = parsedDate.toISOString();
  } else if (creator.at) {
    at = creator.at;
  }

  return {
    ...(utm_source ? { utm_source } : {}),
    ...(utm_medium ? { utm_medium } : {}),
    ...(utm_campaign ? { utm_campaign } : {}),
    ...(utm_content ? { utm_content } : {}),
    ...(utm_term ? { utm_term } : {}),
    referrer_kind: referrerKind ?? 'other',
    at,
  };
}

interface ResolveFirstTouchInput {
  existing: V2FirstTouch | undefined;
  referrerKind: V2ReferrerKind;
  internalHosts: readonly string[];
  isoNow: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  refShareId?: string;
  refWorkId?: string;
  referralCode?: string;
}

export function resolveFirstTouchForCapture(input: ResolveFirstTouchInput): {
  firstTouch: V2FirstTouch;
  legacyFirstTouch?: V2FirstTouch;
  shouldPersist: boolean;
} {
  const { existing, referrerKind, internalHosts, isoNow } = input;
  const hasExplicitExternalSignal = Boolean(
    (input.utmSource && !isInternalLandingUtmSource(input.utmSource)) ||
      (input.utmCampaign && !isInternalLandingUtmSource(input.utmSource)) ||
      input.refShareId ||
      input.refWorkId ||
      input.referralCode ||
      (referrerKind !== 'direct' && referrerKind !== 'internal'),
  );
  const shouldHealExisting = isInternalOnlyFirstTouch(existing);
  const legacyFirstTouch =
    !existing || shouldHealExisting
      ? readLegacyRootFirstTouch(internalHosts, isoNow)
      : undefined;
  if (legacyFirstTouch && !hasExplicitExternalSignal) {
    return { firstTouch: legacyFirstTouch, legacyFirstTouch, shouldPersist: true };
  }
  if (existing && !(shouldHealExisting && hasExplicitExternalSignal)) {
    return { firstTouch: existing, legacyFirstTouch, shouldPersist: false };
  }
  const includeCandidateUtm = !isInternalLandingUtmSource(input.utmSource);
  const candidate: V2FirstTouch = {
    ...(includeCandidateUtm && input.utmSource ? { utm_source: input.utmSource } : {}),
    ...(includeCandidateUtm && input.utmMedium ? { utm_medium: input.utmMedium } : {}),
    ...(includeCandidateUtm && input.utmCampaign ? { utm_campaign: input.utmCampaign } : {}),
    ...(includeCandidateUtm && input.utmContent ? { utm_content: input.utmContent } : {}),
    ...(includeCandidateUtm && input.utmTerm ? { utm_term: input.utmTerm } : {}),
    ...(input.refShareId ? { ref_share_id: input.refShareId } : {}),
    ...(input.refWorkId ? { ref_work_id: input.refWorkId } : {}),
    ...(input.referralCode ? { referral_code: input.referralCode } : {}),
    referrer_kind: referrerKind,
    at: isoNow,
  };
  return { firstTouch: candidate, legacyFirstTouch, shouldPersist: true };
}

export function buildInternalHosts(currentHost?: string): string[] {
  return ['open-design.ai', 'open-design.app', 'opendesign.ai', 'localhost', '127.0.0.1', ...(currentHost ? [currentHost] : [])];
}

export function resolveAuthHandoffFirstTouch(
  rawFirstTouch: V2FirstTouch | undefined,
  currentHost?: string,
): V2FirstTouch | undefined {
  if (rawFirstTouch && !isInternalOnlyFirstTouch(rawFirstTouch)) {
    return rawFirstTouch;
  }
  const recovered = readLegacyRootFirstTouch(buildInternalHosts(currentHost), new Date().toISOString());
  if (recovered) return recovered;
  if (!rawFirstTouch) return undefined;
  return {
    referrer_kind: rawFirstTouch.referrer_kind,
    at: rawFirstTouch.at,
  };
}
