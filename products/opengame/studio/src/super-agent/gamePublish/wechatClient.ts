import type { ConfirmStep } from '../../../../shared/wechat-publish';
import { gameFetch } from '../../gameHostBoundary/api';

const BASE = '/motion-api/publish/wechat';

export class WechatPublishError extends Error {
  constructor(readonly code: string, message: string, readonly status: number) {
    super(message);
    this.name = 'WechatPublishError';
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await gameFetch(`${BASE}${path}`, {
    credentials: 'same-origin',
    ...init,
    headers: { ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    let code = 'REQUEST_FAILED';
    let message = `Request failed (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error?.code) code = String(payload.error.code);
      else if (payload?.code) code = String(payload.code);
      if (payload?.error?.message) message = String(payload.error.message);
      else if (typeof payload?.error === 'string') message = payload.error;
    } catch {
      // Not JSON
    }
    throw new WechatPublishError(code, message, res.status);
  }
  return res.json() as Promise<T>;
}

export type WechatConfirmStepKey = 'account' | 'testers' | 'category' | 'review' | 'filing' | 'release';

export type WechatStepKey = WechatConfirmStepKey | 'appid' | 'key' | 'ip' | 'port' | 'preview' | 'upload';

export interface WechatProjectSummary {
  exists: boolean;
  hasGameJs: boolean;
  hasGameJson: boolean;
  /** Bytes of every uploaded file (main package + subpackages; `mock-*.js` and `port-report.json` excluded). */
  totalBytes: number;
  /** Bytes counted toward the 4 MB main package: uploaded files outside the subpackage roots declared in game.json. */
  mainPackageBytes?: number;
  mainPackageLimitBytes: number;
  /** WeChat's cap on all packages together (30 MB). */
  totalLimitBytes?: number;
  subpackageRoots?: string[];
  /** Entry files WeChat needs for declared folder subpackages that are missing, e.g. `assets/game.js`. */
  missingSubpackageEntries?: string[];
  /** Verified port (entry files, subpackage entries, passed smoke test); size is not part of it. */
  portReady: boolean;
  /** Source-size estimate over a WeChat limit; WeChat enforces the real limit on the built package at preview/upload. */
  sizeWarning?: string | null;
}

/** Which WeChat size limit a port breaks, if any. Older local services without split sizes compare total bytes to 4 MB. */
export function wechatSizeIssue(project: WechatProjectSummary): { scope: 'main' | 'total'; size: number; limit: number } | undefined {
  const main = project.mainPackageBytes ?? project.totalBytes;
  if (main > project.mainPackageLimitBytes) return { scope: 'main', size: main, limit: project.mainPackageLimitBytes };
  if (project.totalLimitBytes !== undefined && project.totalBytes > project.totalLimitBytes) {
    return { scope: 'total', size: project.totalBytes, limit: project.totalLimitBytes };
  }
  return undefined;
}

export interface WechatPublishGuidance {
  nextStep: WechatStepKey | null;
  owner: 'user_wechat_console' | 'user_studio_panel' | 'agent' | 'done';
  nextToolAction: 'set_appid' | 'confirm' | 'confirm_upload' | 'ip_check' | 'preview' | 'upload' | null;
  requiresUserAuthorization: boolean;
  keyUploadSurface: 'studio_publish_panel';
  workspaceRelativePaths: {
    gameDir: string;
    wechatProjectDir: string;
  };
  summary: string;
}

export interface WechatAdUnitsInput {
  rewardedUnitId?: string;
  interstitialUnitId?: string;
  bannerUnitId?: string;
}

export interface WechatAdsConfigSummary {
  rewardedUnitId: string;
  interstitialUnitId: string;
  bannerUnitId: string;
  declaredPlacements: Array<{ id: string; kind: 'rewarded' | 'interstitial' | 'banner'; label?: string }>;
}

/** Publish progress the local service keeps per game; updated by right-panel actions and local CI. */
export interface WechatPublishStatus {
  gameId: string;
  appid: string | null;
  hasKey: boolean;
  /** WeChat refused the saved key since it was saved: Studio's Publish panel offers to replace the key file. */
  keyRejected?: boolean;
  project?: WechatProjectSummary;
  steps: Array<{ key: WechatStepKey; status: 'done' | 'todo' | 'blocked' | 'unknown'; later: boolean; at?: string; detail?: string }>;
  current: WechatStepKey | null;
  guidance?: WechatPublishGuidance;
  adsConfig?: WechatAdsConfigSummary;
  ipCheck?: { allowed: boolean; ip?: string; checkedAt: string } | null;
  preview: { createdAt: string; qrcodeUrl: string } | null;
  upload?: { state: 'done' | 'failed' | 'unknown'; version: string; desc?: string; at: string; error?: string } | null;
  uploadedVersion?: string | null;
  nextVersion?: string;
  game?: { title: string; description: string; controls: string };
}

export const APPID_PATTERN = /^wx[0-9a-f]{16}$/i;

type StateAction =
  | { action: 'appid'; appid: string }
  | { action: 'confirm'; step: ConfirmStep }
  | { action: 'confirm-upload'; present: boolean }
  | { action: 'ip-check' | 'preview' }
  | { action: 'upload'; version: string; desc?: string };

export const wechatClient = {
  action: (gameId: string, { action, ...body }: StateAction) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/${action}`, { method: 'POST', body: JSON.stringify(body) }),
  state: (gameId: string) => call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}`),
  listCredentials: () => call<{ saved: Array<{ appid: string; savedAt: string }> }>('/credentials'),
  saveKey: (appid: string, privateKey: string) =>
    call<{ appid: string; hasKey: boolean; savedAt: string }>('/credentials', { method: 'PUT', body: JSON.stringify({ appid, privateKey }) }),
  setAppId: (gameId: string, appid: string) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/appid`, { method: 'POST', body: JSON.stringify({ appid }) }),
  confirm: (gameId: string, step: WechatConfirmStepKey) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/confirm`, { method: 'POST', body: JSON.stringify({ step }) }),
  confirmUpload: (gameId: string, present: boolean) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/confirm-upload`, { method: 'POST', body: JSON.stringify({ present }) }),
  ipCheck: (gameId: string) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/ip-check`, { method: 'POST', body: '{}' }),
  preview: (gameId: string, adUnits?: WechatAdUnitsInput) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/preview`, {
      method: 'POST',
      body: JSON.stringify(adUnits ?? {}),
    }),
  upload: (gameId: string, input: { version: string; desc: string; confirmMissing?: boolean } & WechatAdUnitsInput) =>
    call<WechatPublishStatus>(`/state/${encodeURIComponent(gameId)}/upload`, { method: 'POST', body: JSON.stringify(input) }),
};
