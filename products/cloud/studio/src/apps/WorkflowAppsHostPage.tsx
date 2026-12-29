import { useEffect, useMemo, useRef } from 'react';
import {
  WORKFLOW_APPS_BRIDGE_NAMESPACE,
  buildWorkflowAppsEmbedUrl,
  isWorkflowAppsChildMessage,
  type WorkflowAppsHostTheme,
} from '../../../packages/workflow-apps-contracts/src/index';
import { toPublic } from '../../../shared/public-base';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary } from '../motion/AccountSettings';
import { startAccountLogin } from '../motion/accountLogin';
import { newTrackingId } from '../motion/reporting';
import { useIsKnownCloudGuest } from '../utils/cloudRuntime';

interface WorkflowAppsHostPageProps {
  readonly slug?: string | null;
  readonly onSelectApp?: (slug: string) => void;
}

function readHostTheme(): WorkflowAppsHostTheme {
  if (typeof document === 'undefined') return 'dark';
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' || attr === 'paper' ? 'light' : 'dark';
}

/**
 * Thin Studio host shell for standalone Workflow Apps (`/apps/:slug`).
 *
 * Keeps the main Studio top bar and sidebar intact (including `--stage-inset` top clearance)
 * while delegating all app UI and API traffic to the independently deployed `workflow-apps-api`
 * service (`/workflow-apps-ui/*` + `/api/workflow-apps/*`).
 */
export function WorkflowAppsHostPage({ slug, onSelectApp }: WorkflowAppsHostPageProps) {
  const { locale, t } = useI18n();
  const knownCloudGuest = useIsKnownCloudGuest();
  const { account } = useAccountSummary();
  const isGuest = knownCloudGuest || account?.state === 'signed-out';
  const workspaceId = account?.activeWorkspace?.externalWorkspaceId ?? account?.activeWorkspace?.id ?? undefined;
  const effectiveWriteAccess = account?.activeWorkspace?.effectiveWriteAccess ?? 'unknown';

  const frameRef = useRef<HTMLIFrameElement>(null);
  const onSelectAppRef = useRef(onSelectApp);
  onSelectAppRef.current = onSelectApp;
  const initialMountRef = useRef({ locale, isGuest, workspaceId });

  const initialSrc = useMemo(
    () =>
      buildWorkflowAppsEmbedUrl({
        slug,
        theme: readHostTheme(),
        locale: initialMountRef.current.locale,
        guest: initialMountRef.current.isGuest,
        workspaceId: initialMountRef.current.workspaceId,
        stageInsetPx: 0,
        publicBase: toPublic,
      }),
    [slug],
  );

  useEffect(() => {
    const pushSync = () => {
      const target = frameRef.current?.contentWindow;
      if (!target || typeof window === 'undefined') return;
      target.postMessage(
        {
          namespace: WORKFLOW_APPS_BRIDGE_NAMESPACE,
          type: 'host_sync',
          theme: readHostTheme(),
          locale,
          guest: isGuest,
          ...(workspaceId ? { workspaceId } : {}),
          effectiveWriteAccess,
          stageInsetPx: 0,
        },
        window.location.origin,
      );
    };

    pushSync();
    const frame = frameRef.current;
    frame?.addEventListener('load', pushSync);
    const observer =
      typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => pushSync())
        : null;
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!isWorkflowAppsChildMessage(event.data)) return;
      if (event.data.type === 'app_ready') {
        pushSync();
      } else if (event.data.type === 'navigate') {
        onSelectAppRef.current?.(event.data.slug);
      } else if (event.data.type === 'request_login') {
        void startAccountLogin({
          hookId: event.data.hookId ?? 'header_signin',
          entryId: newTrackingId(),
        }).catch(() => {
          // fail-open: login redirect failure is surfaced by the host auth helper.
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      frame?.removeEventListener('load', pushSync);
      observer?.disconnect();
      window.removeEventListener('message', onMessage);
    };
  }, [locale, isGuest, workspaceId, effectiveWriteAccess]);

  return (
    <div className="od-wa-page">
      <iframe
        ref={frameRef}
        src={initialSrc}
        title={t('Feed Drama Ad Batch Workbench')}
        className="od-wa-frame"
        allow="clipboard-read; clipboard-write"
      />
    </div>
  );
}
