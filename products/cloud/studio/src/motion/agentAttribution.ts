import { LANDING_UTM_KEYS } from '../../../tracking/landing-attribution.ts';
import { readLoginCampaign, type LoginCampaign } from './loginReferral';
import type { V2ReferrerKind } from '../../../tracking/v2/enums.ts';
import {
  readTrackingRuntimeConfigFromDocument,
  type BrowserTrackingRuntimeConfig,
} from '../../../shared/tracking-runtime-config.ts';

export interface V2FirstTouch {
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  utm_content?: string;
  utm_term?: string;
  ref_share_id?: string;
  ref_work_id?: string;
  referral_code?: string;
  referrer_kind?: V2ReferrerKind;
  at?: string;
}

const FIRST = 'od_first_attribution';
const PROMOTION = 'od_registration_utm';
const CREATOR = 'od_creator_attr';
const MARKETING_HOSTS = ['open-design.ai', 'www.open-design.ai', 'go.open-design.ai', 'router.open-design.ai', 'apps.open-design.ai'];
const fields = {
  utm_source: 'utmSource', utm_medium: 'utmMedium', utm_campaign: 'utmCampaign',
  utm_content: 'utmContent', utm_term: 'utmTerm',
} as const;
type Campaign = Partial<Record<typeof fields[keyof typeof fields], string>>;
type Cookie = Record<string, unknown>;

export function isAgentLanding(): boolean {
  if (typeof window === 'undefined' || !window.location) return false;
  const { origin, pathname } = window.location;
  return (origin === 'https://apps.open-design.ai' && /^\/agent\/?$/.test(pathname)) ||
    (origin === 'https://open-design.ai' && /^\/studio\/agent\/?$/.test(pathname));
}

function marketingFields(input?: LoginCampaign): Campaign {
  const result: Campaign = {};
  for (const key of LANDING_UTM_KEYS) {
    const value = input?.[key];
    if (value) result[fields[key]] = value;
  }
  return result;
}

function marketingTouch(input?: Cookie): LoginCampaign {
  const raw: Cookie = {};
  for (const key of LANDING_UTM_KEYS) raw[key] = input?.[fields[key]] ?? input?.[key];
  return readLoginCampaign(raw) ?? {};
}

function isCreator({ utmSource, utmMedium }: Campaign): boolean {
  return !!utmSource && /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,149}$/.test(utmSource) &&
    (utmSource.startsWith('creator_') || utmMedium === 'creator');
}

function creatorCampaign(cookie: Cookie | undefined): Campaign | undefined {
  if (typeof cookie?.creatorLink !== 'string' || cookie.creatorLink.length > 480) return;
  try {
    const url = new URL(cookie.creatorLink);
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash ||
        !MARKETING_HOSTS.includes(url.hostname) || url.searchParams.get('utm_source') !== cookie.creatorSource) return;
    for (const [key, value] of url.searchParams) {
      if (!Object.hasOwn(fields, key) || value.length > 150) return;
    }
    const utm = marketingFields(readLoginCampaign(url.searchParams));
    if (isCreator(utm)) return utm;
  } catch {
    // fail-open: A damaged marketing cookie must not prevent sign-in or a fresh acquisition.
    return undefined;
  }
}

function capturedTime(value: unknown): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) return NaN;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 19) === value.slice(0, 19) ? time : NaN;
}

interface Cookies {
  read(name: string): Cookie | undefined;
  write(name: string, value: string, seconds: number): void;
  ttl: number;
}

/** AMR has independent first-visit, first-promotion and first-creator records. Never combine their fields. */
export function captureAgentAttribution(
  first: V2FirstTouch | undefined,
  cookies: Cookies,
  runtime: BrowserTrackingRuntimeConfig | null,
  landing: LoginCampaign | undefined,
  now = new Date(),
): LoginCampaign | undefined {
  const original = first && marketingTouch({ ...first });
  if (!isAgentLanding()) return original;
  const config = runtime ?? readTrackingRuntimeConfigFromDocument();
  if (config?.enabled === false || (config?.env && config.env !== 'production')) return original;

  const nowMs = now.getTime();
  const remainingMs = (time: number) => time + cookies.ttl * 1000 - nowMs;
  const valid = (time: number) => time <= nowMs && remainingMs(time) >= 1000;
  const write = (name: string, value: Cookie, time: number) => {
    const seconds = Math.floor(remainingMs(time) / 1000);
    if (seconds > 0) cookies.write(name, JSON.stringify(value), seconds);
  };
  const snapshot = cookies.read(FIRST);
  const savedCreator = cookies.read(CREATOR);
  const creatorTime = capturedTime(savedCreator?.creatorTouchedAt);
  const creator = creatorCampaign(savedCreator);
  const incoming = marketingFields(landing);
  const previousTime = capturedTime(first?.at);
  const previous = marketingFields(original);
  const snapshotTime = capturedTime(snapshot?.capturedAt);
  const hasSnapshot = snapshot?.v === 1 && (!Number.isFinite(snapshotTime) || remainingMs(snapshotTime) >= 1000);
  const saved = hasSnapshot && valid(snapshotTime) ? marketingFields(marketingTouch(snapshot)) : {};
  const touches = [
    { utm: saved, time: snapshotTime, link: historicalLanding(snapshot) },
    { utm: previous, time: previousTime, link: undefined },
    { utm: incoming, time: nowMs, link: new URL(window.location.pathname, window.location.origin) },
  ].filter(touch => valid(touch.time)).sort((a, b) => a.time - b.time);
  const promotion = touches.find(({ utm }) => utm.utmSource || utm.utmCampaign);
  // The pending promotion has no timestamp. Preserve it, but never use it to seed another cookie.
  if (promotion && !cookies.read(PROMOTION)) {
    write(PROMOTION, promotion.utm, promotion.time);
  }
  if (!hasSnapshot && promotion) {
    const historical = valid(previousTime);
    const time = historical ? previousTime : nowMs;
    write(FIRST, {
      v: 1, ...(historical ? previous : {
        surface: 'cloud_web', landingHost: window.location.hostname, landingPath: window.location.pathname, ...incoming,
      }), capturedAt: new Date(time).toISOString(),
    }, time);
  }

  // A v2 touch has no landing URL. Only build a creator link from a known landing.
  const acquisition = touches.find(({ utm, link }) => link && isCreator(utm));
  const hasCreator = creator && creatorTime <= nowMs + 60_000 && remainingMs(creatorTime) >= 1000;
  if (acquisition?.link && !hasCreator) {
    const { utm, time, link } = acquisition;
    for (const key of LANDING_UTM_KEYS) {
      const value = utm[fields[key]];
      if (value) link.searchParams.set(key, value);
    }
    if (link.href.length <= 480) {
      write(CREATOR, {
        creatorSource: utm.utmSource, creatorLink: link.href, creatorTouchedAt: new Date(time).toISOString(),
      }, time);
    }
  }

  const fallback = (valid(creatorTime) && creator) || promotion?.utm || touches.find(({ utm }) => Object.keys(utm).length)?.utm;
  return fallback && marketingTouch(fallback);
}

function historicalLanding(snapshot?: Cookie) {
  const host = snapshot?.landingHost;
  const path = snapshot?.landingPath;
  if (typeof host !== 'string' || !MARKETING_HOSTS.includes(host) ||
      typeof path !== 'string' || !/^\/(?!\/)[A-Za-z0-9_./-]*$/.test(path)) return;
  return new URL('https://' + host + path);
}
