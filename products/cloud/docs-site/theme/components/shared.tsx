import React from 'react';
import rawLedger from '../../data/capabilities.json';

export interface StatusDef {
  label: string;
  en: string;
  tone: string;
  desc: string;
}

export interface CellStateDef {
  symbol: string;
  label: string;
  tone: string;
}

export interface ModuleMethod {
  sig: string;
  returns?: string;
  desc: string;
}

export interface SdkModule {
  id: string;
  name: string;
  zh: string;
  shortZh: string;
  icon: string;
  summary: string;
  prompts?: string[];
  methods: ModuleMethod[];
  returnShape?: string;
  example: string;
  tips?: string[];
}

export interface PlatformCap {
  state: string;
  note: string;
}

export interface PlatformItem {
  id: string;
  name: string;
  shortName: string;
  hideInMatrix?: boolean;
  via?: string;
  viaLabel?: string;
  tierBadge?: string;
  region: 'global' | 'china' | 'both';
  regionLabel: string;
  env: 'dom' | 'non-dom';
  envLabel: string;
  kycProxy: string;
  kycProxyLabel: string;
  status: string;
  autoInject: boolean;
  needsAdUnitId: boolean;
  automation: string;
  packageFormat: string;
  sizeLimit: string;
  revShare: string;
  qualification: string;
  lastVerified: string;
  tagline: string;
  icon: string | null;
  iconSprite?: string;
  iconBleed?: boolean;
  iconMono?: boolean;
  monogram: string;
  capabilities: Record<string, PlatformCap>;
  steps: string[];
  pitfalls: string[];
  links: Array<{ label: string; url: string }>;
}

export interface WishlistItem {
  id: string;
  category: 'platform' | 'sdk';
  title: string;
  summary: string;
  status: string;
  votes: number;
  region: string;
}

export interface ChangelogItem {
  date: string;
  tag: string;
  tone: string;
  title: string;
  summary: string;
}

export interface LedgerData {
  $schemaVersion: string;
  meta: {
    title: string;
    subtitle: string;
    globalName: string;
    legacyAliases: string[];
    packageName: string;
    repo: string;
    repoUrl: string;
    version: string;
    updatedAt: string;
  };
  statuses: Record<string, StatusDef>;
  cellStates: Record<string, CellStateDef>;
  quickstart: {
    steps: Array<{ title: string; desc: string }>;
    prompts: Array<{ tag: string; module: string; title: string; prompt: string }>;
    guarantees: Array<{ title: string; desc: string }>;
  };
  modules: SdkModule[];
  platforms: PlatformItem[];
  wishlist: {
    titlePrefixPlatform: string;
    titlePrefixSdk: string;
    githubIssuesUrl: string;
    githubDiscussionsUrl: string;
    items: WishlistItem[];
  };
  changelog: ChangelogItem[];
}

export const ledger = rawLedger as LedgerData;

/** Creator-facing destination channels shown in the matrix and per-module API tables. */
export const MATRIX_PLATFORMS = ledger.platforms.filter((p) => !p.hideInMatrix);

export const SDK_READY_STATUSES = new Set(['ga', 'beta', 'partial']);
export const EXPORT_ONLY_STATUSES = new Set(['export-only']);
export const PLANNED_STATUSES = new Set(['in-progress', 'blocked', 'planned', 'wishlist']);

export function SpriteIcon({
  name,
  className = '',
  size,
}: {
  name: string;
  className?: string;
  size?: number;
}) {
  return (
    <svg
      className={`od-icon ${className}`.trim()}
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <use href={`/design-system/icons.svg#${name}`} />
    </svg>
  );
}

export function StatusPill({ statusId }: { statusId: string }) {
  const s = ledger.statuses[statusId] ?? { label: statusId, tone: 'neutral' };
  return (
    <span className={`od-pill od-pill--${s.tone}`}>
      <span className="od-pill__dot" />
      {s.label}
    </span>
  );
}

export function CellStatePill({ stateId }: { stateId: string }) {
  const def = ledger.cellStates[stateId] ?? { symbol: '?', label: stateId, tone: 'neutral' };
  const tone = def.tone === 'muted' ? 'neutral' : def.tone;
  return (
    <span className={`od-pill od-pill--${tone}`}>
      {def.symbol} {def.label}
    </span>
  );
}

export function PlatformAvatar({ platform }: { platform: PlatformItem }) {
  if (platform.icon) {
    const imgCls = [
      'od-avatar__img',
      platform.iconBleed ? 'od-avatar__img--bleed' : '',
      platform.iconMono ? 'od-avatar__img--mono' : '',
    ]
      .filter(Boolean)
      .join(' ');
    return (
      <span className={`od-avatar ${platform.iconBleed ? 'od-avatar--bleed' : ''}`.trim()}>
        <img className={imgCls} src={platform.icon} alt="" loading="eager" />
      </span>
    );
  }
  if (platform.iconSprite) {
    return (
      <span className="od-avatar od-avatar--sprite">
        <SpriteIcon name={platform.iconSprite} size={15} />
      </span>
    );
  }
  return (
    <span className="od-avatar">
      {platform.monogram || platform.shortName.slice(0, 2).toUpperCase()}
    </span>
  );
}

