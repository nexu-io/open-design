import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  InternalDesignCreateResponse,
  InternalDesignGetResponse,
  InternalDesignProjectDto,
  InternalDesignReadFileResponse,
  InternalDesignSnapshotResponse,
  InternalDesignCommitResponse,
} from '../../packages/opendesign-contracts/src/index.ts';
import { requestDigest, uuidForRequest } from '../../gateway/request-uuid.ts';
import { cloudDataKey } from '../../shared/cloud-data-dir.ts';
import { designCatalog } from '../../shared/design-catalog.ts';
import { normalizeDesignScenario, type DesignScenarioId } from '../../shared/design-project.ts';
import { injectTokensStylesheetLink, tokensCssHrefForEntry } from '../../shared/design-system-audit.ts';
import type { ExternalGameToolName } from '../../shared/external-game-mcp.ts';
import { appendLocalAgentUtm } from '../../tracking/v2/contract.ts';
import type { AuthContext } from '../contracts/auth.ts';
import type { DesignOwner, DesignReceipt } from '../contracts/design-store.ts';
import { CloudError } from '../contracts/errors.ts';
import type { DesignWebPublishService } from './design-web-publish.ts';
import { assetTooLarge, prepareDesignAsset, type DesignAssetLibrary } from './external-design-asset.ts';
import type { ExternalGameToolMeta } from './external-game-projects.ts';

type Args = Record<string, unknown>;

export interface ExternalDesignClientPort {
  listExternalProjects(owner: DesignOwner): Promise<InternalDesignProjectDto[]>;
  getExternalProjectDetail(owner: DesignOwner, projectId: string, commitRequestKeys?: string[]): Promise<InternalDesignGetResponse>;
  createExternalProject(
    owner: DesignOwner,
    input: {
      project: InternalDesignProjectDto;
      files: Array<{ path: string; contentBase64: string }>;
      requestId?: string;
      summary?: string;
    },
  ): Promise<InternalDesignCreateResponse>;
  snapshotExternalProjectFiles(owner: DesignOwner, projectId: string): Promise<InternalDesignSnapshotResponse>;
  readExternalProjectFile(
    owner: DesignOwner,
    projectId: string,
    filePath: string,
    revision?: string,
  ): Promise<InternalDesignReadFileResponse>;
  commitExternalProjectFiles(
    owner: DesignOwner,
    input: {
      projectId: string;
      basis: string;
      requestKey: string;
      inputHash?: string;
      importPath?: string;
      puts: Array<{ path: string; contentBase64: string }>;
      deletes?: string[];
      entry?: string;
      title?: string;
      summary?: string;
    },
  ): Promise<InternalDesignCommitResponse>;
  readExternalReceipt(owner: DesignOwner, key: string): Promise<DesignReceipt | null>;
  writeExternalReceipt(owner: DesignOwner, key: string, receipt: DesignReceipt): Promise<void>;
}

export interface ExternalDesignProjectHandler {
  call(
    auth: AuthContext,
    name: ExternalGameToolName,
    args: Args,
    options?: {
      expectedPublication?: string;
      expectedRevision?: string;
      meta?: ExternalGameToolMeta;
    },
  ): Promise<Args>;
  verifyPublishVersion(auth: AuthContext, projectId: string, versionId: string): Promise<void>;
}

export interface ExternalDesignToolOptions {
  client: ExternalDesignClientPort;
  assets?: DesignAssetLibrary;
  publication?: Pick<DesignWebPublishService, 'status' | 'change'>;
  appOrigin: string;
}

const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const TEXT_EXTENSION = /\.(?:html?|css|js|mjs|cjs|ts|tsx|jsx|json|map|txt|md|markdown|svg|xml|csv|ya?ml|glsl|vert|frag)$/i;
const FORBIDDEN_TOP_DIR = /^(?:\.git|node_modules|__MACOSX)(?:\/|$)/i;

