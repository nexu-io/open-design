/**
 * Extracted Motion Studio Domain Service.
 * Owns Motion project CRUD, bounded file reads, versioned edits, restore, asset import,
 * export scheduling, captions, and Hyperframes lint/info checks.
 * Called in parallel by both Legacy Phase1Service and OpenDesign Kernel v2 (zero double-hop).
 */
import { createHash } from 'node:crypto';
import { mkdir, open, readFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { loadPreviewHfIds } from './shared/preview-hf-ids.ts';
import { WorkspaceStore, createBlankProject, projectPath, validateProjectTitle } from './workspace.ts';
import { atomicJson, cloneFile, fileHash, jsonFile, ProjectVersions } from './phase1-versions.ts';
import type { ContentVersion } from './phase1-versions.ts';
import { templateCatalogFor } from './prism-templates.ts';
import { materializeTemplateGuide } from './gateway/template-guide.ts';
import { parseTemplateGuideDraft } from './shared/template-guide.ts';
import { isEditableTemplate } from './shared/catalog.ts';
import { getTemplate } from './template-catalog.ts';
import { resolveProjectFont } from './shared/export-font-repair.ts';
import { inspectProject, pluginRoot } from './hyperframes.ts';
import { validateInstruction } from './shared/conversation.ts';
import { editorProjectIdFromPath } from './shared/spa-routes.ts';
import { sessionPath } from './shared/workspace-url.ts';
import { ToolInputError } from './shared/tool-input-error.ts';
import { namingLanguage, projectAssetKind, validateAssetDisplayName } from './shared/asset-names.ts';
import { readProjectAssetNames } from './project-asset-names.ts';
import { probeLibraryMedia } from './gateway/asset-probe.ts';
import { isFontFilePath, prepareImportedFont } from './shared/import-font.ts';
import { MAX_ASSET_BYTES, isAssetFileWithinLimit } from './shared/asset-limits.ts';
import { assetImportError } from './tracking/tool-fields.ts';
import { compositionCanvasSource } from './shared/composition-canvas.ts';
import { loadCanvasSourceOperations } from './shared/composition-canvas-source.ts';
import { loadCaptionSourceOperations } from './shared/transcript-captions.ts';
import { transcriptOperation } from './gateway/transcript-operations.ts';
import { transcriptsFor } from './gateway/transcription.ts';
import { projectArchive } from './project-archive.ts';
import { manageProject } from './project-management.ts';
import type { OmTracking } from './shared/tracking.ts';
import type { HostContext } from './tracking/host.ts';
import { WorkRounds } from './inline-video.ts';
import { uuid } from './tracking/core.ts';

export const MOTION_METADATA_PATH = 'motion-project.json';
export const MOTION_ASSET_INDEX_PATH = 'motion-assets.json';
const textExtensions = new Set(['.html', '.css', '.js', '.mjs', '.json', '.svg', '.txt', '.md', '.vtt', '.srt', '.glsl', '.vert', '.frag']);
const loopbackHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function canonical(value: any): any {
  return Array.isArray(value)
    ? value.map(canonical)
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]))
      : value;
}

function digest(value: unknown) {
  return createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(canonical(value))).digest('hex');
}

