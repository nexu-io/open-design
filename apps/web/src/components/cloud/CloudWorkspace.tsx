import type { WorkspaceCollabContext } from '@open-design/contracts';
import { isBrowserWorkspace } from '../../collab/workspace-identity';
import { CloudMemberConsole } from './CloudMemberConsole';
import { CloudWorkspaceSwitcher } from './CloudWorkspaceSwitcher';
import { cloudDirectory, type useCloudWorkspaceSession } from './useCloudWorkspaceSession';
import { CloudPilotSession } from './CloudPilot';
import { DesktopMigrationModal } from './DesktopMigrationModal';
import { DeleteImportedCopy } from './DeleteImportedCopy';
import { migrationCopy } from './migration-copy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n';
import { navigate, registerNavigationGuard, useRoute } from '../../router';
import {
  createDesignCloudClient, DesignCloudApiError, type DesignCloudClient, type DesignProjectDetail,
  type DesignProjectSummary, type DesignTemplate,
} from '../../providers/design-cloud-client';
import {
  createDesignCloudProjectController, type DesignCloudProjectController, type DesignCloudSessionState,
} from '../../providers/design-cloud-controller';
import { CloudFileViewer } from '../FileViewer';
import { CloudProjectView } from '../ProjectView';
import { editorCopy } from './editor-copy';
import styles from './CloudEditor.module.css';

function openProject({ projectId }: DesignProjectSummary) {
  navigate({ kind: 'project', projectId, fileName: null });
}

type WorkspaceActions = Pick<ReturnType<typeof useCloudWorkspaceSession>, 'select' | 'logout'> & {
  context: WorkspaceCollabContext;
  refreshSession: () => Promise<void>;
};

export function CloudWorkspace({ workspaceMemberId, pilotEnabled, ...actions }: WorkspaceActions & {
  workspaceMemberId?: string; pilotEnabled: boolean;
}) {
  const { workspaceId } = actions.context;
  const route = useRoute();
  const client = useMemo(() => createDesignCloudClient(workspaceId, undefined, workspaceMemberId ?? undefined), [workspaceId, workspaceMemberId]);
  if (route.kind !== 'project') return <Projects {...actions} client={client} />;
  const key = JSON.stringify([workspaceId, workspaceMemberId, route.projectId]);
  return <ProjectSession key={key} projectAuthorizationKey={key} client={client}
    projectId={route.projectId} fileName={route.fileName} pilotEnabled={pilotEnabled} refreshSession={actions.refreshSession} />;
}

function Projects({ client, context, select, logout, refreshSession }: WorkspaceActions & { client: DesignCloudClient }) {
  const oidc = !!client.workspaceMemberId && isBrowserWorkspace(context);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const { t, locale } = useI18n();
  const copy = migrationCopy[locale];
  const [migrating, setMigrating] = useState(false);
  const [revision, refresh] = useState(0);
  const reload = () => refresh(n => n + 1);
  const [projects, setProjects] = useState<DesignProjectSummary[]>();
  const [templates, setTemplates] = useState<DesignTemplate[]>([]);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);
  const [listError, setListError] = useState(false);
  const recheckingAccess = useRef(false);

  useEffect(() => {
    let current = true;
    void client.listTemplates().then(catalog => {
      if (current) setTemplates(catalog);
    }, cause => {
      if (!current) return;
      setError(true);
      if (cause instanceof DesignCloudApiError && [401, 403].includes(cause.status)) void refreshSession();
    });
    return () => { current = false; };
  }, [client, refreshSession]);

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

  async function create(templateId: string) {
    setPending(true);
    try {
      const project = await client.createTemplateProject({ templateId, requestId: crypto.randomUUID() });
      if (mounted.current) openProject(project);
    } catch { setError(true); setPending(false); }
  }

  return <main className={styles.home}>
    <div className={styles.row}><strong>Open Design</strong>
      {oidc && <>
        <CloudWorkspaceSwitcher context={context} select={select} disabled={pending} />
        <CloudMemberConsole context={context} />
      </>}
      <button data-testid="open-desktop-migration-button" onClick={() => setMigrating(true)}>{copy.start}</button>
      <button onClick={() => void logout().catch(() => setError(true))}>
        {t('settings.amrLogout')}
      </button>
    </div>
    {migrating && <DesktopMigrationModal workspaceId={client.workspaceId} onClose={() => setMigrating(false)} onCompleted={reload}
      onOpenTarget={oidc ? async (destination, projectId) => {
        const target = (await cloudDirectory()).find(row => row.workspaceId === destination);
        if (!mounted.current || !target) throw new Error('Unavailable migration target');
        await select(target);
        navigate({ kind: 'project', projectId, fileName: null });
      } : undefined} />}
    {(error || listError) && <p role="alert">{t('fileViewer.publishFileContentUnavailable')} <button onClick={() => location.reload()}>{t('preview.retry')}</button></p>}
    <h2>{t('entry.tabTemplates')}</h2>
    <div className={styles.grid}>{templates.map(template =>
      <button key={template.templateId} disabled={pending} onClick={() => void create(template.templateId)}>+ {template.title}</button>)}</div>
    <h2>{t('entry.navProjects')}</h2>
    {!projects && !error && !listError && t('common.loading')}
    <div className={styles.grid}>{projects?.map(project =>
      <div className={styles.card} key={project.projectId}>
        <button onClick={() => openProject(project)}>
          {(project.projectMode === 'archived' || project.isImported) && <span className={styles.badges}>
            {project.projectMode === 'archived' && <span className={styles.badge}>{copy.archive}</span>}
            {project.isImported && <span className={styles.badge}>{copy.imported}</span>}
          </span>}
          <strong dir="auto">{project.title}</strong><small>{new Date(project.updatedAt).toLocaleString()}</small>
        </button>
        <DeleteImportedCopy client={client} project={project} onDeleted={reload} />
      </div>)}</div>
  </main>;
}

