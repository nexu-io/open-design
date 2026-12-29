import { attributedEntryId, buildPlacementId, currentProductId, type ProductId } from '../../../shared/product-identity';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { Locale, Translate } from '../i18n/I18n';
import {
  BLACK_FRIDAY_ENDS_AT,
  COUNTDOWN_CYCLE_ANCHOR_AT,
  COUNTDOWN_CYCLE_SECONDS,
  YEAR_END_CAMPAIGN,
  blackFridayActive,
  localDay,
} from './campaignAttribution';
import { appendV2CheckoutParams, getV2ActivePageContext } from './trackingV2';
import { appendLandingAttribution } from '../../../tracking/browser-attribution';
import { parseLandingAttribution } from '../../../tracking/landing-attribution';

export const MAGI2_MODAL_CAMPAIGN_ID = YEAR_END_CAMPAIGN;
export const MAGI2_MODAL_HOOK_ID: EntitlementHookId = 'yearend_modal';
export const MAGI2_MODAL_SEEN_COOKIE = 'od_bf_yearend_modal_seen_cloud';
export const MAGI2_MODAL_SEEN_PARAM = 'od_bf_seen';
export const MAGI2_MODAL_DISMISSED_STORAGE_NAME = 'od_bf_yearend_modal_seen_cloud';
export const MAGI2_MODAL_OPEN_EVENT = 'om:magi2-modal-change';
export const MAGI2_MODAL_VIDEO_URL = 'https://open-design.ai/black-friday-modal/yearend-hero-6s.mp4';
export const DEFAULT_CONSOLE_PLAN_URL = 'https://open-design.ai/cloud/dashboard?billing=plan';

const COUNTDOWN_CYCLE_MS = COUNTDOWN_CYCLE_SECONDS * 1000;

export type ModalScriptKind = 'zh' | 'cjk' | 'latin';

export interface Magi2ModalDescSegment {
  text: string;
  strong?: boolean;
}

export interface Magi2ModalCopy {
  script: ModalScriptKind;
  dialogLabel: string;
  eyebrow: string;
  headline: string;
  description: readonly Magi2ModalDescSegment[];
  cta: string;
  countdownPrefix: string;
  closeLabel: string;
}

export const MAGI2_MODAL_DESCRIPTION_SOURCE =
  'Includes Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 & more. **Save up to 60% on annual plans** and unlock **10 flagship models up to 365 days unlimited**.';

export function modalScriptKind(locale: Locale): ModalScriptKind {
  if (locale.startsWith('zh')) return 'zh';
  if (locale === 'ja' || locale === 'ko') return 'cjk';
  return 'latin';
}

export function parseMagi2ModalDescription(text: string): Magi2ModalDescSegment[] {
  const segments: Magi2ModalDescSegment[] = [];
  const pattern = /\*\*([^*]+)\*\*/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ text: text.slice(lastIndex, match.index) });
    }
    segments.push({ text: match[1], strong: true });
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex) });
  }
  return segments;
}

export const OPENGAME_MODAL_VARIANTS = ['image_unlimited', 'annual_discount'] as const;
export type OpenGameModalVariant = (typeof OPENGAME_MODAL_VARIANTS)[number];
export type Magi2ModalArm = 'magi2' | OpenGameModalVariant;
export const OPENGAME_MODAL_DEFAULT_VARIANT: OpenGameModalVariant = 'image_unlimited';
export const OPENGAME_MODAL_VARIANT_PARAM = 'bf_modal_variant';

export function modalArmHookId(_arm: Magi2ModalArm): EntitlementHookId {
  return MAGI2_MODAL_HOOK_ID;
}

function parseOpenGameModalVariant(value: unknown): OpenGameModalVariant | undefined {
  return (OPENGAME_MODAL_VARIANTS as readonly unknown[]).includes(value) ? (value as OpenGameModalVariant) : undefined;
}

export function readOpenGameModalVariant(options?: { search?: string }): OpenGameModalVariant {
  try {
    const raw = options?.search ?? (typeof window !== 'undefined' ? window.location.search : '');
    const forced = parseOpenGameModalVariant(new URLSearchParams(raw).get(OPENGAME_MODAL_VARIANT_PARAM));
    if (forced) return forced;
  } catch {
    // Ignore malformed search strings.
  }
  return OPENGAME_MODAL_DEFAULT_VARIANT;
}

