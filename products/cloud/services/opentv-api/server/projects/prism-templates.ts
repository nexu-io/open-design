import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { managedTemplateCache, pruneCache } from '../storage-maintenance.ts';
import { API_ENV, endpoints, isProductionHost } from '../../../../packages/opentv-shared/api-environment.ts';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  allowedTemplateMediaOrigins,
  DEFAULT_PRISM_INTERACTIVE_RESOURCE_ID,
  DEFAULT_PRISM_OPENTV_RESOURCE_ID,
  isTrustedHttpsUrl,
  mapPrismPublicationToTemplates,
  MAX_TEMPLATE_BUNDLE_BYTES,
  MAX_TEMPLATE_CREATION_PROMPT_CHARS,
  OPENTV_PRISM_PAGE_ID,
  parsePrismTemplatePublication,
  prismChannelBaseUrl,
  r2TemplateBundleUrl,
  sanitizeBeats,
  sanitizeExternalHttpUrl,
  sanitizeShortText,
  sanitizeStringList,
  SHA256_PATTERN,
  TEMPLATE_SLUG_PATTERN,
  type PrismEnvironment,
  type PrismTemplateManifestDoc,
  type PrismTemplatePublicationDoc,
  type TemplateDownloadIndex,
} from '../../../../packages/opentv-shared/prism-templates.ts';
import type { WorkflowTemplate } from '../../../../packages/opentv-shared/types.ts';

const CATALOG_REFRESH_TTL_MS = 5 * 60_000;
const CATALOG_TIMEOUT_MS = 10_000;
const BUNDLE_TIMEOUT_MS = 120_000;
const MAX_CATALOG_BYTES = 16 * 1024 * 1024;

export interface PrismTemplateCatalogStatus {
  mode: 'prod' | 'dev' | 'off';
  resourceId: string;
  publicationId: string | null;
  version: string | null;
  prismCount: number;
  repositoryCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  usingSnapshot: boolean;
}

export interface PrismTemplateCatalogOptions {
  repoRoot?: string;
  cacheDir?: string;
  env?: 'prod' | 'dev' | 'off';
  resourceId?: string;
  fetcher?: typeof fetch;
  extraAllowedOrigins?: string[];
  /** Override manifest/main base URL for deterministic local tests. */
  channelBaseUrlOverride?: string;
  /** Accepted Prism pageId values for this resource (defaults to ['templates.opentv']). */
  allowedPageIds?: readonly string[];
  /** Optional dedicated Interactive Film-Game Prism catalog or options (isolated from templates.opentv). */
  interactive?: PrismTemplateCatalog | PrismTemplateCatalogOptions;
  /** Optional environment map override for deterministic testing. */
  envVars?: Record<string, string | undefined>;
}

function defaultRepoRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
}

function defaultCacheDir(): string {
  return (
    process.env.OPENTV_TEMPLATE_CACHE_DIR?.trim() ||
    path.join(os.homedir(), '.opentv', 'cache')
  );
}

function resolvePrismMode(
  override: 'prod' | 'dev' | 'off' | undefined,
  envVars: Record<string, string | undefined>,
  hasCustomFetcher = false,
): 'prod' | 'dev' | 'off' {
  const raw = (override ?? envVars.OPENTV_PRISM_ENV ?? '').trim().toLowerCase();
  if (raw === 'off' || raw === '0' || raw === 'false' || raw === 'disabled') return 'off';
  if (!override && !raw && !hasCustomFetcher && (envVars.OPENTV_TEST_MODE === '1' || Boolean(envVars.NODE_TEST_CONTEXT))) {
    return 'off';
  }
  if (API_ENV === 'test' || raw === 'dev') return 'dev';
  return 'prod';
}

export function injectPrismBootstrapIntoHtml(
  html: string,
  envVars: Record<string, string | undefined> = process.env,
  forceOff = false,
): string {
  return forceOff || resolvePrismMode(undefined, envVars) === 'off'
    ? html.replace('<html ', '<html data-prism-off ')
    : html;
}

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