interface SessionProps {
  refreshSession: () => Promise<void>;
  pilotEnabled: boolean;
  client: DesignCloudClient;
  projectId: string;
  projectAuthorizationKey: string;
  fileName: string | null;
}

function ProjectSession({ client, projectId, projectAuthorizationKey, fileName, pilotEnabled, refreshSession }: SessionProps) {
  const { t, locale } = useI18n();
  const [controller, setController] = useState<DesignCloudProjectController>();
  const [state, setState] = useState<DesignCloudSessionState>();
  const [detail, setDetail] = useState<DesignProjectDetail>();
  const [error, setError] = useState(false);
  const [attempt, retry] = useState(0);
  const discard = useRef(editorCopy[locale][3]);
  discard.current = editorCopy[locale][3];
  const [visibility, setVisibility] = useState<DesignProjectSummary['visibility']>();
  const [activeFile, setActiveFile] = useState(fileName);
  const [showSource, setShowSource] = useState(false);
  useEffect(() => { setActiveFile(fileName); }, [fileName]);

  useEffect(() => {
    let live = true;
    const session = createDesignCloudProjectController({
      client, projectId, onStateChange: setState,
      onPollError: cause => {
        if (!live || !(cause instanceof DesignCloudApiError) || ![401, 403, 404].includes(cause.status)) return;
        setError(true);
        void refreshSession();
      },
      onRemoteRevisionChange: ({ hasUnsavedChanges, nextState }) => {
        if (hasUnsavedChanges) return;
        // Only a clean remote advance needs a new manifest. Local commits return their own.
        void client.getProject(projectId).then(next => {
          if (!live || session.getState().headRevision !== nextState.headRevision) return;
          if (next.headRevision === nextState.headRevision) setDetail(next);
          else void session.pollNow();
        }, () => {
          if (live && session.getState().headRevision === nextState.headRevision) setError(true);
        });
      },
    });
    setController(session);
    setState(undefined);
    setDetail(undefined);
    setError(false);
    void session.initialize().then(() => {
      if (live) session.startPolling();
    }, () => { if (live) setError(true); });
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
  }, [client, projectId, attempt, refreshSession]);

  const project = detail && detail.headRevision === state?.headRevision ? detail : state?.project;
  if (error) return <div className={styles.home} role="alert">{t('fileViewer.publishFileContentUnavailable')}
    <button onClick={() => retry(n => n + 1)}>{t('preview.retry')}</button>
    <button onClick={() => navigate({ kind: 'home', view: 'projects' })}>{t('project.backToProjects')}</button>
  </div>;
  if (!controller || !state || !project) return <p>{t('common.loading')}</p>;
  const current = { ...project, visibility: visibility ?? project.visibility, capabilities: state.capabilities ?? project.capabilities,
    projectMode: state.projectMode ?? project.projectMode };
  return <CloudPilotSession enabled={pilotEnabled} client={client} project={current}>
    {/* A clean poll advances the revision before the matching manifest arrives. */}
    {project.headRevision !== state.headRevision ? <p>{t('common.loading')}</p> :
      <CloudProjectView viewer={CloudFileViewer} controller={controller} state={state} fileName={activeFile}
        onSelectFile={setActiveFile} source={showSource} onSourceChange={setShowSource}
        projectAuthorizationKey={projectAuthorizationKey}
        onReload={() => { if (!controller.hasUnsavedChanges || window.confirm(discard.current)) retry(n => n + 1); }}
        cloud={{
          client, project: current, onForkSuccess: openProject,
          onVisibilityChange: updated => setVisibility(updated.visibility),
        }} />}
  </CloudPilotSession>;
}