/* Lightweight pub/sub toast for clipboard and fetch feedback */
type ToastTone = 'ok' | 'error';
interface ToastPayload {
  message: string;
  tone: ToastTone;
}
type ToastListener = (payload: ToastPayload | null) => void;
const toastListeners = new Set<ToastListener>();
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function showToast(message: string, tone: ToastTone = 'ok') {
  for (const fn of toastListeners) fn({ message, tone });
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    for (const fn of toastListeners) fn(null);
  }, tone === 'error' ? 3200 : 2200);
}

export function ToastHost() {
  const [toast, setToast] = React.useState<ToastPayload | null>(null);
  React.useEffect(() => {
    toastListeners.add(setToast);
    return () => {
      toastListeners.delete(setToast);
    };
  }, []);
  if (!toast) return null;
  return (
    <div
      className="od-toast"
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
    >
      <SpriteIcon
        name={toast.tone === 'error' ? 'ri-error-warning-line' : 'ri-check-line'}
        size={15}
      />
      <span>{toast.message}</span>
    </div>
  );
}

export async function copyToClipboard(
  text: string,
  label = '已复制',
  options?: { silentError?: boolean },
): Promise<boolean> {
  let ok = false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch {
    ok = false;
  }
  if (!ok && typeof document !== 'undefined') {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    try {
      ta.select();
      ok = Boolean(document.execCommand?.('copy'));
    } catch {
      ok = false;
    } finally {
      ta.remove();
    }
  }
  if (ok) {
    showToast(label, 'ok');
  } else if (!options?.silentError) {
    showToast('复制失败，请手动选择复制', 'error');
  }
  return ok;
}

export function buildGithubIssueUrl(title: string, body: string) {
  const base = `${ledger.wishlist.githubIssuesUrl}/new`;
  // Omit `labels` query param: GitHub returns 404 for visitors without repository triage permissions.
  const params = new URLSearchParams({ title, body });
  return `${base}?${params.toString()}`;
}

export function routeToSlug(pathname: string): string {
  const clean = (pathname || '/').replace(/\.html$/, '').replace(/\/+$/, '') || '/';
  if (clean === '/' || clean === '/index') return 'overview';
  if (clean === '/quickstart') return 'quickstart';
  if (clean === '/api') return 'api-overview';
  if (clean.startsWith('/api/')) return `api-${clean.slice(5)}`;
  if (clean.startsWith('/platforms/')) return `platform-${clean.slice(11)}`;
  if (clean === '/wishlist') return 'wishlist';
  if (clean === '/changelog') return 'changelog';
  if (clean === '/agent-index') return 'agent-index';
  return 'overview';
}

export function getJsonSliceForRoute(pathname: string) {
  const slug = routeToSlug(pathname);
  if (slug.startsWith('platform-')) {
    const id = slug.slice('platform-'.length);
    return ledger.platforms.find((p) => p.id === id) ?? ledger;
  }
  if (slug.startsWith('api-') && slug !== 'api-overview') {
    const id = slug.slice('api-'.length);
    const mod = ledger.modules.find((m) => m.id === id);
    if (!mod) return ledger.modules;
    return {
      ...mod,
      platforms: MATRIX_PLATFORMS.map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        ...(p.tierBadge ? { tierBadge: p.tierBadge } : {}),
        capability: p.capabilities[mod.id],
      })),
    };
  }
  if (slug === 'api-overview') return { globalName: ledger.meta.globalName, modules: ledger.modules };
  if (slug === 'quickstart') return { globalName: ledger.meta.globalName, ...ledger.quickstart };
  if (slug === 'wishlist') return ledger.wishlist.items;
  if (slug === 'changelog') return ledger.changelog;
  return {
    version: ledger.meta.version,
    updatedAt: ledger.meta.updatedAt,
    globalName: ledger.meta.globalName,
    modules: ledger.modules.map((m) => ({ id: m.id, name: m.name, zh: m.zh })),
    platforms: MATRIX_PLATFORMS.map((p) => ({
      id: p.id,
      name: p.name,
      status: p.status,
      ...(p.tierBadge ? { tierBadge: p.tierBadge } : {}),
      ...(p.via ? { via: p.via } : {}),
      region: p.regionLabel,
      env: p.envLabel,
      autoInject: p.autoInject,
      capabilities: p.capabilities,
    })),
  };
}
