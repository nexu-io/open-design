import { API_ENV, endpoints } from '../../../../../packages/opentv-shared/api-environment.ts';
import { prismChannelBaseUrl } from '../../../../../packages/opentv-shared/prism-templates.ts';
import type { Locale } from '../i18n/locale.ts';
import type { PricingCampaign } from '../tracking/pricing.ts';

const resourceId = 'f76fe5c9-8406-4024-95ed-2f512d4d11e7';
type Countdown = { label: string; cycleMs: number; centiseconds: boolean };
type OfferCard = {
  title: string;
  heading: string;
  details: { value: string; strong: boolean }[];
};
export type Placement = {
  id: string;
  start: number;
  end: number;
  label: string;
  cta: string;
  closeLabel: string;
  tracking?: PricingCampaign;
  countdown?: Countdown;
  offer?: { lead: string; rest: string };
  card?: OfferCard;
  lines: string[];
};
export type HomePlacements = { banner?: Placement; modal?: Placement; nextChangeAt?: number };

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function text(value: unknown) {
  return typeof value === 'string' && value.length <= 640 && !/[<>]/.test(value) ? value.trim() : '';
}

// Only parse the fixed Prism copy slots. No markup, attributes, media or
// destinations from the response enter the DOM, even in a detached document.
function copySlots(value: unknown) {
  return typeof value === 'string' && value.length <= 8192
    ? value.trim().replace(/<(div|h2|p|strong|span|b) style="[^"<>]*">/g, '<$1>')
      .replace(/<br\s*\/?>/g, '\n').replaceAll('&nbsp;', '\u00a0')
    : '';
}

function readCard(body: string): OfferCard | undefined {
  const match = /^<div><div>([^<>]+)<\/div><h2>([^<>]+)<\/h2><p>([\s\S]+)<\/p><\/div>$/.exec(body);
  if (!match) return;
  const title = text(match[1]);
  const heading = text(match[2]);
  const parts = match[3].split(/<strong>([^<>]+)<\/strong>/g);
  if (!title || !heading || !text(parts.join('')) || parts.length > 17) return;
  return { title, heading, details: parts.map((value, i) => ({ value, strong: i % 2 === 1 })) };
}

function readCountdown(input: unknown, modal: boolean): Countdown | undefined {
  const settings = object(input);
  const seconds = settings.cycleSeconds;
  const label = text(settings.label);
  if (!label || settings.enabled !== true) return;
  const cycleMs = typeof seconds === 'number' && Number.isSafeInteger(seconds) &&
    seconds >= 60 && seconds <= 86400 ? seconds * 1000 : 0;
  return { label, cycleMs, centiseconds: modal && settings.showCentiseconds === true };
}

export function remainingMs(item: Placement, now: number) {
  const cycle = item.countdown?.cycleMs;
  const total = Math.max(0, item.end - now);
  return cycle ? Math.min(total, cycle - Math.max(0, now - item.start) % cycle) : total;
}

// Shared placements also target websites. The client accepts explicitly targeted,
// time-bounded offers only. Do not render arbitrary HTML, media or remote URLs.
function readItem(value: unknown, modal: boolean, now: number): Placement | undefined {
  const item = object(value);
  if (item.enabled !== true || !Array.isArray(item.apps) || !item.apps.includes('opentv')) return;
  const id = text(item.id);
  const start = Date.parse(text(item.startsAt));
  const end = Date.parse(text(item.endsAt));
  if (!/^[a-z0-9_-]{1,80}$/.test(id) || !(start < end && now < end)) return;
  const label = text(modal ? item.dialogLabel : item.ariaLabel);
  const cta = text(object(item.cta).label);
  if (!label || !cta) return;
  // Keep arbitrary Prism keys and copy out of analytics.
  const campaignId = object(item.tracking).campaignId;
  const tracking: Placement['tracking'] = campaignId === 'seedance_26_launch' ? { option_value: campaignId } : undefined;
  const placement = {
    id, start, end, label, cta, tracking, closeLabel: text(item.closeLabel),
    countdown: readCountdown(item.countdown, modal),
  };
  if (!modal) {
    const match = /^<span><b>([^<>]+)<\/b>([^<>]*)<\/span>$/.exec(copySlots(item.contentHtml));
    const offer = match && text(match[1] + match[2]) ? { lead: match[1], rest: match[2] } : undefined;
    return { ...placement, lines: [], offer };
  }
  const body = copySlots(item.bodyHtml);
  const card = readCard(body);
  if (card) return { ...placement, lines: [], card };
  // Preserve the existing plain paragraph format for earlier placements.
  if (!/^(?:<p>[^<>]+<\/p>\s*){1,4}$/.test(body)) return;
  const lines = Array.from(body.matchAll(/<p>([^<>]+)<\/p>/g), m => text(m[1]));
  if (lines.some(line => !line)) return;
  return { ...placement, lines };
}

export function selectPlacements(content: unknown, now: number): HomePlacements {
  let nextChangeAt = Infinity;
  const first = (field: string) => {
    const { items } = object(object(content)[field]);
    if (!Array.isArray(items)) return;
    for (const value of items) {
      const result = readItem(value, field === 'modals', now);
      if (!result) continue;
      // A future offer can preempt an active one only if it precedes it in Prism.
      if (result.start > now) {
        nextChangeAt = Math.min(nextChangeAt, result.start);
        continue;
      }
      nextChangeAt = Math.min(nextChangeAt, result.end);
      return result;
    }
  };
  const selected: HomePlacements = { banner: first('topNotices'), modal: first('modals') };
  if (Number.isFinite(nextChangeAt)) selected.nextChangeAt = nextChangeAt;
  return selected;
}

export async function readHomePlacements(language: Locale, signal: AbortSignal, request: (url: string, init: RequestInit) => Promise<Response>) {
  const locale = language.split('-')[0];
  const url = prismChannelBaseUrl(endpoints.prism, resourceId) + locale + '.json';
  const res = await request(url, {
    credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(4500)]),
  });
  if (!res.ok) return;
  const envelope = object(await res.json());
  const env = API_ENV === 'test' ? 'dev' : 'prod';
  if (envelope.resourceId !== resourceId || envelope.environment !== env ||
      envelope.channel !== 'default' || envelope.locale !== locale) return;
  return envelope.content;
}
