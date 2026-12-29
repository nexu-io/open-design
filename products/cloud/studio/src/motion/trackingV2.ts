/**
 * OpenDesign Tracking v2 — Browser Client SDK (Direct Replacement for Cloud Web).
 *
 * Implements all 5 client-side v2 events (`page_viewed`, `element_viewed`,
 * `element_clicked`, `search_finished`, `work_load_finished`) with:
 * - `.open-design.ai` root-domain `od_device_id` cookie (NEVER rotated on sign-out / account switch)
 * - 30-day write-once `od_first_touch` and share-refreshed `od_last_touch` cookies (aligned with AMR)
 * - `visit_id` with 30-minute inactivity and calendar-day boundary reset
 * - Per-visit `element_viewed` deduplication & `hook_id` <-> `entry_id` pairing
 * - Route-level `page_viewed` deduplication (prevents duplicate page views on tab switches)
 * - Strict privacy & opt-out compliance (`navigator.doNotTrack === '1'` and explicit user opt-out)
 */

import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  V2_COOKIE_NAMES,
  V2_HEADER_NAMES,
} from '../../../tracking/v2/enums.ts';
import type {
  V2ClientEventName,
  V2HookId,
  V2Page,
  V2PageScene,
  V2ReferrerKind,
  V2Studio,
  V2WorkType,
} from '../../../tracking/v2/enums.ts';
import {
  classifyReferrerKind,
  deterministicV2EventId,
  generateRandomUuid,
  normalizeHookId,
  normalizeStudio,
  normalizeWorkType,
  sanitizeAppCommit,
  sanitizeSearchQuery,
  sanitizeV2EntityId,
  sanitizeSnakeEnum,
  sanitizeV2ShortText,
  sanitizeV2Uuid,
} from '../../../tracking/v2/contract.ts';
import type {
  V2ElementClickedProps,
  V2ElementViewedProps,
  V2PageViewedProps,
  V2SearchFinishedProps,
  V2WorkLoadFinishedProps,
} from '../../../tracking/v2/contract.ts';
import { captureAgentAttribution, type V2FirstTouch } from './agentAttribution';
import {
  readTrackingRuntimeConfigFromDocument,
  type BrowserTrackingRuntimeConfig,
} from '../../../shared/tracking-runtime-config.ts';
import {
  buildInternalHosts,
  resolveAuthHandoffFirstTouch,
  resolveFirstTouchForCapture,
} from './trackingV2LegacyFirstTouch.ts';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { appendLoginCampaign, readLoginCampaign, type LoginCampaign } from './loginReferral';

const THIRTY_DAYS_SEC = 30 * 24 * 60 * 60;
const ONE_YEAR_SEC = 365 * 24 * 60 * 60;
const AUTH_CTX_TTL_SEC = 30 * 60;
const VISIT_INACTIVITY_MS = 30 * 60 * 1000;
const MAX_COOKIE_VALUE_LENGTH = 3_800;
const MAX_QUEUE_SIZE = 64;
const FLUSH_BATCH_SIZE = 20;
const FLUSH_DEBOUNCE_MS = 1_500;

const DEVICE_STORAGE_KEY = 'openmotion:tracking:device_id';
const VISIT_ID_STORAGE_KEY = 'od_v2_visit_id';
const VISIT_TS_STORAGE_KEY = 'od_v2_visit_ts';
const VISIT_DAY_STORAGE_KEY = 'od_v2_visit_day';
const VISIT_UTM_STORAGE_KEY = 'od_v2_visit_utm';
const AUTH_CONTEXT_COOKIE = 'od_v2_auth_ctx';

export type V2TrackStatus = 'queued' | 'duplicate' | 'invalid' | 'full' | 'disabled';
export type V2FlushStatus = 'accepted' | 'retry' | 'drop' | 'disabled' | 'empty';

export type { V2FirstTouch } from './agentAttribution';

export interface V2LastTouch {
  ref_share_id?: string;
  ref_work_id?: string;
  at?: string;
}

export interface V2AuthContextCookie {
  surface: 'cloud_web';
  device_id?: string;
  studio?: V2Studio;
  work_type?: V2WorkType;
  hook_id?: V2HookId;
  entry_id?: string;
  attempt_id?: string;
  test_run_id?: string;
}

export interface V2ClientEventContext {
  studio?: V2Studio | string;
  workType?: V2WorkType | string;
  traceId?: string;
}

export interface V2ClientPacket {
  event_id: string;
  event_name: V2ClientEventName;
  schema_version: typeof TRACKING_V2_SCHEMA_VERSION;
  occurred_at: string;
  emitter: 'client';
  product: typeof TRACKING_V2_PRODUCT;
  surface: 'cloud_web';
  app_version: string;
  app_commit: string;
  test_run_id?: string;
  trace_id?: string;
  studio: V2Studio;
  work_type: V2WorkType;
  device_id: string;
  visit_id: string;
  locale: string | null;
  timezone: string | null;
  utc_offset_minutes: number | null;
  properties: Record<string, unknown>;
}

let protocolActive = false;
let sinkEnabled = false;
let userOptedOut = false;
let runtimeConfigState: BrowserTrackingRuntimeConfig | null = null;
let endpointUrl = '/motion-api/tracking';
interface VisitScopedUtm {
  visitId: string;
  landing?: LoginCampaign;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
}

export interface V2ActivePageContext {
  readonly page: V2Page;
  readonly scene?: V2PageScene;
  readonly studio: V2Studio;
  readonly workType: V2WorkType;
}

let memoryDeviceId: string | null = null;
let memoryVisit: { id: string; lastActiveMs: number; day: string } | null = null;
let memoryVisitUtm: VisitScopedUtm | null = null;
let lastPageArrivalKey: string | null = null;
let activePage: V2Page | undefined;
let activePageScene: V2PageScene | undefined;
let activeStudio: V2Studio | undefined;
let activeWorkType: V2WorkType | undefined;
let flushInFlight: Promise<V2FlushStatus> | null = null;
let activeRequest: { controller: AbortController; guestHome: boolean } | null = null;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let queueGeneration = 0;
let documentHydrationAttempted = false;

interface TrackingV2SessionIdentity {
  readonly known: boolean;
  readonly signedIn: boolean;
  readonly accountId: string | null;
  readonly workspaceId: string | null;
}

let currentSessionIdentity: TrackingV2SessionIdentity = {
  known: false,
  signedIn: false,
  accountId: null,
  workspaceId: null,
};
let queuedSessionIdentity: TrackingV2SessionIdentity | null = null;
let identityPending = false;

function hasIdentitySensitiveEntityProps(properties: Record<string, unknown>): boolean {
  return (
    typeof properties.work_id === 'string' ||
    typeof properties.export_id === 'string' ||
    typeof properties.turn_id === 'string'
  );
}