export function resolveMagi2ModalArm(productId: ProductId = currentProductId(), search?: string): Magi2ModalArm {
  return productId === 'opengame' ? readOpenGameModalVariant({ search }) : 'magi2';
}

export const OPENGAME_IMAGE_MODAL_DESCRIPTION_SOURCE = MAGI2_MODAL_DESCRIPTION_SOURCE;
export const OPENGAME_DISCOUNT_MODAL_DESCRIPTION_SOURCE = MAGI2_MODAL_DESCRIPTION_SOURCE;

export const YEAR_END_MODAL_COPY: Record<Locale, Magi2ModalCopy> = {
  en: {
    script: 'latin',
    dialogLabel: 'Year-End Sale: up to 60% off subscriptions, 10 flagship models 365 days unlimited',
    eyebrow: 'Year-End Sale · Up to 60% Off',
    headline: '10 Flagships, 365 Days Unlimited!',
    description: [
      { text: 'Includes Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 & more. ' },
      { text: 'Save up to 60% on annual plans', strong: true },
      { text: ' and unlock ' },
      { text: '10 flagship models up to 365 days unlimited', strong: true },
      { text: '.' },
    ],
    cta: 'Claim 60% Off',
    countdownPrefix: 'Limited time',
    closeLabel: 'Close Year-End Sale popup',
  },
  'zh-CN': {
    script: 'zh',
    dialogLabel: '年终狂欢：订阅套餐低至 4 折，10 款旗舰模型 365 天无限畅用',
    eyebrow: '年终狂欢 · 订阅低至 4 折',
    headline: '10 款旗舰 365 天无限畅用！',
    description: [
      { text: '包含 Nano Banana 3、HappyWan、Seedance 2.5、Magi-2 等旗舰模型。' },
      { text: '年终订阅套餐低至 4 折', strong: true },
      { text: '，解锁 ' },
      { text: '10 款旗舰模型最高 365 天无限畅用', strong: true },
      { text: '。' },
    ],
    cta: '立享年终 4 折',
    countdownPrefix: '限时',
    closeLabel: '关闭年终狂欢弹窗',
  },
  ja: {
    script: 'cjk',
    dialogLabel: '年末セール：サブスク最大 60% OFF、10 大フラッグシップ 365 日使い放題',
    eyebrow: '年末セール・最大 60% OFF',
    headline: '10 大モデル 365 日使い放題！',
    description: [
      { text: 'Nano Banana 3・HappyWan・Seedance 2.5・Magi-2 などを収録。' },
      { text: '年間プラン最大 60% OFF', strong: true },
      { text: '、' },
      { text: '10 大フラッグシップ最大 365 日無制限', strong: true },
      { text: '。' },
    ],
    cta: '最大 60% OFF を獲得',
    countdownPrefix: '期間限定',
    closeLabel: '年末セールポップアップを閉じる',
  },
  ko: {
    script: 'cjk',
    dialogLabel: '연말 세일: 구독 최대 60% 할인, 플래그십 10종 365일 무제한',
    eyebrow: '연말 세일 · 최대 60% 할인',
    headline: '플래그십 10종 365일 무제한!',
    description: [
      { text: 'Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 등 포함. ' },
      { text: '연간 플랜 최대 60% 할인', strong: true },
      { text: ' 및 ' },
      { text: '플래그십 10종 최대 365일 무제한', strong: true },
      { text: '.' },
    ],
    cta: '최대 60% 할인 받기',
    countdownPrefix: '한정 기간',
    closeLabel: '연말 세일 팝업 닫기',
  },
  de: {
    script: 'latin',
    dialogLabel: 'Jahresende: Bis zu 60 % Rabatt, 10 Flaggschiffe 365 Tage unbegrenzt',
    eyebrow: 'Jahresende · Bis zu 60 % Rabatt',
    headline: '10 Flaggschiffe, 365 Tage unbegrenzt!',
    description: [
      { text: 'Mit Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 u. v. m. ' },
      { text: 'Bis zu 60 % auf Jahrespläne sparen', strong: true },
      { text: ' und ' },
      { text: '10 Flaggschiffe bis zu 365 Tage unbegrenzt', strong: true },
      { text: ' nutzen.' },
    ],
    cta: '60 % Rabatt sichern',
    countdownPrefix: 'Zeitlich begrenzt',
    closeLabel: 'Jahresende-Popup schließen',
  },
  fr: {
    script: 'latin',
    dialogLabel: 'Fin d’année : jusqu’à -60 %, 10 modèles phares illimités 365 jours',
    eyebrow: 'Fin d’année · Jusqu’à -60 %',
    headline: '10 modèles phares, 365 j illimités !',
    description: [
      { text: 'Inclut Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 et plus. ' },
      { text: 'Jusqu’à -60 % sur les plans annuels', strong: true },
      { text: ' et ' },
      { text: '10 modèles phares jusqu’à 365 jours illimités', strong: true },
      { text: '.' },
    ],
    cta: 'Profiter de -60 %',
    countdownPrefix: 'Offre limitée',
    closeLabel: 'Fermer la fenêtre de fin d’année',
  },
  ru: {
    script: 'latin',
    dialogLabel: 'Итоги года: скидки до 60%, 10 флагманов 365 дней безлимита',
    eyebrow: 'Итоги года · Скидки до 60%',
    headline: '10 флагманов — 365 дней безлимита!',
    description: [
      { text: 'Включая Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 и др. ' },
      { text: 'Годовые планы со скидкой до 60%', strong: true },
      { text: ' и ' },
      { text: '10 флагманов до 365 дней безлимита', strong: true },
      { text: '.' },
    ],
    cta: 'Забрать скидку 60%',
    countdownPrefix: 'До конца',
    closeLabel: 'Закрыть окно акции',
  },
  es: {
    script: 'latin',
    dialogLabel: 'Fin de año: hasta 60 % dto., 10 modelos insignia 365 días ilimitados',
    eyebrow: 'Fin de año · Hasta 60 % dto.',
    headline: '10 insignia, ¡365 días ilimitados!',
    description: [
      { text: 'Incluye Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 y más. ' },
      { text: 'Hasta 60 % dto. en planes anuales', strong: true },
      { text: ' y ' },
      { text: '10 modelos insignia hasta 365 días ilimitados', strong: true },
      { text: '.' },
    ],
    cta: 'Obtener 60 % dto.',
    countdownPrefix: 'Tiempo limitado',
    closeLabel: 'Cerrar ventana de fin de año',
  },
  'pt-BR': {
    script: 'latin',
    dialogLabel: 'Fim de Ano: até 60% OFF, 10 modelos flagship por 365 dias ilimitados',
    eyebrow: 'Fim de Ano · Até 60% OFF',
    headline: '10 flagships, 365 dias ilimitados!',
    description: [
      { text: 'Inclui Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 e mais. ' },
      { text: 'Até 60% OFF nos planos anuais', strong: true },
      { text: ' e ' },
      { text: '10 modelos flagship por até 365 dias ilimitados', strong: true },
      { text: '.' },
    ],
    cta: 'Garantir 60% OFF',
    countdownPrefix: 'Tempo limitado',
    closeLabel: 'Fechar pop-up de Fim de Ano',
  },
  it: {
    script: 'latin',
    dialogLabel: 'Fine Anno: fino al 60% di sconto, 10 modelli flagship per 365 giorni illimitati',
    eyebrow: 'Fine Anno · Fino al -60%',
    headline: '10 flagship, 365 giorni illimitati!',
    description: [
      { text: 'Include Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 e altri. ' },
      { text: 'Fino al 60% di sconto sui piani annuali', strong: true },
      { text: ' e ' },
      { text: '10 modelli flagship fino a 365 giorni illimitati', strong: true },
      { text: '.' },
    ],
    cta: 'Ottieni il -60%',
    countdownPrefix: 'Offerta limitata',
    closeLabel: 'Chiudi popup di Fine Anno',
  },
  tr: {
    script: 'latin',
    dialogLabel: 'Yıl Sonu İndirimi: %60’a varan indirim, 10 amiral gemisi model 365 gün sınırsız',
    eyebrow: 'Yıl Sonu · %60’a Varan İndirim',
    headline: '10 Amiral Gemisi, 365 Gün Sınırsız!',
    description: [
      { text: 'Nano Banana 3, HappyWan, Seedance 2.5, Magi-2 ve dahası. ' },
      { text: 'Yıllık planlarda %60’a varan indirim', strong: true },
      { text: ' ve ' },
      { text: '10 amiral gemisi model 365 güne kadar sınırsız', strong: true },
      { text: '.' },
    ],
    cta: '%60 İndirimi Al',
    countdownPrefix: 'Sınırlı süre',
    closeLabel: 'Yıl sonu penceresini kapat',
  },
};

