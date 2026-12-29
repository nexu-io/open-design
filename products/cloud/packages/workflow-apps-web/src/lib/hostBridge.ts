import {
  WORKFLOW_APPS_BRIDGE_NAMESPACE,
  WORKFLOW_APPS_UI_PREFIX,
  isWorkflowAppsHostSyncMessage,
  type WorkflowAppsHostTheme,
  type WorkflowAppsWriteAccess,
} from '@open-design/workflow-apps-contracts';

export interface HostBridgeState {
  readonly embedded: boolean;
  readonly theme: WorkflowAppsHostTheme;
  readonly locale: string;
  readonly guest: boolean;
  readonly workspaceId?: string;
  readonly effectiveWriteAccess: WorkflowAppsWriteAccess;
  readonly stageInsetPx: number;
}

export function readSlugFromLocation(): string {
  if (typeof window === 'undefined') return 'drama-ad';
  const pathname = window.location.pathname;
  const rest = pathname.startsWith(WORKFLOW_APPS_UI_PREFIX)
    ? pathname.slice(WORKFLOW_APPS_UI_PREFIX.length)
    : pathname;
  const firstSegment = rest.replace(/^\/+/, '').split('/')[0]?.trim();
  return firstSegment && /^[\w-]{1,80}$/.test(firstSegment) ? firstSegment : 'drama-ad';
}

export function readInitialHostState(): HostBridgeState {
  if (typeof window === 'undefined') {
    return {
      embedded: false,
      theme: 'dark',
      locale: 'en',
      guest: false,
      effectiveWriteAccess: 'writable',
      stageInsetPx: 0,
    };
  }
  const params = new URLSearchParams(window.location.search);
  const theme: WorkflowAppsHostTheme = params.get('theme') === 'light' ? 'light' : 'dark';
  const locale = params.get('locale')?.trim() || navigator.language || 'en';
  const insetRaw = Number.parseInt(params.get('inset') ?? '0', 10);
  const stageInsetPx = Number.isFinite(insetRaw) && insetRaw > 0 ? insetRaw : 0;
  return {
    embedded: params.get('embed') === 'studio' || window.parent !== window,
    theme,
    locale,
    guest: params.get('guest') === '1',
    workspaceId: params.get('workspaceId')?.trim() || undefined,
    effectiveWriteAccess: 'writable',
    stageInsetPx,
  };
}

export type WorkflowAppsChildEventPayload =
  | { readonly type: 'app_ready'; readonly slug: string }
  | { readonly type: 'navigate'; readonly slug: string }
  | { readonly type: 'request_login'; readonly hookId?: 'header_signin' | 'studio_generate' };

export function postToHost(message: WorkflowAppsChildEventPayload): void {
  if (typeof window === 'undefined' || window.parent === window) return;
  window.parent.postMessage(
    { ...message, namespace: WORKFLOW_APPS_BRIDGE_NAMESPACE },
    window.location.origin,
  );
}

export function subscribeHostSync(onUpdate: (patch: Partial<HostBridgeState>) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    if (!isWorkflowAppsHostSyncMessage(event.data)) return;
    onUpdate({
      theme: event.data.theme,
      locale: event.data.locale,
      ...(typeof event.data.guest === 'boolean' ? { guest: event.data.guest } : {}),
      ...(event.data.workspaceId !== undefined ? { workspaceId: event.data.workspaceId } : {}),
      ...(event.data.effectiveWriteAccess ? { effectiveWriteAccess: event.data.effectiveWriteAccess } : {}),
      ...(typeof event.data.stageInsetPx === 'number' ? { stageInsetPx: event.data.stageInsetPx } : {}),
    });
  };
  window.addEventListener('message', handler);
  return () => window.removeEventListener('message', handler);
}
