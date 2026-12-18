import type { WorkspaceCollabContext } from '@open-design/contracts';
import { isCompanion, workbenchHost } from '../../platform/hosted-runtime';
import { isBrowserWorkspace } from '../../collab/workspace-identity';
import { CloudMemberConsole } from './CloudMemberConsole';
import { CloudWorkspaceSwitcher } from './CloudWorkspaceSwitcher';
import { cloudDirectory, type useCloudWorkspaceSession } from './useCloudWorkspaceSession';
import { CloudPilotSession, setInitialPrompt, useCloudPilotActions } from './CloudPilot';
import { DesktopMigrationModal } from './DesktopMigrationModal';
import { ArrowUpFromLine, File, Lock, LogOut, Users } from 'lucide-react';
import { Button, Divider } from 'open-design-ui';
import { cloudLabels } from '../../collab/cloud-labels';
import { CloudProjectActions } from './CloudProjectActions';
import { migrationCopy } from './migration-copy';
import { workspaceReadOnlyCopy, workspaceReadOnlyMessage, workspaceReadOnlyState } from './workspace-readonly-copy';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { navigate, registerNavigationGuard, useRoute } from '../../router';
import {
  createDesignCloudClient, DesignCloudApiError, type DesignCloudClient, type DesignProjectDetail,
  type DesignProjectSummary, type DesignSystemSummary, type DesignTemplate, type DesignTemplateProjectInput,
} from '../../providers/design-cloud-client';
import { CloudDesignLanding } from './CloudDesignLanding';
import {
  createDesignCloudProjectController, type DesignCloudProjectController, type DesignCloudSessionState,
} from '../../providers/design-cloud-controller';
import { CloudFileViewer } from '../FileViewer';
import { CloudProjectView } from '../ProjectView';
import { editorCopy } from './editor-copy';
// Both browser entries lazy-load this module only for a cloud workspace.
import './cloud-ui.css';
import styles from './CloudProjectsHome.module.css';

function openProject({ projectId }: DesignProjectSummary) {
  navigate({ kind: 'project', projectId, fileName: null });
}

type WorkspaceActions = Pick<ReturnType<typeof useCloudWorkspaceSession>, 'select' | 'logout'> & {
  context: WorkspaceCollabContext;
  refreshSession: () => Promise<void>;
};

export function CloudWorkspace({
  workspaceMemberId, pilotEnabled, workspaceRevoked = false, onUnsavedDraftChange, ...actions
}: WorkspaceActions & {
  workspaceMemberId?: string;
  pilotEnabled: boolean;
  workspaceRevoked?: boolean;
  onUnsavedDraftChange?: (dirty: boolean) => void;
}) {
  const { workspaceId } = actions.context;
  const route = useRoute();
  const host = workbenchHost();
  const companion = route.kind === 'project' && isCompanion(host);
  const theme = host ? host.theme : companion ? 'dark' : undefined;
  useLayoutEffect(() => {
    if (!theme) return;
    const root = document.documentElement;
    const previous = root.dataset.theme;
    root.dataset.theme = theme;
    return () => { if (previous) root.dataset.theme = previous; else delete root.dataset.theme; };
  }, [theme]);
  const client = useMemo(() => createDesignCloudClient(workspaceId, undefined, workspaceMemberId ?? undefined), [workspaceId, workspaceMemberId]);
  useEffect(() => {
    if (route.kind === 'project') return;
    onUnsavedDraftChange?.(false);
    if (workspaceRevoked) void actions.refreshSession();
  }, [route.kind, workspaceRevoked, onUnsavedDraftChange, actions.refreshSession]);
  useEffect(() => host?.subscribeCompanionCommand?.(command => {
    if (command.type === 'open-project') {
      navigate({ kind: 'project', projectId: command.projectId, fileName: command.filePath ?? null });
    } else if (command.type === 'refresh' && command.projectId && (route.kind !== 'project' || route.projectId !== command.projectId)) {
      navigate({ kind: 'project', projectId: command.projectId, fileName: null });
    }
  }), [host, route]);
  if (route.kind !== 'project') return <Projects pilotEnabled={pilotEnabled && !isCompanion(host)} {...actions} client={client} />;
  const key = JSON.stringify([workspaceId, workspaceMemberId, route.projectId]);
  return <ProjectSession key={key} projectAuthorizationKey={key} client={client} context={actions.context}
    projectId={route.projectId} fileName={route.fileName} pilotEnabled={pilotEnabled && !companion}
    workspaceRevoked={workspaceRevoked} onUnsavedDraftChange={onUnsavedDraftChange}
    refreshSession={actions.refreshSession} />;
}