export async function downloadTemplateBytes(
  url: string, maxBytes: number, signal?: AbortSignal, fetcher = globalThis.fetch,
) {
  const timeout = AbortSignal.timeout(BUNDLE_TIMEOUT_MS);
  const response = await fetcher(url, {
    redirect: 'error', credentials: 'omit', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  return readBoundedResponse(response, maxBytes);
}

export async function readBoundedResponse(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} from ${response.url || 'remote endpoint'}`);
  }
  const declaredLen = response.headers.get('content-length');
  if (declaredLen !== null && Number(declaredLen) > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Remote payload (${declaredLen} bytes) exceeds limit (${maxBytes} bytes)`);
  }
  if (!response.body) {
    const arr = await response.arrayBuffer();
    if (arr.byteLength > maxBytes) {
      throw new Error(`Remote payload (${arr.byteLength} bytes) exceeds limit (${maxBytes} bytes)`);
    }
    return Buffer.from(arr);
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`Remote payload exceeded limit (${maxBytes} bytes)`);
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength));
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

export async function loadRepositoryTemplates(
  repoRoot: string = defaultRepoRoot(),
): Promise<WorkflowTemplate[]> {
  const workflowsDir = path.join(repoRoot, 'templates', 'workflows');
  if (!existsSync(workflowsDir)) return [];

  let downloadIndex: TemplateDownloadIndex = { schemaVersion: 1, templates: {} };
  const indexPath = path.join(repoRoot, 'templates', 'workflow-downloads.json');
  if (existsSync(indexPath)) {
    try {
      const parsed = JSON.parse(await readFile(indexPath, 'utf8')) as Partial<TemplateDownloadIndex>;
      if (parsed.schemaVersion === 1 && parsed.templates && typeof parsed.templates === 'object') {
        downloadIndex = { schemaVersion: 1, templates: parsed.templates };
      }
    } catch {
      // ignore malformed download index
    }
  }

  const entries = (await readdir(workflowsDir, { withFileTypes: true }))
    .filter((e) => e.isDirectory() && TEMPLATE_SLUG_PATTERN.test(e.name))
    .sort((a, b) => a.name.localeCompare(b.name));

  const trustedOrigins = allowedTemplateMediaOrigins();
  const sanitizeRepoMediaUrl = (rawUrl: unknown): string | undefined => {
    if (typeof rawUrl !== 'string') return undefined;
    const trimmed = rawUrl.trim();
    if (!trimmed) return undefined;
    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
    return isTrustedHttpsUrl(trimmed, trustedOrigins) ? trimmed : undefined;
  };

  const out: WorkflowTemplate[] = [];
  for (const entry of entries) {
    const jsonPath = path.join(workflowsDir, entry.name, 'template.json');
    if (!existsSync(jsonPath)) continue;
    try {
      const raw = JSON.parse(await readFile(jsonPath, 'utf8')) as Partial<WorkflowTemplate>;
      if (!raw || raw.id !== entry.name || !raw.name) continue;
      const lock = downloadIndex.templates[entry.name];
      const bundleSha256 =
        lock && SHA256_PATTERN.test(lock.sha256)
          ? lock.sha256
          : raw.bundleSha256 && SHA256_PATTERN.test(raw.bundleSha256)
            ? raw.bundleSha256
            : undefined;
      const bundleBytes = lock?.bytes ?? raw.bundleBytes;
      const bundleUrl =
        lock?.url ??
        raw.bundleUrl ??
        (bundleSha256 ? r2TemplateBundleUrl(bundleSha256) : undefined);

      out.push({
        id: raw.id,
        name: raw.name,
        description: raw.description ?? '',
        category: raw.category ?? 'short-drama',
        kind: raw.kind,
        aspectRatio: raw.aspectRatio ?? '9:16',
        tags: Array.isArray(raw.tags) ? raw.tags : [],
        builtin: true,
        source: 'repository',
        author: raw.author ?? BRAND.displayName,
        badge: raw.badge,
        estCost: raw.estCost,
        nodeCount: raw.nodeCount ?? (Array.isArray(raw.nodes) ? raw.nodes.length : 0),
        canvasCount: raw.canvasCount ?? 1,
        coverImageUrl: sanitizeRepoMediaUrl(lock?.coverUrl ?? raw.coverImageUrl),
        previewVideoUrl: sanitizeRepoMediaUrl(lock?.previewVideoUrl ?? raw.previewVideoUrl),
        posterGradient: raw.posterGradient,
        posterAccent: raw.posterAccent,
        posterTag: raw.posterTag,
        creationPrompt: sanitizeShortText(raw.creationPrompt, MAX_TEMPLATE_CREATION_PROMPT_CHARS),
        durationLabel: sanitizeShortText(raw.durationLabel, 48),
        episodesLabel: sanitizeShortText(raw.episodesLabel, 64),
        sourceUrl: sanitizeExternalHttpUrl(raw.sourceUrl),
        models: sanitizeStringList(raw.models, 16, 80),
        beats: sanitizeBeats(raw.beats),
        workflowMode: raw.workflowMode === 'canvas' || raw.workflowMode === 'agent-remix' ? raw.workflowMode : undefined,
        featured: raw.featured === true ? true : undefined,
        bundleUrl,
        bundleSha256,
        bundleBytes,
        i18n: raw.i18n,
        nodes: Array.isArray(raw.nodes) ? raw.nodes : [],
        edges: Array.isArray(raw.edges) ? raw.edges : [],
        createdAt: raw.createdAt ?? '2026-01-01T00:00:00.000Z',
        updatedAt: raw.updatedAt,
      });
    } catch {
      // skip invalid template file cleanly
    }
  }
  return filterTemplateLinks(out);
}

