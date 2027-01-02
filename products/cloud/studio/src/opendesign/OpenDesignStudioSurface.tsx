import { readPublicBase } from '../../../shared/public-base';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { RiCloseLine, RiSearchLine } from 'open-design-ui/icons';
import { Input } from 'open-design-ui/input';
import { StudioFilterRail } from '../components/StudioFilterRail';
import type { CloudCatalogFilterRailProps } from '../../../packages/opendesign-studio/src/components/cloud/CloudDesignLanding';
import { OpenDesignToolbarProvider } from './openDesignToolbar';
import type { SuperAgentDesignModuleId, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { useI18n as useHostI18n } from '../i18n/I18n';
import { useShownStudioTheme } from '../utils/studioTheme';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { registerDraftSource } from '../utils/desktopDrafts';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { queueDesignScreenshotFlight } from '../super-agent/designScreenshotFlight';
import { buildLoginUrl, navigateToHostedLogin } from '../motion/accountLogin';
import { startDirectAccountSignIn } from '../motion/directSignIn';
import { reportEditorSaveFailed, type EditorSaveMode } from '../motion/editorStability';
import { resolveDesignModuleV2 } from '../router/routeArrivalHelpers';
import { trackV2ElementClicked } from '../motion/trackingV2';
import { isInitialAccountHydrationEvent, subscribeStudioWindowEvent } from '../utils/cloudRuntime';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import type { DesignSceneTarget } from '../motion/workspacePageRouting';
import { CloudWorkspace, type CloudActiveProjectAccess } from '../../../packages/opendesign-studio/src/components/cloud/CloudWorkspace';
import { useCloudWorkspaceSession } from '../../../packages/opendesign-studio/src/components/cloud/useCloudWorkspaceSession';
import type {
  CompanionEvent,
  CompanionScreenshotPayload,
  designAttachments,
} from '../../../packages/opendesign-studio/src/platform/design-companion';
export type { CompanionScreenshotPayload };
import { retainWorkbenchHost, type WorkbenchHost, type WorkbenchHostRetention, type WorkbenchSnapshot } from '../../../packages/opendesign-studio/src/platform/hosted-runtime';
import { OpenDesignLocaleProvider } from '../../../packages/opendesign-studio/src/i18n';
import { OpenDesignRouterProvider, type OpenDesignRoute } from '../../../packages/opendesign-studio/src/router';
import type { DesignSystemSummary, DesignTemplate } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import type { WorkspaceCollabContext } from '../../../packages/opendesign-studio/src/shims/contracts';

const GUEST_CONTEXT: WorkspaceCollabContext = {
  workspaceId: 'guest',
  workspaceName: 'OpenDesign',
  workspaceType: 'personal',
  workspaceMemberId: '',
  role: 'member',
  memberStatus: 'active',
  lifecycleState: 'active',
  effectiveWriteAccess: 'read_only',
  permissions: { canShareProjects: false, canWriteSyncedFiles: false },
};

const SCENARIO_TO_SUPER_AGENT_MODULE: Record<string, SuperAgentDesignModuleId> = {
  prototype: 'prototype',
  image: 'image',
  mobile: 'mobile-app',
  'mobile-app': 'mobile-app',
  deck: 'deck',
  'web-clone': 'web-clone',
  dashboard: 'live-artifact',
  'live-artifact': 'live-artifact',
  document: 'document',
  poster: 'poster',
  webgl: 'webgl',
};

const CLOUD_DESIGN_PRIMARY_FILTER_IDS = new Set(['all', 'prototype', 'mobile-app', 'deck', 'webgl']);

function CloudCatalogFilterRail({
  items,
  activeId,
  onSelect,
  query,
  onQueryChange,
  searchPlaceholder,
  headerTools,
}: CloudCatalogFilterRailProps) {
  const { t } = useHostI18n();
  const searchInputRef = useRef<HTMLInputElement>(null);
  return (
    <StudioFilterRail
      items={items}
      activeId={activeId}
      scopeKey="cloud-design-catalog"
      onSelect={onSelect}
      ariaLabel={t('Template filters')}
      primaryIds={CLOUD_DESIGN_PRIMARY_FILTER_IDS}
      maxPrimary={5}
      barClassName="om-sa-showcase-bar"
      tabsClassName="om-sa-showcase-tabs"
      barDataAttrs={{ 'data-design-gallery': 'true' }}
      trailing={(
        <div className="om-sa-design-bar-controls">
          <Input
            ref={searchInputRef}
            size="default"
            data-has-value={query ? 'true' : undefined}
            className="om-sa-game-search om-sa-design-search"
            prefix={<RiSearchLine size={14} className="text-text-muted" onClick={() => searchInputRef.current?.focus()} />}
            suffix={query ? (
              <Button
                variant="plain"
                className="om-sa-game-search-clear"
                aria-label={t('Clear')}
                onMouseDown={event => event.preventDefault()}
                onClick={event => {
                  event.stopPropagation();
                  onQueryChange('');
                }}
              >
                <RiCloseLine size={12} />
              </Button>
            ) : undefined}
            value={query}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={event => onQueryChange(event.target.value)}
          />
          {headerTools}
        </div>
      )}
    />
  );
}

function renderCloudCatalogFilterRail(railProps: CloudCatalogFilterRailProps) {
  return <CloudCatalogFilterRail {...railProps} />;
}

export type ActiveDesignProjectAccess = CloudActiveProjectAccess;

export interface OpenDesignStudioSurfaceProps {
  scene: DesignSceneTarget | null;
  projectId: string | null;
  embedded?: boolean;
  catalogOnly?: boolean;
  catalogToolsHost?: HTMLElement | null;
  activeScenario?: string;
  externalRevision?: string;
  externalReloadKey?: number;
  onNavigateDesign: (next: { scene: DesignSceneTarget; projectId: string | null }, replace?: boolean) => void;
  onOpenSuperAgentDesign?: (moduleId: SuperAgentDesignModuleId) => void;
  onAttachResource?: (attachment: SuperAgentResourceAttachment) => void;
  onSelectImageCategory?: () => void;
  onSelectScenarioCategory?: (scenario: string) => void;
  onAttachAnnotations?: (attachments: SuperAgentResourceAttachment[], sendImmediately?: boolean) => boolean | void;
  onAttachScreenshot?: (screenshot: CompanionScreenshotPayload) => Promise<boolean> | boolean | void;
  onActiveProjectAccessChange?: (access: ActiveDesignProjectAccess | null) => void;
  onToggleFullscreen?: (fullscreen: boolean) => void;
  onRequestSignIn?: () => void;
}

function toSuperAgentAttachments(
  items: ReturnType<typeof designAttachments>,
): SuperAgentResourceAttachment[] {
  return items.map(item => ({
    id: item.id,
    kind: 'browser-annotation',
    title: item.title,
    subtitle: item.subtitle,
    previewUrl: item.previewUrl,
    annotation: {
      mode: 'design-comment',
      projectId: item.annotation.projectId,
      revision: item.annotation.revision,
      commentId: item.annotation.commentId,
      filePath: item.annotation.filePath,
      artifactId: item.annotation.artifactId,
      artifactKind: 'design-project',
      pageUrl: item.annotation.pageUrl,
      comment: item.annotation.comment,
      screenshotUrl: item.annotation.screenshotUrl,
      screenshotSource: item.annotation.screenshotSource,
      viewport: item.annotation.viewport,
      region: item.annotation.region,
      element: item.annotation.element
        ? {
            selector: item.annotation.element.selector,
            id: item.annotation.element.id,
            label: item.annotation.element.label,
            sourceFile: item.annotation.element.sourceFile,
            pageUrl: item.annotation.element.pageUrl,
            tagName: item.annotation.element.tagName,
            htmlPreview: item.annotation.element.htmlPreview,
            styles: item.annotation.element.styles,
            rect: item.annotation.element.rect,
            viewport: item.annotation.element.viewport,
          }
        : undefined,
    },
  }));
}

export default function OpenDesignStudioSurface({
  scene,
  projectId,
  embedded = false,
  catalogOnly = false,
  catalogToolsHost,
  activeScenario,
  externalRevision,
  externalReloadKey,
  onNavigateDesign,
  onOpenSuperAgentDesign,
  onAttachResource,
  onSelectImageCategory,
  onSelectScenarioCategory,
  onAttachAnnotations,
  onAttachScreenshot,
  onActiveProjectAccessChange,
  onToggleFullscreen,
  onRequestSignIn,
}: OpenDesignStudioSurfaceProps) {
  const { locale, t } = useHostI18n();
  const theme = useShownStudioTheme();
  const unsavedRef = useRef(false);
  const setHasUnsavedDraft = useCallback((dirty: boolean) => {
    unsavedRef.current = dirty;
  }, []);
  // Saving a design is the user's choice, so the desktop client may only ask, never flush it.
  useEffect(() => registerDraftSource({ status: () => (unsavedRef.current ? 'unsaved' : 'saved') }), []);

  const { runtime, failed, workspaceRevoked, refresh, select, logout } = useCloudWorkspaceSession({
    shouldHoldRevokedWorkspace: () => unsavedRef.current,
  });

  const activeDesignWorkspaceId = runtime?.session.authenticated
    ? (runtime.context?.workspaceId ?? null)
    : null;
  const previousDesignWorkspaceRef = useRef<string | null>(activeDesignWorkspaceId);
  const projectIdRef = useRef(projectId);
  projectIdRef.current = projectId;
  const sceneRef = useRef(scene);
  sceneRef.current = scene;
  // Embedded projects and the catalog use fixed routing scenes.
  const trackingSceneRef = useRef(activeScenario ?? scene);
  trackingSceneRef.current = activeScenario ?? scene;
  const onNavigateDesignRef = useRef(onNavigateDesign);
  onNavigateDesignRef.current = onNavigateDesign;

  // Keep Design workspace session in sync when the user switches workspaces in the global account menu.
  useEffect(() => subscribeStudioWindowEvent('motion:account-changed', (event: Event) => {
    if (isInitialAccountHydrationEvent(event)) return;
    void refresh();
  }), [refresh]);

  // Leave any open Design project from the previous workspace once the active workspace switches.
  useEffect(() => {
    const previous = previousDesignWorkspaceRef.current;
    previousDesignWorkspaceRef.current = activeDesignWorkspaceId;
    if (!previous || !activeDesignWorkspaceId || previous === activeDesignWorkspaceId) return;
    if (projectIdRef.current && !embedded) {
      onNavigateDesignRef.current({ scene: sceneRef.current ?? 'projects', projectId: null }, true);
    }
  }, [activeDesignWorkspaceId, embedded]);

  const handleCompanionEvent = useCallback(
    (event: CompanionEvent, sendImmediately = false): boolean => {
      if (event.type === 'prompt') {
        const moduleId = SCENARIO_TO_SUPER_AGENT_MODULE[event.scenario] ?? 'prototype';
        const parts = [event.prompt.trim()];
        if (event.templateId) parts.push(`[Template: ${event.templateId}]`);
        if (event.designSystemId) parts.push(`[Design System: ${event.designSystemId}]`);
        queueSuperAgentHandoff({
          prompt: parts.join('\n'),
          ...(event.attachments && { attachments: toSuperAgentAttachments(event.attachments) }),
          mode: 'design',
          designModule: moduleId,
          newChat: !embedded,
          autoSend: true,
        });
        onOpenSuperAgentDesign?.(moduleId);
        return true;
      }
      if (event.type === 'attachments' && event.attachments.length > 0) {
        if (onAttachAnnotations) {
          const result = onAttachAnnotations(toSuperAgentAttachments(event.attachments), sendImmediately);
          return result !== false;
        }
        const summaryLines = event.attachments.map(
          item => `- [${item.annotation.filePath}] ${item.annotation.comment}`,
        );
        queueSuperAgentHandoff({
          prompt: `Please address these design review annotations:\n${summaryLines.join('\n')}`,
          attachments: toSuperAgentAttachments(event.attachments),
          mode: 'design',
          designModule: 'prototype',
          newChat: false,
          autoSend: sendImmediately,
        });
        onOpenSuperAgentDesign?.('prototype');
        return true;
      }
      if (event.type === 'screenshot') {
        if (onAttachScreenshot) {
          void onAttachScreenshot(event.screenshot);
          return true;
        }
        const shot = event.screenshot;
        const pageUrl = `/projects/${encodeURIComponent(shot.projectId)}`;
        const attachment: SuperAgentResourceAttachment = {
          id: `design-shot-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          kind: 'browser-annotation',
          title: shot.title || shot.filePath,
          subtitle: shot.filePath,
          previewUrl: shot.dataUrl,
          annotation: {
            mode: 'screenshot',
            pageUrl,
            pageTitle: shot.title,
            filePath: shot.filePath,
            viewport: shot.viewport,
            screenshotUrl: shot.dataUrl,
            artifactId: `design:${shot.projectId}`,
            artifactKind: 'design-project',
            projectId: shot.projectId,
            revision: shot.revision,
          },
        };
        if (onAttachAnnotations) {
          queueDesignScreenshotFlight(attachment, shot);
          const result = onAttachAnnotations([attachment]);
          return result !== false;
        }
        queueSuperAgentHandoff({
          prompt: '',
          attachments: [attachment],
          mode: 'design',
          designModule: 'prototype',
          newChat: false,
          autoSend: false,
        });
        onOpenSuperAgentDesign?.('prototype');
        return true;
      }
      return false;
    },
    [embedded, onAttachAnnotations, onAttachScreenshot, onOpenSuperAgentDesign],
  );

  // Keep mutable callbacks and state in refs so hostBridge identity stays stable across parent
  // re-renders; otherwise FileViewer's companion fullscreen effect bounces onToggleFullscreen
  // on every render (OPEND-8435).
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;
  const onRequestSignInRef = useRef(onRequestSignIn);
  onRequestSignInRef.current = onRequestSignIn;
  const onToggleFullscreenRef = useRef(onToggleFullscreen);
  onToggleFullscreenRef.current = onToggleFullscreen;
  const handleCompanionEventRef = useRef(handleCompanionEvent);
  handleCompanionEventRef.current = handleCompanionEvent;
  const hasToggleFullscreen = Boolean(onToggleFullscreen);

  // Install the native in-process WorkbenchHost bridge so CloudDesignLanding,
  // CloudWorkspace, and CloudFileViewer operate natively inside OpenGame's shell.
  const hostBridge = useMemo<WorkbenchHost>(() => {
    const makeSnapshot = (): WorkbenchSnapshot => ({
      href: typeof window !== 'undefined' ? window.location.href : 'http://localhost/design',
      theme,
      locale,
      locales: ['en', 'zh-CN', 'zh-TW'],
      account: {
        signedIn: Boolean(runtimeRef.current?.session.authenticated),
        email: runtimeRef.current?.session.email ?? null,
      },
      tokens: {},
    });
    return {
      embedded,
      theme,
      apiPrefix: readPublicBase()?.apiPrefix ?? '',
      assetPrefix: '/',
      snapshot: makeSnapshot,
      subscribe: () => () => {},
      navigate: async (path: string, replace = false) => {
        const match = /^\/projects\/([^/?#]+)/.exec(path);
        if (match) {
          onNavigateDesignRef.current({ scene: sceneRef.current ?? 'projects', projectId: decodeURIComponent(match[1]!) }, replace);
        } else {
          onNavigateDesignRef.current({ scene: 'prototype', projectId: null }, replace);
        }
        return true;
      },
      back: async () => {
        onNavigateDesignRef.current({ scene: 'projects', projectId: null }, false);
        return true;
      },
      setLeaveGuard: () => {},
      fetch: (input, init) => fetch(input, { credentials: 'include', ...init }),
      track: (event, properties) => {
        if (event === 'editor_save_failed') {
          const rawMode = properties.save_mode;
          const saveMode: EditorSaveMode =
            rawMode === 'visual' || rawMode === 'autosave' || rawMode === 'commit' ? rawMode : 'manual';
          reportEditorSaveFailed({
            studio: 'design',
            saveMode,
            statusCode: typeof properties.status_code === 'number' ? properties.status_code : undefined,
            errorCode: typeof properties.error_code === 'string' ? properties.error_code : undefined,
            unsavedChangesLost: properties.unsaved_changes_lost === true,
          });
          return;
        }
        if (event !== 'element_clicked') return;
        const area = typeof properties.area === 'string' ? properties.area : 'design_studio';
        const element = typeof properties.element === 'string' ? properties.element : 'other';
        const page = properties.page === 'template_detail' ? 'template_detail' : 'studio';
        const workId = typeof properties.work_id === 'string' ? sanitizeV2EntityId(properties.work_id) : undefined;
        const optionValue = typeof properties.option_value === 'string' ? sanitizeSnakeEnum(properties.option_value) : undefined;
        const hookId = typeof properties.hook_id === 'string' ? properties.hook_id : undefined;
        trackV2ElementClicked(
          {
            page,
            ...(page === 'studio' ? { scene: 'design' } : {}),
            area,
            element,
            ...(workId ? { work_id: workId } : {}),
            ...(optionValue ? { option_value: optionValue } : {}),
            ...(hookId ? { hook_id: hookId as Parameters<typeof trackV2ElementClicked>[0]['hook_id'] } : {}),
          },
          { studio: 'design', workType: resolveDesignModuleV2(trackingSceneRef.current).workType },
        );
      },
      setLocale: () => {},
      openSettings: () => {},
      signIn: () => {
        if (onRequestSignInRef.current) onRequestSignInRef.current();
        else {
          void startDirectAccountSignIn('header_signin', () => {
            const hookId = 'header_signin';
            void navigateToHostedLogin(buildLoginUrl(undefined, { hookId, studioId: 'design' }), { hookId });
          });
        }
      },
      onCompanionEvent: event => handleCompanionEventRef.current(event),
      onSendToSuperAgent: (attachments, sendImmediately) =>
        handleCompanionEventRef.current({ type: 'attachments', attachments }, sendImmediately),
      ...(hasToggleFullscreen
        ? { onToggleFullscreen: (fullscreen: boolean) => onToggleFullscreenRef.current?.(fullscreen) }
        : {}),
      storage: {
        migrationDaemonOrigin: () => readStorage('local', 'open-design:migration-daemon-origin'),
        read: async area => {
          try {
            return readStorage(area, 'od.cloud.state');
          } catch {
            return null;
          }
        },
        write: async (area, value) => {
          try {
            writeStorage(area, 'od.cloud.state', value);
          } catch {
            // Ignore storage errors in restricted browsing contexts.
          }
        },
      },
    };
  }, [embedded, locale, theme, hasToggleFullscreen]);

  const [hostReady, setHostReady] = useState(false);
  const hostBridgeRef = useRef(hostBridge);
  hostBridgeRef.current = hostBridge;
  const hostRetentionRef = useRef<WorkbenchHostRetention | null>(null);
  useLayoutEffect(() => {
    const handle = retainWorkbenchHost(hostBridgeRef.current);
    hostRetentionRef.current = handle;
    setHostReady(true);
    return () => {
      hostRetentionRef.current = null;
      handle.release();
    };
  }, []);
  useLayoutEffect(() => {
    hostRetentionRef.current?.update(hostBridge);
  }, [hostBridge]);

  const route = useMemo<OpenDesignRoute>(() => {
    if (projectId) {
      return { kind: 'project', projectId, fileName: null };
    }
    return { kind: 'home', view: scene === 'projects' ? 'projects' : 'studio' };
  }, [projectId, scene]);

  const handleRouteNavigate = useCallback(
    (next: OpenDesignRoute, options?: { replace?: boolean }) => {
      if (next.kind === 'project') {
        onNavigateDesign({ scene: scene ?? 'projects', projectId: next.projectId }, options?.replace);
      } else {
        onNavigateDesign(
          { scene: next.view === 'projects' ? 'projects' : 'prototype', projectId: null },
          options?.replace,
        );
      }
    },
    [scene, onNavigateDesign],
  );

  const handleAttachTemplate = useCallback(
    (item: DesignTemplate) => {
      if (!onAttachResource) return;
      const isZh = locale.toLowerCase().startsWith('zh');
      const desc = item.description?.trim();
      const prompt = isZh
        ? (desc ? `基于「${item.title}」模板进行创作：${desc}` : `基于「${item.title}」模板进行创作。`)
        : (desc ? `Adapt the "${item.title}" template: ${desc}` : `Adapt the "${item.title}" template for my project.`);
      onAttachResource({
        id: item.templateId,
        kind: 'design-template',
        title: item.title,
        subtitle: [item.scenario, item.category].filter(Boolean).join(' · '),
        scenario: item.scenario ?? undefined,
        previewUrl: item.previewPosterUrl ?? undefined,
        tags: item.tags ? [...item.tags] : undefined,
        prompt,
      });
    },
    [locale, onAttachResource],
  );

  const handleAttachSystem = useCallback(
    (item: DesignSystemSummary) => {
      if (!onAttachResource) return;
      onAttachResource({
        id: `catalog:${item.id}`,
        kind: 'brand-kit',
        title: item.name,
        subtitle: item.category || item.description,
        swatches: [...item.swatches],
      });
    },
    [onAttachResource],
  );

  const authenticated = Boolean(runtime?.session.authenticated && runtime.context);
  const activeContext = runtime?.context ?? GUEST_CONTEXT;

  return (
    <div
      className="od-cloud-surface"
      data-theme={theme}
      data-catalog-only={catalogOnly ? 'true' : undefined}
      data-testid="opendesign-cloud-surface"
    >
      {!catalogOnly && !authenticated && runtime !== undefined && (
        <div className="od-cloud-guest-banner" role="status">
          <span>
            {locale.toLowerCase().startsWith('zh')
              ? '当前为只读预览模式，登录后可创建、编辑、协作和公开分享设计项目。'
              : 'Browsing in read-only mode. Sign in to create, edit, collaborate, and share design projects.'}
          </span>
          <Button size="xs" variant="primary" onClick={() => hostBridge.signIn()}>
            {t('Sign in')}
          </Button>
        </div>
      )}
      {failed && !runtime && (
        <div className="od-cloud-guest-banner" role="alert">
          <span>
            {locale.toLowerCase().startsWith('zh')
              ? 'OpenDesign 云端会话加载失败，请重试。'
              : 'Could not load OpenDesign cloud session.'}
          </span>
          <Button size="xs" variant="secondary" onClick={() => void refresh()}>
            {t('Retry')}
          </Button>
        </div>
      )}
      {runtime !== undefined && hostReady ? (
        <OpenDesignLocaleProvider locale={locale}>
          <OpenDesignToolbarProvider>
            <OpenDesignRouterProvider route={route} onNavigate={handleRouteNavigate}>
              <CloudWorkspace
                context={activeContext}
                authenticated={authenticated}
                hideWorkspaceControls
                workspaceMemberId={authenticated ? (activeContext.workspaceMemberId ?? undefined) : undefined}
                pilotEnabled={false}
                catalogOnly={catalogOnly}
                catalogToolsHost={catalogToolsHost}
                activeScenario={activeScenario}
                renderCatalogFilterRail={catalogOnly ? renderCloudCatalogFilterRail : undefined}
                externalRevision={externalRevision}
                externalReloadKey={externalReloadKey}
                onAttachTemplate={onAttachResource ? handleAttachTemplate : undefined}
                onAttachSystem={onAttachResource ? handleAttachSystem : undefined}
                onSelectImageCategory={onSelectImageCategory}
                onSelectScenarioCategory={onSelectScenarioCategory}
                workspaceRevoked={workspaceRevoked}
                onUnsavedDraftChange={setHasUnsavedDraft}
                onActiveProjectAccessChange={onActiveProjectAccessChange}
                select={select}
                logout={logout}
                refreshSession={refresh}
              />
            </OpenDesignRouterProvider>
          </OpenDesignToolbarProvider>
        </OpenDesignLocaleProvider>
      ) : null}
    </div>
  );
}
