import type { CloudAccountSummary } from './cloudAccountTypes';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  trackV2ElementClicked,
  trackV2ElementViewed,
  type V2ClientEventContext,
} from './trackingV2';

type V2ClickProps = Parameters<typeof trackV2ElementClicked>[0];
type V2ViewProps = Parameters<typeof trackV2ElementViewed>[0];

const DAY_MS = 24 * 60 * 60 * 1000;
const SAFE_SOURCE_RE = /^[a-z0-9_]{1,48}$/;
const dismissalListeners = new Set<() => void>();

export const TEAM_INVITE_COOLDOWN_KEYS = {
  exportBanner: 'od:team-invite-export-dismissed-until',
  assetsBanner: 'od:team-invite-assets-dismissed-until',
} as const;

export function subscribeInvitePromptDismissal(listener: () => void): () => void {
  dismissalListeners.add(listener);
  return () => {
    dismissalListeners.delete(listener);
  };
}

/**
 * Collaborative workspace invites require a signed-in hosted workspace with a valid
 * consoleUrl, externalWorkspaceId (needed to build `/team?workspaceId=...&invite=auto`),
 * and owner/admin role. Local/desktop accounts without an activeWorkspace return false so
 * invite prompts never render broken parameter-less `/team` links.
 */
export function canInviteToWorkspace(account: CloudAccountSummary | null | undefined): boolean {
  if (!account || account.state !== 'signed-in') return false;
  if (!account.consoleUrl?.trim()) return false;
  const ws = account.activeWorkspace;
  if (!ws?.externalWorkspaceId?.trim()) return false;
  if (ws.effectiveWriteAccess === 'read_only') return false;
  return ws.role === 'owner' || ws.role === 'admin';
}

/**
 * Shows solo-workspace collaboration prompts until backend reports >= 2 members.
 * Forward-compatible with OPEND-8266 (which adds `memberCount` to `/motion-api/account/summary`
 * workspace summaries; undefined falls back to eligible until that backend change lands).
 */
export function shouldShowSoloTeamInvitePrompt(account: CloudAccountSummary | null | undefined): boolean {
  if (!canInviteToWorkspace(account)) return false;
  const count = account?.activeWorkspace?.memberCount;
  if (typeof count === 'number' && Number.isFinite(count) && count >= 2) return false;
  return true;
}

export type TeamConsoleIntent = 'members' | 'invite' | 'create';

export interface BuildTeamConsoleUrlOptions {
  /** Whitelisted AMR `source` attribution parameter (must be snake_case). */
  source?: string;
}

function sanitizeSourceParam(source?: string): string | undefined {
  const trimmed = source?.trim().toLowerCase();
  if (!trimmed || !SAFE_SOURCE_RE.test(trimmed)) return undefined;
  return trimmed;
}

export function buildTeamConsoleUrl(
  account: CloudAccountSummary | null | undefined,
  intent: TeamConsoleIntent = 'invite',
  options?: BuildTeamConsoleUrlOptions,
): string | null {
  const rawBase = account?.consoleUrl?.trim();
  if (!rawBase) return null;
  const externalWsId = account?.activeWorkspace?.externalWorkspaceId?.trim();
  if (intent !== 'create' && !externalWsId) return null;
  try {
    const url = new URL(rawBase);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    url.pathname = url.pathname.replace(/\/(?:settings|team)\/?$/, '').replace(/\/?$/, '/team');
    const source = sanitizeSourceParam(options?.source);
    if (intent !== 'create' && externalWsId) {
      const params = new URLSearchParams({ workspaceId: externalWsId });
      if (intent === 'invite') {
        params.set('invite', 'auto');
        params.set('workspaceScope', 'invite');
      }
      if (source) params.set('source', source);
      url.search = params.toString();
    } else {
      const params = new URLSearchParams({ workspace: 'create' });
      if (source) params.set('source', source);
      url.search = params.toString();
    }
    url.hash = '';
    return url.href;
  } catch {
    // fail-open: malformed consoleUrl falls back to null so callers can open account settings.
    return null;
  }
}

export function buildTeamInviteUrl(
  account: CloudAccountSummary | null | undefined,
  options?: BuildTeamConsoleUrlOptions,
): string | null {
  return buildTeamConsoleUrl(account, 'invite', options);
}

export function isInvitePromptDismissed(storageKey: string): boolean {
  const storage = safeLocalStorage();
  if (!storage) return false;
  try {
    const raw = storage.getItem(storageKey);
    if (!raw) return false;
    const until = Number(raw);
    if (!Number.isFinite(until)) return false;
    return Date.now() < until;
  } catch {
    // fail-open: unreadable browser storage treats the invite prompt as not dismissed.
    return false;
  }
}

export function dismissInvitePrompt(storageKey: string, cooldownDays = 14): void {
  const storage = safeLocalStorage();
  if (!storage) return;
  try {
    storage.setItem(storageKey, String(Date.now() + cooldownDays * DAY_MS));
  } catch {
    // fail-open: ignore storage restrictions when persisting the dismiss cooldown.
  }
  for (const listener of dismissalListeners) listener();
}

export interface OpenTeamInviteTracking {
  page: V2ClickProps['page'];
  scene?: V2ClickProps['scene'];
  area: V2ClickProps['area'];
  element?: V2ClickProps['element'];
  optionValue?: string;
  /** Whitelisted AMR `source` attribution parameter appended to `/team?...&source=...`. */
  source?: string;
  workId?: string;
  ctx?: V2ClientEventContext;
}

export interface TeamInviteViewTracking {
  page: V2ViewProps['page'];
  scene?: V2ViewProps['scene'];
  area: V2ViewProps['area'];
  element?: V2ViewProps['element'];
  workId?: string;
  viewKey: string;
  ctx?: V2ClientEventContext;
}

export function trackTeamInviteViewed(tracking: TeamInviteViewTracking): void {
  trackV2ElementViewed(
    {
      page: tracking.page,
      ...(tracking.scene ? { scene: tracking.scene } : {}),
      area: tracking.area,
      element: tracking.element ?? 'invite_teammates',
      ...(tracking.workId ? { work_id: tracking.workId } : {}),
    },
    { ...(tracking.ctx ?? {}), viewKey: tracking.viewKey },
  );
}

export function openTeamInvitePage(
  account: CloudAccountSummary | null | undefined,
  tracking: OpenTeamInviteTracking,
): boolean {
  const href = buildTeamInviteUrl(account, tracking.source ? { source: tracking.source } : undefined);
  if (!href) return false;
  trackV2ElementClicked(
    {
      page: tracking.page,
      ...(tracking.scene ? { scene: tracking.scene } : {}),
      area: tracking.area,
      element: tracking.element ?? 'invite_teammates',
      nav_target: 'external',
      option_value: tracking.optionValue ?? 'invite_teammates',
      ...(tracking.workId ? { work_id: tracking.workId } : {}),
    },
    tracking.ctx,
  );
  window.open(href, '_blank', 'noopener,noreferrer');
  return true;
}