function escapeHtml(value: string): string {
  return value.replace(/[<>&"]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[ch]!));
}

function designStarterHtml(scenario: DesignScenarioId, title: string, hasTokensCss: boolean): string {
  const safeTitle = escapeHtml(title);
  const tokensLink = hasTokensCss ? '\n  <link rel="stylesheet" href="./tokens.css" />' : '';
  if (scenario === 'deck') {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>${tokensLink}
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; background: #0f1115; color: #f5f7fa; font-family: system-ui, -apple-system, sans-serif; }
    .slide { width: 100vw; height: 100vh; display: flex; flex-direction: column; justify-content: center; padding: 8vw; }
    h1 { font-size: clamp(2.25rem, 5vw, 4rem); letter-spacing: -0.02em; }
    p { margin-top: 1rem; font-size: 1.125rem; color: rgba(245, 247, 250, 0.72); }
  </style>
</head>
<body>
  <section class="slide active" data-slide-index="0">
    <h1>${safeTitle}</h1>
    <p>Edit this slide deck with your Agent or in Design Studio.</p>
  </section>
</body>
</html>
`;
  }
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>${tokensLink}
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { min-height: 100vh; display: grid; place-items: center; padding: 2rem; background: #fafaf8; color: #16181d; font-family: system-ui, -apple-system, sans-serif; }
    main { max-width: 720px; width: 100%; }
    h1 { font-size: clamp(2rem, 4vw, 3.25rem); letter-spacing: -0.02em; }
    p { margin-top: 0.75rem; color: #525866; line-height: 1.6; }
  </style>
</head>
<body>
  <main>
    <h1>${safeTitle}</h1>
    <p>Edit this design project with your Agent or in Design Studio.</p>
  </main>
</body>
</html>
`;
}

function visibleDesignPath(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0 || value.length > 240) return false;
  if (value.startsWith('/') || value.includes('\\') || FORBIDDEN_TOP_DIR.test(value)) return false;
  return value.split('/').every(part =>
    /^[\p{L}\p{N}_-][\p{L}\p{N}_. -]*$/u.test(part)
    && !/[. ]$/.test(part)
    && part.toLowerCase() !== 'node_modules'
    && part !== '.'
    && part !== '..',
  );
}

function requireTextPath(value: unknown): string {
  if (!visibleDesignPath(value) || !TEXT_EXTENSION.test(value)) {
    throw new CloudError('INVALID_PATH', 'Use a relative Design UTF-8 text source path.');
  }
  return value;
}

function tooLarge(): CloudError {
  return new CloudError('INVALID_ARGUMENT', 'Design text files and write batches are limited to 8 MiB.', {
    status: 413,
    applied: false,
  });
}

function requireVersion(value: unknown): string {
  if (typeof value !== 'string' || !/^\S{1,200}$/.test(value.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'A design project versionId is required.');
  }
  return value.trim();
}

function requireRequestId(value: unknown): string {
  if (typeof value !== 'string' || !/^[\w-]{1,100}$/.test(value)) {
    throw new CloudError('INVALID_ARGUMENT', 'A stable requestId is required.');
  }
  return value;
}

function requireProjectId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 128 || /[\\/]/.test(value)) {
    throw new CloudError('INVALID_ARGUMENT', 'A valid Design projectId is required.');
  }
  return value.trim();
}

function validateFileBatch(files: unknown): Array<{ path: string; body: string }> {
  if (!Array.isArray(files) || files.length < 1 || files.length > 100) {
    throw new CloudError('INVALID_ARGUMENT', 'Write between 1 and 100 files.');
  }
  let totalBytes = 0;
  const seen: string[] = [];
  return files.map(entry => {
    const file = entry as { path?: unknown; content?: unknown } | null;
    const filePath = requireTextPath(file?.path);
    const lower = filePath.toLowerCase();
    if (seen.some(other => other === lower || other.startsWith(`${lower}/`) || lower.startsWith(`${other}/`))) {
      throw new CloudError('INVALID_PATH', 'Conflicting paths in the same write.');
    }
    seen.push(lower);
    const body = file?.content;
    if (typeof body !== 'string' || /[\x00\uD800-\uDFFF]/u.test(body)) {
      throw new CloudError('INVALID_ARGUMENT', 'Each file must contain UTF-8 text.');
    }
    totalBytes += Buffer.byteLength(body, 'utf8');
    if (totalBytes > MAX_TEXT_BYTES) throw tooLarge();
    return { path: filePath, body };
  });
}

