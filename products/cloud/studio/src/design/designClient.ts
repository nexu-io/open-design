import {
  designRoutes, isDesignScenario, normalizeDesignScenario,
  type DesignComment, type DesignCommentAnchor, type DesignEditorApp, type DesignExportFormat,
  type DesignProject, type DesignProjectDetail, type DesignScenarioId, type DesignSkillSummary,
  type DesignSystemSummary, type DesignTemplateSummary, type DesignVersion,
} from '../../../shared/design-project';
import { diagnosticFetch } from '../motion/diagnosticRequests';
import { isClientCacheEnabled } from '../utils/clientCacheMode';

export class DesignApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export function makeRequestId(prefix = 'design') {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? `${prefix}-${crypto.randomUUID()}`
    : `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function readCommentPreviewSlideIndex(response: Response): number | undefined {
  const header = response.headers.get('X-OpenMotion-Slide-Index');
  const index = header === null ? NaN : Number(header);
  return Number.isSafeInteger(index) && index >= 0 ? index : undefined;
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  });
  if (!res.ok) {
    let code = 'REQUEST_FAILED';
    let message = `Request failed (${res.status})`;
    try {
      const payload = await res.json();
      if (payload?.error?.code) code = String(payload.error.code);
      else if (typeof payload?.code === 'string') code = payload.code;
      if (payload?.error?.message) message = String(payload.error.message);
      else if (typeof payload?.error === 'string') message = payload.error;
      else if (typeof payload?.message === 'string') message = payload.message;
    } catch { /* non-JSON error body */ }
    throw new DesignApiError(code, message, res.status);
  }
  return res.json() as Promise<T>;
}

export type DesignScenarioCatalogEntry = {
  id: DesignScenarioId; label: string; icon: string; hint: string; mode: string; entry: string;
  examples: readonly string[]; guide: string;
};

export type DesignTemplatesResponse = { items: DesignTemplateSummary[]; nextCursor: string | null };
export type DesignSkillsResponse = { skills: DesignSkillSummary[] };

const DESIGN_CATALOG_CACHE_TTL_MS = 60_000;
const designTemplatesCache = new Map<string, { value: DesignTemplatesResponse; expiresAt: number }>();
const inflightDesignTemplates = new Map<string, Promise<DesignTemplatesResponse>>();
const designSkillsCache = new Map<string, { value: DesignSkillsResponse; expiresAt: number }>();
const inflightDesignSkills = new Map<string, Promise<DesignSkillsResponse>>();

function designTemplatesKey(params: { scenario?: string; q?: string; limit?: number; cursor?: string } = {}): string {
  return JSON.stringify([params.scenario ?? null, params.q?.trim() || null, params.limit ?? null, params.cursor ?? null]);
}

function designSkillsKey(params: { scenario?: string; q?: string } = {}): string {
  return JSON.stringify([params.scenario ?? null, params.q?.trim() || null]);
}

export function peekCachedDesignTemplates(params: { scenario?: string; q?: string; limit?: number; cursor?: string } = {}): DesignTemplatesResponse | undefined {
  if (!isClientCacheEnabled()) return undefined;
  return designTemplatesCache.get(designTemplatesKey(params))?.value;
}

export function peekCachedDesignSkills(params: { scenario?: string; q?: string } = {}): DesignSkillSummary[] | undefined {
  if (!isClientCacheEnabled()) return undefined;
  return designSkillsCache.get(designSkillsKey(params))?.value.skills;
}

export function clearDesignCatalogCache(): void {
  designTemplatesCache.clear();
  inflightDesignTemplates.clear();
  designSkillsCache.clear();
  inflightDesignSkills.clear();
}

export function prefetchDesignScene(scenario?: string): void {
  if (!isClientCacheEnabled()) return;
  const tplParams = { scenario: scenario ?? 'prototype', limit: 24 };
  const tplCached = designTemplatesCache.get(designTemplatesKey(tplParams));
  if (!tplCached || tplCached.expiresAt <= Date.now()) {
    void designClient.listTemplates(tplParams).catch(() => {});
  }
  const skillCached = designSkillsCache.get(designSkillsKey());
  if (!skillCached || skillCached.expiresAt <= Date.now()) {
    void designClient.listSkills().catch(() => {});
  }
}

function hasDesignIdentity(item: { id: string; title: string }): boolean {
  return typeof item?.id === 'string' && typeof item.title === 'string';
}

const textOrEmpty = (value: unknown) => typeof value === 'string' ? value : '';

function withDesignScenario<T extends DesignProject | DesignTemplateSummary>(item: T): T[] {
  if (!hasDesignIdentity(item)) return [];
  const scenario = normalizeDesignScenario(item.scenario);
  return isDesignScenario(scenario) ? [{ ...item, scenario }] : [];
}

function validDesignProject(item: DesignProject): boolean {
  return typeof item.entry === 'string'
    && ['blank', 'template', 'import', 'duplicate'].includes(item.source)
    && Number.isFinite(item.createdAt) && Number.isFinite(item.updatedAt)
    && (item.trashedAt === null || Number.isFinite(item.trashedAt))
    && typeof item.revision === 'string' && (item.previewBase === undefined || typeof item.previewBase === 'string')
    && [item.designSystemId, item.templateId, item.versionId, item.versionLabel]
      .every(value => value === null || typeof value === 'string');
}

export const designClient = {
  // Catalog
  listScenarios: () => requestJson<{ scenarios: DesignScenarioCatalogEntry[] }>(designRoutes.catalogScenarios),
  listTemplates: (params: { scenario?: string; q?: string; limit?: number; cursor?: string } = {}) => {
    const key = designTemplatesKey(params);
    if (isClientCacheEnabled()) {
      const cached = designTemplatesCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return Promise.resolve(cached.value);
      }
    }
    const pending = inflightDesignTemplates.get(key);
    if (pending) return pending;

    const search = new URLSearchParams();
    if (params.scenario) search.set('scenario', params.scenario);
    if (params.q) search.set('q', params.q);
    if (params.limit) search.set('limit', String(params.limit));
    if (params.cursor) search.set('cursor', params.cursor);
    const qs = search.toString();
    const run = requestJson<DesignTemplatesResponse>(`${designRoutes.catalogTemplates}${qs ? `?${qs}` : ''}`).then(res => {
      if (!Array.isArray(res?.items)) return { items: [], nextCursor: null };
      const items = res.items.flatMap(withDesignScenario).map(item => ({
        ...item,
        description: textOrEmpty(item.description),
        category: textOrEmpty(item.category),
        entry: textOrEmpty(item.entry),
        examplePrompt: typeof item.examplePrompt === 'string' ? item.examplePrompt : null,
        license: textOrEmpty(item.license),
        source: textOrEmpty(item.source),
        previewUrl: typeof item.previewUrl === 'string' && item.previewUrl ? item.previewUrl : 'about:blank',
        tags: Array.isArray(item.tags) ? item.tags.filter(tag => typeof tag === 'string') : [],
      }));
      const value = { items, nextCursor: typeof res.nextCursor === 'string' ? res.nextCursor : null };
      if (items.length === res.items.length && isClientCacheEnabled()) {
        designTemplatesCache.set(key, { value, expiresAt: Date.now() + DESIGN_CATALOG_CACHE_TTL_MS });
      }
      return value;
    });
    inflightDesignTemplates.set(key, run);
    return run.finally(() => {
      if (inflightDesignTemplates.get(key) === run) inflightDesignTemplates.delete(key);
    });
  },
  listSystems: (params: { q?: string; category?: string } = {}) => {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.category) search.set('category', params.category);
    const qs = search.toString();
    return requestJson<{ systems: DesignSystemSummary[] }>(`${designRoutes.catalogSystems}${qs ? `?${qs}` : ''}`);
  },
  getSystem: (id: string, signal?: AbortSignal) =>
    requestJson<{ system: DesignSystemSummary & { designMd: string; tokensCss: string | null } }>(
      designRoutes.catalogSystem(id),
      { signal },
    ),
  listSkills: (params: { scenario?: string; q?: string } = {}) => {
    const key = designSkillsKey(params);
    if (isClientCacheEnabled()) {
      const cached = designSkillsCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return Promise.resolve(cached.value);
      }
    }
    const pending = inflightDesignSkills.get(key);
    if (pending) return pending;

    const search = new URLSearchParams();
    if (params.scenario) search.set('scenario', params.scenario);
    if (params.q) search.set('q', params.q);
    const qs = search.toString();
    const run = requestJson<DesignSkillsResponse>(`${designRoutes.catalogSkills}${qs ? `?${qs}` : ''}`).then(res => {
      if (!Array.isArray(res?.skills)) return { skills: [] };
      const skills = res.skills.filter(hasDesignIdentity).map(item => ({
        ...item,
        description: textOrEmpty(item.description),
        category: textOrEmpty(item.category),
        scenario: isDesignScenario(item.scenario) ? item.scenario : null,
        examplePrompt: typeof item.examplePrompt === 'string' ? item.examplePrompt : null,
      }));
      const value = { ...res, skills };
      if (skills.length === res.skills.length && isClientCacheEnabled()) {
        designSkillsCache.set(key, { value, expiresAt: Date.now() + DESIGN_CATALOG_CACHE_TTL_MS });
      }
      return value;
    });
    inflightDesignSkills.set(key, run);
    return run.finally(() => {
      if (inflightDesignSkills.get(key) === run) inflightDesignSkills.delete(key);
    });
  },

  // Projects
  listProjects: (params: { scenario?: string; trashed?: boolean } = {}) => {
    const search = new URLSearchParams();
    if (params.scenario) search.set('scenario', params.scenario);
    if (params.trashed) search.set('trashed', '1');
    const qs = search.toString();
    return requestJson<{ projects: DesignProject[] }>(`${designRoutes.projects}${qs ? `?${qs}` : ''}`).then(res => ({
      projects: Array.isArray(res?.projects) ? res.projects.flatMap(withDesignScenario).filter(validDesignProject) : [],
    }));
  },
  createProject: (input: { scenario?: DesignScenarioId; title?: string; templateId?: string | null; designSystemId?: string | null; requestId?: string }) =>
    requestJson<{ project: DesignProjectDetail }>(designRoutes.projects, {
      method: 'POST',
      body: JSON.stringify({ ...input, requestId: input.requestId ?? makeRequestId('create') }),
    }),
  getProject: (id: string) => requestJson<{ project: DesignProjectDetail }>(designRoutes.project(id)),
  getState: (id: string) => requestJson<{ revision: string; versionId: string | null; openComments: number; updatedAt: number }>(designRoutes.events(id)),
  renameProject: (id: string, title: string, expectedTitle?: string) =>
    requestJson<{ project: DesignProjectDetail }>(designRoutes.project(id), {
      method: 'PATCH',
      body: JSON.stringify({ title, expectedTitle, requestId: makeRequestId('rename') }),
    }),
  updateProjectVisibility: (id: string, visibility: 'private' | 'team') =>
    requestJson<{ project: DesignProjectDetail }>(designRoutes.visibility(id), {
      method: 'PATCH',
      body: JSON.stringify({ visibility }),
    }),
  duplicateProject: (id: string, title?: string) =>
    requestJson<{ project: DesignProjectDetail }>(designRoutes.projectAction(id, 'duplicate'), {
      method: 'POST',
      body: JSON.stringify({ title, requestId: makeRequestId('dup') }),
    }),
  trashProject: (id: string) =>
    requestJson<{ project: DesignProjectDetail }>(designRoutes.projectAction(id, 'trash'), {
      method: 'POST',
      body: JSON.stringify({ requestId: makeRequestId('trash') }),
    }),
  restoreProject: (id: string) =>
    requestJson<{ project: DesignProjectDetail }>(designRoutes.projectAction(id, 'restore'), {
      method: 'POST',
      body: JSON.stringify({ requestId: makeRequestId('restore') }),
    }),
  deleteProject: (id: string) =>
    requestJson<{ deletedId: string }>(`${designRoutes.project(id)}?requestId=${encodeURIComponent(makeRequestId('del'))}`, { method: 'DELETE' }),

  async readSignedPreview(url: string, signal: AbortSignal) {
    const response = await diagnosticFetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) {
      throw new DesignApiError('PREVIEW_UNAVAILABLE', 'Preview unavailable', response.status);
    }
    return response.text();
  },

  // Files & Versions
  readFile: (id: string, path: string, offset = 0) =>
    requestJson<{ path: string; content: string; revision: string; size: number; nextOffset: number | null }>(
      `${designRoutes.file(id, path)}${offset ? `?offset=${offset}` : ''}`,
    ),
  writeFiles: (id: string, input: { expectedRevision: string; files: { path: string; content: string }[]; deletes?: string[]; summary?: string; source?: 'manual' | 'agent'; requestId?: string }) =>
    requestJson<{ project: DesignProjectDetail; version: DesignVersion }>(designRoutes.write(id), {
      method: 'POST',
      body: JSON.stringify({ ...input, source: input.source ?? 'manual', requestId: input.requestId ?? makeRequestId('write') }),
    }),
  importAsset: (id: string, input: { expectedRevision: string; assetId: string; versionId: string; path?: string; requestId?: string }) =>
    requestJson<{ project: DesignProjectDetail; version: DesignVersion; path: string }>(designRoutes.importAsset(id), {
      method: 'POST',
      body: JSON.stringify({ ...input, requestId: input.requestId ?? makeRequestId('import-asset') }),
    }),
  listVersions: (id: string, cursor?: string) =>
    requestJson<{ versions: DesignVersion[]; currentVersionId: string | null; nextCursor: string | null }>(
      `${designRoutes.versions(id)}${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''}`,
    ),
  restoreVersion: (id: string, versionId: string, expectedRevision: string) =>
    requestJson<{ project: DesignProjectDetail; version: DesignVersion; changed: boolean }>(designRoutes.restore(id, versionId), {
      method: 'POST',
      body: JSON.stringify({ expectedRevision, requestId: makeRequestId('restore-ver') }),
    }),

  // Comments
  listComments: (id: string) => requestJson<{ comments: DesignComment[]; sourceRevision: string }>(designRoutes.comments(id)),
  getCommentPreviewSlideIndex: async (projectId: string, commentId: string) => {
    const response = await fetch(designRoutes.commentPreview(projectId, commentId), { method: 'HEAD', cache: 'no-store' });
    return response.ok ? readCommentPreviewSlideIndex(response) : undefined;
  },
  createComment: (id: string, input: { text: string; anchor: DesignCommentAnchor; expectedRevision: string; requestId?: string }) =>
    requestJson<{ comment: DesignComment; comments: DesignComment[] }>(designRoutes.comments(id), {
      method: 'POST',
      body: JSON.stringify({ ...input, requestId: input.requestId ?? makeRequestId('comment') }),
    }),
  updateComment: (id: string, commentId: string, input: { status?: 'open' | 'resolved'; text?: string; expectedCommentRevision: number }) =>
    requestJson<{ comment: DesignComment }>(designRoutes.comment(id, commentId), {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteComment: (id: string, commentId: string) =>
    requestJson<{ deletedId: string }>(designRoutes.comment(id, commentId), { method: 'DELETE' }),

  // Export, Import, Editors
  downloadExport: async (id: string, input: { format: DesignExportFormat; versionId?: string | null; filePath?: string | null }) => {
    const res = await fetch(designRoutes.exportProject(id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      let code = 'EXPORT_FAILED', message = `Export failed (${res.status})`;
      try { const p = await res.json(); code = p?.error?.code ?? code; message = p?.error?.message ?? message; } catch {}
      throw new DesignApiError(code, message, res.status);
    }
    const disposition = res.headers.get('content-disposition') ?? '';
    const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(disposition);
    const plainMatch = /filename="([^"]+)"/i.exec(disposition);
    let filename = plainMatch?.[1] ?? `design.${input.format === 'open-design' ? 'zip' : input.format}`;
    if (utf8Match?.[1]) {
      try {
        filename = decodeURIComponent(utf8Match[1]);
      } catch {
        // Keep plain fallback filename when header encoding is malformed.
      }
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return filename;
  },
  importZipFile: async (file: File) => {
    const form = new FormData();
    form.append('file', file, file.name);
    return requestJson<{ projects: DesignProjectDetail[] }>(designRoutes.importProjects, { method: 'POST', body: form });
  },
  detectEditors: () => requestJson<{ editors: DesignEditorApp[] }>(designRoutes.editors),
  openIn: (id: string, editorId: string) =>
    requestJson<{ ok: true }>(designRoutes.projectAction(id, 'open-in'), {
      method: 'POST',
      body: JSON.stringify({ editorId }),
    }),
};

let pendingDesignRecreateTemplate: DesignTemplateSummary | null = null;

export function setPendingDesignRecreateTemplate(template: DesignTemplateSummary | null): void {
  pendingDesignRecreateTemplate = template;
}

export function consumePendingDesignRecreateTemplate(): DesignTemplateSummary | null {
  const next = pendingDesignRecreateTemplate;
  pendingDesignRecreateTemplate = null;
  return next;
}