/**
 * Pre-hydration entity filtering applies to non-`page_viewed` events so cached UI actions
 * (`element_clicked`, `element_viewed`, `work_load_finished`) cannot be retroactively stamped
 * onto a newly hydrated account, while live-URL `page_viewed` arrivals (emitted solely by
 * `WorkspaceFrame.tsx` from the browser URL) still queue and defer flush until identity resolves.
 */
function isIdentitySensitivePreHydrationEvent(
  eventName: V2ClientEventName,
  properties: Record<string, unknown>,
): boolean {
  return eventName !== 'page_viewed' && hasIdentitySensitiveEntityProps(properties);
}

const queue: V2ClientPacket[] = [];
const seenViewsByVisit = new Map<string, Map<string, string | null>>();
const activationListeners = new Set<() => void>();

export function onTrackingV2Activated(listener: () => void): () => void {
  activationListeners.add(listener);
  return () => {
    activationListeners.delete(listener);
  };
}

function notifyTrackingV2Activated(): void {
  for (const listener of [...activationListeners]) {
    try {
      listener();
    } catch {
      // Never let a tracking listener crash the host UI.
    }
  }
}

function clearFlushTimer(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

function hydrateFromDocumentIfNeeded(): void {
  if (runtimeConfigState !== null || documentHydrationAttempted) return;
  documentHydrationAttempted = true;
  const injected = readTrackingRuntimeConfigFromDocument();
  if (injected) {
    configureTrackingV2(injected);
  }
}

function isBrowserDnt(): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    return (
      navigator.doNotTrack === '1' ||
      (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
    );
  } catch {
    return false;
  }
}

function readCookie(name: string): string | undefined {
  if (typeof document === 'undefined') return undefined;
  try {
    const prefix = `${name}=`;
    const match = document.cookie
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith(prefix));
    if (!match) return undefined;
    const raw = match.slice(prefix.length);
    return raw ? decodeURIComponent(raw) : undefined;
  } catch {
    return undefined;
  }
}

function writeCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  try {
    const encoded = encodeURIComponent(value);
    if (encoded.length > MAX_COOKIE_VALUE_LENGTH) return;
    const hostname = window.location?.hostname ?? '';
    const domain = /(^|\.)open-design\.ai$/i.test(hostname) ? '; Domain=open-design.ai' : '';
    const secure = window.location?.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${name}=${encoded}; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax${domain}${secure}`;
  } catch {
    // Cookies are best-effort and must never interrupt browsing.
  }
}

function parseJsonCookie<T extends Record<string, unknown>>(name: string): T | undefined {
  const raw = readCookie(name);
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as T;
    }
  } catch {
    // Ignore malformed cookie JSON.
  }
  return undefined;
}

const attributionCookies = { read: parseJsonCookie, write: writeCookie, ttl: THIRTY_DAYS_SEC };

function localCalendarDay(now: Date): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the persistent browser UUID `device_id` stored in `.open-design.ai` root-domain
 * cookie `od_device_id` (plus localStorage fallback). NEVER reset or rotated on logout,
 * account switch, or arbitrary URL navigation.
 *
 * `adoptCandidate` is only accepted when no persisted `device_id` exists yet (first-visit
 * cross-domain handoff from a trusted first-party origin).
 */
export function getOrCreateV2DeviceId(adoptCandidate?: string): string {
  const fromCookie = sanitizeV2Uuid(readCookie(V2_COOKIE_NAMES.deviceId));
  if (fromCookie) {
    memoryDeviceId = fromCookie;
    return fromCookie;
  }

  let fromStorage: string | undefined;
  try {
    fromStorage = sanitizeV2Uuid(window.localStorage?.getItem(DEVICE_STORAGE_KEY) ?? undefined);
  } catch {
    fromStorage = undefined;
  }
  if (fromStorage) {
    memoryDeviceId = fromStorage;
    writeCookie(V2_COOKIE_NAMES.deviceId, fromStorage, ONE_YEAR_SEC);
    return fromStorage;
  }

  if (memoryDeviceId) {
    writeCookie(V2_COOKIE_NAMES.deviceId, memoryDeviceId, ONE_YEAR_SEC);
    return memoryDeviceId;
  }

  const adopted = sanitizeV2Uuid(adoptCandidate);
  const resolved = adopted ?? generateRandomUuid();
  memoryDeviceId = resolved;
  writeCookie(V2_COOKIE_NAMES.deviceId, resolved, ONE_YEAR_SEC);
  try {
    window.localStorage?.setItem(DEVICE_STORAGE_KEY, resolved);
  } catch {
    // Ignore storage restrictions.
  }
  return resolved;
}

/**
 * Returns the current `visit_id` (UUID), rotating after 30 minutes of inactivity or calendar day rollover.
 */
export function getV2VisitId(now: Date = new Date()): string {
  const nowMs = now.getTime();
  const today = localCalendarDay(now);

  let storedId = memoryVisit?.id;
  let storedTs = memoryVisit?.lastActiveMs;
  let storedDay = memoryVisit?.day;

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const sId = sanitizeV2Uuid(window.sessionStorage.getItem(VISIT_ID_STORAGE_KEY) ?? undefined);
      const sTs = Number(window.sessionStorage.getItem(VISIT_TS_STORAGE_KEY) ?? '');
      const sDay = window.sessionStorage.getItem(VISIT_DAY_STORAGE_KEY) ?? '';
      if (sId && Number.isFinite(sTs) && sDay) {
        storedId = sId;
        storedTs = sTs;
        storedDay = sDay;
      }
    }
  } catch {
    // Fallback to in-memory visit state.
  }

  const expired =
    !storedId ||
    !storedTs ||
    !storedDay ||
    storedDay !== today ||
    nowMs - storedTs >= VISIT_INACTIVITY_MS;

  const visitId = expired ? generateRandomUuid() : storedId!;
  memoryVisit = { id: visitId, lastActiveMs: nowMs, day: today };

  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      window.sessionStorage.setItem(VISIT_ID_STORAGE_KEY, visitId);
      window.sessionStorage.setItem(VISIT_TS_STORAGE_KEY, String(nowMs));
      window.sessionStorage.setItem(VISIT_DAY_STORAGE_KEY, today);
    }
  } catch {
    // Ignore restricted sessionStorage.
  }

  if (expired) {
    // Bound memory map size across long sessions.
    if (seenViewsByVisit.size > 8) {
      const oldest = seenViewsByVisit.keys().next().value;
      if (oldest !== undefined) seenViewsByVisit.delete(oldest);
    }
  }

  return visitId;
}

export function readV2FirstTouch(): V2FirstTouch | undefined {
  return parseJsonCookie<Record<string, unknown>>(V2_COOKIE_NAMES.firstTouch) as V2FirstTouch | undefined;
}

export function readV2LastTouch(): V2LastTouch | undefined {
  return parseJsonCookie<Record<string, unknown>>(V2_COOKIE_NAMES.lastTouch) as V2LastTouch | undefined;
}

export function readV2ShareReferral(): { refShareId?: string } {
  if (!isTrackingV2Active() || typeof window === 'undefined') return {};
  const query = new URLSearchParams(window.location.search).get('od_ref_share');
  for (const candidate of [query, readV2LastTouch()?.ref_share_id, readV2FirstTouch()?.ref_share_id]) {
    const refShareId = typeof candidate === 'string' ? sanitizeV2EntityId(candidate) : undefined;
    if (refShareId) return { refShareId };
  }
  return {};
}

export function writeV2AuthContext(ctx: Omit<V2AuthContextCookie, 'surface'>): void {
  const payload: V2AuthContextCookie = {
    surface: 'cloud_web',
    ...(ctx.device_id ? { device_id: ctx.device_id } : {}),
    ...(ctx.studio ? { studio: ctx.studio } : {}),
    ...(ctx.work_type ? { work_type: ctx.work_type } : {}),
    ...(ctx.hook_id ? { hook_id: ctx.hook_id } : {}),
    ...(ctx.entry_id ? { entry_id: ctx.entry_id } : {}),
    ...(ctx.attempt_id ? { attempt_id: ctx.attempt_id } : {}),
    ...(ctx.test_run_id ? { test_run_id: ctx.test_run_id } : {}),
  };
  writeCookie(AUTH_CONTEXT_COOKIE, JSON.stringify(payload), AUTH_CTX_TTL_SEC);
}

function writeVisitScopedUtm(record: VisitScopedUtm | null): void {
  try {
    writeStorage('session', VISIT_UTM_STORAGE_KEY, record && JSON.stringify(record));
    memoryVisitUtm = null;
  } catch {
    // A newer in-memory capture takes precedence over stale data after a failed write.
    memoryVisitUtm = record;
  }
}

function readVisitScopedUtm(visitId?: string): VisitScopedUtm | undefined {
  let stored = memoryVisitUtm;
  if (!stored) {
    try {
      const raw = readStorage('session', VISIT_UTM_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (!parsed || typeof parsed.visitId !== 'string') {
        writeVisitScopedUtm(null);
        return;
      }
      stored = {
        visitId: parsed.visitId,
        landing: readLoginCampaign(parsed.landing),
        utmSource: typeof parsed.utmSource === 'string' ? sanitizeV2ShortText(parsed.utmSource) : undefined,
        utmMedium: typeof parsed.utmMedium === 'string' ? sanitizeV2ShortText(parsed.utmMedium) : undefined,
        utmCampaign: typeof parsed.utmCampaign === 'string' ? sanitizeV2ShortText(parsed.utmCampaign) : undefined,
        utmContent: typeof parsed.utmContent === 'string' ? sanitizeV2ShortText(parsed.utmContent) : undefined,
        utmTerm: typeof parsed.utmTerm === 'string' ? sanitizeV2ShortText(parsed.utmTerm) : undefined,
      };
    } catch (error) {
      if (error instanceof SyntaxError) writeVisitScopedUtm(null);
      return;
    }
  }
  // An auth lookup should not extend an ordinary, unattributed visit.
  if (!visitId && !stored.landing) return;
  if (stored.visitId !== (visitId ?? getV2VisitId())) {
    writeVisitScopedUtm(null);
    return;
  }
  return stored;
}

function pageUtm(landing?: LoginCampaign) {
  const utmSource = sanitizeV2ShortText(landing?.utm_source);
  const utmMedium = sanitizeV2ShortText(landing?.utm_medium);
  const utmCampaign = sanitizeV2ShortText(landing?.utm_campaign);
  const utmContent = sanitizeV2ShortText(landing?.utm_content);
  const utmTerm = sanitizeV2ShortText(landing?.utm_term);
  return { utmSource, utmMedium, utmCampaign, utmContent, utmTerm };
}

export function captureVisitCampaign(landing: LoginCampaign, now = new Date()) {
  const campaign = pageUtm(landing);
  if (!isV2AttributionSuppressed()) writeVisitScopedUtm({ ...campaign, visitId: getV2VisitId(now), landing });
  return campaign;
}

export interface CapturedV2Attribution {
  deviceId: string;
  firstTouch?: V2FirstTouch;
  lastTouch?: V2LastTouch;
  referrerKind: V2ReferrerKind;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  refShareId?: string;
  refWorkId?: string;
  referralCode?: string;
}

/**
 * Captures dual-track attribution cookies (`od_device_id`, write-once 30-day `od_first_touch`,
 * share-refreshed `od_last_touch`) from the current URL & document referrer.
 */
export function captureV2AttributionFromLocation(
  search = typeof window !== 'undefined' ? window.location.search : '',
  referrer = typeof document !== 'undefined' ? document.referrer : '',
  now: Date = new Date(),
): CapturedV2Attribution {
  const params = new URLSearchParams(search);
  const landing = readLoginCampaign(params);
  const query = (...names: string[]): string | undefined => {
    for (const name of names) {
      const val = params.get(name)?.trim();
      if (val) return val;
    }
    return undefined;
  };

  const suppressed = isBrowserDnt() || userOptedOut;
  let firstTouch = readV2FirstTouch();
  if (!suppressed) {
    captureAgentAttribution(firstTouch, attributionCookies, runtimeConfigState, landing, now);
  }
  const internalHosts = buildInternalHosts(typeof window !== 'undefined' ? window.location.hostname : undefined);
  const referrerKind = classifyReferrerKind(referrer, internalHosts);

  const { utmSource, utmMedium, utmCampaign, utmContent, utmTerm } = pageUtm(landing);
  const refShareId = sanitizeV2EntityId(query('od_ref_share'));
  const refWorkId = sanitizeV2EntityId(query('od_ref_work'));
  const referralCode = landing?.referral_code;

  if (suppressed) {
    return {
      deviceId: '',
      firstTouch,
      lastTouch: readV2LastTouch(),
      referrerKind,
      utmSource,
      utmMedium,
      utmCampaign,
      utmContent,
      utmTerm,
      refShareId,
      refWorkId,
      referralCode,
    };
  }

  // Only adopt a query `device_id` on a trusted first-party handoff (and never rotate an existing persisted ID).
  const trustedDeviceCandidate = referrerKind === 'internal' ? query('device_id', 'od_device_id') : undefined;
  const deviceId = getOrCreateV2DeviceId(trustedDeviceCandidate);

  const isoNow = now.toISOString();
  const { firstTouch: resolvedFirstTouch, legacyFirstTouch, shouldPersist } = resolveFirstTouchForCapture({
    existing: firstTouch, referrerKind, internalHosts, isoNow,
    utmSource: landing?.utm_source, utmMedium: landing?.utm_medium, utmCampaign: landing?.utm_campaign,
    utmContent: landing?.utm_content, utmTerm: landing?.utm_term, refShareId, refWorkId, referralCode,
  });
  firstTouch = resolvedFirstTouch;
  if (shouldPersist) {
    writeCookie(V2_COOKIE_NAMES.firstTouch, JSON.stringify(firstTouch), THIRTY_DAYS_SEC);
  }

  let lastTouch = readV2LastTouch();
  if (refShareId || refWorkId) {
    const nextLastTouch: V2LastTouch = {
      ...(refShareId ? { ref_share_id: refShareId } : {}),
      ...(refWorkId ? { ref_work_id: refWorkId } : {}),
      at: isoNow,
    };
    writeCookie(V2_COOKIE_NAMES.lastTouch, JSON.stringify(nextLastTouch), THIRTY_DAYS_SEC);
    lastTouch = nextLastTouch;
  }

  const queryTestRunId = sanitizeV2Uuid(query('test_run_id'));
  if (queryTestRunId && runtimeConfigState?.env === 'test') {
    writeCookie(V2_COOKIE_NAMES.testRunId, queryTestRunId, AUTH_CTX_TTL_SEC);
  }

  // Propagate landing UTM parameters across in-tab SPA route transitions within the same
  // `visit_id` (30m inactivity / calendar-day rollover) so downstream pages such as Home/Explore
  // and Super Agent retain agent-launch attribution without mutating `od_first_touch` or leaking
  // across separate browser tabs.
  const existingVisitUtm = landing ? undefined : readVisitScopedUtm(getV2VisitId(now));
  const legacyLanding: LoginCampaign | undefined =
    !landing && !existingVisitUtm && referrerKind === 'internal' && legacyFirstTouch?.utm_source
      ? {
          utm_source: legacyFirstTouch.utm_source,
          ...(legacyFirstTouch.utm_medium ? { utm_medium: legacyFirstTouch.utm_medium } : {}),
          ...(legacyFirstTouch.utm_campaign ? { utm_campaign: legacyFirstTouch.utm_campaign } : {}),
          ...(legacyFirstTouch.utm_content ? { utm_content: legacyFirstTouch.utm_content } : {}),
          ...(legacyFirstTouch.utm_term ? { utm_term: legacyFirstTouch.utm_term } : {}),
        }
      : undefined;
  const campaign = landing ? captureVisitCampaign(landing, now) : legacyLanding ? captureVisitCampaign(legacyLanding, now) : existingVisitUtm;

  return {
    deviceId, firstTouch, lastTouch, referrerKind,
    utmSource: campaign?.utmSource, utmMedium: campaign?.utmMedium,
    utmCampaign: campaign?.utmCampaign, utmContent: campaign?.utmContent,
    utmTerm: campaign?.utmTerm, refShareId, refWorkId, referralCode,
  };
}

export function isV2AttributionSuppressed(): boolean {
  return isBrowserDnt() || userOptedOut || runtimeConfigState?.enabled === false;
}

/**
 * Appends Tracking v2 cross-repo login/checkout handoff parameters to a URLSearchParams object
 * (and writes `od_v2_auth_ctx` cookie when on `.open-design.ai`).
 */
export function appendV2AuthHandoffParams(
  params: URLSearchParams,
  options?: {
    hookId?: string;
    entryId?: string;
    deviceId?: string;
    suppressDeviceId?: boolean;
    studio?: string;
    workType?: string;
  },
): void {
  params.set('surface', 'cloud_web');
  const suppressed = Boolean(options?.suppressDeviceId) || isV2AttributionSuppressed();
  if (suppressed) {
    // The same-origin login route would otherwise recover a stale device cookie.
    params.set('tracking', 'off');
    return;
  }
  const deviceId = sanitizeV2Uuid(options?.deviceId) ??
    (typeof window !== 'undefined' ? getOrCreateV2DeviceId() : undefined);
  if (deviceId) params.set('device_id', deviceId);

  const hookId = normalizeHookId(options?.hookId);
  const entryId = hookId ? sanitizeV2EntityId(options?.entryId) ?? generateRandomUuid() : undefined;
  if (hookId) params.set('hook_id', hookId);
  if (entryId) params.set('entry_id', entryId);

  const testRunId = resolveActiveTestRunId();
  if (testRunId) params.set('test_run_id', testRunId);

  const studio = options?.studio ? normalizeStudio(options.studio) : undefined;
  const workType = options?.workType ? normalizeWorkType(options.workType) : undefined;
  if (studio && studio !== 'none') params.set('studio', studio);
  if (workType && workType !== 'none') params.set('work_type', workType);

  writeV2AuthContext({
    device_id: deviceId, studio, work_type: workType, hook_id: hookId, entry_id: entryId, test_run_id: testRunId,
  });
  const { refShare, refWork, campaign } = readV2LoginAttribution();
  if (refShare && !params.has('od_ref_share')) params.set('od_ref_share', refShare);
  if (refWork && !params.has('od_ref_work')) params.set('od_ref_work', refWork);
  appendLoginCampaign(params, campaign);
}

function readLoginVisit() {
  const current = typeof window !== 'undefined' ? readLoginCampaign(new URLSearchParams(window.location.search)) : undefined;
  return { current, campaign: current ?? readVisitScopedUtm()?.landing };
}

// Choosing a sign-in surface must not capture a marketing touch or reuse a historical invitation.
export function hasV2LoginInvitation(): boolean {
  if (isV2AttributionSuppressed()) return false;
  return Boolean(readLoginVisit().campaign?.referral_code);
}

export function readV2LoginAttribution() {
  const lastTouch = readV2LastTouch();
  const firstTouch = resolveAuthHandoffFirstTouch(
    readV2FirstTouch(),
    typeof window !== 'undefined' ? window.location?.hostname : undefined,
  );
  const refShare = lastTouch?.ref_share_id ?? firstTouch?.ref_share_id;
  const refWork = lastTouch?.ref_work_id ?? firstTouch?.ref_work_id;
  const { current, campaign } = readLoginVisit();
  // A click can precede page-view capture. Replace the whole visit before URL cleanup.
  if (current) captureVisitCampaign(current);
  const firstCampaign = captureAgentAttribution(firstTouch, attributionCookies, runtimeConfigState, current);
  return { refShare, refWork, campaign: campaign ?? firstCampaign };
}

export function appendV2CheckoutParams(
  params: URLSearchParams,
  options: {
    hookId?: string;
    entryId?: string;
    studio?: string;
    workType?: string;
    /**
     * Write the short-lived `.open-design.ai` `od_v2_auth_ctx` cookie so multi-hop
     * checkout redirects (e.g. Cloud Web -> Pricing -> AMR Console) preserve
     * `surface=cloud_web` and studio context. Pass `true` strictly from click/action
     * handlers, never during React render.
     */
    persistAuthContext?: boolean;
  },
): void {
  if (!isTrackingV2Active()) return;
  params.set('surface', 'cloud_web');
  const deviceId = typeof window !== 'undefined' ? getOrCreateV2DeviceId() : undefined;
  if (deviceId) {
    params.set('device_id', deviceId);
  }
  const hookId = normalizeHookId(options.hookId);
  const entryId = sanitizeV2EntityId(options.entryId);
  if (hookId) params.set('hook_id', hookId);
  if (entryId) params.set('entry_id', entryId);
  const studio = options.studio ? normalizeStudio(options.studio) : undefined;
  const workType = options.workType ? normalizeWorkType(options.workType) : undefined;
  if (studio && studio !== 'none') params.set('studio', studio);
  if (workType && workType !== 'none') params.set('work_type', workType);
  const testRunId = resolveActiveTestRunId();
  if (testRunId) params.set('test_run_id', testRunId);
  if (options.persistAuthContext) {
    writeV2AuthContext({
      device_id: deviceId,
      studio: studio && studio !== 'none' ? studio : undefined,
      work_type: workType && workType !== 'none' ? workType : undefined,
      hook_id: hookId,
      entry_id: entryId,
      test_run_id: testRunId,
    });
  }
}

export function buildV2RequestHeaders(options?: {
  deviceId?: string;
  hookId?: string;
  entryId?: string;
  attemptId?: string;
  studio?: string;
  workType?: string;
  traceId?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {
    [V2_HEADER_NAMES.surface]: 'cloud_web',
  };
  const suppressed = isBrowserDnt() || userOptedOut;
  const deviceId =
    sanitizeV2Uuid(options?.deviceId) ??
    (!suppressed && typeof window !== 'undefined' ? getOrCreateV2DeviceId() : undefined);
  if (deviceId) headers[V2_HEADER_NAMES.deviceId] = deviceId;
  const hookId = normalizeHookId(options?.hookId);
  if (hookId) headers[V2_HEADER_NAMES.hookId] = hookId;
  const entryId = sanitizeV2EntityId(options?.entryId);
  if (entryId) headers[V2_HEADER_NAMES.entryId] = entryId;
  const attemptId = sanitizeV2EntityId(options?.attemptId);
  if (attemptId) headers[V2_HEADER_NAMES.attemptId] = attemptId;
  const studio = options?.studio ? normalizeStudio(options.studio) : undefined;
  if (studio && studio !== 'none') headers[V2_HEADER_NAMES.studio] = studio;
  const workType = options?.workType ? normalizeWorkType(options.workType) : undefined;
  if (workType && workType !== 'none') headers[V2_HEADER_NAMES.workType] = workType;
  const testRunId = resolveActiveTestRunId();
  if (testRunId) headers[V2_HEADER_NAMES.testRunId] = testRunId;
  const traceId = sanitizeV2EntityId(options?.traceId);
  if (traceId) headers[V2_HEADER_NAMES.traceId] = traceId;
  return headers;
}

export function buildV2ShareReturnUrl(
  baseUrl: string,
  options: { shareId: string; workId: string; path?: string },
): string {
  const url = new URL(options.path ?? '/', baseUrl);
  url.searchParams.set('od_ref_share', options.shareId);
  url.searchParams.set('od_ref_work', options.workId);
  return url.toString();
}

export function resolveActiveTestRunId(): string | undefined {
  if (runtimeConfigState?.env !== 'test') return undefined;
  return (
    sanitizeV2Uuid(runtimeConfigState.testRunId) ??
    sanitizeV2Uuid(readCookie(V2_COOKIE_NAMES.testRunId))
  );
}

export function configureTrackingV2(
  config: BrowserTrackingRuntimeConfig,
  options?: { endpoint?: string },
): void {
  const wasActive = protocolActive && sinkEnabled && !userOptedOut && !isBrowserDnt();
  runtimeConfigState = config;
  documentHydrationAttempted = true;
  protocolActive = config.protocol === 'v2';
  sinkEnabled = protocolActive && config.enabled && !userOptedOut;
  if (options?.endpoint) endpointUrl = options.endpoint;
  if (!sinkEnabled) {
    clearTrackingV2Queue();
  } else if (!wasActive && !isBrowserDnt()) {
    notifyTrackingV2Activated();
  }
}

export function setTrackingV2Enabled(enabled: boolean): void {
  const wasActive = protocolActive && sinkEnabled && !userOptedOut && !isBrowserDnt();
  userOptedOut = !enabled;
  if (!enabled) {
    sinkEnabled = false;
    clearTrackingV2Queue();
  } else if (protocolActive && runtimeConfigState?.enabled) {
    sinkEnabled = true;
    if (!wasActive && !isBrowserDnt()) {
      notifyTrackingV2Activated();
    }
  }
}

export function isTrackingV2Protocol(): boolean {
  hydrateFromDocumentIfNeeded();
  return protocolActive;
}

export function isTrackingV2Active(): boolean {
  hydrateFromDocumentIfNeeded();
  return protocolActive && sinkEnabled && !userOptedOut && !isBrowserDnt();
}

export function trackingV2PendingCount(): number {
  return queue.length;
}

function readBrowserLocaleAndTz(): {
  locale: string | null;
  timezone: string | null;
  utcOffsetMinutes: number | null;
} {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions();
    const locale = resolved.locale ? resolved.locale.slice(0, 32) : null;
    const timezone = resolved.timeZone ? resolved.timeZone.slice(0, 64) : null;
    const offset = -new Date().getTimezoneOffset();
    const utcOffsetMinutes = Number.isInteger(offset) && offset >= -720 && offset <= 840 ? offset : null;
    return { locale, timezone, utcOffsetMinutes };
  } catch {
    return { locale: null, timezone: null, utcOffsetMinutes: null };
  }
}

function enqueueV2Event(
  eventName: V2ClientEventName,
  properties: Record<string, unknown>,
  options?: {
    eventId?: string;
    ctx?: V2ClientEventContext;
    now?: Date;
  },
): V2TrackStatus {
  if (!isTrackingV2Active()) return 'disabled';
  if (
    identityPending &&
    !currentSessionIdentity.known &&
    isIdentitySensitivePreHydrationEvent(eventName, properties)
  ) {
    return 'disabled';
  }
  if (queue.length >= MAX_QUEUE_SIZE) return 'full';

  const now = options?.now ?? new Date();
  const deviceId = getOrCreateV2DeviceId();
  const visitId = getV2VisitId(now);
  const { locale, timezone, utcOffsetMinutes } = readBrowserLocaleAndTz();
  const testRunId = resolveActiveTestRunId();
  const traceId = sanitizeV2EntityId(options?.ctx?.traceId);
  const useActivePage = activePage && (properties.page === undefined || properties.page === activePage);
  const packet: V2ClientPacket = {
    event_id: options?.eventId ?? generateRandomUuid(),
    event_name: eventName,
    schema_version: TRACKING_V2_SCHEMA_VERSION,
    occurred_at: now.toISOString(),
    emitter: 'client',
    product: TRACKING_V2_PRODUCT,
    surface: 'cloud_web',
    app_version: runtimeConfigState?.appVersion ?? '0.0.0',
    app_commit: sanitizeAppCommit(runtimeConfigState?.appCommit),
    ...(testRunId ? { test_run_id: testRunId } : {}),
    ...(traceId ? { trace_id: traceId } : {}),
    studio: normalizeStudio(options?.ctx?.studio || (useActivePage ? activeStudio : undefined)),
    work_type: normalizeWorkType(options?.ctx?.workType ?? (useActivePage ? activeWorkType : undefined)),
    device_id: deviceId,
    visit_id: visitId,
    locale,
    timezone,
    utc_offset_minutes: utcOffsetMinutes,
    properties,
  };

  if (queue.length === 0 || queuedSessionIdentity === null) {
    queuedSessionIdentity = { ...currentSessionIdentity };
  }
  queue.push(packet);
  if (!identityPending) scheduleFlush(isGuestHomeArrival(packet));
  return 'queued';
}

function isGuestHomeArrival(packet: V2ClientPacket): boolean {
  const { page, scene } = packet.properties;
  return queuedSessionIdentity?.known === true && !queuedSessionIdentity.signedIn && packet.event_name === 'page_viewed' &&
    !hasIdentitySensitiveEntityProps(packet.properties) && ((page === 'home' && scene === 'composer') || (page === 'explore' && scene === 'gallery'));
}

function scheduleFlush(immediate: boolean): void {
  if (immediate) {
    // A transient failure on a quiet landing page would otherwise wait for the next interaction.
    const generation = queueGeneration;
    void flushTrackingV2().then(status => {
      if (status === 'retry' && generation === queueGeneration && !identityPending &&
          queue.some(isGuestHomeArrival) && isTrackingV2Active()) {
        scheduleDelayedFlush();
      }
    });
  } else if (queue.length >= FLUSH_BATCH_SIZE) {
    void flushTrackingV2();
  } else {
    scheduleDelayedFlush();
  }
}

function scheduleDelayedFlush(): void {
  if (flushTimer === null && typeof setTimeout === 'function') {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flushTrackingV2();
    }, FLUSH_DEBOUNCE_MS);
  }
}

/**
 * Synchronizes the active route context synchronously (e.g. from `WorkspaceFrame`'s
 * `useLayoutEffect`) without mutating `lastPageArrivalKey` or emitting `page_viewed`.
 */
export function syncV2ActivePageContext(ctx: V2ActivePageContext | null): void {
  if (!ctx) {
    activePage = undefined;
    activePageScene = undefined;
    activeStudio = undefined;
    activeWorkType = undefined;
    return;
  }
  activePage = ctx.page;
  activePageScene = ctx.scene;
  activeStudio = normalizeStudio(ctx.studio);
  activeWorkType = normalizeWorkType(ctx.workType);
}

/** Returns the currently synced active v2 route context, or `null` when unavailable/suppressed. */
export function getV2ActivePageContext(): V2ActivePageContext | null {
  if (!activePage) return null;
  return {
    page: activePage,
    ...(activePageScene ? { scene: activePageScene } : {}),
    studio: activeStudio ?? 'none',
    workType: activeWorkType ?? 'none',
  };
}

export function clearV2ActivePageContext(): void {
  lastPageArrivalKey = null;
  activePage = undefined;
  activePageScene = undefined;
  activeStudio = undefined;
  activeWorkType = undefined;
}

export function trackV2PageViewed(
  props: V2PageViewedProps,
  ctx?: V2ClientEventContext & { arrivalKey?: string },
): V2TrackStatus {
  if (!isTrackingV2Active()) return 'disabled';
  activePage = props.page;
  activePageScene = props.scene;
  activeStudio = normalizeStudio(ctx?.studio);
  activeWorkType = normalizeWorkType(ctx?.workType);
  if (ctx?.arrivalKey && lastPageArrivalKey === ctx.arrivalKey) {
    return 'duplicate';
  }
  const clean: Record<string, unknown> = { page: props.page };
  if (props.scene) clean.scene = props.scene;
  const validWorkId = sanitizeV2EntityId(props.work_id);
  const validTemplateId = sanitizeV2EntityId(props.template_id);
  const validShareId = sanitizeV2EntityId(props.share_id);
  if (validWorkId) clean.work_id = validWorkId;
  if (validTemplateId) clean.template_id = validTemplateId;
  if (validShareId) clean.share_id = validShareId;
  if (typeof props.is_owner_view === 'boolean') clean.is_owner_view = props.is_owner_view;
  if (props.referrer_kind) clean.referrer_kind = props.referrer_kind;
  if (props.utm_source) clean.utm_source = props.utm_source;
  if (props.utm_medium) clean.utm_medium = props.utm_medium;
  if (props.utm_campaign) clean.utm_campaign = props.utm_campaign;
  if (props.utm_content) clean.utm_content = props.utm_content;
  if (props.utm_term) clean.utm_term = props.utm_term;
  if (props.ref_share_id) clean.ref_share_id = props.ref_share_id;
  if (props.ref_work_id) clean.ref_work_id = props.ref_work_id;
  if (props.referral_code) clean.referral_code = props.referral_code;
  if (typeof props.load_ms === 'number' && Number.isFinite(props.load_ms) && props.load_ms >= 0) {
    clean.load_ms = Math.min(86_400_000, Math.round(props.load_ms));
  }
  const status = enqueueV2Event('page_viewed', clean, { ctx });
  if (status === 'queued' && ctx?.arrivalKey) {
    lastPageArrivalKey = ctx.arrivalKey;
  }
  return status;
}

function recordV2ElementViewed(
  props: V2ElementViewedProps,
  ctx?: V2ClientEventContext & { viewKey?: string },
): { status: V2TrackStatus; entryId: string | undefined } {
  if (!isTrackingV2Active()) {
    return { status: 'disabled', entryId: sanitizeV2EntityId(props.entry_id) };
  }
  const visitId = getV2VisitId();
  const validWorkId = sanitizeV2EntityId(props.work_id);
  const validTemplateId = sanitizeV2EntityId(props.template_id);
  const validShareId = sanitizeV2EntityId(props.share_id);
  const resolvedScene = props.scene ?? (props.page === activePage ? activePageScene : undefined);
  const normalizedViewKey = ctx?.viewKey ? sanitizeSnakeEnum(ctx.viewKey.replaceAll(':', '_')) : undefined;
  const dedupKey = [
    props.page,
    resolvedScene ?? '',
    props.area,
    props.element,
    props.hook_id ?? '',
    validWorkId ?? '',
    validTemplateId ?? '',
    validShareId ?? '',
    normalizedViewKey ?? '',
  ].join('|');
  let seen = seenViewsByVisit.get(visitId);
  if (!seen) {
    seen = new Map<string, string | null>();
    seenViewsByVisit.set(visitId, seen);
  }
  if (seen.has(dedupKey)) {
    return {
      status: 'duplicate',
      entryId: seen.get(dedupKey) ?? sanitizeV2EntityId(props.entry_id),
    };
  }

  const resolvedEntryId = props.hook_id
    ? (sanitizeV2EntityId(props.entry_id) ?? generateRandomUuid())
    : sanitizeV2EntityId(props.entry_id);

  const clean: Record<string, unknown> = {
    page: props.page,
    ...(resolvedScene ? { scene: resolvedScene } : {}),
    area: props.area,
    element: props.element,
  };
  if (typeof props.position === 'number' && Number.isInteger(props.position) && props.position >= 1) {
    clean.position = props.position;
  }
  if (validWorkId) clean.work_id = validWorkId;
  if (validTemplateId) clean.template_id = validTemplateId;
  if (validShareId) clean.share_id = validShareId;
  if (props.hook_id) clean.hook_id = props.hook_id;
  if (resolvedEntryId) clean.entry_id = resolvedEntryId;

  const status = enqueueV2Event('element_viewed', clean, { ctx });
  if (status === 'queued') {
    seen.set(dedupKey, resolvedEntryId ?? null);
  }
  return { status, entryId: resolvedEntryId };
}

export function trackV2ElementViewed(
  props: V2ElementViewedProps,
  ctx?: V2ClientEventContext & { viewKey?: string },
): V2TrackStatus {
  return recordV2ElementViewed(props, ctx).status;
}

/**
 * Emits a per-visit deduplicated `element_viewed` event and returns the `entry_id`
 * associated with the emitted impression (reusing the previously emitted `entry_id`
 * when the view is deduplicated within the same visit).
 */
export function trackV2ElementViewedWithEntryId(
  props: V2ElementViewedProps,
  ctx?: V2ClientEventContext & { viewKey?: string },
): { status: V2TrackStatus; entryId: string | undefined } {
  return recordV2ElementViewed(props, ctx);
}

export function trackV2ElementClicked(
  props: V2ElementClickedProps,
  ctx?: V2ClientEventContext,
): V2TrackStatus {
  if (!isTrackingV2Active()) return 'disabled';
  const resolvedScene = props.scene ?? (props.page === activePage ? activePageScene : undefined);
  const clean: Record<string, unknown> = {
    page: props.page,
    ...(resolvedScene ? { scene: resolvedScene } : {}),
    area: props.area,
    element: props.element,
  };
  if (typeof props.position === 'number' && Number.isInteger(props.position) && props.position >= 1) {
    clean.position = props.position;
  }
  if (props.nav_target) clean.nav_target = props.nav_target;
  const option = sanitizeSnakeEnum(props.option_value);
  if (option) clean.option_value = option;
  const validWorkId = sanitizeV2EntityId(props.work_id);
  const validTemplateId = sanitizeV2EntityId(props.template_id);
  const validShareId = sanitizeV2EntityId(props.share_id);
  if (validWorkId) clean.work_id = validWorkId;
  if (validTemplateId) clean.template_id = validTemplateId;
  if (validShareId) clean.share_id = validShareId;
  if (props.hook_id) {
    clean.hook_id = props.hook_id;
    clean.entry_id = sanitizeV2EntityId(props.entry_id) ?? generateRandomUuid();
  } else if (props.entry_id) {
    clean.entry_id = sanitizeV2EntityId(props.entry_id);
  }
  return enqueueV2Event('element_clicked', clean, { ctx });
}

export function trackV2SearchFinished(
  props: V2SearchFinishedProps,
  ctx?: V2ClientEventContext,
): V2TrackStatus {
  if (!isTrackingV2Active()) return 'disabled';
  const searchId = sanitizeV2EntityId(props.search_id);
  const queryText = sanitizeSearchQuery(props.query_text);
  if (!searchId || !queryText) return 'invalid';

  const clean: Record<string, unknown> = {
    search_id: searchId,
    search_scope: props.search_scope,
    query_text: queryText,
    result_count: Math.max(0, Math.round(props.result_count)),
    duration_ms: Math.max(0, Math.min(86_400_000, Math.round(props.duration_ms))),
    ...(props.filter_category ? { filter_category: props.filter_category } : {}),
  };
  return enqueueV2Event('search_finished', clean, {
    eventId: deterministicV2EventId('search_finished', searchId),
    ctx,
  });
}

export function trackV2WorkLoadFinished(
  props: V2WorkLoadFinishedProps,
  ctx?: V2ClientEventContext,
): V2TrackStatus {
  if (!isTrackingV2Active()) return 'disabled';
  const loadId = sanitizeV2EntityId(props.load_id);
  const workId = sanitizeV2EntityId(props.work_id);
  const shareId = sanitizeV2EntityId(props.share_id);
  if (!loadId || !workId) return 'invalid';
  if ((props.outcome as string) === 'lost') return 'invalid';
  if (props.load_scene === 'share_page' && !shareId) return 'invalid';
  if (
    (props.load_scene === 'share_page' || props.load_scene === 'gallery') &&
    typeof props.is_owner_view !== 'boolean'
  ) {
    return 'invalid';
  }
  if (props.outcome === 'failure' && (!props.failure_code || !props.failure_category)) {
    return 'invalid';
  }

  const clean: Record<string, unknown> = {
    load_id: loadId,
    work_id: workId,
    load_scene: props.load_scene,
    ...(shareId ? { share_id: shareId } : {}),
    ...(typeof props.is_owner_view === 'boolean' ? { is_owner_view: props.is_owner_view } : {}),
    outcome: props.outcome,
    ...(props.failure_code ? { failure_code: props.failure_code } : {}),
    ...(props.failure_category ? { failure_category: props.failure_category } : {}),
    duration_ms: Math.max(0, Math.min(86_400_000, Math.round(props.duration_ms))),
  };
  return enqueueV2Event('work_load_finished', clean, {
    eventId: deterministicV2EventId('work_load_finished', loadId),
    ctx: { ...ctx, traceId: ctx?.traceId ?? loadId },
  });
}

/**
 * Submits authoritative export/work/turn feedback to `POST /motion-api/feedback` so the server
 * persists optional `note` in PG only and emits `feedback_submitted` without PII/note text.
 */
export async function submitV2Feedback(payload: {
  feedbackId?: string;
  feedbackScene: 'turn' | 'export' | 'work';
  action: 'rate' | 'update' | 'clear';
  rating?: 'positive' | 'negative' | 'none';
  score?: number;
  reasonTags?: string[];
  note?: string;
  workId?: string;
  workType?: V2WorkType;
  studio?: V2Studio;
  chatId?: string;
  turnId?: string;
  exportId?: string;
}): Promise<boolean> {
  if (typeof fetch !== 'function') return false;
  try {
    const res = await fetch('/motion-api/feedback', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'content-type': 'application/json',
        [V2_HEADER_NAMES.surface]: 'cloud_web',
      },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function flushOnce(): Promise<V2FlushStatus> {
  const generation = queueGeneration;
  let lastStatus: V2FlushStatus = 'empty';
  while (queue.length > 0 && isTrackingV2Active() && !identityPending && generation === queueGeneration) {
    // Send only the public arrival ahead of unrelated queued actions. Its identity guard
    // stays attached even if a login completes before this request returns.
    const homeIndex = queue.findIndex(isGuestHomeArrival);
    const offset = Math.max(0, homeIndex);
    const batch = homeIndex >= 0 ? [queue[homeIndex]!] : queue.slice(0, FLUSH_BATCH_SIZE);
    const batchIdentity = queuedSessionIdentity;
    const deviceId = getOrCreateV2DeviceId();
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    activeRequest = controller ? { controller, guestHome: homeIndex >= 0 } : null;
    const requestPayload: Record<string, unknown> = {
      device_id: deviceId,
      events: batch,
    };
    if (batchIdentity?.known) {
      requestPayload.expected_authenticated = batchIdentity.signedIn;
      if (batchIdentity.accountId) {
        requestPayload.expected_account_id = batchIdentity.accountId;
      }
      if (batchIdentity.workspaceId) {
        requestPayload.expected_workspace_id = batchIdentity.workspaceId;
      }
    }
    try {
      const response = await fetch(endpointUrl, {
        method: 'POST',
        credentials: 'same-origin',
        keepalive: true,
        ...(controller ? { signal: controller.signal } : {}),
        headers: {
          'content-type': 'application/json',
          [V2_HEADER_NAMES.surface]: 'cloud_web',
          [V2_HEADER_NAMES.deviceId]: deviceId,
        },
        body: JSON.stringify(requestPayload),
      });
      if (generation !== queueGeneration) {
        return 'drop';
      }
      if (response.ok) {
        queue.splice(offset, batch.length);
        if (queue.length === 0) {
          queuedSessionIdentity = null;
        }
        try {
          const body = (await response.clone().json()) as {
            enabled?: boolean; accepted?: boolean; acceptedCount?: number;
          } | null;
          if (generation !== queueGeneration) {
            return 'drop';
          }
          if (body && body.enabled === false) {
            sinkEnabled = false;
            queue.length = 0;
            queuedSessionIdentity = null;
            return 'disabled';
          }
          // The collector returns HTTP 202 even when it rejects a stale identity.
          if (body?.accepted === false || body?.acceptedCount === 0) {
            lastStatus = 'drop';
            continue;
          }
        } catch {
          // Non-JSON or empty 200 receipt is still accepted.
        }
        if (lastStatus !== 'drop') lastStatus = 'accepted';
        continue;
      }
      if (response.status >= 500 || response.status === 429) {
        return 'retry';
      }
      queue.splice(offset, batch.length);
      if (queue.length === 0) {
        queuedSessionIdentity = null;
      }
      return 'drop';
    } catch {
      if (generation !== queueGeneration) {
        return 'drop';
      }
      return 'retry';
    } finally {
      if (activeRequest?.controller === controller) {
        activeRequest = null;
      }
    }
  }
  return lastStatus;
}

/**
 * Marks whether Studio auth hydration is still in flight. While pending, flushing is deferred
 * and entity-scoped events (`work_id`/`export_id`/`turn_id`) are never enqueued or retroactively
 * stamped onto another account or workspace.
 */
export function setTrackingV2IdentityPending(pending: boolean): void {
  identityPending = pending;
  if (pending) {
    clearFlushTimer();
  }
}

/**
 * Records the browser tab's known session identity so queued batches carry expected account
 * and workspace guards on flush. Prevents cross-tab session cookie switches from re-attributing
 * stale events to a newly signed-in account or workspace.
 */
export function setTrackingV2SessionIdentity(identity: {
  readonly signedIn: boolean;
  readonly accountId?: string | null;
  readonly workspaceId?: string | null;
}): void {
  const resumeQueue = identityPending || !queuedSessionIdentity?.known;
  identityPending = false;
  const accountId =
    identity.signedIn && typeof identity.accountId === 'string' && identity.accountId.trim()
      ? identity.accountId.trim()
      : null;
  const workspaceId =
    identity.signedIn && typeof identity.workspaceId === 'string' && identity.workspaceId.trim()
      ? identity.workspaceId.trim()
      : null;
  currentSessionIdentity = {
    known: true,
    signedIn: identity.signedIn,
    accountId,
    workspaceId,
  };
  if (queuedSessionIdentity !== null && !queuedSessionIdentity.known) {
    // Never retroactively stamp pre-hydration entity-scoped non-page_viewed events
    // (`work_id`/`export_id`/`turn_id`) onto whichever account or workspace auth hydration resolves to.
    for (let i = queue.length - 1; i >= 0; i -= 1) {
      const packet = queue[i]!;
      if (isIdentitySensitivePreHydrationEvent(packet.event_name, packet.properties)) {
        queue.splice(i, 1);
      }
    }
    if (queue.length === 0) {
      queuedSessionIdentity = null;
    } else {
      queuedSessionIdentity = { ...currentSessionIdentity };
    }
  }
  // The route can mount before account hydration. Do not wait another 1.5s after it resolves.
  if (resumeQueue && queue.length && isTrackingV2Active()) scheduleFlush(queue.some(isGuestHomeArrival));
}

/**
 * Drop queued events without rotating `od_device_id`. Never replay a guest event as a user.
 */
export function clearTrackingV2Queue(options?: { guestSignIn: boolean }): void {
  queueGeneration += 1;
  clearFlushTimer();
  if (!options?.guestSignIn || !activeRequest?.guestHome) activeRequest?.controller.abort();
  activeRequest = null;
  flushInFlight = null;
  queue.length = 0;
  queuedSessionIdentity = null;
}

export async function flushTrackingV2(): Promise<V2FlushStatus> {
  if (flushInFlight) return flushInFlight;
  // A no-op must not block an immediate send when identity resolves in this same tick.
  clearFlushTimer();
  if (!isTrackingV2Active()) return 'disabled';
  if (identityPending || !queue.length) return 'empty';
  if (typeof fetch !== 'function') return 'drop';
  const flight = flushOnce().finally(() => {
    if (flushInFlight === flight) flushInFlight = null;
  });
  flushInFlight = flight;
  return flight;
}

export function resetTrackingV2ForTests(): void {
  clearTrackingV2Queue();
  protocolActive = false;
  sinkEnabled = false;
  userOptedOut = false;
  runtimeConfigState = null;
  documentHydrationAttempted = false;
  endpointUrl = '/motion-api/tracking';
  memoryDeviceId = null;
  memoryVisit = null;
  memoryVisitUtm = null;
  lastPageArrivalKey = null;
  activePage = undefined;
  activePageScene = undefined;
  activeStudio = undefined;
  activeWorkType = undefined;
  flushInFlight = null;
  queueGeneration = 0;
  currentSessionIdentity = {
    known: false,
    signedIn: false,
    accountId: null,
    workspaceId: null,
  };
  queuedSessionIdentity = null;
  identityPending = false;
  seenViewsByVisit.clear();
  activationListeners.clear();
}