// Published manifests and repository locks can reference production-only R2
// objects. Keep the local workflow, but never fetch those assets from Test.
function filterTemplateLinks(templates: WorkflowTemplate[]) {
  if (API_ENV === 'test') {
    for (const template of templates) {
      for (const key of ['coverImageUrl', 'previewVideoUrl', 'bundleUrl', 'sourceUrl'] as const) {
        const url = template[key];
        if (url && URL.canParse(url) && isProductionHost(new URL(url).hostname)) delete template[key];
      }
    }
  }
  return templates;
}

export class PrismTemplateCatalog {
  readonly mode: 'prod' | 'dev' | 'off';
  readonly resourceId: string;
  readonly repoRoot: string;
  readonly rawCacheDir: string;
  readonly cacheDir: string;
  readonly hasChannelBaseUrlOverride: boolean;
  readonly customFetcher?: typeof fetch;
  readonly customEnvVars?: Record<string, string | undefined>;
  readonly interactiveResourceId: string;
  readonly interactiveOverride?: PrismTemplateCatalog | PrismTemplateCatalogOptions;
  private readonly fetcher: typeof fetch;
  private readonly extraAllowedOrigins: string[];
  private readonly channelBaseUrl?: string;
  private readonly allowedPageIds: readonly string[];

  private publication: PrismTemplatePublicationDoc | null = null;
  private lastCheckedAt = 0;
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private usingSnapshot = false;
  private failures = 0;
  private inflight: Promise<string | null> | null = null;
  private inflightForce = false;
  private repoTemplatesCache: WorkflowTemplate[] | null = null;

