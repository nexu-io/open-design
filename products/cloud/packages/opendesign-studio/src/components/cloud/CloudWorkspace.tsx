import type { WorkspaceCollabContext } from '../../shims/contracts';
import { isCompanion, workbenchHost } from '../../platform/hosted-runtime';
import { isBrowserWorkspace } from '../../collab/workspace-identity';
import { CloudWorkspaceSwitcher } from './CloudWorkspaceSwitcher';
import { cloudDirectory, type useCloudWorkspaceSession } from './useCloudWorkspaceSession';
import { ArrowUpFromLine, File, Lock, LogOut, RefreshCw, Trash2, Users } from '../../shims/lucide-icons';
import { Button } from 'open-design-ui/button';
import { Divider } from 'open-design-ui/divider';
import { Modal } from 'open-design-ui/modal';
import { cloudLabels } from '../../collab/cloud-labels';
import { CloudProjectActions } from './CloudProjectActions';
import { migrationCopy } from './migration-copy';
import { workspaceReadOnlyCopy, workspaceReadOnlyMessage, workspaceReadOnlyState } from './workspace-readonly-copy';
import { Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n';
import { navigate, useRoute } from '../../router';
import {
  createDesignCloudClient, DesignCloudApiError, type DesignCloudClient, type DesignProjectDetail,
  type DesignProjectSummary, type DesignSystemSummary, type DesignTemplate, type DesignTemplateProjectInput,
  type DesignTrashedProjectSummary,
} from '../../providers/design-cloud-client';
import {
  peekCachedDesignSystems,
  peekCachedDesignTemplates,
  peekCachedWorkspaceProjects,
  setCachedWorkspaceProjects,
} from '../../providers/design-cloud-cache';
import { CloudDesignLanding, type CloudCatalogFilterRailProps } from './CloudDesignLanding';
import { preloadableComponent } from '../../../../../shared/preloadableComponent';
// Both browser entries lazy-load this module only for a cloud workspace.
import './cloud-ui.css';
import styles from './CloudProjectsHome.module.css';

// Lazy-load the heavy editor/viewer/pilot/migration subtrees so catalog-only Design Studio
// landings never download CodeMirror, Hyperframes, Linkedom, or FileViewer upfront.
const cloudProjectSession = preloadableComponent(() => import('./CloudProjectSession'));
export function preloadCloudProjectSession(): Promise<void> {
  return cloudProjectSession.load().then(() => {});
}
const LazyCloudProjectSession = cloudProjectSession.Component;
const LazyCloudMemberConsole = preloadableComponent(
  () => import('./CloudMemberConsole').then(m => ({ default: m.CloudMemberConsole })),
).Component;
const LazyDesktopMigrationModal = preloadableComponent(
  () => import('./DesktopMigrationModal').then(m => ({ default: m.DesktopMigrationModal })),
).Component;

function openProject({ projectId }: DesignProjectSummary) {
  navigate({ kind: 'project', projectId, fileName: null });
}

export interface CloudActiveProjectAccess {
  projectId: string;
  title: string;
  projectMode: DesignProjectDetail['projectMode'];
  canWrite: boolean;
  canFork: boolean;
  archived: boolean;
  workspaceReadOnly: boolean;
  fork?: () => Promise<void>;
}

type WorkspaceActions = Pick<ReturnType<typeof useCloudWorkspaceSession>, 'select' | 'logout'> & {
  context: WorkspaceCollabContext;
  refreshSession: () => Promise<void>;
};

export function CloudWorkspace({
  workspaceMemberId,
  authenticated,
  pilotEnabled,
  workspaceRevoked = false,
  catalogOnly = false,
  hideWorkspaceControls = false,
  catalogToolsHost,
  activeScenario,
  renderCatalogFilterRail,
  externalRevision,
  externalReloadKey,
  onAttachTemplate,
  onAttachSystem,
  onSelectImageCategory,
  onSelectScenarioCategory,
  onUnsavedDraftChange,
  onActiveProjectAccessChange,
  ...actions
}: WorkspaceActions & {
  workspaceMemberId?: string;
  authenticated?: boolean;
  pilotEnabled: boolean;
  workspaceRevoked?: boolean;
  catalogOnly?: boolean;
  hideWorkspaceControls?: boolean;
  catalogToolsHost?: HTMLElement | null;
  activeScenario?: string;
  renderCatalogFilterRail?: (props: CloudCatalogFilterRailProps) => ReactNode;
  externalRevision?: string;
  externalReloadKey?: number;
  onAttachTemplate?: (item: DesignTemplate) => void;
  onAttachSystem?: (item: DesignSystemSummary) => void;
  onSelectImageCategory?: () => void;
  onSelectScenarioCategory?: (scenario: string) => void;
  onUnsavedDraftChange?: (dirty: boolean) => void;
  onActiveProjectAccessChange?: (access: CloudActiveProjectAccess | null) => void;
}) {
  const { workspaceId } = actions.context;
  const route = useRoute();
  const host = workbenchHost();
  const companion = route.kind === 'project' && isCompanion(host);
  const client = useMemo(() => createDesignCloudClient(workspaceId, undefined, workspaceMemberId ?? undefined), [workspaceId, workspaceMemberId]);
  useEffect(() => {
    if (route.kind === 'project') return;
    onUnsavedDraftChange?.(false);
    onActiveProjectAccessChange?.(null);
    if (workspaceRevoked) void actions.refreshSession();
  }, [route.kind, workspaceRevoked, onUnsavedDraftChange, onActiveProjectAccessChange, actions.refreshSession]);
  if (route.kind !== 'project') {
    return (
      <Projects
        authenticated={authenticated}
        pilotEnabled={pilotEnabled && !isCompanion(host)}
        catalogOnly={catalogOnly}
        hideWorkspaceControls={hideWorkspaceControls}
        catalogToolsHost={catalogToolsHost}
        activeScenario={activeScenario}
        renderCatalogFilterRail={renderCatalogFilterRail}
        onAttachTemplate={onAttachTemplate}
        onAttachSystem={onAttachSystem}
        onSelectImageCategory={onSelectImageCategory}
        onSelectScenarioCategory={onSelectScenarioCategory}
        {...actions}
        client={client}
      />
    );
  }
  const key = JSON.stringify([workspaceId, workspaceMemberId, route.projectId]);
  return (
    <Suspense fallback={<div className={styles.state} role="status" aria-busy="true" />}>
      <LazyCloudProjectSession key={key} projectAuthorizationKey={key} client={client} context={actions.context}
        authenticated={authenticated}
        projectId={route.projectId} fileName={route.fileName} pilotEnabled={pilotEnabled && !companion}
        workspaceRevoked={workspaceRevoked} externalRevision={externalRevision} externalReloadKey={externalReloadKey}
        onUnsavedDraftChange={onUnsavedDraftChange}
        onActiveProjectAccessChange={onActiveProjectAccessChange}
        refreshSession={actions.refreshSession} />
    </Suspense>
  );
}

function Projects({
  client,
  context,
  authenticated,
  select,
  logout,
  refreshSession,
  pilotEnabled,
  catalogOnly = false,
  hideWorkspaceControls = false,
  catalogToolsHost,
  activeScenario,
  renderCatalogFilterRail,
  onAttachTemplate,
  onAttachSystem,
  onSelectImageCategory,
  onSelectScenarioCategory,
}: WorkspaceActions & {
  client: DesignCloudClient;
  authenticated?: boolean;
  pilotEnabled: boolean;
  catalogOnly?: boolean;
  hideWorkspaceControls?: boolean;
  catalogToolsHost?: HTMLElement | null;
  activeScenario?: string;
  renderCatalogFilterRail?: (props: CloudCatalogFilterRailProps) => ReactNode;
  onAttachTemplate?: (item: DesignTemplate) => void;
  onAttachSystem?: (item: DesignSystemSummary) => void;
  onSelectImageCategory?: () => void;
  onSelectScenarioCategory?: (scenario: string) => void;
}) {
  const hosted = workbenchHost() !== undefined;
  const oidc = !!client.workspaceMemberId && isBrowserWorkspace(context);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { t, locale } = useI18n();
  const copy = migrationCopy[locale];
  const readOnlyState = workspaceReadOnlyState(context, { authenticated });
  const workspaceReadOnly = readOnlyState.readOnly;
  const readOnlyCopy = workspaceReadOnlyCopy(locale);
  const [migrating, setMigrating] = useState(false);
  const [revision, refresh] = useState(0);
  const [catalogAttempt, retryCatalog] = useState(0);
  const reload = () => refresh(n => n + 1);
  const [projects, setProjects] = useState<DesignProjectSummary[] | undefined>(() =>
    catalogOnly || client.workspaceId === 'guest' ? [] : peekCachedWorkspaceProjects(client.workspaceId, client.workspaceMemberId),
  );
  const [trashedProjects, setTrashedProjects] = useState<DesignTrashedProjectSummary[]>();
  const [trashBusyId, setTrashBusyId] = useState<string | null>(null);
  const [trashErrorMessage, setTrashErrorMessage] = useState('');
  const [pendingPermanentDelete, setPendingPermanentDelete] = useState<DesignTrashedProjectSummary | null>(null);
  const [templates, setTemplates] = useState<DesignTemplate[]>(() => peekCachedDesignTemplates() ?? []);
  const [designSystems, setDesignSystems] = useState<DesignSystemSummary[]>(() => peekCachedDesignSystems() ?? []);
  const [creating, setCreating] = useState<string>();
  const [error, setError] = useState(false);
  const [listError, setListError] = useState(false);
  const recheckingAccess = useRef(false);
  const isZh = locale.startsWith('zh');
  const isGuest = authenticated === false || context.workspaceId === 'guest';

  useEffect(() => {
    let current = true;
    const force = catalogAttempt > 0;
    // Fetch static templates and bundled design systems in parallel, backed by the SWR cache so
    // switching left-sidebar tabs back to Design Studio renders instantaneously without flicker (OPEND-8490).
    void client.listTemplates({ force }).then(catalog => {
      if (!current) return;
      setTemplates(catalog);
      if (catalog.some(item => item.builtIn)) {
        void client.listDesignSystems({ force }).then(list => {
          if (current && Array.isArray(list)) setDesignSystems(list);
        }).catch(() => {
          // Hosts without bundled design-systems remain usable.
        });
      }
    }, cause => {
      if (!current) return;
      setError(true);
      if (cause instanceof DesignCloudApiError && [401, 403].includes(cause.status)) void refreshSession();
    });
    return () => { current = false; };
  }, [client, refreshSession, catalogAttempt]);

  // A foreground session check publishes a fresh context even when the tab keeps its client.
  // Reload only the list. A move in another tab can change either side of the catalog.
  const verifiedContext = oidc ? context : null;
  useEffect(() => {
    if (catalogOnly || client.workspaceId === 'guest') {
      setProjects([]);
      setListError(false);
      return;
    }
    const cached = peekCachedWorkspaceProjects(client.workspaceId, client.workspaceMemberId);
    if (cached) setProjects(cached);
    let current = true;
    void client.listProjects().then(list => {
      if (!current) return;
      recheckingAccess.current = false;
      setListError(false);
      setCachedWorkspaceProjects(client.workspaceId, client.workspaceMemberId, list);
      setProjects(list);
    }, cause => {
      if (!current) return;
      setListError(true);
      if (cause instanceof DesignCloudApiError && [401, 403].includes(cause.status)) {
        setProjects([]);
        // Revalidating the same membership triggers this effect again. Bound the retry.
        if (!recheckingAccess.current) {
          recheckingAccess.current = true;
          void refreshSession();
        }
      }
    });
    return () => { current = false; };
  }, [catalogOnly, client, revision, refreshSession, verifiedContext]);

  useEffect(() => {
    if (catalogOnly || isGuest || !client.workspaceMemberId || typeof client.listTrashedProjects !== 'function') {
      setTrashedProjects([]);
      return;
    }
    const abort = new AbortController();
    void client.listTrashedProjects(abort.signal).then(list => {
      if (!abort.signal.aborted) {
        setTrashedProjects(Array.isArray(list) ? list : []);
      }
    }, () => {
      if (!abort.signal.aborted) {
        setTrashedProjects(prev => prev ?? []);
      }
    });
    return () => abort.abort();
  }, [catalogOnly, client, isGuest, revision, verifiedContext]);

  async function restoreTrashed(item: DesignTrashedProjectSummary) {
    if (workspaceReadOnly || !item.canManageProject || trashBusyId) return;
    setTrashBusyId(item.projectId);
    setTrashErrorMessage('');
    try {
      await client.restoreProject(item.projectId, item.deletedAt);
      if (mounted.current) reload();
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof DesignCloudApiError && cause.status === 409) {
        setTrashErrorMessage(isZh ? '回收站状态已变更，已刷新列表。' : 'Trash item changed. The list has been refreshed.');
        reload();
      } else {
        setTrashErrorMessage(isZh ? '恢复项目失败，请稍后重试。' : 'Could not restore project. Try again.');
      }
    } finally {
      if (mounted.current) setTrashBusyId(null);
    }
  }

  async function confirmDeleteTrashed() {
    const item = pendingPermanentDelete;
    if (!item || workspaceReadOnly || !item.canManageProject || trashBusyId) return;
    setTrashBusyId(item.projectId);
    setTrashErrorMessage('');
    try {
      await client.deleteTrashedProject(item.projectId, item.deletedAt);
      if (mounted.current) {
        setPendingPermanentDelete(null);
        reload();
      }
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof DesignCloudApiError && cause.status === 409) {
        setPendingPermanentDelete(null);
        setTrashErrorMessage(isZh ? '回收站状态已变更，已刷新列表。' : 'Trash item changed. The list has been refreshed.');
        reload();
      } else {
        setTrashErrorMessage(isZh ? '彻底删除失败，请稍后重试。' : 'Could not delete project permanently. Try again.');
      }
    } finally {
      if (mounted.current) setTrashBusyId(null);
    }
  }

  function formatDeletedAt(raw: string): string {
    // Normalize PostgreSQL timestamps like "2026-12-22 09:36:27.465306+00"
    // (space separator + 2-digit offset) into standard ISO-8601 so Date parses reliably.
    const normalized = raw
      .trim()
      .replace(' ', 'T')
      .replace(/([+-]\d{2})$/, '$1:00');
    const parsed = new Date(normalized);
    if (Number.isNaN(parsed.getTime())) return raw;
    return parsed.toLocaleString(locale, {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  }

  async function create(input: Omit<DesignTemplateProjectInput, 'requestId'>, prompt?: string) {
    if (workspaceReadOnly || creating) return;
    setCreating(input.designSystemId ? 'ds:' + input.designSystemId : input.templateId);
    try {
      const project = await client.createTemplateProject({ ...input, requestId: crypto.randomUUID() });
      if (!mounted.current) return;
      const pilotMod = prompt && pilotEnabled ? await import('./CloudPilot') : null;
      if (!mounted.current) return;
      if (prompt && pilotEnabled && pilotMod) pilotMod.setInitialPrompt(client, project.projectId, prompt);
      navigate({ kind: 'project', projectId: project.projectId, fileName: null }, {
        onCancel: () => {
          if (prompt && pilotMod) pilotMod.setInitialPrompt(client, project.projectId, undefined);
          if (mounted.current) { setCreating(undefined); setError(true); reload(); }
        },
      });
    } catch {
      if (mounted.current) { setError(true); setCreating(undefined); }
    }
  }

  const showWorkspaceControls = oidc && !hideWorkspaceControls;
  const showDesktopMigration = !hideWorkspaceControls;
  const showStandaloneHeader = !catalogOnly && (!hosted || showWorkspaceControls || showDesktopMigration);
  const catalogHeaderTools = catalogOnly && (showWorkspaceControls || showDesktopMigration) ? (
    <>
      {showWorkspaceControls && <CloudWorkspaceSwitcher context={context} select={select} disabled={!!creating} />}
      {showWorkspaceControls && <Suspense fallback={null}><LazyCloudMemberConsole context={context} /></Suspense>}
      {showDesktopMigration && (
        <Button
          size="sm"
          variant="secondary"
          icon={<ArrowUpFromLine />}
          data-testid="open-desktop-migration-button"
          disabled={!!creating || workspaceReadOnly}
          onClick={() => setMigrating(true)}
        >
          {copy.start}
        </Button>
      )}
    </>
  ) : undefined;

  return <main className={styles.home}>
    {catalogToolsHost && catalogHeaderTools && createPortal(
      <div className="od-cloud-surface" data-catalog-only="true" data-theme="dark">
        <div className={styles.catalogTools}>{catalogHeaderTools}</div>
      </div>,
      catalogToolsHost,
    )}
    {showStandaloneHeader && <header className={styles.bar} data-hosted={hosted}>
      <div className={styles.identity}>
        {!hosted && <>
          <img alt="" src="/logo-mark.svg" width="30" height="30" />
          <strong>Open Design</strong>
          {showWorkspaceControls && <Divider orientation="vertical" />}
        </>}
        {showWorkspaceControls && <CloudWorkspaceSwitcher context={context} select={select} disabled={!!creating} />}
      </div>
      <div className={styles.tools}>
        {showWorkspaceControls && <Suspense fallback={null}><LazyCloudMemberConsole context={context} /></Suspense>}
        {showDesktopMigration && <Button size="sm" variant="secondary" icon={<ArrowUpFromLine />} data-testid="open-desktop-migration-button"
          disabled={!!creating || workspaceReadOnly} onClick={() => setMigrating(true)}>{copy.start}</Button>}
        {!hosted && <Button size="sm" variant="ghost" icon={<LogOut />} aria-label={t('settings.amrLogout')}
          title={t('settings.amrLogout')} onClick={() => void logout().catch(() => setError(true))} />}
      </div>
    </header>}
    {showDesktopMigration && migrating && (
      <Suspense fallback={null}>
        <LazyDesktopMigrationModal workspaceId={client.workspaceId} onClose={() => setMigrating(false)} onCompleted={reload}
          onOpenTarget={oidc ? async (destination, projectId) => {
            const target = (await cloudDirectory()).find(row => row.workspaceId === destination);
            if (!mounted.current || !target) throw new Error('Unavailable migration target');
            await select(target);
            navigate({ kind: 'project', projectId, fileName: null });
          } : undefined} />
      </Suspense>
    )}
    <div className={styles.content}>
      {readOnlyState.showBanner && <div role="status" className={styles.notice} data-testid="cloud-workspace-readonly-banner">
        <span>{workspaceReadOnlyMessage(locale, readOnlyState)}</span>
        {readOnlyState.billingUrl && <a className={styles.noticeLink} href={readOnlyState.billingUrl} target="_blank" rel="noopener noreferrer">
          {readOnlyCopy.manageBilling}
        </a>}
      </div>}
      {(error || listError) && <div role="alert" className={styles.notice}>
        {listError ? t('entry.projectsLoadFailed') : t('designs.status.failed')}
        <Button size="sm" onClick={() => {
          if (!workbenchHost()) return location.reload();
          // Reloading the frame would drop its single-use connection to the shell.
          setError(false);
          setListError(false);
          retryCatalog(n => n + 1);
          reload();
        }}>{t('preview.retry')}</Button>
      </div>}
      {trashErrorMessage && <div role="alert" className={styles.notice} data-testid="cloud-trash-error">
        <span>{trashErrorMessage}</span>
        <Button size="sm" variant="ghost" onClick={() => setTrashErrorMessage('')}>{t('common.close')}</Button>
      </div>}
      <CloudDesignLanding hosted={hosted} pilotEnabled={pilotEnabled} client={client} templates={templates} systems={designSystems}
        projects={projects} trashedProjects={trashedProjects} workspaceReadOnly={workspaceReadOnly} isGuest={isGuest} creating={creating}
        catalogOnly={catalogOnly} activeScenario={activeScenario} headerTools={catalogToolsHost === undefined ? catalogHeaderTools : undefined}
        renderCatalogFilterRail={renderCatalogFilterRail}
        onAttachTemplate={onAttachTemplate} onAttachSystem={onAttachSystem}
        onSelectImageCategory={onSelectImageCategory} onSelectScenarioCategory={onSelectScenarioCategory}
        create={create}
        renderTrashedProject={item => {
          const busy = trashBusyId === item.projectId;
          const locked = workspaceReadOnly || !item.canManageProject || busy;
          return <article className={`${styles.card} ${styles.trashedCard}`} key={`${item.projectId}:${item.deletedAt}`} data-testid="cloud-trashed-project-card">
            <div className={styles.trashedBody}>
              <span className={styles.cover}>
                <Trash2 className={styles.fileIcon} aria-hidden="true" />
              </span>
              <strong dir="auto" title={item.title}>{item.title}</strong>
              <time dateTime={item.deletedAt}>
                {isZh ? `删除于 ${formatDeletedAt(item.deletedAt)}` : `Deleted ${formatDeletedAt(item.deletedAt)}`}
              </time>
            </div>
            <div className={styles.trashActions}>
              <Button
                size="sm"
                variant="secondary"
                icon={<RefreshCw size={14} />}
                data-testid="cloud-trash-restore"
                disabled={locked}
                onClick={() => void restoreTrashed(item)}
              >
                {isZh ? '恢复' : 'Restore'}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className={styles.remove}
                icon={<Trash2 size={14} />}
                data-testid="cloud-trash-delete"
                disabled={locked}
                onClick={() => {
                  setTrashErrorMessage('');
                  setPendingPermanentDelete(item);
                }}
              >
                {isZh ? '彻底删除' : 'Delete permanently'}
              </Button>
            </div>
          </article>;
        }}
        renderProject={project => {
          const matchedTemplate = project.templateId ? templates.find(item => item.templateId === project.templateId) : undefined;
          const posterUrl = matchedTemplate?.previewPosterUrl;
          return <article className={styles.card} key={project.projectId}>
            <Button variant="plain" className={styles.open} onClick={() => openProject(project)}>
              <span className={styles.cover} data-template={project.templateId}>
                {posterUrl ? <img src={posterUrl} alt="" loading="lazy" /> : (
                  <File className={styles.fileIcon} aria-hidden="true" />
                )}
                <span className={styles.badges}>
                  {context.workspaceType === 'team' && (project.visibility === 'team' || project.visibility === 'private') && (
                    <span className={styles.visibilityBadge} data-visibility={project.visibility}>
                      {project.visibility === 'team' ? <Users size={11} aria-hidden="true" /> : <Lock size={11} aria-hidden="true" />}
                      {project.visibility === 'team' ? t('pluginsView.tab.team') : cloudLabels[locale][1]}
                    </span>
                  )}
                  {project.projectMode === 'archived' && <span>{copy.archive}</span>}
                  {project.isImported && <span>{copy.imported}</span>}
                </span>
              </span>
              <strong dir="auto" title={project.title}>{project.title}</strong>
              {project.updatedAt && <time dateTime={project.updatedAt}>{new Date(project.updatedAt).toLocaleString(locale, {
                year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
              })}</time>}
            </Button>
            <CloudProjectActions key={JSON.stringify([project.title, project.projectMode, project.isImported])}
              project={project} client={client}
              workspaceId={context.workspaceId} workspaceType={context.workspaceType}
              oidc={oidc} workspaceReadOnly={workspaceReadOnly}
              onChanged={reload} />
          </article>;
        }} />
      {pendingPermanentDelete && (
        <Modal
          open
          size="sm"
          className="od-cloud-modal"
          title={isZh ? '彻底删除设计项目' : 'Delete project permanently'}
          confirmLoading={Boolean(trashBusyId)}
          labels={{ close: t('common.close') }}
          onOpenChange={next => {
            if (!next && !trashBusyId) setPendingPermanentDelete(null);
          }}
          footer={
            <>
              <Button size="sm" variant="secondary" disabled={Boolean(trashBusyId)} onClick={() => setPendingPermanentDelete(null)}>
                {t('common.cancel')}
              </Button>
              <Button
                size="sm"
                variant="danger"
                data-testid="cloud-trash-delete-confirm"
                disabled={Boolean(trashBusyId)}
                onClick={() => void confirmDeleteTrashed()}
              >
                {isZh ? '彻底删除' : 'Delete permanently'}
              </Button>
            </>
          }
        >
          <p>
            {isZh
              ? `确定要彻底删除「${pendingPermanentDelete.title}」吗？此操作无法撤销。`
              : `Permanently delete "${pendingPermanentDelete.title}"? This action cannot be undone.`}
          </p>
        </Modal>
      )}
    </div>
  </main>;
}
