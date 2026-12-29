import { workflowAppsUiPath } from './types.ts';

export const WORKFLOW_APPS_BRIDGE_NAMESPACE = 'opendesign:workflow-apps' as const;

export type WorkflowAppsHostTheme = 'light' | 'dark';
export type WorkflowAppsWriteAccess = 'writable' | 'read_only' | 'unknown';

export interface WorkflowAppsHostSyncMessage {
  readonly namespace: typeof WORKFLOW_APPS_BRIDGE_NAMESPACE;
  readonly type: 'host_sync';
  readonly theme: WorkflowAppsHostTheme;
  readonly locale: string;
  readonly guest?: boolean;
  readonly workspaceId?: string;
  readonly effectiveWriteAccess?: WorkflowAppsWriteAccess;
  readonly stageInsetPx?: number;
}

export type WorkflowAppsChildMessage =
  | {
      readonly namespace: typeof WORKFLOW_APPS_BRIDGE_NAMESPACE;
      readonly type: 'app_ready';
      readonly slug: string;
    }
  | {
      readonly namespace: typeof WORKFLOW_APPS_BRIDGE_NAMESPACE;
      readonly type: 'navigate';
      readonly slug: string;
    }
  | {
      readonly namespace: typeof WORKFLOW_APPS_BRIDGE_NAMESPACE;
      readonly type: 'request_login';
      readonly hookId?: 'header_signin' | 'studio_generate';
    };

export function isWorkflowAppsHostSyncMessage(raw: unknown): raw is WorkflowAppsHostSyncMessage {
  if (!raw || typeof raw !== 'object') return false;
  const msg = raw as Record<string, unknown>;
  return (
    msg.namespace === WORKFLOW_APPS_BRIDGE_NAMESPACE &&
    msg.type === 'host_sync' &&
    (msg.theme === 'light' || msg.theme === 'dark') &&
    typeof msg.locale === 'string'
  );
}

export function isWorkflowAppsChildMessage(raw: unknown): raw is WorkflowAppsChildMessage {
  if (!raw || typeof raw !== 'object') return false;
  const msg = raw as Record<string, unknown>;
  if (msg.namespace !== WORKFLOW_APPS_BRIDGE_NAMESPACE) return false;
  if (msg.type === 'app_ready' || msg.type === 'navigate') {
    return typeof msg.slug === 'string' && /^[\w-]{1,80}$/.test(msg.slug);
  }
  if (msg.type === 'request_login') {
    return (
      msg.hookId === undefined ||
      msg.hookId === 'header_signin' ||
      msg.hookId === 'studio_generate'
    );
  }
  return false;
}

export function buildWorkflowAppsEmbedUrl(options: {
  readonly slug?: string | null;
  readonly theme: WorkflowAppsHostTheme;
  readonly locale: string;
  readonly guest?: boolean;
  readonly workspaceId?: string;
  readonly stageInsetPx?: number;
  readonly publicBase?: (path: string) => string;
}): string {
  const path = workflowAppsUiPath(options.slug, {
    embed: 'studio',
    theme: options.theme,
    locale: options.locale,
    guest: options.guest ? '1' : undefined,
    workspaceId: options.workspaceId,
    inset:
      typeof options.stageInsetPx === 'number' && Number.isFinite(options.stageInsetPx) && options.stageInsetPx > 0
        ? String(Math.round(options.stageInsetPx))
        : undefined,
  });
  return options.publicBase ? options.publicBase(path) : path;
}