function designStudioUrl(origin: string, projectId: string, clientName?: string | null): string {
  const url = new URL(`/design/projects/${encodeURIComponent(projectId)}`, origin);
  return appendLocalAgentUtm(url.href, {
    clientName,
    medium: 'mcp',
    content: 'design_studio',
  });
}

function sha256Json(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function resolveProjectRevision(
  detail: InternalDesignGetResponse,
  requestedVersionId?: string,
): { revision: string; versionFiles?: Array<{ path: string; bytes: number }> } {
  const project = detail.project;
  if (!project || project.trashedAt) {
    throw new CloudError('PROJECT_NOT_FOUND', 'Design project not found.');
  }
  const headRevision = project.headRevision !== undefined && project.headRevision !== null
    ? String(project.headRevision)
    : undefined;
  const versions = detail.versions ?? [];

  if (!requestedVersionId) {
    const latest = versions[versions.length - 1];
    const resolved = headRevision ?? (latest?.revision ? String(latest.revision) : '1');
    return { revision: resolved };
  }

  const matched = versions.find(v =>
    (v.revision !== undefined && String(v.revision) === requestedVersionId)
    || v.id === requestedVersionId,
  );
  if (matched) {
    return {
      revision: matched.revision ? String(matched.revision) : requestedVersionId,
      versionFiles: (matched.files ?? []).map(f => ({ path: f.path, bytes: f.size })),
    };
  }
  if (headRevision && (requestedVersionId === headRevision || requestedVersionId === project.currentVersionId)) {
    return { revision: headRevision };
  }
  throw new CloudError('NOT_FOUND', 'Design project version not found.');
}

function unconfirmedWrite(cause?: unknown): CloudError {
  return new CloudError('SERVICE_UNAVAILABLE', 'Could not confirm the Design write. Read the live project files first or retry later with the same request_id and identical arguments.', {
    status: 503, applied: 'unknown', retryable: cause instanceof CloudError ? cause.retryable : undefined, cause,
  });
}

function conflictingWrite(): CloudError {
  return new CloudError('REQUEST_ID_CONFLICT', 'Use a fresh requestId for a different Design write.', { applied: false });
}

function textSummary(count: number): string {
  return `External MCP write (${count} file${count === 1 ? '' : 's'})`;
}

type WriteManifest = Array<{ path: string; sha256: string; size: number }>;

function validRevision(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d*$/.test(value);
}

function validManifest(files: WriteManifest): boolean {
  return Array.isArray(files) && files.every(file => typeof file?.path === 'string' && file.path &&
    typeof file.sha256 === 'string' && /^[a-f0-9]{64}$/.test(file.sha256) &&
    Number.isSafeInteger(file.size) && file.size >= 0) && new Set(files.map(file => file.path)).size === files.length;
}

// Legacy text commits prove only a base revision and the resulting files. Studio can edit the summary.
function verifyLegacyWrite(
  versions: InternalDesignGetResponse['versions'],
  saved: { revision: string; files: WriteManifest },
  expected: string,
  files: Array<{ path: string; body: string }>,
): void {
  const basis = versions.find(v => v.id === expected || v.revision === expected);
  if (!basis || !validRevision(basis.revision) || !validManifest(basis.files)) throw unconfirmedWrite();
  if (BigInt(basis.revision) + 1n !== BigInt(saved.revision)) throw conflictingWrite();
  const manifest = new Map(basis.files.map(file => [file.path, file.sha256]));
  for (const file of files) manifest.set(file.path, createHash('sha256').update(file.body).digest('hex'));
  if (manifest.size !== saved.files.length || saved.files.some(file => manifest.get(file.path) !== file.sha256)) {
    throw conflictingWrite();
  }
}

function mapDesignError(error: unknown, name: ExternalGameToolName, action: unknown): never {
  if (error instanceof CloudError) {
    if (name === 'opendesign_file_write' && error.status >= 500 && error.applied === undefined) {
      throw unconfirmedWrite(error);
    }
    throw error;
  }
  const issue = error as { code?: string; status?: number; message?: string; retryAfterMs?: number } | null;
  if (issue?.status === 409 || issue?.code === 'VERSION_CONFLICT' || issue?.code === 'REVISION_CONFLICT' || issue?.code === 'conflict') {
    if (name === 'opendesign_project_write') {
      throw new CloudError('REQUEST_ID_CONFLICT', 'This requestId already identifies a different design project.', { applied: false });
    }
    throw new CloudError(
      'VERSION_CONFLICT',
      'The base version or requestId conflicts with a saved write. Read the current version before submitting a new change.',
      { applied: false },
    );
  }
  if (issue?.status === 423 || issue?.code === 'locked' || issue?.code === 'PROJECT_BUSY') {
    throw new CloudError('SERVICE_UNAVAILABLE', 'The design project is being edited. Retry the same request when it is available.', {
      status: 423,
      applied: false,
      details: { retryAfterMs: issue.retryAfterMs },
    });
  }
  if (issue?.status === 404 || issue?.code === 'NOT_FOUND' || issue?.code === 'PROJECT_NOT_FOUND') {
    throw new CloudError('PROJECT_NOT_FOUND', issue?.message || 'Design project or file not found.', { status: 404, applied: false });
  }
  if (issue?.status === 403 || issue?.code === 'FORBIDDEN') {
    throw new CloudError('FORBIDDEN', issue?.message || 'Design project access denied.', { status: 403, applied: false });
  }
  if (issue?.status === 413) throw action === 'import_asset' ? assetTooLarge() : tooLarge();
  if (issue?.status === 400 || issue?.code === 'INVALID_ARGUMENT' || issue?.code === 'INVALID_PATH') {
    throw new CloudError('INVALID_ARGUMENT', issue?.message || 'Invalid Design project request.', { status: 400, applied: false });
  }
  throw new CloudError('SERVICE_UNAVAILABLE', 'Design storage is unavailable. Retry with the original request.', {
    status: 503,
    applied: 'unknown',
    cause: error,
  });
}

async function buildInitialDesignFiles(input: {
  title: string;
  scenario?: DesignScenarioId;
  templateId?: string;
  designSystemId?: string;
}): Promise<{
  scenario: DesignScenarioId;
  entry: string;
  files: Array<{ path: string; contentBase64: string }>;
  templateId: string | null;
  designSystemId: string | null;
}> {
  const cat = designCatalog();
  const template = input.templateId ? cat.template(input.templateId) : undefined;
  if (input.templateId && !template) {
    const asSystem = cat.system(input.templateId);
    const hint = asSystem ? ` ("${input.templateId}" is a Design System — pass designSystemId instead of templateId)` : '';
    throw new CloudError('NOT_FOUND', `Design template "${input.templateId}" not found${hint}`, { status: 404, applied: false });
  }
  const system = input.designSystemId ? cat.system(input.designSystemId) : undefined;
  if (input.designSystemId && !system) {
    const asTemplate = cat.template(input.designSystemId);
    const hint = asTemplate ? ` ("${input.designSystemId}" is a Design Template — pass templateId instead of designSystemId)` : '';
    throw new CloudError('NOT_FOUND', `Design system "${input.designSystemId}" not found${hint}`, { status: 404, applied: false });
  }

  const scenario: DesignScenarioId = template ? template.scenario : (input.scenario ?? 'prototype');
  const entry = template?.entry || 'index.html';
  const fileMap = new Map<string, Buffer>();

  if (template) {
    for (const rel of template.files) {
      const normalized = rel.replace(/^\/+/, '');
      fileMap.set(normalized, await readFile(path.join(template.dir, rel)));
    }
  } else {
    fileMap.set(entry, Buffer.from(designStarterHtml(scenario, input.title, Boolean(system?.tokensCss)), 'utf8'));
  }

  if (system) {
    fileMap.set('DESIGN.md', Buffer.from(system.designMd, 'utf8'));
    if (system.tokensCss) {
      fileMap.set('tokens.css', Buffer.from(system.tokensCss, 'utf8'));
      const entryBuf = fileMap.get(entry);
      if (entryBuf && /\.html?$/i.test(entry)) {
        const href = tokensCssHrefForEntry(entry);
        const updated = injectTokensStylesheetLink(entryBuf.toString('utf8'), href);
        fileMap.set(entry, Buffer.from(updated, 'utf8'));
      }
    }
  }

  return {
    scenario,
    entry,
    templateId: template?.id ?? null,
    designSystemId: system?.id ?? null,
    files: [...fileMap.entries()].map(([filePath, bytes]) => ({
      path: filePath,
      contentBase64: bytes.toString('base64'),
    })),
  };
}

export function createExternalDesignTool(options: ExternalDesignToolOptions): ExternalDesignProjectHandler {
  const { client, publication, appOrigin } = options;

  async function verifyPublishVersion(auth: AuthContext, projectId: string, versionId: string): Promise<void> {
    const id = requireProjectId(projectId);
    const requested = requireVersion(versionId);
    const detail = await client.getExternalProjectDetail(auth, id);
    const project = detail.project;
    if (!project || project.trashedAt) {
      throw new CloudError('PROJECT_NOT_FOUND', 'Design project not found.', { status: 404, applied: false });
    }
    if (project.writable === false) {
      throw new CloudError('FORBIDDEN', 'Only the project owner can publish this Design project.', { status: 403, applied: false });
    }
    const currentHead = project.headRevision !== undefined && project.headRevision !== null
      ? String(project.headRevision)
      : undefined;
    const currentVersionId = project.currentVersionId ?? undefined;
    if (requested !== currentHead && requested !== currentVersionId) {
      throw new CloudError(
        'VERSION_CONFLICT',
        'The selected Design version is no longer current. Read the project again and confirm the latest versionId before publishing.',
        { status: 409, applied: false },
      );
    }
  }

  async function call(
    auth: AuthContext,
    name: ExternalGameToolName,
    args: Args,
    callOptions?: {
      expectedPublication?: string;
      expectedRevision?: string;
      meta?: ExternalGameToolMeta;
    },
  ): Promise<Args> {
    const clientName = callOptions?.meta?.clientName;
    try {
      if (name === 'opendesign_project_read' && args.action === 'list') {
        const all = await client.listExternalProjects(auth);
        const visible = all.filter(project => !project.trashedAt);
        return {
          studio: 'design',
          projects: visible.map(project => ({
            projectId: project.id,
            title: project.title,
            scenario: project.scenario || 'prototype',
            entry: project.entry || 'index.html',
            versionId: project.headRevision !== undefined && project.headRevision !== null
              ? String(project.headRevision)
              : '1',
            updatedAt: new Date(project.updatedAt).toISOString(),
            studioUrl: designStudioUrl(appOrigin, project.id, clientName),
          })),
        };
      }

      if (name === 'opendesign_project_write' && args.action === 'create') {
        const title = typeof args.title === 'string' ? args.title.trim() : '';
        if (!title || title.length > 200) {
          throw new CloudError('INVALID_ARGUMENT', 'Supply a design project title of 1-200 characters.', { status: 400, applied: false });
        }
        const rawRequestId = requireRequestId(args.requestId);
        let scenario: DesignScenarioId | undefined;
        if (args.scenario !== undefined) {
          const normalized = normalizeDesignScenario(args.scenario);
          if (!normalized) {
            throw new CloudError('INVALID_ARGUMENT', `Unknown Design scenario "${String(args.scenario)}".`, { status: 400, applied: false });
          }
          scenario = normalized;
        }
        const templateId = typeof args.templateId === 'string' && args.templateId.trim() ? args.templateId.trim() : undefined;
        const designSystemId = typeof args.designSystemId === 'string' && args.designSystemId.trim() ? args.designSystemId.trim() : undefined;

        const ownerScope = cloudDataKey(auth);
        const receiptKey = `od-mcp-create:${requestDigest([ownerScope, rawRequestId])}`;
        const inputHash = sha256Json({
          title,
          scenario: scenario ?? null,
          templateId: templateId ?? null,
          designSystemId: designSystemId ?? null,
        });

        const existingReceipt = await client.readExternalReceipt(auth, receiptKey);
        if (existingReceipt) {
          if (existingReceipt.inputHash !== inputHash) {
            throw new CloudError('REQUEST_ID_CONFLICT', 'This requestId already identifies a different design project.', {
              status: 409,
              applied: false,
            });
          }
          const prior = (existingReceipt.result ?? {}) as Record<string, unknown>;
          const priorId = typeof prior.projectId === 'string' ? prior.projectId : '';
          if (priorId) {
            return {
              ...prior,
              studio: 'design',
              studioUrl: designStudioUrl(appOrigin, priorId, clientName),
              replayed: true,
            };
          }
        }

        const prepared = await buildInitialDesignFiles({ title, scenario, templateId, designSystemId });
        const projectId = uuidForRequest('od-mcp-design-create', `${ownerScope}:${rawRequestId}`);
        const now = Date.now();
        const created = await client.createExternalProject(auth, {
          project: {
            id: projectId,
            title,
            scenario: prepared.scenario,
            entry: prepared.entry,
            createdAt: now,
            updatedAt: now,
            templateId: prepared.templateId,
            designSystemId: prepared.designSystemId,
            trashedAt: null,
          },
          files: prepared.files,
          requestId: rawRequestId,
          summary: 'Created via external MCP',
        });

        const result: Args = {
          studio: 'design',
          projectId: created.project.id,
          versionId: String(created.revision),
          title: created.project.title,
          scenario: created.project.scenario || prepared.scenario,
          entry: created.project.entry || prepared.entry,
          studioUrl: designStudioUrl(appOrigin, created.project.id, clientName),
        };
        await client.writeExternalReceipt(auth, receiptKey, {
          inputHash,
          result: {
            projectId: result.projectId,
            versionId: result.versionId,
            title: result.title,
            scenario: result.scenario,
            entry: result.entry,
          },
        }).catch(() => {
          // Receipt write failure should not discard an already committed project creation.
        });
        return result;
      }

      const projectId = requireProjectId(args.projectId);

      if (name === 'opendesign_project_read' && args.action === 'get') {
        const detail = await client.getExternalProjectDetail(auth, projectId);
        const project = detail.project;
        if (!project || project.trashedAt) {
          throw new CloudError('PROJECT_NOT_FOUND', 'Design project not found.', { status: 404, applied: false });
        }
        const snap = await client.snapshotExternalProjectFiles(auth, projectId);
        return {
          studio: 'design',
          projectId: project.id,
          title: project.title,
          scenario: project.scenario || 'prototype',
          entry: project.entry || 'index.html',
          versionId: String(snap.revision),
          ...(project.currentVersionId ? { currentVersionId: project.currentVersionId } : {}),
          fileCount: snap.files.length,
          updatedAt: new Date(project.updatedAt).toISOString(),
          studioUrl: designStudioUrl(appOrigin, project.id, clientName),
        };
      }

      if (name === 'opendesign_file_read' && args.action === 'list') {
        const detail = await client.getExternalProjectDetail(auth, projectId);
        const requestedVersion = args.versionId !== undefined ? requireVersion(args.versionId) : undefined;
        const resolved = resolveProjectRevision(detail, requestedVersion);
        if (requestedVersion && resolved.versionFiles) {
          return {
            studio: 'design',
            projectId,
            versionId: resolved.revision,
            files: resolved.versionFiles.filter(f => visibleDesignPath(f.path)),
          };
        }
        const snap = await client.snapshotExternalProjectFiles(auth, projectId);
        return {
          studio: 'design',
          projectId,
          versionId: String(snap.revision),
          files: snap.files
            .filter(f => visibleDesignPath(f.path))
            .map(f => ({ path: f.path, bytes: f.size })),
        };
      }

      if (name === 'opendesign_file_read' && args.action === 'read') {
        const filePath = requireTextPath(args.path);
        const detail = await client.getExternalProjectDetail(auth, projectId);
        const requestedVersion = args.versionId !== undefined ? requireVersion(args.versionId) : undefined;
        const resolved = resolveProjectRevision(detail, requestedVersion);
        const file = await client.readExternalProjectFile(auth, projectId, filePath, resolved.revision);
        if (!file.found || !file.contentBase64) {
          throw new CloudError('NOT_FOUND', 'Design file not found at this version.', { status: 404, applied: false });
        }
        const bytes = Buffer.from(file.contentBase64, 'base64');
        if (bytes.byteLength > MAX_TEXT_BYTES) throw tooLarge();
        if (bytes.includes(0)) {
          throw new CloudError('INVALID_ARGUMENT', 'The selected Design file contains binary data.', { status: 400, applied: false });
        }
        let content: string;
        try {
          content = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
        } catch {
          throw new CloudError('INVALID_ARGUMENT', 'The selected Design file is not UTF-8.', { status: 400, applied: false });
        }
        return {
          studio: 'design',
          projectId,
          path: filePath,
          versionId: resolved.revision,
          content,
        };
      }

      if (name === 'opendesign_file_write' && (args.action === undefined || args.action === 'write' || args.action === 'import_asset')) {
        const importing = args.action === 'import_asset';
        const files = importing ? [] : validateFileBatch(args.files);
        if (importing && args.path !== undefined && !visibleDesignPath(args.path)) {
          throw new CloudError('INVALID_PATH', 'Use a relative Design asset path.');
        }
        const rawExpected = requireVersion(args.expectedVersionId);
        const rawRequestId = requireRequestId(args.requestId);
        // Share the legacy project key across actions so concurrent imports and text writes serialize.
        const requestKey = 'od-mcp:' + requestDigest([projectId, rawRequestId]);
        const detail = await client.getExternalProjectDetail(auth, projectId, [requestKey]);
        const project = detail?.project;
        if (project === null || project?.trashedAt) {
          throw new CloudError('PROJECT_NOT_FOUND', 'Design project not found.', { status: 404, applied: false });
        }
        if (project?.id !== projectId || typeof project.writable !== 'boolean') throw unconfirmedWrite();
        if (!project.writable) {
          throw new CloudError('FORBIDDEN', 'This Design project is read-only.', { status: 403, applied: false });
        }
        const receipt = detail.commitReceipts?.[requestKey];
        if (receipt === undefined ||
            !Array.isArray(detail.versions) || !validRevision(project.headRevision) ||
            !detail.versions.every(v => typeof v?.id === 'string' && v.id && validRevision(v.revision) && Array.isArray(v.files))) {
          throw unconfirmedWrite();
        }
        const inputHash = sha256Json([projectId, rawExpected, importing
          ? ['import_asset', args.assetId, args.versionId, args.path ?? null]
          : ['write', files]]);
        const confirm = (saved: Omit<InternalDesignCommitResponse, 'files'> & { files: WriteManifest }) => {
          const { versionId, revision, inputHash: actual, importPath, files: manifest } = saved;
          if (typeof versionId !== 'string' || !versionId.trim() || !validRevision(revision) || !validManifest(manifest) ||
              (actual !== null && (typeof actual !== 'string' || !/^[a-f0-9]{64}$/.test(actual))) ||
              (importPath !== null && (typeof importPath !== 'string' || !visibleDesignPath(importPath)))) {
            throw unconfirmedWrite();
          }
          if (actual === null) {
            if (importPath !== null) throw unconfirmedWrite();
            if (importing) {
              // A mixed API rollout can save an import without a digest.
              if (!args.path || manifest.some(file => file.path === args.path)) throw unconfirmedWrite();
              throw conflictingWrite();
            }
            verifyLegacyWrite(detail.versions, { revision, files: manifest }, rawExpected, files);
          } else if (actual !== inputHash) {
            throw conflictingWrite();
          }
          if (importing !== Boolean(importPath) || (importPath && args.path !== undefined && args.path !== importPath)) {
            throw unconfirmedWrite();
          }
          const paths = importPath ? [importPath] : files.map(file => file.path);
          const present = new Set(manifest.map(file => file.path));
          if (paths.some(path => !present.has(path))) throw unconfirmedWrite();
          return {
            studio: 'design', projectId, versionId: revision, files: paths,
            ...(importPath ? { path: importPath } : {}),
            studioUrl: designStudioUrl(appOrigin, projectId, clientName),
          };
        };
        if (receipt !== null) {
          const saved = detail.versions.find(v => v.id === receipt.versionId);
          if (!saved?.revision) throw unconfirmedWrite();
          return confirm({ ...receipt, revision: saved.revision, files: saved.files });
        }

        // A numeric revision can be live in Shelf before Pilot registers it in SQL.
        const basis = validRevision(rawExpected) ? rawExpected : importing
          ? resolveProjectRevision(detail, rawExpected).revision
          : String(detail.versions.find(v => v.id === rawExpected)?.revision || rawExpected);
        const asset = importing ? await prepareDesignAsset(options.assets, auth, args).catch(async error => {
          if (error instanceof CloudError && ['INVALID_ARGUMENT', 'INVALID_PATH', 'ASSET_TOO_LARGE'].includes(error.code)) {
            throw error;
          }
          // An earlier attempt may have committed in Shelf and lost the SQL transaction.
          // Shelf may also finish after the API transaction timed out. Scope the error to this attempt.
          const live = await client.snapshotExternalProjectFiles(auth, projectId).catch(() => null);
          if (!validRevision(live?.revision) || BigInt(live.revision) > BigInt(basis)) throw unconfirmedWrite(error);
          if (error instanceof CloudError && (error.code === 'ASSET_NOT_FOUND' || error.code === 'ASSET_VERSION_UNAVAILABLE')) {
            const guidance = 'This attempt wrote nothing. If you tried the same request_id (requestId) before, read the live project files first.';
            throw new CloudError(error.code, `${error.message} ${guidance}`, { status: error.status, applied: false, cause: error });
          }
          throw error;
        }) : undefined;
        const puts = asset ? [asset] : files.map(file => ({
          path: file.path,
          contentBase64: Buffer.from(file.body, 'utf8').toString('base64'),
        }));
        return confirm(await client.commitExternalProjectFiles(auth, {
          projectId, basis, requestKey, inputHash, puts,
          ...(asset ? { importPath: asset.path, summary: `Imported ${asset.path}` } : {
            entry: project.entry, title: project.title, summary: textSummary(puts.length),
          }),
        }).catch(error => {
          if (error?.status !== 409 || !validRevision(basis)) throw error;
          // versions/add can register an orphaned Shelf write without its request ID.
          // A different immediate successor proves this input did not win.
          const next = detail.versions.find(v => v.revision === String(BigInt(basis) + 1n));
          if (next && validManifest(next.files) && puts.some(put => {
            const digest = createHash('sha256').update(put.contentBase64, 'base64').digest('hex');
            return !next.files.some(file => file.path === put.path && file.sha256 === digest);
          })) throw error;
          throw new CloudError('VERSION_CONFLICT', 'The revision changed. Read the live project files before retrying.', {
            status: 409, applied: 'unknown', cause: error,
          });
        }));
      }

      if (name === 'opendesign_present') {
        if (!publication) {
          throw new CloudError('SERVICE_UNAVAILABLE', 'Design public sharing is unavailable.', { status: 503, applied: false });
        }
        const { action, target, versionId } = args;
        if (target !== 'share' || (action !== 'status' && action !== 'publish' && action !== 'stop' && action !== 'resume')) {
          throw new CloudError('INVALID_ARGUMENT', 'Select target="share" and a share action.', { status: 400, applied: false });
        }
        if (action !== 'publish' && versionId !== undefined) {
          throw new CloudError('INVALID_ARGUMENT', 'Only publish accepts a versionId.', { status: 400, applied: false });
        }
        if (action === 'publish') {
          await verifyPublishVersion(auth, projectId, requireVersion(versionId));
        }
        const record = action === 'status'
          ? (await publication.status(auth, projectId)).active
          : (await publication.change(
              auth,
              projectId,
              action,
              action === 'publish' ? callOptions?.expectedRevision : undefined,
              callOptions?.expectedPublication,
            )).publication;
        return {
          studio: 'design',
          projectId,
          status: record?.status ?? 'unshared',
          versionId: record?.versionId ?? null,
          url: record?.url ?? null,
        };
      }

      throw new CloudError('INVALID_ARGUMENT', 'Unknown Design project operation.', { status: 400, applied: false });
    } catch (error) {
      return mapDesignError(error, name, args.action);
    }
  }

  return { call, verifyPublishVersion };
}