export function resolveMagi2ModalCopy(locale: Locale, _t?: Translate, _arm: Magi2ModalArm = 'magi2'): Magi2ModalCopy {
  return YEAR_END_MODAL_COPY[locale] ?? YEAR_END_MODAL_COPY.en;
}

export function isMagi2PreviewForced(search?: string): boolean {
  try {
    const raw = search ?? (typeof window !== 'undefined' ? window.location.search : '');
    return new URLSearchParams(raw).get('bf_modal_preview') === '1';
  } catch {
    return false;
  }
}

export function readMagi2CountdownParts(
  nowMs = Date.now(),
  forcePreview = false,
): readonly [number, number, number, number] {
  const totalLeftMs = Math.max(0, BLACK_FRIDAY_ENDS_AT - nowMs);
  const elapsedMs = nowMs - COUNTDOWN_CYCLE_ANCHOR_AT;
  const inCycleMs = ((elapsedMs % COUNTDOWN_CYCLE_MS) + COUNTDOWN_CYCLE_MS) % COUNTDOWN_CYCLE_MS;
  let remMs = COUNTDOWN_CYCLE_MS - inCycleMs;
  if (remMs <= 0) remMs = COUNTDOWN_CYCLE_MS;
  if (!forcePreview) {
    remMs = Math.min(remMs, totalLeftMs);
  }
  const totalSec = Math.floor(remMs / 1000);
  return [
    Math.floor(totalSec / 3600),
    Math.floor((totalSec % 3600) / 60),
    totalSec % 60,
    Math.floor((remMs % 1000) / 10),
  ] as const;
}