function errorText(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function motionVersionConflictError(revision: string, versionId: string, context?: string) {
  const prefix = context ? context.trim() + ' ' : '';
  return Object.assign(
    new Error(`VERSION_CONFLICT: ${prefix}Current revision=${revision}, versionId=${versionId}. Read the latest project state and retry with both expectedRevision and expectedVersionId.`),
    {
      code: 'VERSION_CONFLICT',
      applied: false,
      requiredLockFields: ['expectedRevision', 'expectedVersionId'],
      currentRevision: revision,
      currentVersionId: versionId,
    },
  );
}

function sameOriginOrLoopback(observed: URL, target: URL): boolean {
  if (observed.origin === target.origin) return true;
  return observed.protocol === target.protocol
    && observed.port === target.port
    && loopbackHosts.has(observed.hostname)
    && loopbackHosts.has(target.hostname);
}

function cursor(value: any) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function parseCursor(value: string | undefined, kind: string, scope: string) {
  if (!value) return null;
  try {
    const item = JSON.parse(Buffer.from(value, 'base64url').toString());
    if (item.kind !== kind || item.scope !== scope || !Array.isArray(item.after) || item.after.length !== 2 || !Number.isSafeInteger(item.after[0]) || item.after[0] < 0 || typeof item.after[1] !== 'string' || !item.after[1]) throw 0;
    return item;
  } catch {
    throw new Error('INVALID_CURSOR: cursor does not belong to this query');
  }
}

function tupleCompare(a: any[], b: any[]) {
  return a[0] === b[0] ? String(a[1]).localeCompare(String(b[1])) : a[0] - b[0];
}

export function motionPreviewHandoff(
  origin: string,
  target: { projectId: string; sessionId: string; revision: string; versionId: string },
  presentation = 'foreground',
  display?: any,
  prepared = false,
  url?: string,
  hostTabId?: string,
) {
  const previewUrl = url ?? origin + sessionPath(target.sessionId, target.projectId, { embedded: true });
  const confirmed = display?.visibility === 'visible' && display.contentVerified === true;
  const background = presentation === 'background';
  const now = presentation === 'now';
  const onReturn = { tool: 'openmotion_open_preview', arguments: { projectId: target.projectId } };
  const deferred = !now && display?.visibility === 'queued';
  const recovery = now
    ? { when: 'hidden_after_queued_ack', tool: 'navigate_to_codex_page', scope: 'calling_chat_only', threadIdFrom: 'open_in_codex.response.threadId', then: 'present_same_tab_and_recheck_visibility' }
    : { when: 'calling_chat_confirmed_inactive', operation: 'wait_for_calling_chat', onReturn };
  return {
    ...target,
    previewUrl,
    placement: 'right',
    reuseExistingTab: true,
    presentation,
    focusPolicy: background ? 'background' : now ? 'switch_to_calling_chat' : 'preserve_current_chat',
    state: background ? 'background' : confirmed ? 'confirmed' : 'pending',
    openedByHost: confirmed,
    hostActionRequired: !background && !confirmed,
    confirmationSource: display ? 'host_reported' : null,
    nextAction: background || confirmed
      ? null
      : deferred
        ? { kind: 'host', operation: 'wait_for_calling_chat', onReturn }
        : prepared
          ? {
              kind: 'host',
              operation: 'present_preview',
              previewUrl,
              placement: 'right',
              reuseExistingTab: true,
              codex: {
                tool: 'open_in_codex',
                arguments: {
                  placement: 'right',
                  target: { type: 'browser', url: previewUrl, ...(hostTabId ? { tabId: hostTabId } : {}) },
                },
                tabIdentity: 'Validate any stored Tab ID against the current host inventory; reuse the actual native host Tab ID (providerTabId), never a CUA wrapper id. After presenting, rebind the matching native panel tab before observing visibility. A separate visible:false or browser-use: automation tab and markDeliverable do not satisfy presentation; if the native project tab is missing, retry the same host presentation once, then report the gap.',
                visibilitySync: { capability: 'visibility', method: 'set', value: true, when: 'after_binding_native_tab', scope: 'calling_chat_only', navigation: false },
                observation: { visibility: 'get', settleTimeoutMs: 6000, content: 'latest_live_preview', recheckVisibilityAfterContent: true },
                recovery,
              },
            }
          : {
              kind: 'motion',
              tool: 'openmotion_open_preview',
              arguments: { projectId: target.projectId, expectedRevision: target.revision, expectedVersionId: target.versionId, presentation },
            },
    instructions: background
      ? 'Keep this edit in the background as explicitly requested by the user.'
      : (now ? 'The user explicitly requested immediate display for this turn; current-chat recovery may navigate to the calling chat. '
        : 'Preserve the current chat. Wait for return only when the host confirms the calling chat is inactive; queued acknowledgment or hidden panel alone does not establish inactivity. On return, prepare the latest project version rather than replaying an old version-bound action. ')
      + 'For first delivery and continued edits, bind the native project tab and request Codex IAB visibility for the calling chat without navigation. Observe settled visibility and changed live content/time, recheck visibility, then record_display for the currently observed revision/version. Use visibility=queued only for confirmed inactive-chat deferral; otherwise record hidden or unavailable and report the display failure. Hidden-tab playback, markDeliverable and completed MP4 export do not complete editor delivery. Follow openmotion://workflow/production/native#continuing-edits.',
  };
}

export type MotionServiceHost = {
  store: WorkspaceStore;
  runtimeRoot: string;
  origin: () => string;
  nativeUrl: (projectId: string) => string | undefined;
  openProject: (projectId: string) => Promise<void>;
  mutation: <T>(task: () => Promise<T>) => Promise<T>;
  cancel: (projectId: string, jobId: string) => Promise<unknown>;
  tracking?: OmTracking;
  detail?: (projectId: string, args?: any) => Promise<any>;
  writeRequest: (name: string, args: any, task: (record: any) => Promise<any>, host?: HostContext) => Promise<any>;
};

/**
 * Standalone Motion Studio domain operations decoupled from MCP wire schemas.
 */
export class MotionProjectService {
  readonly host: MotionServiceHost;

  constructor(host: MotionServiceHost) {
    this.host = host;
  }

  get store() {
    return this.host.store;
  }

  get runtimeRoot() {
    return this.host.runtimeRoot;
  }

  get workRounds() {
    return new WorkRounds(this.store, this.host.tracking);
  }

  versions(projectId: string) {
    return new ProjectVersions(this.store.forProject(projectId), this.runtimeRoot, this.host.nativeUrl(projectId));
  }

  async publicJob(jobId: string, projectId?: string) {
    const scoped = projectId ? this.store.forProject(projectId) : this.store;
    const job = (await scoped.status(jobId)).exportJob;
    if (!job || (projectId && job.projectId !== projectId)) {
      throw new Error('EXPORT_NOT_FOUND: job does not belong to project');
    }
    const { token, workerPid, trackingHost, ...safe } = job;
    return {
      ...safe,
      ...(job.state === 'completed'
        ? { path: path.join(this.store.directory, job.file!), downloadUrl: this.host.origin() + '/api/exports/' + job.id + '/file' }
        : {}),
    };
  }

  async listExports(args: { projectId?: string; limit?: number } = {}) {
    if (args.projectId) {
      this.store.forProject(args.projectId);
    }
    const ids = await readdir(path.join(this.store.directory, 'jobs')).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    });
    const matched = [];
    for (const id of ids) {
      const raw = await this.store.job(id).catch(() => null);
      if (!raw) continue;
      if (args.projectId && raw.projectId !== args.projectId) continue;
      matched.push(raw);
    }
    matched.sort((a, b) => b.createdAt - a.createdAt);
    const cap = typeof args.limit === 'number' ? Math.max(1, Math.min(100, args.limit)) : 100;
    const jobs = [];
    for (const raw of matched.slice(0, cap)) {
      const targetProjectId = args.projectId ?? raw.projectId;
      try {
        jobs.push(await this.publicJob(raw.id, targetProjectId));
      } catch {
        // Fallback when a historical job references a trashed or deleted project.
        const { token: _t, workerPid: _w, trackingHost: _h, ...safe } = raw;
        jobs.push({
          ...safe,
          ...(raw.state === 'completed' && raw.file
            ? { path: path.join(this.store.directory, raw.file), downloadUrl: this.host.origin() + '/api/exports/' + raw.id + '/file' }
            : {}),
        });
      }
    }
    return {
      kind: 'motion_export' as const,
      studio: 'motion' as const,
      ...(args.projectId ? { projectId: args.projectId } : {}),
      jobs,
    };
  }

  async listProjects(args: { sessionId?: string; trashed?: boolean; cursor?: string } = {}) {
    const scope = (args.trashed ? 'trash:' : '') + (args.sessionId ?? 'workspace');
    const page = parseCursor(args.cursor, 'projects', scope);
    const catalog = this.store.projectCatalog();
    if (args.sessionId && !catalog.sessions!.some(session => session.id === args.sessionId)) throw new Error('SESSION_NOT_FOUND');
    const ids = args.sessionId
      ? new Set(catalog.sessions!.find(session => session.id === args.sessionId)!.artifacts.map(artifact => artifact.projectId))
      : null;
    const all = [];
    for (const item of catalog.projects) {
      if (Boolean(item.trashedAt) !== Boolean(args.trashed)) continue;
      if (ids && !ids.has(item.id)) continue;
      if (args.trashed || await stat(path.join(this.store.projectDirectoryFor(item.id), 'index.html')).catch(() => null)) all.push(item);
    }
    all.sort((a, b) => -tupleCompare([a.createdAt ?? 0, a.id], [b.createdAt ?? 0, b.id]));
    const visible = all.filter(item => !page || tupleCompare([item.createdAt ?? 0, item.id], page.after) < 0);
    const projects = visible.slice(0, 5).map(item => ({
      ...item,
      createdAt: item.createdAt ?? null,
      sessionId: catalog.sessions!.find(session => session.artifacts.some(artifact => artifact.projectId === item.id))!.id,
    }));
    const last = projects.at(-1);
    return {
      dataDirectory: this.store.directory,
      projects,
      pageSize: 5,
      hasMore: visible.length > 5,
      nextCursor: visible.length > 5 ? cursor({ kind: 'projects', scope, after: [last!.createdAt ?? 0, last!.id] }) : null,
    };
  }

  async previewDisplay(projectId: string, version: ContentVersion) {
    const display = await jsonFile<any>(path.join(this.store.directory, 'phase1', 'preview-displays', projectId + '.json'), null);
    return display
      ? { ...display, isCurrentVersion: display.revision === version.revision && display.versionId === version.versionId, liveVisibilityVerified: false }
      : null;
  }

  async readFileSlice(projectId: string, fileSpec: { path: string; offset?: number; length?: number }) {
    const scoped = this.store.forProject(projectId);
    const name = projectPath(fileSpec.path);
    if (!textExtensions.has(path.extname(name))) throw new Error('UNSUPPORTED_TEXT_TYPE');
    const handle = await open(await scoped.safePath(name), 'r');
    try {
      const size = (await handle.stat()).size;
      const offset = fileSpec.offset ?? 0;
      const length = fileSpec.length ?? 65536;
      if (offset > size) throw new Error('INVALID_FILE_OFFSET');
      const data = Buffer.alloc(Math.min(length + 4, size - offset));
      const { bytesRead } = await handle.read(data, 0, data.length, offset);
      if (bytesRead && (data[0] & 0xc0) === 0x80) throw new Error('INVALID_UTF8_OFFSET');
      let end = Math.min(length, bytesRead);
      while (end < bytesRead && end > 0 && (data[end] & 0xc0) === 0x80) end--;
      if (!end && bytesRead) throw new Error('READ_WINDOW_TOO_SMALL');
      return {
        path: name,
        content: new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, end)),
        offset,
        bytes: end,
        totalBytes: size,
        nextOffset: offset + end < size ? offset + end : null,
      };
    } finally {
      await handle.close();
    }
  }

  /**
   * Read a Motion project detail or inline work round with shared session ownership
   * and workId conflict validation used by both Legacy Phase 1 and Kernel v2.
   */
  async readProject(
    projectId: string,
    args: {
      sessionId?: string;
      workId?: string;
      file?: { path: string; offset?: number; length?: number };
      exportJobId?: string;
      expectedRevision?: string;
      includeVideo?: boolean;
    } = {},
  ) {
    if (
      args.sessionId
      && !this.store.projectCatalog().sessions!.some(
        session => session.id === args.sessionId && session.artifacts.some(artifact => artifact.projectId === projectId),
      )
    ) {
      throw new Error('PROJECT_SESSION_MISMATCH');
    }
    if (args.workId) {
      if (args.file || args.exportJobId || args.expectedRevision) {
        throw new ToolInputError('workId cannot combine file or export queries', 'workId', 'invalid_combination');
      }
      this.store.forProject(projectId);
      return {
        projectId,
        inlineWork: await this.workRounds.read(projectId, args.workId),
        ...(args.includeVideo ? { _inlineMedia: await this.workRounds.media(projectId, args.workId) } : {}),
      };
    }
    if (args.includeVideo) {
      throw new ToolInputError('includeVideo requires workId', 'workId', 'missing');
    }
    return this.detail(projectId, args);
  }

  async detail(projectId: string, args: any = {}) {
    const versions = this.versions(projectId);
    const scoped = versions.store;
    return versions.withHistory(async history => {
      const version = await versions.current(history);
      const state = await scoped.get();
      if (args.expectedRevision && args.expectedRevision !== state.revision) {
        throw motionVersionConflictError(state.revision, version.versionId, 'Source snapshot changed.');
      }
      const meta = await jsonFile<any>(path.join(scoped.projectDirectory, MOTION_METADATA_PATH), {});
      const assets = await jsonFile<any[]>(path.join(scoped.projectDirectory, MOTION_ASSET_INDEX_PATH), []);
      const owner = this.store.projectCatalog().sessions!.find(session => session.artifacts.some(artifact => artifact.projectId === projectId))!;
      const file = args.file ? await this.readFileSlice(projectId, args.file) : undefined;
      const jobs = [];
      for (const id of await readdir(path.join(this.store.directory, 'jobs')).catch(e => { if (e.code === 'ENOENT') return []; throw e; })) {
        const job = await this.store.job(id).catch(() => null);
        if (job?.projectId === projectId) jobs.push(job);
      }
      jobs.sort((a, b) => b.createdAt - a.createdAt);
      if (args.exportJobId && !jobs.some(job => job.id === args.exportJobId)) throw new Error('EXPORT_NOT_FOUND: job does not belong to project');
      const exportJob = args.exportJobId ? await this.publicJob(args.exportJobId) : jobs[0] ? await this.publicJob(jobs[0].id) : null;
      const assetNaming = await readProjectAssetNames(scoped, (state.project?.files ?? []).map(f => f.path), undefined, this.runtimeRoot);
      if ((await scoped.get()).revision !== state.revision) throw new Error('VERSION_CONFLICT: project changed during read');
      return {
        projectId,
        sessionId: owner.id,
        project: state.project,
        revision: state.revision,
        version: await versions.publicVersion(version, history, true),
        currentVersionId: version.versionId,
        currentVersionNumber: version.versionNumber,
        dataDirectory: this.store.directory,
        hyperframesCli: path.join(this.runtimeRoot, 'node_modules/hyperframes/bin/hyperframes.mjs'),
        authoringGuide: path.join(this.runtimeRoot, 'node_modules/hyperframes/dist/skills/hyperframes/SKILL.md'),
        requirements: meta.requirements ?? (await scoped.conversation(projectId)).messages.map(message => message.content).join('\n'),
        ...assetNaming,
        projectType: meta.projectType ?? 'legacy',
        source: meta.source ?? null,
        assets,
        file,
        exportJob,
        previewDisplay: await this.previewDisplay(projectId, version),
        exports: jobs.map(({ token, workerPid, trackingHost, ...job }) => job),
        reviews: await jsonFile(path.join(this.store.directory, 'phase1', 'reviews', projectId + '.json'), []),
        limits: { textBatchFiles: 100, textBatchBytes: 8388608, textReadBytes: 2097152, assetBytes: MAX_ASSET_BYTES, attachmentTransport: 'local_path' },
      };
    }, 30_000);
  }

  async listVersions(projectId: string, args: { cursor?: string } = {}) {
    const versions = this.versions(projectId);
    return versions.withHistory(async history => {
      const index = await versions.sync(history);
      const page = parseCursor(args.cursor, 'versions', projectId);
      const all = [...index.versions].reverse().filter(item => !page || item.versionNumber < page.after[0]);
      const shown = all.slice(0, 5);
      const current = index.versions.at(-1)!;
      return {
        projectId,
        currentVersionId: current.versionId,
        currentVersionNumber: current.versionNumber,
        versions: await Promise.all(shown.map(async item => ({
          ...await versions.publicVersion(item, history, true),
          isCurrent: item.versionId === current.versionId,
        }))),
        pageSize: 5,
        hasMore: all.length > 5,
        nextCursor: all.length > 5 ? cursor({ kind: 'versions', scope: projectId, after: [shown.at(-1)!.versionNumber, shown.at(-1)!.versionId] }) : null,
      };
    }, 30_000);
  }

  async createProject(args: any) {
    return this.host.writeRequest('motion_create_project', args, async record => {
      const directory = this.store.projectDirectoryFor(record.projectId);
      let registered = false;
      try {
        if (args.projectType === 'natural_language' && (args.templateId || args.referenceVideoId || args.referenceUrl)
          || args.projectType === 'template' && (args.referenceVideoId || args.referenceUrl)
          || args.projectType === 'reference_video' && (args.templateId || args.referenceVideoId && args.referenceUrl)) {
          throw new ToolInputError('creation source must match projectType', 'projectType', 'invalid_combination');
        }
        if (args.projectType === 'template' && !args.templateId || args.projectType === 'reference_video' && !args.referenceVideoId && !args.referenceUrl) {
          throw new ToolInputError('creation source is required', args.projectType === 'template' ? 'templateId' : 'referenceVideoId', 'missing');
        }
        const source = args.templateId ? await templateCatalogFor(this.store.directory).get(args.templateId) : args.referenceVideoId ? getTemplate(args.referenceVideoId) : null;
        const guideDraft = args.guideDraft === undefined ? undefined : parseTemplateGuideDraft(args.guideDraft);
        if (guideDraft && (args.projectType !== 'template' || !source)) throw new Error('INVALID_GUIDE_DRAFT: a catalog template is required');
        if (args.projectType === 'template' && (!source || !isEditableTemplate(source)) && !guideDraft) {
          throw new Error('TEMPLATE_NOT_COPYABLE: choose an editable native template; reference videos must be recreated');
        }
        if (args.referenceUrl && !['https:', 'http:'].includes(new URL(args.referenceUrl).protocol)) throw new Error('INVALID_REFERENCE_URL');
        validateInstruction(args.requirements);
        const language = args.namingLanguage === undefined ? undefined : namingLanguage(args.namingLanguage);
        const title = validateProjectTitle(args.title);
        const appliedGuide = guideDraft ? await materializeTemplateGuide(templateCatalogFor(this.store.directory), source!.id, directory, this.runtimeRoot, guideDraft) : undefined;
        if (args.projectType === 'template' && !guideDraft) await templateCatalogFor(this.store.directory).copy(source!, directory, this.runtimeRoot);
        else if (!guideDraft) await createBlankProject(directory, this.runtimeRoot, title);
        const meta = {
          schemaVersion: 1,
          namingLanguage: language,
          projectType: args.projectType,
          requirements: args.requirements,
          creationRequestId: args.requestId,
          ...(appliedGuide ? { guideDraft: appliedGuide.draft } : {}),
          source: source
            ? { id: source.id, kind: source.kind, catalogVersion: 'catalogVersion' in source ? source.catalogVersion : undefined, previewUrl: source.previewUrl, sourceUrl: source.sourceUrl, ...appliedGuide?.source }
            : args.referenceUrl ? { url: args.referenceUrl, inspected: false } : null,
        };
        await atomicJson(path.join(directory, MOTION_METADATA_PATH), meta);
        await atomicJson(path.join(directory, MOTION_ASSET_INDEX_PATH), []);
        await this.store.lock(async () => {
          const catalog = this.store.projectCatalog();
          let session = args.sessionId ? catalog.sessions!.find(item => item.id === args.sessionId) : null;
          if (args.sessionId && !session) throw new Error('SESSION_NOT_FOUND');
          if (!session) {
            session = { id: record.sessionId, title, mode: 'motion', artifacts: [], createdAt: Date.now(), openedAt: Date.now() };
            catalog.sessions!.unshift(session);
            await atomicJson(path.join(this.store.directory, 'sessions', session.id + '.json'), {
              sessionId: session.id,
              messages: [{ id: crypto.randomUUID(), role: 'user', content: args.requirements, createdAt: Date.now() }],
            });
          }
          const project = { id: record.projectId, title, templateId: source?.id, createdAt: Date.now() };
          catalog.projects.unshift(project);
          session.artifacts.push({ id: crypto.randomUUID(), kind: 'motion-project', projectId: project.id, title, templateId: source?.id });
          session.activeArtifactId = session.artifacts.at(-1)!.id;
          const activeExists = await stat(path.join(this.store.projectDirectoryFor(catalog.activeId), 'index.html')).catch(() => null);
          if (!activeExists) {
            catalog.activeId = project.id;
            catalog.activeSessionId = session.id;
          }
          await atomicJson(path.join(this.store.directory, 'projects.json'), catalog);
          registered = true;
        });
        const detail = await this.detail(record.projectId);
        return {
          ...detail,
          created: true,
          previewUrl: this.host.origin() + sessionPath(detail.sessionId, detail.projectId, { embedded: true }),
          creationComplete: true,
          filmComplete: false,
        };
      } catch (error) {
        if (!registered) {
          await rm(directory, { recursive: true, force: true });
          throw Object.assign(error instanceof Error ? error : new Error(errorText(error)), { applied: false });
        }
        throw error;
      }
    });
  }

  async editProject(args: any) {
    return this.host.writeRequest('motion_edit_project', args, async () => {
      const { result, projectDirectory, shouldLint } = await this.host.mutation(() => this.store.lock(async () => {
        const versions = this.versions(args.projectId);
        const scoped = versions.store;
        const names = new Set<string>();
        let bytes = 0;
        for (const file of args.files ?? []) {
          projectPath(file.path);
          if (!textExtensions.has(path.extname(file.path)) || [MOTION_METADATA_PATH, MOTION_ASSET_INDEX_PATH].includes(file.path)) {
            throw new Error('INVALID_FILE_TYPE_OR_RESERVED_PATH');
          }
          if (names.has(file.path)) throw new Error('DUPLICATE_FILE_PATH');
          names.add(file.path);
          bytes += Buffer.byteLength(file.content);
        }
        if (bytes > 8388608) throw new Error('SOURCE_BATCH_TOO_LARGE: 8 MiB limit');
        const changes = [...(args.files ?? [])];
        let canvas;
        if (args.canvas) {
          const name = projectPath(args.canvas.compositionPath);
          if (!name.endsWith('.html') || names.has(name)) throw new Error('Supply one canvas edit per HTML composition without a competing file edit');
          const parsers = await loadCanvasSourceOperations(this.runtimeRoot);
          const canvasResult = compositionCanvasSource(await readFile(await scoped.safePath(name), 'utf8'), parsers, args.canvas);
          canvas = canvasResult.canvas;
          changes.push({ path: name, content: canvasResult.content });
        }
        if (args.files === undefined && !args.canvas && args.requirements === undefined && args.namingLanguage === undefined && !args.assetNames?.length) {
          throw new Error('Supply files or canvas settings');
        }
        if (args.requirements !== undefined || args.namingLanguage !== undefined) {
          if (args.requirements !== undefined) validateInstruction(args.requirements);
          const meta = await jsonFile<any>(path.join(scoped.projectDirectory, MOTION_METADATA_PATH), { schemaVersion: 1, projectType: 'legacy' });
          changes.push({
            path: MOTION_METADATA_PATH,
            content: JSON.stringify({
              ...meta,
              ...(args.requirements !== undefined ? { requirements: args.requirements } : {}),
              ...(args.namingLanguage !== undefined ? { namingLanguage: namingLanguage(args.namingLanguage) } : {}),
            }),
          });
        }
        if (args.assetNames?.length) {
          const records = await jsonFile<any[]>(path.join(scoped.projectDirectory, MOTION_ASSET_INDEX_PATH), []);
          const renamed = new Set<string>();
          for (const item of args.assetNames) {
            const assetPath = projectPath(item.path);
            if (renamed.has(assetPath)) throw new Error('DUPLICATE_ASSET_PATH');
            renamed.add(assetPath);
            const displayName = validateAssetDisplayName(item.name);
            const file = await stat(await scoped.safePath(assetPath));
            if (!file.isFile() || projectAssetKind(assetPath) < 0) throw new Error('INVALID_ASSET_PATH');
            const record = records.find(asset => asset.path === assetPath);
            if (record) Object.assign(record, { originalName: record.originalName ?? record.name ?? path.basename(assetPath), name: displayName, nameSource: 'user' });
            else records.push({ path: assetPath, originalName: path.basename(assetPath), name: displayName, nameSource: 'user' });
          }
          changes.push({ path: MOTION_ASSET_INDEX_PATH, content: JSON.stringify(records) });
        }
        const committed = await versions.withHistory(async history =>
          versions.transaction(history, args.expectedRevision, args.expectedVersionId, args.requestId, changes, { label: args.summary ?? 'Agent source edit' }));
        return {
          projectDirectory: scoped.projectDirectory,
          shouldLint: changes.some(file => !file.remove && /\.(html|css|js|mjs)$/i.test(file.path)),
          result: {
            projectId: args.projectId,
            ...committed,
            ...(canvas ? { canvas } : {}),
            ...await readProjectAssetNames(scoped, undefined, undefined, this.runtimeRoot),
            changedFiles: changes.map(file => file.path),
            previewSync: this.host.nativeUrl(args.projectId) ? 'file_watcher_notified' : 'not_open',
          },
        };
      }));
      const checked = shouldLint
        ? await inspectProject(this.runtimeRoot, projectDirectory, 'lint').catch(() => null)
        : null;
      return {
        ...result,
        ...(checked ? { lint: { ok: checked.exitCode === 0, result: checked.result } } : {}),
      };
    });
  }

  async restoreVersion(args: any) {
    return this.host.writeRequest('motion_restore_version', args, () => this.host.mutation(() => this.store.lock(async () => {
      const versions = this.versions(args.projectId);
      return versions.withHistory(async history => {
        const index = await versions.sync(history);
        const target = index.versions.find(version => version.versionId === args.versionId);
        if (!target) throw new Error('VERSION_NOT_FOUND');
        return {
          projectId: args.projectId,
          restoredFromVersionId: target.versionId,
          ...await versions.restore(history, target, args.expectedRevision, args.expectedVersionId, args.requestId),
          previewSync: this.host.nativeUrl(args.projectId) ? 'file_watcher_notified' : 'not_open',
        };
      });
    })));
  }

  async importAssets(args: any, options?: { receiptName: string; reusePinnedContent: boolean }) {
    const requestArgs = options ? { ...args, items: args.items.map((item: any) => ({ ...item, name: options.receiptName })) } : args;
    return this.host.writeRequest('motion_import_assets', requestArgs, async () => {
      const versions = this.versions(args.projectId);
      const scoped = versions.store;
      const existing = await jsonFile<any[]>(path.join(scoped.projectDirectory, MOTION_ASSET_INDEX_PATH), []);
      const items: any[] = [];
      const changes: any[] = [];
      const added: any[] = [];
      const staging = path.join(this.store.directory, 'phase1', 'import-' + crypto.randomUUID());
      await mkdir(staging, { recursive: true });
      try {
        const itemIds = new Set<string>();
        for (const item of args.items) {
          if (itemIds.has(item.itemId)) throw new Error('DUPLICATE_ITEM_ID');
          itemIds.add(item.itemId);
          try {
            const inputHash = digest(item);
            const prior = existing.find(asset => asset.itemId === item.itemId);
            if (prior) {
              if (prior.inputHash !== inputHash && !(options?.reusePinnedContent && item.expectedSha256 && prior.sha256 === item.expectedSha256)) throw new Error('ITEM_ID_CONFLICT');
              if (!await stat(path.join(scoped.projectDirectory, prior.path)).catch(() => null)) throw new Error('ASSET_NOT_IN_CURRENT_VERSION: restore that version or use a new itemId');
              if (item.expectedSha256 && await fileHash(path.join(scoped.projectDirectory, prior.path)) !== item.expectedSha256) throw new Error('ASSET_CONTENT_CHANGED: the imported copy no longer matches the pinned library version');
              items.push({ ...prior, status: 'completed', reused: true });
              continue;
            }
            if (!path.isAbsolute(item.sourcePath)) throw new Error('ATTACHMENT_NOT_READABLE: an absolute local path is required');
            const info = await stat(item.sourcePath);
            if (!isAssetFileWithinLimit(info)) throw new Error('ASSET_TOO_LARGE_OR_NOT_FILE: max 500 MB (500000000 bytes)');
            const staged = path.join(staging, crypto.randomUUID());
            await cloneFile(item.sourcePath, staged);
            if (!isAssetFileWithinLimit(await stat(staged))) throw new Error('ASSET_TOO_LARGE_OR_NOT_FILE: max 500 MB (500000000 bytes)');
            const sha256 = await fileHash(staged);
            if (item.expectedSha256 && sha256 !== item.expectedSha256) throw new Error('ASSET_CONTENT_CHANGED: library bytes no longer match this version');
            if (isFontFilePath(item.sourcePath)) {
              const assetId = crypto.randomUUID();
              const prepared = await prepareImportedFont(staged, item.licensePath, assetId, staging, this.runtimeRoot, item.sourcePath);
              const { changes: fontChanges, ...metadata } = prepared;
              const asset = {
                itemId: item.itemId,
                assetId,
                inputHash,
                ...metadata,
                size: (await stat(staged)).size,
                sha256: await fileHash(staged),
                originalName: path.basename(item.sourcePath),
                name: item.name?.trim() ? validateAssetDisplayName(item.name) : path.basename(item.sourcePath),
              };
              changes.push(...fontChanges);
              added.push(asset);
              items.push({ ...asset, status: 'completed' });
              continue;
            }
            if (item.licensePath) throw new Error('FONT_LICENSE_REQUIRES_FONT');
            const media = await probeLibraryMedia(staged).catch(error => { throw new Error('INVALID_MEDIA: ' + errorText(error)); });
            const assetId = crypto.randomUUID();
            const relative = 'assets/imported/' + assetId + '.' + media.extension;
            const asset = {
              itemId: item.itemId,
              assetId,
              inputHash,
              path: relative,
              mimeType: media.mimeType,
              size: media.bytes,
              sha256,
              width: media.width,
              height: media.height,
              duration: media.duration,
              originalName: path.basename(item.sourcePath),
              name: item.name?.trim() ? validateAssetDisplayName(item.name) : path.basename(item.sourcePath),
            };
            changes.push({ path: relative, source: staged });
            added.push(asset);
            items.push({ ...asset, status: 'completed' });
          } catch (error) {
            items.push({ itemId: item.itemId, status: 'failed', error: errorText(error), error_code: assetImportError(error) });
          }
        }
        let saved: any = null;
        if (added.length) {
          saved = await this.host.mutation(() => this.store.lock(() => versions.withHistory(async history => {
            const current = await versions.current(history);
            if (digest(await jsonFile(path.join(scoped.projectDirectory, MOTION_ASSET_INDEX_PATH), [])) !== digest(existing)) {
              throw motionVersionConflictError(current.revision, current.versionId, 'Asset index changed during import.');
            }
            changes.push({ path: MOTION_ASSET_INDEX_PATH, content: JSON.stringify([...existing, ...added]) });
            return versions.transaction(history, current.revision, current.versionId, args.requestId, changes, { label: 'Import ' + added.length + ' assets' });
          })));
        }
        return {
          projectId: args.projectId,
          status: items.every(item => item.status === 'completed') ? 'completed' : items.some(item => item.status === 'completed') ? 'partial' : 'failed',
          items,
          ...saved,
          appliedToTimeline: false,
        };
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    });
  }

  async verifyProject(projectId: string, verifier: 'lint' | 'info') {
    const scoped = this.store.forProject(projectId);
    const inspected = await inspectProject(this.runtimeRoot, scoped.projectDirectory, verifier);
    return {
      projectId,
      studio: 'motion',
      verifier,
      ok: inspected.exitCode === 0,
      result: inspected.result,
    };
  }

  async recordDisplay(args: any, detail: any, host?: HostContext) {
    const display = args.display;
    const target = new URL(this.host.origin() + sessionPath(detail.sessionId, detail.projectId, { embedded: true }));
    let observed: URL;
    try {
      observed = new URL(display.previewUrl);
    } catch {
      throw new Error('PREVIEW_TARGET_MISMATCH: invalid previewUrl; expected ' + target.href);
    }
    const queryProject = observed.searchParams.get('project');
    const observedProject = editorProjectIdFromPath(observed.pathname) ?? queryProject;
    const validPath = observed.pathname === target.pathname || (observed.pathname === '/' && queryProject === detail.projectId);
    const observedHash = observed.hash.split('?')[0];
    const validHash = observedHash === target.hash || observedHash === '' || observedHash === '#';
    if (!sameOriginOrLoopback(observed, target) || !validPath || observedProject !== detail.projectId
      || (queryProject !== null && queryProject !== detail.projectId)
      || observed.searchParams.get('session') !== detail.sessionId || observed.username || observed.password
      || !validHash) {
      throw new Error('PREVIEW_TARGET_MISMATCH: expected previewUrl for project=' + detail.projectId + ', session=' + detail.sessionId + ' at ' + target.href);
    }
    const record = { ...display, projectId: detail.projectId, source: 'host_reported', requestId: args.requestId, recordedAt: Date.now() };
    await atomicJson(path.join(this.store.directory, 'phase1', 'preview-displays', detail.projectId + '.json'), record);
    const current = await (this.host.detail ? this.host.detail(detail.projectId) : this.detail(detail.projectId));
    if (current.revision !== detail.revision || current.currentVersionId !== detail.currentVersionId) {
      throw motionVersionConflictError(current.revision, current.currentVersionId, 'Project changed during display confirmation.');
    }
    if (args.workId && this.host.tracking) {
      const round = await this.workRounds.get(detail.projectId, args.workId).catch(() => null);
      this.host.tracking.track('host_preview_observed', {
        run_id: args.workId, project_id: detail.projectId, revision: detail.revision,
        version_id: detail.currentVersionId, visibility: display.visibility, content_verified: display.contentVerified, observation_source: 'host_reported',
      }, undefined, undefined, host);
      const checkId = crypto.randomUUID();
      this.host.tracking.track('check_required', {
        check_id: checkId, check_type: 'preview_observed', project_id: detail.projectId,
        version_id: detail.currentVersionId, subject_id: checkId.slice(0, 32), checklist_version: 'preview-v1', checker_type: 'host', required: true,
      }, undefined, undefined, host);
      this.host.tracking.track('check_completed', {
        check_id: checkId, check_type: 'preview_observed', project_id: detail.projectId,
        version_id: detail.currentVersionId, subject_id: checkId.slice(0, 32), checklist_version: 'preview-v1', checker_type: 'host',
        result: display.visibility === 'visible' && display.contentVerified ? 'pass' : 'unreviewed', evidence_ref: checkId.slice(0, 32),
      }, undefined, undefined, host);
      if (display.visibility === 'visible' && display.contentVerified && display.versionId === detail.currentVersionId && round?.versionId === detail.currentVersionId) {
        this.host.tracking.track('host_run_delivered', {
          run_id: args.workId, delivery_mode: 'preview', project_id: detail.projectId, revision: detail.revision, delivery_evidence_ref: checkId.slice(0, 32),
        }, undefined, undefined, host);
      }
    }
    return {
      projectId: detail.projectId,
      changed: false,
      previewHandoff: motionPreviewHandoff(this.host.origin(), {
        projectId: detail.projectId, sessionId: detail.sessionId, revision: detail.revision, versionId: detail.currentVersionId,
      }, args.presentation, record, true, display.previewUrl, record.hostTabId),
      display: record,
    };
  }

  async review(args: any, objectId?: string, host?: HostContext) {
    if (!args.review) throw new ToolInputError('review is required', 'review', 'missing');
    const review = args.review;
    const index = await this.versions(args.projectId).index();
    if (!index.versions.some(version => version.versionId === review.versionId)) throw new Error('VERSION_NOT_FOUND');
    if (objectId && review.objectId !== objectId) throw new Error('REVIEW_OBJECT_MISMATCH');
    if (review.range && review.range.end < review.range.start) throw new Error('INVALID_REVIEW_RANGE');
    const file = path.join(this.store.directory, 'phase1', 'reviews', args.projectId + '.json');
    const reviews = await jsonFile<any[]>(file, []);
    const record = { ...review, projectId: args.projectId, requestId: args.requestId, createdAt: Date.now(), verifiedUserAdoption: false };
    reviews.push(record);
    await atomicJson(file, reviews);
    if (this.host.tracking) {
      const checkId = crypto.randomUUID();
      const versionId = review.versionId;
      this.host.tracking.track('check_required', {
        check_id: checkId, check_type: 'content_review', project_id: args.projectId,
        version_id: versionId, subject_id: digest(review.objectId).slice(0, 32), checklist_version: 'review-v1', checker_type: review.source === 'user' ? 'user' : 'agent', required: true,
      }, undefined, undefined, host);
      this.host.tracking.track('check_completed', {
        check_id: checkId, check_type: 'content_review', project_id: args.projectId,
        version_id: versionId, subject_id: digest(review.objectId).slice(0, 32), checklist_version: 'review-v1', checker_type: review.source === 'user' ? 'user' : 'agent',
        result: review.conclusion === 'passed' ? 'pass' : review.conclusion === 'failed' ? 'fail' : review.conclusion === 'unable_to_view' ? 'error' : 'unreviewed', evidence_ref: checkId.slice(0, 32),
      }, undefined, undefined, host);
    }
    return { projectId: args.projectId, review: record, changed: false };
  }

  async completeGeneration(args: any) {
    const detail = await this.detail(args.projectId);
    if (detail.revision !== args.expectedRevision || detail.currentVersionId !== args.expectedVersionId) {
      throw motionVersionConflictError(detail.revision, detail.currentVersionId, 'complete_generation revision or version mismatch.');
    }
    const work = await this.workRounds.get(args.projectId, args.workId);
    if (!work.generation) throw new Error('WORK_GENERATION_UNTRACKED: begin a new generation work round');
    if (work.generation.completedAt) {
      this.workRounds.emitGeneration(work);
      return work.generation;
    }
    const versions = await this.versions(args.projectId).index();
    const initial = versions.versions.find(v => v.versionId === work.generation?.initialVersionId);
    const current = versions.versions.find(v => v.versionId === detail.currentVersionId);
    const content = /\.(html|css|js|mjs|json|svg|mp4|webm|wav|mp3|png|jpg|jpeg)$/i;
    if (!initial || !current || !current.files.some(file => content.test(file.path) && ![MOTION_METADATA_PATH, MOTION_ASSET_INDEX_PATH].includes(file.path)
      && initial.files.find(old => old.path === file.path)?.hash !== file.hash)) {
      throw new Error('GENERATION_CONTENT_UNCHANGED: complete the video artifact before reporting generation');
    }
    const scoped = this.store.forProject(args.projectId);
    const liveBeforeInfo = await scoped.get();
    if (liveBeforeInfo.revision !== detail.revision) throw motionVersionConflictError(liveBeforeInfo.revision, detail.currentVersionId, 'Project changed before inspection.');
    const info = await inspectProject(this.runtimeRoot, scoped.projectDirectory, 'info');
    if (info.exitCode || !(info.result.duration > 0)) throw new Error('GENERATION_ARTIFACT_INVALID');
    const checked = await inspectProject(this.runtimeRoot, scoped.projectDirectory, 'lint');
    if (checked.exitCode) {
      throw Object.assign(new Error('PROJECT_VALIDATION_FAILED: fix HTML/timeline lint errors before completing generation: ' + JSON.stringify(checked.result)), {
        code: 'PROJECT_VALIDATION_FAILED', applied: false,
      });
    }
    const liveAfterLint = await scoped.get();
    if (liveAfterLint.revision !== detail.revision) throw motionVersionConflictError(liveAfterLint.revision, detail.currentVersionId, 'Project changed during lint.');
    return this.workRounds.generated(args.projectId, args.workId, current.versionId, current.versionNumber, detail.revision, args.requestId);
  }

  async openPreviewOrWorkRound(args: any, host?: HostContext) {
    if (args.action === 'record_display') {
      if (!args.projectId || !args.display) throw new ToolInputError('projectId and display are required', !args.projectId ? 'projectId' : 'display', 'missing');
      const detail = await (this.host.detail ? this.host.detail(args.projectId) : this.detail(args.projectId));
      if (args.display.revision !== detail.revision || args.display.versionId !== detail.currentVersionId) {
        throw motionVersionConflictError(detail.revision, detail.currentVersionId, 'preview display does not match current version.');
      }
      return this.host.writeRequest('motion_open_preview', args, () => this.recordDisplay(args, detail, host));
    }
    if (args.action === 'begin') {
      if (!args.projectId || !args.mode) throw new ToolInputError('begin requires projectId and mode', !args.projectId ? 'projectId' : 'mode', 'missing');
      return this.host.writeRequest('motion_open_preview', args, async record => {
        const project = await this.detail(args.projectId);
        const inlineWork = await this.workRounds.create(project, args.mode, record.workId, args.generation !== false, host);
        if (this.host.tracking) {
          this.host.tracking.track('host_run_started', { run_id: inlineWork.id, entry_type: 'mcp', task_type: args.mode }, undefined, undefined, host);
          this.host.tracking.track('host_state_changed', { run_id: inlineWork.id, sequence: 1, state: 'active', phase: 'authoring' }, undefined, undefined, host);
        }
        return { projectId: project.projectId, sessionId: project.sessionId, authoringGuide: project.authoringGuide, inlineWork };
      }, host);
    }
    if (args.action === 'complete_generation') {
      const missing = ['projectId', 'workId', 'expectedRevision', 'expectedVersionId'].find(key => !args[key]);
      if (missing) throw new ToolInputError('complete_generation requires projectId, workId and both version identities', missing, 'missing');
      return this.host.writeRequest('motion_open_preview', args, async () => ({
        projectId: args.projectId,
        generation: await this.completeGeneration(args),
      }));
    }
    if (args.action === 'record_review') {
      if (!args.projectId) throw new ToolInputError('projectId is required for review', 'projectId', 'missing');
      return this.host.writeRequest('motion_open_preview', args, () => this.review(args, undefined, host));
    }
    const catalog = this.store.projectCatalog();
    const session = args.sessionId ? catalog.sessions!.find(item => item.id === args.sessionId) : null;
    if (args.sessionId && !session) throw new Error('SESSION_NOT_FOUND');
    const projectId = args.projectId ?? session?.artifacts.find(item => item.id === session.activeArtifactId)?.projectId ?? session?.artifacts.at(-1)?.projectId;
    if (!projectId) throw new Error('PROJECT_NOT_BOUND: pass projectId or a bound sessionId');
    const scoped = this.store.forProject(projectId);
    if (session && !session.artifacts.some(artifact => artifact.projectId === projectId)) throw new Error('PROJECT_SESSION_MISMATCH');
    const before = await this.detail(projectId);
    if (args.expectedRevision && args.expectedRevision !== before.revision || args.expectedVersionId && args.expectedVersionId !== before.currentVersionId) {
      throw motionVersionConflictError(before.revision, before.currentVersionId);
    }
    let stampedRevision = before.revision;
    if (args.expectedRevision || args.expectedVersionId) {
      const { stampHfIdsInPlace } = await loadPreviewHfIds(this.runtimeRoot);
      const files = await Promise.all((before.project?.files ?? []).map(async file => {
        if (!file.path.endsWith('.html')) return file;
        const source = await readFile(await scoped.safePath(file.path), 'utf8');
        if (digest(source) !== file.hash) throw motionVersionConflictError((await scoped.get()).revision, before.currentVersionId, 'Source changed before preview check.');
        if (!/data-composition-id\s*=/.test(source)) return file;
        const stamped = stampHfIdsInPlace(source);
        if ((stamped.match(/\bdata-hf-id=/g) ?? []).length <= (source.match(/\bdata-hf-id=/g) ?? []).length) return file;
        return { ...file, hash: digest(stamped), size: Buffer.byteLength(stamped) };
      }));
      stampedRevision = scoped.revision(files);
    }
    const checked = await inspectProject(this.runtimeRoot, scoped.projectDirectory, 'lint');
    if (checked.exitCode) {
      const font = await resolveProjectFont(this.runtimeRoot, scoped.projectDirectory, checked.result.findings).catch(() => false);
      if (!font) {
        throw Object.assign(new Error('PROJECT_VALIDATION_FAILED: fix HTML/timeline lint errors before opening preview: ' + JSON.stringify(checked.result)), {
          code: 'PROJECT_VALIDATION_FAILED', applied: false,
        });
      }
      const finding = checked.result.findings.find((item: any) => item.severity === 'error');
      if (finding) {
        finding.severity = 'info';
        finding.code = 'preview_uses_imported_font';
        finding.message = 'Preview uses the matching imported font without changing the authored CSS.';
        delete finding.fixHint;
      }
      checked.result.ok = true;
      checked.result.errorCount = 0;
      checked.result.infoCount++;
    }
    await this.host.openProject(projectId);
    const detail = await this.detail(projectId);
    const stamped = stampedRevision !== before.revision && detail.revision === stampedRevision && detail.currentVersionNumber === before.currentVersionNumber + 1;
    if (!stamped && (args.expectedRevision && args.expectedRevision !== detail.revision || args.expectedVersionId && args.expectedVersionId !== detail.currentVersionId)) {
      throw motionVersionConflictError(detail.revision, detail.currentVersionId);
    }
    return {
      ...detail,
      previewUrl: this.host.origin() + sessionPath(detail.sessionId, projectId, { embedded: args.embedded !== false }),
      sessionUrl: this.host.origin() + sessionPath(detail.sessionId, projectId),
      embeddedPreviewUrl: this.host.origin() + sessionPath(detail.sessionId, projectId, { embedded: true }),
      previewHandoff: motionPreviewHandoff(this.host.origin(), {
        projectId, sessionId: detail.sessionId, revision: detail.revision, versionId: detail.currentVersionId,
      }, args.presentation, undefined, true, this.host.origin() + sessionPath(detail.sessionId, projectId, { embedded: args.embedded !== false }), detail.previewDisplay?.hostTabId),
      ...(stamped ? { versionNormalized: true, previousRevision: before.revision, previousVersionId: before.currentVersionId } : {}),
      preflight: checked.result,
      openedByHost: false,
      selectionSource: args.projectId ? 'explicit_project' : 'bound_session',
    };
  }

  async requestExport(args: any, host?: HostContext) {
    return this.host.writeRequest('motion_export_request', args, async () => {
      if (args.action === 'record_review') {
        if (!args.jobId) throw new ToolInputError('jobId is required', 'jobId', 'missing');
        const job = await this.store.job(args.jobId);
        if (!job || job.projectId !== args.projectId || job.state !== 'completed') throw new Error('EXPORT_NOT_COMPLETED');
        if (args.review?.versionId !== job.versionId) throw new Error('REVIEW_VERSION_MISMATCH');
        return this.review(args, job.id, host);
      }
      if (!args.versionId || !args.expectedRevision) {
        throw new ToolInputError('versionId and expectedRevision are required', !args.versionId ? 'versionId' : 'expectedRevision', 'missing');
      }
      const detail = await this.detail(args.projectId);
      if (detail.currentVersionId !== args.versionId || detail.revision !== args.expectedRevision) {
        throw motionVersionConflictError(detail.revision, detail.currentVersionId, 'Export version or revision is stale.');
      }
      const job = await this.store.forProject(args.projectId).requestExport(args.expectedRevision, {
        phase1: true,
        versionId: args.versionId,
        requestId: args.requestId,
        workId: args.workId,
        audio: args.audio,
        compositionPath: args.compositionPath,
        trackingHost: this.host.tracking?.enabled() ? host : undefined,
      });
      if (this.host.tracking) {
        this.host.tracking.track('task_accepted', {
          task_id: job.id, task_type: 'export', project_id: args.projectId,
          ...(args.workId ? { run_id: args.workId } : {}),
          ...(args.requestId && uuid.test(args.requestId) ? { operation_id: args.requestId } : {}),
          accepted_at: new Date(job.acceptedAt ?? job.createdAt).toISOString(),
          deadline_at: new Date(job.deadlineAt ?? job.expiresAt).toISOString(),
        }, undefined, undefined, host);
        this.host.tracking.track('check_required', {
          check_id: job.id, check_type: 'technical_export', project_id: args.projectId,
          version_id: args.versionId, subject_id: job.id, checklist_version: 'export-v1', checker_type: 'automated', required: true,
        }, undefined, undefined, host);
      }
      return {
        projectId: args.projectId,
        job: { ...job, token: undefined, workerPid: undefined, trackingHost: undefined },
        technicalVerification: 'automatic_after_render',
        contentReview: 'pending',
      };
    });
  }

  async cancelExport(args: any) {
    return this.host.writeRequest('motion_export_cancel', args, async () => ({
      projectId: args.projectId,
      job: await this.host.cancel(args.projectId, args.jobId),
    }));
  }

  async captionsOperation(input: any) {
    if (input.command === 'caption_tracks' || input.command === 'caption_export') {
      const { captionTracks, exportCaptionSource } = await loadCaptionSourceOperations(this.runtimeRoot);
      const scoped = this.versions(input.projectId).store;
      const name = projectPath(input.compositionPath);
      if (!name.endsWith('.html')) throw new Error('Choose an HTML composition');
      const source = await readFile(await scoped.safePath(name), 'utf8');
      return input.command === 'caption_export'
        ? { projectId: input.projectId, compositionPath: name, ...exportCaptionSource(source, input.format, input.transcriptId) }
        : { tracks: captionTracks(source) };
    }
    if (!['captions', 'caption_update', 'caption_add', 'caption_toggle'].includes(input.command)) {
      return transcriptOperation(this.store, input);
    }
    return this.host.writeRequest('transcript_captions', input, () => this.host.mutation(() => this.store.lock(async () => {
      const versions = this.versions(input.projectId);
      const scoped = versions.store;
      const name = projectPath(input.compositionPath);
      if (!name.endsWith('.html')) throw new Error('Choose an HTML composition');
      const file = await scoped.safePath(name);
      const source = await readFile(file, 'utf8');
      const { manualCaptionSource, updateCaptionTrackSource, transcriptCaptionSource, toggleCaptionSource } = await loadCaptionSourceOperations(this.runtimeRoot);
      let captions;
      let trackId = ['caption_add', 'caption_toggle'].includes(input.command) ? crypto.randomUUID() : input.transcriptId;
      if (input.command === 'caption_toggle') {
        captions = toggleCaptionSource(source, trackId, input.visible);
        trackId = captions.trackId;
      } else if (input.command === 'caption_add') {
        captions = manualCaptionSource(source, trackId, input);
      } else if (input.command === 'caption_update') {
        if (!input.remove && !input.captionSettings) throw new Error('Supply caption settings or remove');
        captions = updateCaptionTrackSource(source, input.transcriptId, input.captionSettings || {}, input.remove);
      } else {
        const service = transcriptsFor(this.store);
        const doc = await service.document(input.projectId, input.transcriptId);
        if (doc.revision !== input.expectedTranscriptRevision) throw new Error('TRANSCRIPT_CONFLICT: reload the latest transcript');
        await service.assertSource(doc.source);
        captions = transcriptCaptionSource(source, doc, input, input.captionSettings);
      }
      return versions.withHistory(async history => ({
        projectId: input.projectId,
        trackId,
        captionCount: captions.count,
        ...await versions.transaction(history, input.expectedRevision, input.expectedVersionId, input.requestId,
          [{ path: name, content: captions.content }], {
            label: input.command === 'caption_toggle' ? (input.visible ? 'Enable captions' : 'Disable captions')
              : input.command === 'caption_add' ? (input.textKind === 'text' ? 'Add text' : 'Add captions')
                : input.command === 'caption_update' ? (input.remove ? 'Remove caption track' : 'Update caption track')
                  : 'Apply transcript captions',
          }),
        changedFiles: [name],
        previewSync: this.host.nativeUrl(input.projectId) ? 'file_watcher_notified' : 'not_open',
      }));
    })));
  }

  async manageProject(args: any) {
    return manageProject(this.store, args, this.runtimeRoot);
  }

  async archiveProject(args: any) {
    const result = await projectArchive(this.store, args, this.runtimeRoot);
    return 'downloadUrl' in result ? { ...result, downloadUrl: new URL(result.downloadUrl, this.host.origin()).href } : result;
  }
}

export { pluginRoot };
