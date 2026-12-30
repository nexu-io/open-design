import { useEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import type { WorkspaceCollabContext } from '../../shims/contracts';
import { workbenchHost } from '../../platform/hosted-runtime';
import { CommentAvatarProvider } from '../../comments/CommentAvatar';
import { CloudPilotSession, setInitialPrompt, useCloudPilotActions } from './CloudPilot';
import { cloudProjectAccess } from '../../collab/cloud-project';
import { workspaceReadOnlyState } from './workspace-readonly-copy';
import { useI18n } from '../../i18n';
import { navigate, registerNavigationGuard } from '../../router';
import {
  DesignCloudApiError,
  type DesignCloudClient,
  type DesignProjectDetail,
  type DesignProjectSummary,
} from '../../providers/design-cloud-client';
import {
  createDesignCloudProjectController,
  type DesignCloudProjectController,
  type DesignCloudSessionState,
} from '../../providers/design-cloud-controller';
import { CloudFileViewer } from '../FileViewer';
import { DeckPositionContext } from './CloudDocument';
import { CloudProjectView } from '../ProjectView';
import { editorCopy } from './editor-copy';
import type { CloudActiveProjectAccess } from './CloudWorkspace';
import styles from './CloudProjectsHome.module.css';

function openProject({ projectId }: DesignProjectSummary) {
  navigate({ kind: 'project', projectId, fileName: null });
}

export interface CloudProjectSessionProps {
  refreshSession: () => Promise<void>;
  context: WorkspaceCollabContext;
  authenticated?: boolean;
  pilotEnabled: boolean;
  workspaceRevoked: boolean;
  externalRevision?: string;
  externalReloadKey?: number;
  onUnsavedDraftChange?: (dirty: boolean) => void;
  onActiveProjectAccessChange?: (access: CloudActiveProjectAccess | null) => void;
  client: DesignCloudClient;
  projectId: string;
  projectAuthorizationKey: string;
  fileName: string | null;
}

function CloudProjectSessionBody({
  controller, state, fileName, onSelectFile, source, onSourceChange,
  projectAuthorizationKey, onLeaveRevoked, onReload, onUnsavedNotesChange, cloud,
}: Omit<Parameters<typeof CloudProjectView>[0], 'viewer' | 'onSendBatchToAi'>) {
  const pilot = useCloudPilotActions();
  return <CloudProjectView viewer={CloudFileViewer} controller={controller} state={state} fileName={fileName}
    onSelectFile={onSelectFile} source={source} onSourceChange={onSourceChange}
    projectAuthorizationKey={projectAuthorizationKey}
    onLeaveRevoked={onLeaveRevoked}
    onReload={onReload}
    onUnsavedNotesChange={onUnsavedNotesChange}
    onSendBatchToAi={pilot.enabled ? async payload => {
      const dispatched = await pilot.sendPrompt(payload.prompt, payload);
      return { handled: dispatched };
    } : undefined}
    cloud={cloud} />;
}

type SessionError = 'denied' | 'unavailable';

function classifySessionError(cause: unknown): SessionError {
  return cause instanceof DesignCloudApiError && [401, 403, 404].includes(cause.status)
    ? 'denied' : 'unavailable';
}

export default function CloudProjectSession({
  client, context, authenticated, projectId, projectAuthorizationKey, fileName, pilotEnabled,
  workspaceRevoked, externalRevision, externalReloadKey, onUnsavedDraftChange, onActiveProjectAccessChange, refreshSession,
}: CloudProjectSessionProps) {
  const { t, locale } = useI18n();
  const [controller, setController] = useState<DesignCloudProjectController>();
  const [state, setState] = useState<DesignCloudSessionState>();
  const [error, setError] = useState<SessionError | null>(null);
  const [attempt, retry] = useState(0);
  const discard = useRef(editorCopy[locale][3]);
  discard.current = editorCopy[locale][3];
  const denialRechecked = useRef(false);
  const unsavedNotesRef = useRef(false);
  const deckPosition = useRef<{ path: string; index: number } | null>(null);
  const lastExternalRevision = useRef(externalRevision);
  const lastExternalReloadKey = useRef(externalReloadKey);
  const [visibility, setVisibility] = useState<DesignProjectSummary['visibility']>();
  const [activeFile, setActiveFile] = useState(fileName);
  const [showSource, setShowSource] = useState(false);
  useEffect(() => { setActiveFile(fileName); }, [fileName]);
  useEffect(() => () => { unsavedNotesRef.current = false; onUnsavedDraftChange?.(false); }, [onUnsavedDraftChange]);
  useEffect(() => {
    if (!externalRevision || externalRevision === lastExternalRevision.current) return;
    if (!controller || !state?.project) return;
    lastExternalRevision.current = externalRevision;
    void controller.pollNow();
  }, [controller, state?.project, externalRevision]);
  useEffect(() => {
    if (externalReloadKey === undefined || externalReloadKey === lastExternalReloadKey.current) return;
    lastExternalReloadKey.current = externalReloadKey;
    const hasUnsaved = Boolean(controller?.hasUnsavedChanges) || unsavedNotesRef.current;
    if (!hasUnsaved || window.confirm(discard.current)) {
      retry(n => n + 1);
    }
  }, [controller, externalReloadKey]);
  useEffect(() => {
    if (!state?.accessDenied) denialRechecked.current = false;
  }, [state?.accessDenied]);

  useEffect(() => {
    let live = true;
    let lostReported = false;
    denialRechecked.current = false;
    const session = createDesignCloudProjectController({
      client, projectId,
      adaptivePolling: context.workspaceType === 'personal',
      onStateChange: next => {
        if (!next.hasUnsavedChanges && !unsavedNotesRef.current) lostReported = false;
        onUnsavedDraftChange?.(next.hasUnsavedChanges || unsavedNotesRef.current);
        setState(next);
      },
      onAccessDenied: cause => {
        if (!live) return;
        onUnsavedDraftChange?.(session.hasUnsavedChanges || unsavedNotesRef.current);
        if (!session.hasUnsavedChanges && !unsavedNotesRef.current) setError('denied');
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
      if (session.hasUnsavedChanges || unsavedNotesRef.current) { event.preventDefault(); event.returnValue = true; }
    };
    const onPageHide = (event: PageTransitionEvent) => {
      // Pages entering bfcache keep their editor state and unsaved drafts intact.
      if (event.persisted || lostReported) return;
      const failure = session.getLastSaveFailure(unsavedNotesRef.current);
      if (!failure) return;
      lostReported = true;
      try {
        workbenchHost()?.track('editor_save_failed', {
          studio: 'design',
          save_mode: failure.saveMode,
          ...(failure.statusCode !== undefined ? { status_code: failure.statusCode } : {}),
          error_code: failure.errorCode,
          unsaved_changes_lost: true,
        });
      } catch {
        // fail-open: draft-loss telemetry must never interfere with page teardown
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    window.addEventListener('pagehide', onPageHide);
    const unregister = registerNavigationGuard(() => !(session.hasUnsavedChanges || unsavedNotesRef.current) || window.confirm(discard.current));
    return () => {
      live = false;
      session.dispose();
      unregister();
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('pagehide', onPageHide);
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

  const project = state?.project;
  const readOnlyState = workspaceReadOnlyState(context, { authenticated });
  const currentProject = project
    ? {
        ...project,
        visibility: visibility ?? project.visibility,
        capabilities: state.capabilities ?? project.capabilities,
        projectMode: state.projectMode ?? project.projectMode,
      }
    : null;
  const currentAccess = currentProject ? cloudProjectAccess(currentProject) : null;
  const currentArchived = currentProject?.projectMode === 'archived';
  const currentCanWrite = Boolean(currentAccess && !currentAccess.viewerOnly && !readOnlyState.readOnly);
  const currentCanFork = Boolean(currentAccess?.canFork && !readOnlyState.readOnly && !currentArchived && !workspaceRevoked);
  const forkBusyRef = useRef(false);
  const forkSourceRef = useRef<{ projectId: string; currentVersionId?: string | null } | null>(null);
  forkSourceRef.current = currentProject
    ? { projectId: currentProject.projectId, currentVersionId: currentProject.currentVersionId }
    : null;
  const forkActiveProjectRef = useRef<() => Promise<void>>(async () => {});
  forkActiveProjectRef.current = async () => {
    const source = forkSourceRef.current;
    if (!source || forkBusyRef.current) return;
    forkBusyRef.current = true;
    try {
      const copy = await client.forkProject(source.projectId, {
        requestId: crypto.randomUUID(),
        ...(source.currentVersionId && { sourceVersionId: source.currentVersionId }),
      });
      openProject(copy);
    } finally {
      forkBusyRef.current = false;
    }
  };
  useEffect(() => {
    if (!onActiveProjectAccessChange) return;
    if (error || !currentProject || !currentAccess) {
      onActiveProjectAccessChange(null);
      return;
    }
    onActiveProjectAccessChange({
      projectId: currentProject.projectId,
      title: currentProject.title,
      projectMode: currentProject.projectMode,
      canWrite: currentCanWrite,
      canFork: currentCanFork,
      archived: currentArchived,
      workspaceReadOnly: readOnlyState.readOnly,
      fork: currentCanFork ? () => forkActiveProjectRef.current() : undefined,
    });
    return () => {
      onActiveProjectAccessChange(null);
    };
  }, [
    onActiveProjectAccessChange,
    error,
    currentProject?.projectId,
    currentProject?.title,
    currentProject?.projectMode,
    currentCanWrite,
    currentCanFork,
    currentArchived,
    readOnlyState.readOnly,
  ]);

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
  if (!controller || !state || !currentProject) return <div className={styles.state} role="status">{t('common.loading')}</div>;
  const current = currentProject;
  const editor = <CloudPilotSession enabled={pilotEnabled && !readOnlyState.readOnly} client={client} project={current}
    hasUnsavedChanges={state.hasUnsavedChanges}
    onDiscardUnsaved={() => controller.setDirty(false)}
    onRunCompleted={() => { void controller.pollNow(); }}>
    <CloudProjectSessionBody controller={controller} state={state} fileName={activeFile}
      onSelectFile={setActiveFile} source={showSource} onSourceChange={setShowSource}
      projectAuthorizationKey={projectAuthorizationKey}
      onLeaveRevoked={leaveToProjects}
      onReload={() => {
        if (!(controller.hasUnsavedChanges || unsavedNotesRef.current) || window.confirm(discard.current)) {
          retry(n => n + 1);
        }
      }}
      onUnsavedNotesChange={dirtyNotes => {
        unsavedNotesRef.current = dirtyNotes;
        onUnsavedDraftChange?.(controller.hasUnsavedChanges || dirtyNotes);
      }}
      cloud={{
        draftOwner: context.appUserId ? { appUserId: context.appUserId, workspaceId: context.workspaceId } : undefined,
        client, project: current, workspaceType: context.workspaceType, onForkSuccess: openProject,
        onVisibilityChange: updated => setVisibility(updated.visibility),
        workspaceReadOnly: readOnlyState.readOnly,
        showWorkspaceReadOnlyBanner: readOnlyState.showBanner,
        workspaceBillingFrozen: readOnlyState.billingFrozen,
        canManageBilling: readOnlyState.canManageBilling,
        workspaceBillingUrl: readOnlyState.billingUrl,
      }} />
  </CloudPilotSession>;
  return <CommentAvatarProvider context={context} viewers={state.activeViewers}>
    <DeckPositionContext.Provider value={deckPosition}>{editor}</DeckPositionContext.Provider>
  </CommentAvatarProvider>;
}