export function readMagi2SeenCookie(cookieSource?: string, now: Date = new Date()): boolean {
  try {
    const raw = cookieSource ?? (typeof document !== 'undefined' ? document.cookie || '' : '');
    const today = localDayKey(now);
    const match = raw.match(new RegExp(`(?:^|;\\s*)${MAGI2_MODAL_SEEN_COOKIE}=([^;]+)`));
    if (!match?.[1]) return false;
    const value = match[1].trim();
    return value === '1' || value === today;
  } catch {
    return false;
  }
}

function cookieScopeAttrs(): string {
  const host = window.location.hostname || '';
  const domainAttr = /(^|\.)open-design\.ai$/i.test(host) ? '; domain=.open-design.ai' : '';
  const secureAttr = window.location.protocol === 'https:' ? '; Secure' : '';
  return `; path=/${domainAttr}; SameSite=Lax${secureAttr}`;
}

/** Next local midnight: the modal shows at most once per device per calendar day. */
export function endOfLocalDay(now: Date = new Date()): Date {
  const end = new Date(now.getTime());
  end.setHours(24, 0, 0, 0);
  return end;
}

/** Local calendar day key (YYYY-MM-DD) stored in storage/cookie so an open tab also resets at midnight. */
export function localDayKey(now: Date = new Date()): string {
  return localDay(now);
}

/** Cap the modal at once per device per day; the cookie survives browser restarts until local midnight. */
export function writeMagi2SeenCookie(now: Date = new Date()): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return;
  try {
    document.cookie = `${MAGI2_MODAL_SEEN_COOKIE}=${localDayKey(now)}; expires=${endOfLocalDay(now).toUTCString()}${cookieScopeAttrs()}`;
  } catch {
    // Ignore cookie write errors in restricted browser contexts.
  }
}

export function isMagi2SuppressedByFatigue(now: Date = new Date()): boolean {
  if (typeof window === 'undefined') return false;
  const today = localDayKey(now);
  let fromParam = false;
  try {
    const here = new URL(window.location.href);
    if (here.searchParams.get(MAGI2_MODAL_SEEN_PARAM) === '1') {
      fromParam = true;
      here.searchParams.delete(MAGI2_MODAL_SEEN_PARAM);
      window.history.replaceState(window.history.state, '', here.pathname + here.search + here.hash);
    }
  } catch {
    // Ignore URL/history failures.
  }
  if (fromParam) {
    writeMagi2SeenCookie(now);
    try { window.localStorage.setItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME, today); } catch { /* ignore */ }
    try { window.sessionStorage.setItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME, today); } catch { /* ignore */ }
    return true;
  }
  if (readMagi2SeenCookie(undefined, now)) return true;
  try {
    if (window.localStorage.getItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME) === today) return true;
  } catch {
    // Ignore storage unavailability.
  }
  try {
    if (window.sessionStorage.getItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME) === today) return true;
  } catch {
    // Ignore storage unavailability.
  }
  return false;
}