function Projects({ client, context, select, logout, refreshSession, pilotEnabled }: WorkspaceActions & { client: DesignCloudClient; pilotEnabled: boolean }) {
  const hosted = workbenchHost() !== undefined;
  const oidc = !!client.workspaceMemberId && isBrowserWorkspace(context);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { t, locale } = useI18n();
  const copy = migrationCopy[locale];
  const readOnlyState = workspaceReadOnlyState(context);
  const workspaceReadOnly = readOnlyState.readOnly;
  const readOnlyCopy = workspaceReadOnlyCopy(locale);
  const [migrating, setMigrating] = useState(false);
  const [revision, refresh] = useState(0);
  const [catalogAttempt, retryCatalog] = useState(0);
  const reload = () => refresh(n => n + 1);
  const [projects, setProjects] = useState<DesignProjectSummary[]>();
  const [templates, setTemplates] = useState<DesignTemplate[]>([]);
  const [designSystems, setDesignSystems] = useState<DesignSystemSummary[]>([]);
  const [creating, setCreating] = useState<string>();
  const [error, setError] = useState(false);
  const [listError, setListError] = useState(false);
  const recheckingAccess = useRef(false);

  useEffect(() => {
    let current = true;
    void client.listTemplates().then(catalog => {
      if (!current) return;
      setTemplates(catalog);
      if (catalog.some(item => item.builtIn)) {
        void client.listDesignSystems().then(list => {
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
    let current = true;
    void client.listProjects().then(list => {
      if (!current) return;
      recheckingAccess.current = false;
      setListError(false);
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
  }, [client, revision, refreshSession, verifiedContext]);

  async function create(input: Omit<DesignTemplateProjectInput, 'requestId'>, prompt?: string) {
    if (workspaceReadOnly || creating) return;
    setCreating(input.designSystemId ? 'ds:' + input.designSystemId : input.templateId);
    try {
      const project = await client.createTemplateProject({ ...input, requestId: crypto.randomUUID() });
      if (!mounted.current) return;
      if (prompt && pilotEnabled) setInitialPrompt(client, project.projectId, prompt);
      navigate({ kind: 'project', projectId: project.projectId, fileName: null }, {
        onCancel: () => {
          if (prompt) setInitialPrompt(client, project.projectId, undefined);
          if (mounted.current) { setCreating(undefined); setError(true); reload(); }
        },
      });
    } catch {
      if (mounted.current) { setError(true); setCreating(undefined); }
    }
  }

  return <main className={styles.home}>
    <header className={styles.bar} data-hosted={hosted}>
      <div className={styles.identity}>
        {!hosted && <>
          <img alt="" src="/logo-mark.svg" width="30" height="30" />
          <strong>Open Design</strong>
          {oidc && <Divider orientation="vertical" />}
        </>}
        {oidc && <CloudWorkspaceSwitcher context={context} select={select} disabled={!!creating} />}
      </div>
      <div className={styles.tools}>
        {oidc && <CloudMemberConsole context={context} />}
        <Button size="sm" variant="secondary" icon={<ArrowUpFromLine />} data-testid="open-desktop-migration-button"
          disabled={!!creating || workspaceReadOnly} onClick={() => setMigrating(true)}>{copy.start}</Button>
        {!hosted && <Button size="sm" variant="ghost" icon={<LogOut />} aria-label={t('settings.amrLogout')}
          title={t('settings.amrLogout')} onClick={() => void logout().catch(() => setError(true))} />}
      </div>
    </header>
    {migrating && <DesktopMigrationModal workspaceId={client.workspaceId} onClose={() => setMigrating(false)} onCompleted={reload}
      onOpenTarget={oidc ? async (destination, projectId) => {
        const target = (await cloudDirectory()).find(row => row.workspaceId === destination);
        if (!mounted.current || !target) throw new Error('Unavailable migration target');
        await select(target);
        navigate({ kind: 'project', projectId, fileName: null });
      } : undefined} />}
    <div className={styles.content}>
      {workspaceReadOnly && <div role="status" className={styles.notice} data-testid="cloud-workspace-readonly-banner">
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
      <CloudDesignLanding hosted={hosted} pilotEnabled={pilotEnabled} client={client} templates={templates} systems={designSystems}
        projects={projects} workspaceReadOnly={workspaceReadOnly} creating={creating}
        create={create} renderProject={project =>
          <article className={styles.card} key={project.projectId}>
            <Button variant="plain" className={styles.open} onClick={() => openProject(project)}>
              <span className={styles.cover} data-template={project.templateId}>
                <span aria-hidden="true" className={styles.sheet}>
                  {Array.from(project.title.trim())[0] || <File />}
                </span>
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
          </article>
        } />
    </div>
  </main>;
}

interface SessionProps {
  refreshSession: () => Promise<void>;
  context: WorkspaceCollabContext;
  pilotEnabled: boolean;
  workspaceRevoked: boolean;
  onUnsavedDraftChange?: (dirty: boolean) => void;
  client: DesignCloudClient;
  projectId: string;
  projectAuthorizationKey: string;
  fileName: string | null;
}

function CloudProjectSessionBody({
  controller, state, fileName, onSelectFile, source, onSourceChange,
  projectAuthorizationKey, onLeaveRevoked, onReload, cloud,
}: Omit<Parameters<typeof CloudProjectView>[0], 'viewer' | 'onSendBatchToAi'>) {
  const pilot = useCloudPilotActions();
  return <CloudProjectView viewer={CloudFileViewer} controller={controller} state={state} fileName={fileName}
    onSelectFile={onSelectFile} source={source} onSourceChange={onSourceChange}
    projectAuthorizationKey={projectAuthorizationKey}
    onLeaveRevoked={onLeaveRevoked}
    onReload={onReload}
    onSendBatchToAi={pilot.enabled ? async payload => {
      const dispatched = await pilot.sendPrompt(payload.prompt);
      return dispatched ? { handled: true, markPendingReview: true } : { handled: false };
    } : undefined}
    cloud={cloud} />;
}

type SessionError = 'denied' | 'unavailable';

function classifySessionError(cause: unknown): SessionError {
  return cause instanceof DesignCloudApiError && [401, 403, 404].includes(cause.status)
    ? 'denied' : 'unavailable';
}

function ProjectSession({
  client, context, projectId, projectAuthorizationKey, fileName, pilotEnabled,
  workspaceRevoked, onUnsavedDraftChange, refreshSession,
}: SessionProps) {
  const { t, locale } = useI18n();
  const [controller, setController] = useState<DesignCloudProjectController>();
  const [state, setState] = useState<DesignCloudSessionState>();
  const [error, setError] = useState<SessionError | null>(null);
  const [attempt, retry] = useState(0);
  const discard = useRef(editorCopy[locale][3]);
  discard.current = editorCopy[locale][3];
  const denialRechecked = useRef(false);
  const [visibility, setVisibility] = useState<DesignProjectSummary['visibility']>();
  const [activeFile, setActiveFile] = useState(fileName);
  const [showSource, setShowSource] = useState(false);
  const previousFileName = useRef(fileName);
  useEffect(() => {
    if (previousFileName.current !== fileName) {
      previousFileName.current = fileName;
      // Route-level file switches already cleared the navigation guard; drop the previous document's dirty bit.
      if (controller?.hasUnsavedChanges) controller.setDirty(false);
    }
    setActiveFile(fileName);
  }, [fileName, controller]);
  useEffect(() => () => { onUnsavedDraftChange?.(false); }, [onUnsavedDraftChange]);
  useEffect(() => {
    if (!state?.accessDenied) denialRechecked.current = false;
  }, [state?.accessDenied]);

  useEffect(() => {
    let live = true;
    denialRechecked.current = false;
    const session = createDesignCloudProjectController({
      client, projectId,
      onStateChange: next => {
        onUnsavedDraftChange?.(next.hasUnsavedChanges);
        setState(next);
      },
      onAccessDenied: cause => {
        if (!live) return;
        onUnsavedDraftChange?.(session.hasUnsavedChanges);
        if (!session.hasUnsavedChanges) setError('denied');
        if (!denialRechecked.current || cause.status === 401) {
          denialRechecked.current = true;
          void refreshSession();
        }
      },
      loadRemoteProject: (): Promise<DesignProjectDetail> => client.getProject(projectId),
      onManifestError: cause => {
        if (live) setError(classifySessionError(cause));
      },
    });
    setController(session);
    setState(undefined);
    setError(null);
    void session.initialize().then(() => {
      if (live) session.startPolling();
    }, cause => {
      if (!live) return;
      const kind = classifySessionError(cause);
      setError(kind);
      if (kind === 'denied') void refreshSession();
    });
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (session.hasUnsavedChanges) { event.preventDefault(); event.returnValue = true; }
    };
    window.addEventListener('beforeunload', beforeUnload);
    const unregister = registerNavigationGuard(() => !session.hasUnsavedChanges || window.confirm(discard.current));
    return () => {
      live = false;
      session.dispose();
      unregister();
      window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [client, projectId, attempt, refreshSession, onUnsavedDraftChange]);

  useEffect(() => {
    if (!workspaceRevoked || !controller) return;
    if (!controller.getState().accessDenied) {
      controller.revokeAccess(new DesignCloudApiError(403, 'WORKSPACE_FORBIDDEN', 'Workspace membership changed', false, false));
    }
    if (!controller.hasUnsavedChanges) setError('denied');
  }, [workspaceRevoked, controller]);

  const leaveToProjects = () => {
    navigate({ kind: 'home', view: 'projects' });
  };

  useEffect(() => {
    if (error) setInitialPrompt(client, projectId, undefined);
  }, [error, client, projectId]);

  const companionHost = workbenchHost();
  const companionProject = state?.project;
  const companionReadOnly = workspaceReadOnlyState(context).readOnly;
  const companionCanWrite = !companionReadOnly
    && (state?.projectMode ?? companionProject?.projectMode) === 'editable'
    && Boolean((state?.capabilities ?? companionProject?.capabilities)?.canWrite);
  const companionManifest = companionProject?.filesManifest;
  const companionFile = activeFile && companionManifest?.some(f => f.path === activeFile)
    ? activeFile
    : companionProject?.entryPath ?? companionManifest?.[0]?.path ?? null;
  const companionUnavailable = error !== null || Boolean(state?.accessDenied);
  useEffect(() => {
    if (!companionHost?.onCompanionEvent) return;
    if (companionUnavailable) {
      companionHost.onCompanionEvent({ type: 'context', project: null });
      return;
    }
    if (!companionProject) return;
    companionHost.onCompanionEvent({
      type: 'context',
      project: {
        projectId: companionProject.projectId,
        workspaceId: companionProject.workspaceId,
        title: companionProject.title,
        entryPath: companionProject.entryPath,
        headRevision: String(companionProject.headRevision),
        currentVersionId: companionProject.currentVersionId,
        activeFile: companionFile,
        canWrite: companionCanWrite,
      },
    });
  }, [
    companionHost,
    companionUnavailable,
    companionProject?.projectId,
    companionProject?.workspaceId,
    companionProject?.title,
    companionProject?.entryPath,
    companionProject?.headRevision,
    companionProject?.currentVersionId,
    companionFile,
    companionCanWrite,
  ]);
  useEffect(() => () => {
    companionHost?.onCompanionEvent?.({ type: 'context', project: null });
  }, [companionHost]);
  useEffect(() => companionHost?.subscribeCompanionCommand?.(command => {
    if (command.projectId && command.projectId !== projectId) return;
    if (command.type === 'refresh') {
      if (!controller) return;
      void controller.pollNow().then(() => {
        if (!command.revision) return;
        const head = controller.getState().project?.headRevision;
        if (head && BigInt(head) < BigInt(command.revision)) {
          void controller.pollNow();
        }
      });
    } else if (command.type === 'select-file') {
      if (!controller || companionUnavailable || !companionProject || controller.mutating) return;
      if (!companionProject.filesManifest.some(file => file.path === command.filePath)) return;
      if (command.filePath === companionFile) return;
      navigate({ kind: 'project', projectId, fileName: command.filePath }, {
        onCommit: () => {
          controller.setDirty(false);
          setActiveFile(command.filePath);
        },
      });
    }
  }), [companionHost, controller, projectId, companionUnavailable, companionProject, companionFile]);

  const project = state?.project;
  if (error === 'denied') return <div className={styles.state} role="alert" data-testid="cloud-access-denied-view">
    {editorCopy[locale][5]}
    <Button type="button" onClick={() => {
      onUnsavedDraftChange?.(false);
      navigate({ kind: 'home', view: 'projects' });
      void refreshSession();
    }}>{t('project.backToProjects')}</Button>
  </div>;
  if (error === 'unavailable') return <div className={styles.state} role="alert">{t('fileViewer.publishFileContentUnavailable')}
    <Button onClick={() => retry(n => n + 1)}>{t('preview.retry')}</Button>
    <Button onClick={leaveToProjects}>{t('project.backToProjects')}</Button>
  </div>;
  if (!controller || !state || !project) return <div className={styles.state} role="status">{t('common.loading')}</div>;
  const readOnlyState = workspaceReadOnlyState(context);
  const current = { ...project, visibility: visibility ?? project.visibility, capabilities: state.capabilities ?? project.capabilities,
    projectMode: state.projectMode ?? project.projectMode };
  return <CloudPilotSession enabled={pilotEnabled && !readOnlyState.readOnly} client={client} project={current}
    hasUnsavedChanges={state.hasUnsavedChanges}
    onDiscardUnsaved={() => controller.setDirty(false)}
    onRunCompleted={() => { void controller.pollNow(); }}>
    <CloudProjectSessionBody controller={controller} state={state} fileName={activeFile}
      onSelectFile={setActiveFile} source={showSource} onSourceChange={setShowSource}
      projectAuthorizationKey={projectAuthorizationKey}
      onLeaveRevoked={leaveToProjects}
      onReload={() => { if (!controller.hasUnsavedChanges || window.confirm(discard.current)) retry(n => n + 1); }}
      cloud={{
        client, project: current, onForkSuccess: openProject,
        onVisibilityChange: updated => setVisibility(updated.visibility),
        workspaceReadOnly: readOnlyState.readOnly,
        workspaceBillingFrozen: readOnlyState.billingFrozen,
        canManageBilling: readOnlyState.canManageBilling,
        workspaceBillingUrl: readOnlyState.billingUrl,
      }} />
  </CloudPilotSession>;
}