  constructor(options: PrismTemplateCatalogOptions = {}) {
    const runtimeEnv = options.envVars ?? process.env;
    this.customEnvVars = options.envVars;
    this.customFetcher = options.fetcher;
    this.hasChannelBaseUrlOverride = Boolean(options.channelBaseUrlOverride);
    this.mode = resolvePrismMode(options.env, runtimeEnv, Boolean(options.fetcher));
    this.resourceId = (
      options.resourceId ??
      runtimeEnv.OPENTV_PRISM_RESOURCE_ID ??
      DEFAULT_PRISM_OPENTV_RESOURCE_ID
    ).trim();
    this.interactiveOverride = options.interactive;
    this.interactiveResourceId = (
      (options.interactive && !(options.interactive instanceof PrismTemplateCatalog) ? options.interactive.resourceId : undefined) ??
      runtimeEnv.OPENTV_PRISM_INTERACTIVE_RESOURCE_ID ??
      DEFAULT_PRISM_INTERACTIVE_RESOURCE_ID
    ).trim();
    this.repoRoot = path.resolve(options.repoRoot ?? defaultRepoRoot());
    this.rawCacheDir = path.resolve(options.cacheDir ?? defaultCacheDir());
    this.cacheDir = path.resolve(this.rawCacheDir, API_ENV === 'test' ? 'test' : '.');
    this.fetcher = options.fetcher ?? globalThis.fetch;
    this.extraAllowedOrigins = [...(options.extraAllowedOrigins ?? [])];
    this.allowedPageIds = options.allowedPageIds?.length ? [...options.allowedPageIds] : [OPENTV_PRISM_PAGE_ID];
    if (options.channelBaseUrlOverride) {
      this.channelBaseUrl = options.channelBaseUrlOverride.replace(/\/+$/, '') + '/';
      this.extraAllowedOrigins.push(this.channelBaseUrl);
    } else if (this.mode === 'dev') {
      const raw = API_ENV === 'test' ? endpoints.prism : runtimeEnv.OPENTV_PRISM_DEV_ORIGIN?.trim();
      const url = raw && URL.canParse(raw) ? new URL(raw) : undefined;
      if (url?.protocol === 'https:' && url.href === `${url.origin}/`) {
        this.channelBaseUrl = prismChannelBaseUrl(url.origin, this.resourceId);
        this.extraAllowedOrigins.push(url.origin);
      }
    } else if (this.mode === 'prod') {
      this.channelBaseUrl = prismChannelBaseUrl(endpoints.prism, this.resourceId);
    }
  }

  private snapshotPath(): string {
    return path.join(this.cacheDir, 'prism-templates', this.mode, `${this.resourceId}.publication.json`);
  }

  private bundleCachePath(sha256: string): string {
    return path.join(this.cacheDir, 'template-bundles', `${sha256}.zip`);
  }

  private async loadSnapshot(): Promise<PrismTemplatePublicationDoc | null> {
    if (this.mode === 'off') return null;
    const snapFile = this.snapshotPath();
    if (!existsSync(snapFile)) return null;
    try {
      const raw = JSON.parse(await readFile(snapFile, 'utf8'));
      return parsePrismTemplatePublication(raw, this.mode, this.resourceId, this.allowedPageIds);
    } catch {
      return null;
    }
  }