export function markMagi2ModalSeen(now: Date = new Date()): void {
  const today = localDayKey(now);
  writeMagi2SeenCookie(now);
  try { window.localStorage.setItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME, today); } catch { /* ignore */ }
  try { window.sessionStorage.setItem(MAGI2_MODAL_DISMISSED_STORAGE_NAME, today); } catch { /* ignore */ }
}

export function isMagi2ModalOpen(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.magi2ModalOpen === 'true';
}

export function setMagi2ModalOpenSignal(open: boolean): void {
  if (typeof document !== 'undefined') {
    if (open) document.documentElement.dataset.magi2ModalOpen = 'true';
    else delete document.documentElement.dataset.magi2ModalOpen;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MAGI2_MODAL_OPEN_EVENT, { detail: { open } }));
  }
}

/**
 * Only skip the Explore Hero intro when the Year-End launch modal is already open
 * or explicitly preview-forced; otherwise let the Hero play and collapse via MAGI2_MODAL_OPEN_EVENT
 * if/when the modal actually opens so already-dismissed sessions keep the Hero intro intact.
 */
export function shouldSkipExploreHeroIntro(): boolean {
  return isMagi2ModalOpen() || isMagi2PreviewForced();
}

/**
 * Build the direct Cloud Console plan URL (`https://open-design.ai/cloud/dashboard?billing=plan`)
 * carrying OpenGame attribution + incoming marketing query parameters while stripping protocol control params.
 */
export function buildMagi2ConsolePlanUrl(
  entryId: string,
  options?: {
    at?: Date;
    locationHref?: string;
    campaign?: boolean;
    persistAuthContext?: boolean;
  },
): string {
  const at = options?.at ?? new Date();
  const campaign = options?.campaign ?? blackFridayActive(at.getTime());
  const target = new URL(DEFAULT_CONSOLE_PLAN_URL);

  target.searchParams.set('billing', 'plan');
  target.searchParams.set('od_origin', currentProductId());
  target.searchParams.set('od_entry_source', MAGI2_MODAL_HOOK_ID);
  target.searchParams.set('od_entry_id', attributedEntryId(entryId));
  target.searchParams.set('od_entry_at', at.toISOString());
  target.searchParams.set('od_placement_id', buildPlacementId('gui', 'studio', 'explore', 'all'));
  if (campaign) {
    target.searchParams.set('od_campaign_id', YEAR_END_CAMPAIGN);
  }

  const rawHref = options?.locationHref ?? (typeof window !== 'undefined' ? window.location.href : undefined);
  if (rawHref) {
    try {
      const current = new URL(rawHref);
      appendLandingAttribution(
        target.searchParams,
        options?.locationHref ? parseLandingAttribution(current.searchParams) : undefined,
      );
      for (const key of ['gclid', 'partner']) {
        const value = current.searchParams.get(key)?.trim();
        if (value && value.length <= 128 && !/[\x00-\x1f\x7f]/.test(value)) target.searchParams.set(key, value);
      }
      target.searchParams.set('od_bf_source_origin', current.origin);
      target.searchParams.set('od_bf_source_path', current.pathname);
      target.searchParams.set('od_bf_placement', 'yearend_modal');
    } catch {
      // Ignore malformed locationHref.
    }
  }

  let activeStudio: string | undefined;
  try {
    const studio = typeof getV2ActivePageContext === 'function' ? getV2ActivePageContext()?.studio : undefined;
    if (studio && studio !== 'none') activeStudio = studio;
  } catch {
    // fail-open: fall back to 'game' when trackingV2 is partially mocked in unit tests.
  }

  appendV2CheckoutParams(target.searchParams, {
    hookId: 'campaign_cta',
    entryId,
    studio: activeStudio ?? 'game',
    persistAuthContext: options?.persistAuthContext,
  });

  return target.toString();
}
