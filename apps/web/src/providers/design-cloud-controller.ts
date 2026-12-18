import {
  DesignCloudApiError,
  type DesignCloudClient,
  type DesignProjectDetail,
  type DesignProjectFileOptions,
  type DesignProjectState,
  type DesignSnapshotInput,
  type DesignSnapshotResult,
} from './design-cloud-client';

type ProjectClient = Pick<DesignCloudClient,
  'workspaceId' | 'getProject' | 'getProjectState' | 'readProjectFile' | 'readProjectFileText' |
  'buildProjectFileUrl' | 'listVersions' | 'saveSnapshot' | 'restoreVersion'>;
type ProjectMode = DesignProjectDetail['projectMode'];
type RemoteState = DesignProjectState & { projectMode?: ProjectMode };
type Draft = Omit<DesignSnapshotInput, 'expectedRevision' | 'requestId'> & {
  expectedRevision?: string | number;
  requestId?: string;
};

export interface DesignCloudConflict {
  expectedRevision: string;
  remoteHeadRevision: string | null;
  remoteState: RemoteState | null;
  error: DesignCloudApiError;
}

type Viewers = NonNullable<DesignProjectState['activeViewers']>;

function sameViewers(current: Viewers = [], next: Viewers = []) {
  return current.length === next.length && current.every((member, i) => {
    const other = next[i]!;
    return member.memberId === other.memberId && member.displayName === other.displayName &&
      member.role === other.role && member.avatarUrl === other.avatarUrl && member.filePath === other.filePath;
  });
}

export interface DesignCloudSessionState {
  activeViewers?: Viewers;
  /** Last loaded manifest. Compare its revision with headRevision before using it. */
  project: DesignProjectDetail | null;
  /** Identifies the loaded document. Live visual edits survive their own snapshot. */
  documentRevision?: string;
  headRevision: string | null;
  currentVersionId: string | null;
  remoteHeadRevision: string | null;
  projectMode: ProjectMode | null;
  capabilities: DesignProjectState['capabilities'] | null;
  hasUnsavedChanges: boolean;
  conflict: DesignCloudConflict | null;
  busy: DesignCloudApiError | null;
  accessDenied: DesignCloudApiError | null;
}

export interface DesignCloudControllerOptions {
  client: ProjectClient;
  projectId: string;
  pollIntervalMs?: number;
  onSaved?: (result: DesignSnapshotResult) => void;
  onRestored?: (result: DesignSnapshotResult) => void;
  onConflict?: (conflict: DesignCloudConflict) => void;
  onRemoteRevisionChange?: (change: {
    previousRevision: string;
    nextState: RemoteState;
    hasUnsavedChanges: boolean;
  }) => void;
  onStateChange?: (state: DesignCloudSessionState) => void;
  /** Keep the editable base pinned until a matching remote manifest is available. */
  loadRemoteProject?: () => Promise<DesignProjectDetail>;
  onManifestError?: (error: unknown) => void;
  onPollError?: (error: unknown) => void;
  onAccessDenied?: (error: DesignCloudApiError) => void;
}

