import { isSaveAbort } from '../../../../shared/editor-stability';
import { workbenchHost } from '../platform/hosted-runtime';
import { consumeSeededDesignProjectDetail } from './design-cloud-cache';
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
  /** Local-only telemetry mode when wire `source` stays `'visual'` to avoid document remounts. */
  telemetrySaveMode?: 'visual' | 'manual';
};

export interface DesignCloudConflict {
  expectedRevision: string;
  remoteHeadRevision: string | null;
  remoteState: RemoteState | null;
  error: DesignCloudApiError;
}

export interface DesignSaveFailureInfo {
  readonly saveMode: 'visual' | 'manual';
  readonly statusCode?: number;
  readonly errorCode: string;
}

function classifyDesignSaveError(error: unknown): { statusCode?: number; errorCode: string } {
  if (error instanceof DesignCloudApiError) {
    const s = error.status;
    const errorCode =
      s === 409 ? 'CONFLICT'
        : s === 401 ? 'UNAUTHORIZED'
          : s === 403 ? 'FORBIDDEN'
            : s === 404 ? 'NOT_FOUND'
              : s === 423 ? 'LOCKED'
                : s === 429 ? 'RATE_LIMITED'
                  : s >= 500 ? 'SERVER_ERROR'
                    : s >= 400 ? 'REQUEST_REJECTED' : 'UNKNOWN';
    return { statusCode: s, errorCode };
  }
  return { errorCode: 'NETWORK_ERROR' };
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
  openCommentCount?: number;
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
  /** Back off idle /state polling for single-user static personal projects (OPEND-8489). */
  adaptivePolling?: boolean;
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
  const { client, projectId, pollIntervalMs = 2500, adaptivePolling = false } = options;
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
  let unchangedPolls = 0;
  let pollingActive = false;
  let retry: { key: string; requestId: string } | undefined;
  let notesVersion = 0;
  let lastSaveFailure: (DesignSaveFailureInfo & { readonly editVersion: number; readonly notes: boolean }) | null = null;
  let initializing: Promise<DesignCloudSessionState> | undefined;
  let timer: ReturnType<typeof setInterval> | ReturnType<typeof setTimeout> | undefined;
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
    const seeded = consumeSeededDesignProjectDetail(client.workspaceId, projectId);
    if (
      seeded?.justCreated &&
      seeded.detail.workspaceId === client.workspaceId &&
      seeded.detail.projectId === projectId
    ) {
      const project = seeded.detail;
      update({
        project,
        documentRevision: project.headRevision,
        projectMode: project.projectMode,
        headRevision: project.headRevision,
        currentVersionId: project.currentVersionId,
        remoteHeadRevision: project.headRevision,
        capabilities: project.capabilities,
        activeViewers: [],
        openCommentCount: 0,
      });
      return Promise.resolve(state);
    }
    const projectPromise =
      seeded &&
      seeded.detail.workspaceId === client.workspaceId &&
      seeded.detail.projectId === projectId
        ? Promise.resolve(seeded.detail)
        : client.getProject(projectId);
    initializing ??= Promise.all([projectPromise, client.getProjectState(projectId)])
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
          openCommentCount: remote.openCommentCount,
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
        nextState.openCommentCount === state.openCommentCount &&
        (hasUnsavedChanges || waiting || nextState.currentVersionId === state.currentVersionId) &&
        keys.every(key => state.capabilities?.[key] === nextState.capabilities[key])) {
      unchangedPolls += 1;
      return;
    }
    unchangedPolls = 0;
    update({
      accessDenied: null,
      capabilities: nextState.capabilities, projectMode, activeViewers: nextState.activeViewers ?? [],
      openCommentCount: nextState.openCommentCount,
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

  function nextAdaptivePollDelayMs(): number {
    if (
      !adaptivePolling ||
      state.hasUnsavedChanges ||
      (state.openCommentCount ?? 0) > 0 ||
      (state.activeViewers?.length ?? 0) > 1
    ) {
      return pollIntervalMs;
    }
    if (unchangedPolls < 3) return pollIntervalMs;
    if (unchangedPolls < 6) return Math.max(pollIntervalMs * 2, 5_000);
    if (unchangedPolls < 10) return Math.max(pollIntervalMs * 4, 10_000);
    return Math.max(pollIntervalMs * 6, 15_000);
  }

  function scheduleNextAdaptiveTick() {
    if (!adaptivePolling || !pollingActive || disposed || manifestFailed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      if (!pollingActive || disposed || manifestFailed) return;
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void pollNow().finally(() => {
          scheduleNextAdaptiveTick();
        });
      } else {
        scheduleNextAdaptiveTick();
      }
    }, nextAdaptivePollDelayMs());
  }

  function tick() {
    if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void pollNow();
  }

  function refreshOnReturn() {
    // The user may return from billing or membership management with a new entitlement.
    unchangedPolls = 0;
    cancelPoll();
    if (adaptivePolling) {
      clearTimeout(timer);
      timer = undefined;
      if (typeof document === 'undefined' || document.visibilityState !== 'hidden') {
        void pollNow().finally(() => {
          scheduleNextAdaptiveTick();
        });
      } else {
        scheduleNextAdaptiveTick();
      }
      return;
    }
    tick();
  }

  function startPolling() {
    if (disposed || manifestFailed || pollingActive) return;
    pollingActive = true;
    if (adaptivePolling) {
      scheduleNextAdaptiveTick();
    } else {
      timer = setInterval(tick, pollIntervalMs);
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', refreshOnReturn);
    if (typeof window !== 'undefined') window.addEventListener('focus', refreshOnReturn);
  }

  function stopPolling() {
    pollingActive = false;
    if (adaptivePolling) clearTimeout(timer);
    else clearInterval(timer);
    timer = undefined;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', refreshOnReturn);
    if (typeof window !== 'undefined') window.removeEventListener('focus', refreshOnReturn);
    cancelPoll();
  }

  function setDirty(dirty: boolean) {
    // A second edit can arrive while the first save is awaiting its response, or
    // supersede an earlier failed save attempt before the user retries or discards.
    if (dirty) {
      edits++;
      unchangedPolls = 0;
      lastSaveFailure = null;
    } else {
      retry = undefined;
      lastSaveFailure = null;
    }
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
    telemetrySaveMode?: 'visual' | 'manual',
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
    // Speaker notes travel as visual snapshots but have an independent dirty buffer.
    const notes = save?.source === 'visual' && telemetrySaveMode === 'manual';
    const draftWrite = Boolean(save?.puts?.length);
    const draftVersion = notes ? notesVersion : edits;
    if (draftWrite) lastSaveFailure = null;
    cancelPoll();
    const startedAt = edits;
    let result: DesignSnapshotResult;
    try {
      result = await write();
    } catch (error) {
      if (save && !disposed && !isSaveAbort(error) &&
        !(error instanceof DesignCloudApiError && error.applied === true)) {
        const saveMode: 'visual' | 'manual' = telemetrySaveMode ?? (save.source === 'visual' ? 'visual' : 'manual');
        const { statusCode, errorCode } = classifyDesignSaveError(error);
        if (draftWrite) {
          lastSaveFailure = {
            saveMode,
            ...(statusCode !== undefined ? { statusCode } : {}),
            errorCode,
            editVersion: draftVersion, notes,
          };
        }
        try {
          workbenchHost()?.track('editor_save_failed', {
            studio: 'design',
            save_mode: saveMode,
            ...(statusCode !== undefined ? { status_code: statusCode } : {}),
            error_code: errorCode,
            unsaved_changes_lost: false,
          });
        } catch {
          // fail-open: save-failure telemetry must never mask the real save error
        }
      }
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
      lastSaveFailure = null;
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
    const { requestId, expectedRevision = state.headRevision, telemetrySaveMode, ...changes } = draft;
    // A changed payload or base is a different operation, even after a lost response.
    const key = JSON.stringify({ expectedRevision: String(expectedRevision), ...changes }, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.keys(value).sort().map(name => [name, value[name]]))
        : value);
    const id = requestId ?? (retry?.key === key ? retry.requestId : crypto.randomUUID());
    retry = { key, requestId: id };
    const input = { ...changes, expectedRevision, requestId: id };
    return mutate(() => client.saveSnapshot(projectId, input), options.onSaved, input, telemetrySaveMode);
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
    getLastSaveFailure: (hasUnsavedNotes = false): DesignSaveFailureInfo | null => {
      if (disposed || mutating || !lastSaveFailure) return null;
      if (lastSaveFailure.notes) {
        if (!hasUnsavedNotes || lastSaveFailure.editVersion !== notesVersion) return null;
      } else if (!state.hasUnsavedChanges || lastSaveFailure.editVersion !== edits) return null;
      return {
        saveMode: lastSaveFailure.saveMode,
        ...(lastSaveFailure.statusCode !== undefined ? { statusCode: lastSaveFailure.statusCode } : {}),
        errorCode: lastSaveFailure.errorCode,
      };
    },
    noteDraftChanged() {
      notesVersion++;
      if (lastSaveFailure?.notes) lastSaveFailure = null;
    },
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
      lastSaveFailure = null;
    },
  };
}

export type DesignCloudProjectController = ReturnType<typeof createDesignCloudProjectController>;