  private async saveSnapshot(pub: PrismTemplatePublicationDoc): Promise<void> {
    const snapFile = this.snapshotPath();
    await mkdir(path.dirname(snapFile), { recursive: true });
    const tmp = `${snapFile}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, JSON.stringify(pub, null, 2), 'utf8');
    await rename(tmp, snapFile);
  }

  private nextCheckDelayMs(): number {
    if (this.failures === 0) return CATALOG_REFRESH_TTL_MS;
    return Math.min(CATALOG_REFRESH_TTL_MS, 15_000 * 2 ** Math.min(this.failures - 1, 4));
  }

  async sync(force = false): Promise<void> {
    await this.syncWithResult(force);
  }

  async syncWithResult(force = false): Promise<string | null> {
    if (this.mode === 'off') return null;
    while (this.inflight) {
      if (!force || this.inflightForce) {
        return this.inflight;
      }
      await this.inflight;
    }
    const now = Date.now();
    if (!force && this.lastCheckedAt > 0 && now - this.lastCheckedAt < this.nextCheckDelayMs()) {
      return this.lastError;
    }

    const run = (async (): Promise<string | null> => {
      const env: PrismEnvironment = this.mode === 'dev' ? 'dev' : 'prod';
      this.lastCheckedAt = Date.now();
      if (!this.publication) {
        const snap = await this.loadSnapshot();
        if (snap) {
          this.publication = snap;
          this.usingSnapshot = true;
        }
      }
      try {
        // Check lightweight manifest first to skip re-downloading main.json when publicationId is unchanged
        if (!this.channelBaseUrl) {
          throw new Error('OPENTV_PRISM_DEV_ORIGIN must be an HTTPS origin in dev mode');
        }
        const manifestUrl = `${this.channelBaseUrl}manifest.json`;
        let mainTargetUrl = `${this.channelBaseUrl}main.json`;
        let manifestPubId: string | undefined;
        try {
          const manifestRes = await this.fetcher(manifestUrl, {
            redirect: 'error',
            signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
          });
          if (manifestRes.ok) {
            const manifestBuf = await readBoundedResponse(manifestRes, 128 * 1024);
            const manifest = JSON.parse(manifestBuf.toString('utf8')) as Partial<PrismTemplateManifestDoc>;
            if (
              manifest.resourceId === this.resourceId &&
              manifest.environment === env &&
              manifest.channel === 'default' &&
              typeof manifest.publicationId === 'string' &&
              manifest.publicationId
            ) {
              manifestPubId = manifest.publicationId;
              if (this.publication && this.publication.publicationId === manifestPubId && !force) {
                this.failures = 0;
                this.lastError = null;
                this.usingSnapshot = false;
                this.lastSyncedAt = new Date().toISOString();
                return null;
              }
              if (typeof manifest.mainUrl === 'string' && manifest.mainUrl.trim()) {
                const base = new URL(manifestUrl);
                const resolved = new URL(manifest.mainUrl, base);
                if (resolved.origin === base.origin) {
                  mainTargetUrl = resolved.href;
                }
              }
            }
          } else {
            await manifestRes.body?.cancel().catch(() => undefined);
          }
        } catch {
          // Fall back to direct main.json fetch
        }

        const mainRes = await this.fetcher(mainTargetUrl, {
          redirect: 'error',
          signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
        });
        const mainBuf = await readBoundedResponse(mainRes, MAX_CATALOG_BYTES);
        const parsed = parsePrismTemplatePublication(
          JSON.parse(mainBuf.toString('utf8')),
          env,
          this.resourceId,
          this.allowedPageIds,
        );
        if (manifestPubId && parsed.publicationId !== manifestPubId) {
          throw new Error(`Prism publicationId mismatch (${parsed.publicationId} !== ${manifestPubId})`);
        }
        this.publication = parsed;
        this.failures = 0;
        this.lastError = null;
        this.usingSnapshot = false;
        this.lastSyncedAt = new Date().toISOString();
        await this.saveSnapshot(parsed).catch(() => undefined);
        return null;
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        this.failures += 1;
        this.lastError = message;
        if (this.publication) {
          this.usingSnapshot = true;
        }
        return message;
      }
    })().finally(() => {
      this.inflight = null;
      this.inflightForce = false;
    });

    this.inflight = run;
    this.inflightForce = force;
    return run;
  }

  async getRepositoryTemplates(force = false): Promise<WorkflowTemplate[]> {
    if (!force && this.repoTemplatesCache) return this.repoTemplatesCache;
    this.repoTemplatesCache = await loadRepositoryTemplates(this.repoRoot);
    return this.repoTemplatesCache;
  }

  async listPrismTemplatesWithStatus(
    preferredLocale = 'zh-CN',
    forceRefresh = false,
  ): Promise<{ templates: WorkflowTemplate[]; syncError: string | null }> {
    if (this.mode === 'off') return { templates: [], syncError: null };
    const syncError = await this.syncWithResult(forceRefresh);
    if (!this.publication) return { templates: [], syncError };
    return {
      templates: filterTemplateLinks(
        mapPrismPublicationToTemplates(this.publication, preferredLocale, this.extraAllowedOrigins),
      ),
      syncError,
    };
  }

  async listPrismTemplates(preferredLocale = 'zh-CN', forceRefresh = false): Promise<WorkflowTemplate[]> {
    const { templates } = await this.listPrismTemplatesWithStatus(preferredLocale, forceRefresh);
    return templates;
  }

  async getStatus(): Promise<PrismTemplateCatalogStatus> {
    const repoTemplates = await this.getRepositoryTemplates();
    const prismTemplates = this.publication
      ? mapPrismPublicationToTemplates(this.publication, 'zh-CN', this.extraAllowedOrigins)
      : [];
    return {
      mode: this.mode,
      resourceId: this.resourceId,
      publicationId: this.publication?.publicationId ?? null,
      version: this.publication?.version ?? null,
      prismCount: prismTemplates.length,
      repositoryCount: repoTemplates.length,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      usingSnapshot: this.usingSnapshot,
    };
  }

  async downloadVerifiedBundle(template: Pick<WorkflowTemplate, 'id' | 'bundleUrl' | 'bundleSha256' | 'bundleBytes'>, signal?: AbortSignal): Promise<Buffer> {
    const { id, bundleUrl, bundleSha256, bundleBytes } = template;
    if (!bundleSha256 || !SHA256_PATTERN.test(bundleSha256)) {
      throw new Error(`Template "${id}" is missing a valid bundleSha256 lock`);
    }
    const maxBytes =
      typeof bundleBytes === 'number' && bundleBytes > 0 && bundleBytes <= MAX_TEMPLATE_BUNDLE_BYTES
        ? bundleBytes
        : MAX_TEMPLATE_BUNDLE_BYTES;

    const cachedFile = this.bundleCachePath(bundleSha256);
    if (existsSync(cachedFile)) {
      const existing = await readFile(cachedFile).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return null; // A concurrent cache cleanup won the race.
      });
      if (existing && sha256Hex(existing) === bundleSha256 && (!bundleBytes || existing.length === bundleBytes)) {
        return existing;
      }
      if (existing) await rm(cachedFile, { force: true }).catch(() => undefined);
    }

    const trusted = API_ENV === 'test'
      ? new Set<string>([endpoints.prism])
      : allowedTemplateMediaOrigins(this.extraAllowedOrigins);
    const targetUrl = bundleUrl || (endpoints.releases && r2TemplateBundleUrl(bundleSha256));
    if (!isTrustedHttpsUrl(targetUrl, trusted)) {
      throw new Error(`Refused untrusted template bundle URL for "${id}": ${targetUrl}`);
    }

    const bytes = await downloadTemplateBytes(targetUrl, maxBytes, signal, this.fetcher);
    if (bundleBytes && bytes.length !== bundleBytes) {
      throw new Error(
        `Template "${id}" bundle size mismatch (got ${bytes.length}, expected ${bundleBytes})`,
      );
    }
    const actualHash = sha256Hex(bytes);
    if (actualHash !== bundleSha256) {
      throw new Error(
        `Template "${id}" bundle SHA-256 verification failed (got ${actualHash}, expected ${bundleSha256})`,
      );
    }

    await mkdir(path.dirname(cachedFile), { recursive: true, mode: 0o700 });
    const tmp = `${cachedFile}.tmp-${process.pid}-${Date.now()}`;
    await writeFile(tmp, bytes);
    await rename(tmp, cachedFile).catch(async () => {
      await rm(tmp, { force: true }).catch(() => undefined);
    });
    // Custom caches can be shared with other tools. Only expire our own.
    if (managedTemplateCache(os.homedir(), API_ENV) === this.cacheDir) {
      await pruneCache(cachedFile, 'templates').catch(() => undefined);
    }
    return bytes;
  }
}