/** One controller per authorized workspace/project lifetime. Draft bytes stay in the editor. */
export function createDesignCloudProjectController(options: DesignCloudControllerOptions) {
  const { client, projectId, pollIntervalMs = 2500 } = options;
  let state: DesignCloudSessionState = {
    project: null, headRevision: null, currentVersionId: null, remoteHeadRevision: null,
    projectMode: null, capabilities: null, hasUnsavedChanges: false, conflict: null, busy: null,
    accessDenied: null,
  };
  let viewingFile: string | undefined;
  let disposed = false;
  let mutating = false;
  let loadingRevision: string | undefined;
  let manifestFailed = false;
  let edits = 0;
  let retry: { key: string; requestId: string } | undefined;
  let initializing: Promise<DesignCloudSessionState> | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let poll: { controller: AbortController; promise: Promise<void> } | undefined;

  function update(patch: Partial<DesignCloudSessionState>) {
    if (disposed) return;
    state = { ...state, ...patch };
    options.onStateChange?.(state);
  }

  function scopedState(remote: RemoteState) {
    if (remote.projectId !== projectId) throw new Error('Project state scope mismatch');
    return remote;
  }

  // A manifest and a state read can straddle a permission change. Neither may
  // re-grant a capability already denied by the other.
  function sharedCapabilities(project: DesignProjectDetail, current: DesignProjectState['capabilities']) {
    const capabilities = { ...project.capabilities };
    for (const key of Object.keys(capabilities) as (keyof typeof capabilities)[]) {
      capabilities[key] = capabilities[key] && current[key] === true;
    }
    return capabilities;
  }

  function initialize() {
    if (disposed) return Promise.reject(new Error('Project session disposed'));
    if (state.project) return Promise.resolve(state);
    initializing ??= Promise.all([client.getProject(projectId), client.getProjectState(projectId)])
      .then(([project, remote]) => {
        if (project.workspaceId !== client.workspaceId || project.projectId !== projectId) {
          throw new Error('Project scope mismatch');
        }
        scopedState(remote);
        const capabilities = sharedCapabilities(project, remote.capabilities);
        update({
          project, documentRevision: project.headRevision, projectMode: project.projectMode, headRevision: project.headRevision,
          currentVersionId: project.currentVersionId, remoteHeadRevision: project.headRevision,
          capabilities, activeViewers: remote.activeViewers ?? [],
        });
        applyRemote({ ...remote, capabilities });
        return state;
      }).finally(() => { initializing = undefined; });
    return initializing;
  }

  function applyRemote(nextState: RemoteState) {
    const { headRevision: previousRevision, hasUnsavedChanges, remoteHeadRevision } = state;
    if (disposed || !previousRevision || !remoteHeadRevision) return;
    if (BigInt(nextState.headRevision) < BigInt(remoteHeadRevision)) return;
    const changed = previousRevision !== nextState.headRevision;
    const waiting = changed && !!options.loadRemoteProject;
    const notify = changed && (remoteHeadRevision !== nextState.headRevision ||
      (!hasUnsavedChanges && loadingRevision !== nextState.headRevision));
    const projectMode = nextState.projectMode ?? state.projectMode;
    const keys = Object.keys(nextState.capabilities) as (keyof DesignProjectState['capabilities'])[];
    // Avoid a React update every 2.5 seconds when the editor state is unchanged.
    if (!notify && state.accessDenied === null && nextState.headRevision === remoteHeadRevision &&
        projectMode === state.projectMode && sameViewers(state.activeViewers, nextState.activeViewers) &&
        (hasUnsavedChanges || waiting || nextState.currentVersionId === state.currentVersionId) &&
        keys.every(key => state.capabilities?.[key] === nextState.capabilities[key])) return;
    update({
      accessDenied: null,
      capabilities: nextState.capabilities, projectMode, activeViewers: nextState.activeViewers ?? [],
      remoteHeadRevision: nextState.headRevision,
      ...(!hasUnsavedChanges && !waiting && {
        ...(changed && { documentRevision: nextState.headRevision }),
        headRevision: nextState.headRevision, currentVersionId: nextState.currentVersionId,
      }),
    });
    if (notify) options.onRemoteRevisionChange?.({ previousRevision, nextState, hasUnsavedChanges });
    if (!notify || hasUnsavedChanges || !options.loadRemoteProject) return;
    const revision = nextState.headRevision;
    loadingRevision = revision;
    void options.loadRemoteProject().then(project => {
      if (disposed || state.accessDenied || !state.capabilities ||
          state.remoteHeadRevision !== revision || state.headRevision === revision) return;
      if (project.workspaceId !== client.workspaceId || project.projectId !== projectId) {
        throw new Error('Project scope mismatch');
      }
      if (project.headRevision !== revision) return; // Reconcile on the next regular poll.
      update({
        capabilities: sharedCapabilities(project, state.capabilities),
        projectMode: state.projectMode === 'archived' ? 'archived' : project.projectMode,
        // A draft started during the read still belongs to the previous revision.
        ...(!state.hasUnsavedChanges && !mutating && {
          project, headRevision: revision, documentRevision: revision, currentVersionId: project.currentVersionId,
        }),
      });
    }).catch(error => {
      if (disposed || state.remoteHeadRevision !== revision || state.headRevision === revision) return;
      restrictOnDenial(error);
      if (!state.accessDenied && state.hasUnsavedChanges) return;
      // The error view retries with a fresh controller. A successful state
      // poll must not restart this failed read or clear a manifest denial.
      manifestFailed = true;
      stopPolling();
      if (!state.accessDenied) options.onManifestError?.(error);
    }).finally(() => {
      if (loadingRevision === revision) loadingRevision = undefined;
    });
  }

  function cancelPoll() {
    poll?.controller.abort();
    poll = undefined;
  }

  function restrictOnDenial(error: unknown) {
    if (!(error instanceof DesignCloudApiError) || ![401, 403, 404].includes(error.status)) return;
    // A failed access check must not fall back to the manifest's old capabilities.
    update({
      accessDenied: error, activeViewers: [],
      busy: null,
      capabilities: {
        canWrite: false, canComment: false, canFork: false, canRestoreVersion: false,
        canExport: false, canPublish: false, canStopShare: false, canManageProject: false,
      },
    });
    options.onAccessDenied?.(error);
  }

  function readState(signal?: AbortSignal) {
    // Only a successful team presence response opts this session into file reporting.
    return viewingFile && !state.accessDenied && state.activeViewers?.length
      ? client.getProjectState(projectId, signal, viewingFile)
      : client.getProjectState(projectId, signal);
  }

  function pollNow(): Promise<void> {
    if (disposed || manifestFailed || mutating || !state.project) return Promise.resolve();
    if (poll) return poll.promise;
    const controller = new AbortController();
    const promise = readState(controller.signal)
      .then(remote => { if (!controller.signal.aborted) applyRemote(scopedState(remote)); })
      .catch(error => {
        if (controller.signal.aborted) return;
        restrictOnDenial(error);
        options.onPollError?.(error);
      })
      .finally(() => { if (poll?.controller === controller) poll = undefined; });
    poll = { controller, promise };
    return promise;
  }

  function tick() {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void pollNow();
  }

  function refreshOnReturn() {
    // The user may return from billing or membership management with a new entitlement.
    cancelPoll();
    tick();
  }

  function startPolling() {
    if (disposed || manifestFailed || timer !== undefined) return;
    timer = setInterval(tick, pollIntervalMs);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', refreshOnReturn);
    if (typeof window !== 'undefined') window.addEventListener('focus', refreshOnReturn);
  }

  function stopPolling() {
    clearInterval(timer);
    timer = undefined;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', refreshOnReturn);
    if (typeof window !== 'undefined') window.removeEventListener('focus', refreshOnReturn);
    cancelPoll();
  }

  function setDirty(dirty: boolean) {
    // A second edit can arrive while the first save is awaiting its response.
    if (dirty) edits++;
    else retry = undefined;
    update({ hasUnsavedChanges: dirty, ...(!dirty && { conflict: null, busy: null }) });
  }

  async function recordConflict(expectedRevision: string, error: DesignCloudApiError) {
    let remoteState: RemoteState | null = null;
    try { remoteState = scopedState(await readState()); }
    catch (cause) { restrictOnDenial(cause); } // Keep the original 409.
    if (disposed) return;
    const hint = error.details?.headRevision;
    const remoteHeadRevision = remoteState?.headRevision ?? (typeof hint === 'string' ? hint : null);
    const conflict = { expectedRevision, remoteHeadRevision, remoteState, error };
    update({
      conflict, busy: null, remoteHeadRevision: remoteHeadRevision ?? state.remoteHeadRevision,
      capabilities: remoteState?.capabilities ?? state.capabilities,
      projectMode: remoteState?.projectMode ?? state.projectMode,
    });
    options.onConflict?.(conflict);
  }

  async function mutate(
    write: () => Promise<DesignSnapshotResult>,
    onSuccess: DesignCloudControllerOptions['onSaved'],
    save?: DesignSnapshotInput,
  ) {
    if (disposed || !state.project) throw new Error('Project session is not active');
    if (state.projectMode === 'archived' || state.project.projectMode === 'archived') {
      throw new Error('Archived projects are read-only');
    }
    if (!(save ? state.capabilities?.canWrite : state.capabilities?.canRestoreVersion)) {
      throw new Error('Project is read-only for this operation');
    }
    if (!save && state.remoteHeadRevision !== state.headRevision) {
      throw new Error('Cannot restore while a newer revision is pending');
    }
    if (mutating) throw new Error('Project mutation already in progress');
    mutating = true;
    cancelPoll();
    const startedAt = edits;
    let result: DesignSnapshotResult;
    try {
      result = await write();
    } catch (error) {
      if (!disposed && error instanceof DesignCloudApiError) {
        if (error.status === 409 && save) {
          retry = undefined;
          await recordConflict(String(save.expectedRevision), error);
        } else if (error.status === 423) {
          update({ busy: error });
        } else if ([401, 403, 404].includes(error.status)) {
          retry = undefined;
          restrictOnDenial(error);
        } else if (save && !error.retryable && !error.applied) {
          retry = undefined;
        }
      }
      throw error;
    } finally {
      mutating = false;
    }
    if (!disposed) {
      retry = undefined;
      const { revision, versionId, version } = result;
      update({
        headRevision: revision, remoteHeadRevision: revision, currentVersionId: versionId,
        ...(save?.source !== 'visual' && { documentRevision: revision }),
        project: {
          ...state.project, headRevision: revision, currentVersionId: versionId,
          filesManifest: version.files_manifest, updatedAt: version.created_at,
        },
        hasUnsavedChanges: startedAt !== edits && state.hasUnsavedChanges,
        conflict: null, busy: null,
      });
      onSuccess?.(result);
      void pollNow();
    }
    return result;
  }

  async function saveSnapshot(draft: Draft) {
    if (disposed || !state.headRevision || mutating) throw new Error('Project session cannot save now');
    const { requestId, expectedRevision = state.headRevision, ...changes } = draft;
    // A changed payload or base is a different operation, even after a lost response.
    const key = JSON.stringify({ expectedRevision: String(expectedRevision), ...changes }, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]))
        : value);
    const id = requestId ?? (retry?.key === key ? retry.requestId : crypto.randomUUID());
    retry = { key, requestId: id };
    const input = { ...changes, expectedRevision, requestId: id };
    return mutate(() => client.saveSnapshot(projectId, input), options.onSaved, input);
  }

  function restoreVersion(versionId: string, opts: { requestId?: string; message?: string } = {}) {
    return mutate(() => client.restoreVersion(projectId, versionId, {
      requestId: opts.requestId ?? crypto.randomUUID(),
      // Contract B persists the editor's restore message as the version label.
      ...(opts.message !== undefined && { label: opts.message }),
    }), options.onRestored);
  }

  return {
    initialize, setDirty, saveSnapshot, restoreVersion, startPolling, stopPolling, pollNow,
    setViewingFile(path?: string) { viewingFile = path; },
    revokeAccess: (error: DesignCloudApiError) => { restrictOnDenial(error); },
    getState: () => state,
    get mutating() { return mutating; },
    get hasUnsavedChanges() { return state.hasUnsavedChanges; },
    readFile: (path: string, opts?: DesignProjectFileOptions) => client.readProjectFile(projectId, path, opts),
    readFileText: (path: string, opts?: DesignProjectFileOptions) => client.readProjectFileText(projectId, path, opts),
    buildFileUrl: (path: string, opts?: { versionId?: string }) => client.buildProjectFileUrl(projectId, path, opts),
    listVersions: (opts?: { limit?: number; signal?: AbortSignal }) => client.listVersions(projectId, opts),
    dispose() {
      disposed = true;
      stopPolling();
      retry = undefined;
    },
  };
}

export type DesignCloudProjectController = ReturnType<typeof createDesignCloudProjectController>;
