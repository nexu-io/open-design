// Admin-configured skill catalogs.
//
// A catalog is a static JSON document reachable over HTTPS. The instance owner
// lists catalog URLs in the `skillCatalogs` app setting, or in the
// `OD_SKILL_CATALOGS` environment variable for headless installs. When the env
// var is set it wins, and the daemon refuses to change `skillCatalogs` through
// the app-config API.
//
// The catalog routes only accept ids: install requests carry a catalog id, an
// entry id and the commit the user previewed, never a source. The setting
// itself is written like any other app-config key (local origin only), so on a
// shared instance the owner should pin catalogs with OD_SKILL_CATALOGS; real
// admin gating needs an auth model that does not exist yet.
//
// Everything read from a catalog is untrusted. Strings are stripped of control,
// zero-width and bidi characters and length-capped, sources must name a public
// GitHub repository folder pinned to a full commit SHA, and the document itself
// is size-capped. Previews and installs download the archive at that commit
// with the same bounded, traversal-safe extraction the URL installer uses, and
// nothing in the archive is ever executed.

import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  SkillCatalogEntry,
  SkillCatalogListResponse,
  SkillCatalogPreview,
  SkillCatalogPreviewFile,
  SkillCatalogPreviewLicense,
  SkillCatalogSourceOrigin,
  SkillCatalogSummary,
} from '@open-design/contracts';
import { parseFrontmatter } from '../design-systems/frontmatter.js';
import { Readable } from 'node:stream';
import { safeExternalFetch } from '../plugins/plugin-asset-cache.js';
import {
  downloadSkillArchive,
  findSkillRoot,
  installPinnedGithubSkill,
  pinnedGithubArchiveUrl,
  readSkillIdentity,
  type PinnedGithubSkillRef,
  type SkillArchiveFetcher,
  type SkillInstallErrorCode,
  type SkillRemoteInstallOptions,
  type SkillRemoteInstallResult,
} from '../services/skill-installation.js';

export const SKILL_CATALOGS_ENV = 'OD_SKILL_CATALOGS';
export const MAX_SKILL_CATALOGS = 10;
export const MAX_SKILL_CATALOG_BYTES = 1024 * 1024;
export const MAX_SKILL_CATALOG_ENTRIES = 500;
const CATALOG_TTL_MS = 15 * 60 * 1000;
const CATALOG_FETCH_TIMEOUT_MS = 15_000;
const ARCHIVE_FETCH_TIMEOUT_MS = 60_000;
const MAX_CATALOG_REDIRECTS = 5;
const MAX_PREVIEW_FILES = 2_000;
const MAX_SKILL_MARKDOWN_BYTES = 64 * 1024;
const MAX_CACHED_PREVIEWS = 16;
const MAX_CATALOG_URL_LENGTH = 2048;

const SHA_RE = /^[0-9a-f]{40}$/;
const GITHUB_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const PATH_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const ENTRY_ID_RE = /^[a-z0-9][a-z0-9._-]*$/;
// C0/C1 controls, zero-width characters, line/paragraph separators, the BOM
// and bidi marks/embeddings/overrides/isolates, which can make a listing
// render differently from what it says.
// eslint-disable-next-line no-control-regex
const UNSAFE_TEXT_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u061C\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const SCRIPT_EXTENSIONS = new Set([
  '.sh', '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.bat', '.cmd', '.vbs',
  '.py', '.rb', '.pl', '.php', '.lua', '.js', '.mjs', '.cjs', '.ts', '.mts', '.cts',
  '.exe', '.dll', '.so', '.dylib', '.bin', '.jar', '.app', '.command', '.scpt', '.applescript',
]);
const LICENSE_FILE_RE = /^(?:licen[cs]e|copying|unlicense)(?:[.-][A-Za-z0-9.-]+)?$/i;

export interface SkillCatalogSources {
  origin: SkillCatalogSourceOrigin;
  urls: string[];
  invalid: string[];
}

export class SkillCatalogError extends Error {
  constructor(
    readonly code: SkillInstallErrorCode | 'NOT_FOUND',
    message: string,
  ) {
    super(message);
    this.name = 'SkillCatalogError';
  }
}

/** Remove control/bidi characters, collapse whitespace when asked, trim and cap. */
export function sanitizeCatalogText(
  value: unknown,
  maxLength: number,
  { multiline = false }: { multiline?: boolean } = {},
): string {
  if (typeof value !== 'string') return '';
  let text = value.replace(UNSAFE_TEXT_RE, '');
  text = multiline ? text.replace(/[ \t]+/g, ' ') : text.replace(/\s+/g, ' ');
  text = text.trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1).trimEnd()}…` : text;
}

/** Validate one configured catalog URL: HTTPS, no credentials, no fragment. */
export function normalizeSkillCatalogUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CATALOG_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || !url.hostname) return null;
  url.hash = '';
  return url.toString();
}

function splitSourceList(raw: string): string[] {
  return raw.split(/[\s,]+/).map((part) => part.trim()).filter(Boolean);
}

/**
 * Resolve the active catalog list. A non-empty `OD_SKILL_CATALOGS` wins over
 * the app setting so a hosted instance can pin its catalogs from deployment
 * config; the web UI then shows the setting as managed by the environment.
 */
export function resolveSkillCatalogSources(
  configured: unknown,
  env: NodeJS.ProcessEnv = process.env,
): SkillCatalogSources {
  const envRaw = env[SKILL_CATALOGS_ENV];
  let origin: SkillCatalogSourceOrigin = 'none';
  let candidates: unknown[] = [];
  if (typeof envRaw === 'string' && envRaw.trim()) {
    origin = 'env';
    candidates = splitSourceList(envRaw);
  } else if (Array.isArray(configured) && configured.length > 0) {
    origin = 'config';
    candidates = configured;
  }
  const urls: string[] = [];
  const invalid: string[] = [];
  for (const candidate of candidates) {
    const normalized = normalizeSkillCatalogUrl(candidate);
    if (!normalized) {
      invalid.push(sanitizeCatalogText(candidate, 200) || String(candidate).slice(0, 200));
      continue;
    }
    if (urls.includes(normalized)) continue;
    if (urls.length >= MAX_SKILL_CATALOGS) {
      invalid.push(normalized);
      continue;
    }
    urls.push(normalized);
  }
  return { origin, urls, invalid };
}

/** Validate the `skillCatalogs` app setting value; `undefined` clears it. */
export function validateSkillCatalogsSetting(raw: unknown): string[] | undefined {
  if (raw === null || raw === undefined) return undefined;
  const list = typeof raw === 'string' ? splitSourceList(raw) : raw;
  if (!Array.isArray(list)) {
    throw new TypeError('skillCatalogs must be a list of HTTPS catalog URLs');
  }
  const urls: string[] = [];
  for (const item of list) {
    const normalized = normalizeSkillCatalogUrl(item);
    if (!normalized) {
      throw new TypeError(`skillCatalogs entries must be HTTPS URLs without credentials: ${String(item).slice(0, 200)}`);
    }
    if (!urls.includes(normalized)) urls.push(normalized);
  }
  if (urls.length > MAX_SKILL_CATALOGS) {
    throw new TypeError(`skillCatalogs accepts at most ${MAX_SKILL_CATALOGS} catalogs`);
  }
  return urls.length > 0 ? urls : undefined;
}

export function skillCatalogIdForUrl(url: string): string {
  return createHash('sha256').update(url).digest('hex').slice(0, 12);
}

/**
 * Parse `github:owner/repo[/path]@<sha>`. The commit must be a full SHA so a
 * catalog entry always names immutable content; branch and tag names are
 * rejected. Path segments may not be `.` or `..`.
 */
export function parsePinnedGithubSkillSource(raw: unknown): PinnedGithubSkillRef | null {
  if (typeof raw !== 'string') return null;
  const match = /^github:([^@\s]+)@([0-9A-Fa-f]{40})$/.exec(raw.trim());
  if (!match) return null;
  const segments = match[1]!.split('/');
  if (segments.length < 2) return null;
  const [owner, repo, ...rest] = segments as [string, string, ...string[]];
  if (!GITHUB_NAME_RE.test(owner) || !GITHUB_NAME_RE.test(repo)) return null;
  if (owner.length > 100 || repo.length > 100) return null;
  for (const segment of rest) {
    if (!segment || segment === '.' || segment === '..' || !PATH_SEGMENT_RE.test(segment)) return null;
  }
  const commit = match[2]!.toLowerCase();
  if (!SHA_RE.test(commit)) return null;
  return { owner, repo: repo.replace(/\.git$/i, ''), path: rest.join('/'), commit };
}

/** Canonical `github:owner/repo[/path]@<sha>` form of a pinned reference. */
export function formatPinnedGithubSkillSource(ref: PinnedGithubSkillRef): string {
  return `github:${ref.owner}/${ref.repo}${ref.path ? `/${ref.path}` : ''}@${ref.commit}`;
}

function entryFromRaw(raw: unknown): SkillCatalogEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const ref = parsePinnedGithubSkillSource(item.source);
  if (!ref) return null;
  const name = sanitizeCatalogText(item.name, 100);
  if (!name) return null;
  const id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : '';
  if (!ENTRY_ID_RE.test(id) || id.length > 100) return null;
  const tags = Array.isArray(item.tags)
    ? [...new Set(item.tags.map((tag) => sanitizeCatalogText(tag, 32).toLowerCase()).filter(Boolean))].slice(0, 10)
    : [];
  const author = sanitizeCatalogText(item.author, 100);
  const license = sanitizeCatalogText(item.license, 64);
  const source = formatPinnedGithubSkillSource(ref);
  return {
    id,
    name,
    description: sanitizeCatalogText(item.description, 1000),
    ...(author ? { author } : {}),
    ...(license ? { license } : {}),
    tags,
    source,
    owner: ref.owner,
    repo: ref.repo,
    path: ref.path,
    commit: ref.commit,
    url: `https://github.com/${ref.owner}/${ref.repo}/tree/${ref.commit}${ref.path ? `/${ref.path}` : ''}`,
  };
}

export interface ParsedSkillCatalog {
  name: string;
  description?: string;
  entries: SkillCatalogEntry[];
  skippedEntries: number;
}

/**
 * Validate a catalog document (`schemaVersion: 1`). Invalid or duplicate
 * entries are dropped and counted rather than failing the whole catalog, so
 * one bad line in a shared list does not hide the rest.
 */
export function parseSkillCatalogDocument(doc: unknown, fallbackName: string): ParsedSkillCatalog {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    throw new Error('catalog must be a JSON object');
  }
  const record = doc as Record<string, unknown>;
  if (record.schemaVersion !== 1) {
    throw new Error('unsupported catalog schemaVersion (expected 1)');
  }
  if (!Array.isArray(record.skills)) {
    throw new Error('catalog must contain a "skills" array');
  }
  const entries: SkillCatalogEntry[] = [];
  const seen = new Set<string>();
  let skippedEntries = 0;
  for (const raw of record.skills) {
    if (entries.length >= MAX_SKILL_CATALOG_ENTRIES) {
      skippedEntries += 1;
      continue;
    }
    const entry = entryFromRaw(raw);
    if (!entry || seen.has(entry.id)) {
      skippedEntries += 1;
      continue;
    }
    seen.add(entry.id);
    entries.push(entry);
  }
  const description = sanitizeCatalogText(record.description, 500);
  return {
    name: sanitizeCatalogText(record.name, 100) || fallbackName,
    ...(description ? { description } : {}),
    entries,
    skippedEntries,
  };
}

export type SkillCatalogTextFetcher = (url: string) => Promise<string>;

/**
 * Catalog fetcher over the SSRF-safe client. Redirects are followed by hand so
 * every hop is re-checked: it must stay on HTTPS and pass the same public-host
 * validation as the configured URL.
 */
export function createCatalogFetcher(fetchImpl: typeof fetch = fetch): SkillCatalogTextFetcher {
  return async (url: string): Promise<string> => {
    const signal = AbortSignal.timeout(CATALOG_FETCH_TIMEOUT_MS);
    let current = url;
    let response: Response | undefined;
    for (let hop = 0; hop <= MAX_CATALOG_REDIRECTS; hop += 1) {
      if (!current.startsWith('https:')) {
        throw new Error('catalog redirected to a non-HTTPS URL');
      }
      response = await safeExternalFetch(
        current,
        { signal, redirect: 'manual', headers: { accept: 'application/json' } },
        fetchImpl,
      );
      if (response.status < 300 || response.status >= 400) break;
      const location = response.headers.get('location');
      if (!location) throw new Error(`HTTP ${response.status} without a location`);
      current = new URL(location, current).toString();
      response = undefined;
    }
    if (!response) throw new Error('catalog redirected too many times');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_SKILL_CATALOG_BYTES) {
      throw new Error(`catalog exceeds ${MAX_SKILL_CATALOG_BYTES} bytes`);
    }
    if (!response.body) return '';
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_SKILL_CATALOG_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`catalog exceeds ${MAX_SKILL_CATALOG_BYTES} bytes`);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString('utf8');
  };
}

/** Archive fetcher for catalog previews and installs, with a hard timeout. */
async function defaultCatalogArchiveFetcher(
  url: string,
): Promise<Awaited<ReturnType<SkillArchiveFetcher>>> {
  const response = await safeExternalFetch(url, { signal: AbortSignal.timeout(ARCHIVE_FETCH_TIMEOUT_MS) });
  return {
    ok: response.ok,
    status: response.status,
    statusText: response.statusText,
    body: response.body ? Readable.fromWeb(response.body as never) : null,
  };
}

interface CachedCatalog extends ParsedSkillCatalog {
  fetchedAt: number;
}

export interface SkillCatalogServiceOptions {
  /** Resolved daemon data root; the cache lives under it. */
  dataDir: string;
  fetchCatalog?: SkillCatalogTextFetcher;
  archiveFetcher?: SkillArchiveFetcher;
  now?: () => number;
  ttlMs?: number;
}

export interface SkillCatalogService {
  list(sources: SkillCatalogSources, options?: { refresh?: boolean }): Promise<SkillCatalogListResponse>;
  findEntry(
    sources: SkillCatalogSources,
    catalogId: string,
    entryId: string,
  ): Promise<SkillCatalogEntry>;
  preview(
    sources: SkillCatalogSources,
    catalogId: string,
    entryId: string,
  ): Promise<SkillCatalogPreview>;
  /**
   * Install the folder an entry pins. The SKILL.md `name` must match the
   * entry's `name`, so a catalog cannot list one skill and install another.
   */
  installEntry(
    userSkillsRoot: string,
    entry: SkillCatalogEntry,
    options?: Pick<SkillRemoteInstallOptions, 'allowInstallIdentity'>,
  ): Promise<SkillRemoteInstallResult>;
}

export function createSkillCatalogService(options: SkillCatalogServiceOptions): SkillCatalogService {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? CATALOG_TTL_MS;
  const fetchCatalog = options.fetchCatalog ?? createCatalogFetcher();
  const archiveFetcher = options.archiveFetcher ?? defaultCatalogArchiveFetcher;
  const cacheDir = path.join(options.dataDir, 'skill-catalogs');
  const cacheFile = path.join(cacheDir, 'cache.json');
  const memory = new Map<string, CachedCatalog>();
  const inflight = new Map<string, Promise<SkillCatalogSummary>>();
  const previews = new Map<string, Omit<SkillCatalogPreview, 'catalogId' | 'entry'>>();
  const previewsInFlight = new Map<string, Promise<Omit<SkillCatalogPreview, 'catalogId' | 'entry'>>>();
  let diskLoaded = false;

  async function loadDiskCache(): Promise<void> {
    if (diskLoaded) return;
    diskLoaded = true;
    try {
      const parsed = JSON.parse(await readFile(cacheFile, 'utf8')) as Record<string, unknown>;
      if (!parsed || typeof parsed !== 'object') return;
      for (const [url, value] of Object.entries(parsed)) {
        if (!value || typeof value !== 'object' || memory.has(url)) continue;
        const cached = value as { fetchedAt?: unknown; document?: unknown };
        if (typeof cached.fetchedAt !== 'number') continue;
        try {
          // Re-validate on load: the cache file is ours, but treating it as
          // untrusted keeps one code path for what reaches the UI.
          const doc = parseSkillCatalogDocument(cached.document, url);
          memory.set(url, { ...doc, fetchedAt: cached.fetchedAt });
        } catch {
          // ignore a corrupt entry; the next refresh replaces it
        }
      }
    } catch {
      // missing or unreadable cache: start empty
    }
  }

  // Several catalogs can finish loading at once (list() runs them in
  // parallel). Writes are chained so each one snapshots the in-memory cache
  // when its turn comes; an older snapshot can never land after a newer one.
  let persistChain: Promise<void> = Promise.resolve();
  let persistCounter = 0;
  function persistDiskCache(): Promise<void> {
    const task = persistChain.then(writeDiskSnapshot);
    persistChain = task.catch(() => undefined);
    return task;
  }

  async function writeDiskSnapshot(): Promise<void> {
    const out: Record<string, unknown> = {};
    for (const [url, cached] of memory) {
      out[url] = {
        fetchedAt: cached.fetchedAt,
        document: {
          schemaVersion: 1,
          name: cached.name,
          ...(cached.description ? { description: cached.description } : {}),
          skills: cached.entries.map((entry) => ({
            id: entry.id,
            name: entry.name,
            description: entry.description,
            ...(entry.author ? { author: entry.author } : {}),
            ...(entry.license ? { license: entry.license } : {}),
            tags: entry.tags,
            source: entry.source,
          })),
        },
      };
    }
    try {
      await mkdir(cacheDir, { recursive: true });
      persistCounter += 1;
      const tmp = `${cacheFile}.${process.pid}.${persistCounter}.tmp`;
      await writeFile(tmp, JSON.stringify(out), 'utf8');
      await rename(tmp, cacheFile);
    } catch (err) {
      console.warn('[skill-catalogs] could not write catalog cache:', err);
    }
  }

  function summary(url: string, cached: CachedCatalog | undefined, extra: { stale: boolean; error?: string }): SkillCatalogSummary {
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      // keep the raw value
    }
    return {
      id: skillCatalogIdForUrl(url),
      url,
      name: cached?.name ?? host,
      ...(cached?.description ? { description: cached.description } : {}),
      entries: cached?.entries ?? [],
      ...(cached ? { fetchedAt: cached.fetchedAt } : {}),
      stale: extra.stale,
      ...(extra.error ? { error: extra.error } : {}),
      skippedEntries: cached?.skippedEntries ?? 0,
    };
  }

  async function loadOne(url: string, refresh: boolean): Promise<SkillCatalogSummary> {
    const cached = memory.get(url);
    if (cached && !refresh && now() - cached.fetchedAt < ttlMs) {
      return summary(url, cached, { stale: false });
    }
    const pending = inflight.get(url);
    if (pending) return pending;
    const task = (async () => {
      try {
        const text = await fetchCatalog(url);
        if (Buffer.byteLength(text, 'utf8') > MAX_SKILL_CATALOG_BYTES) {
          throw new Error(`catalog exceeds ${MAX_SKILL_CATALOG_BYTES} bytes`);
        }
        let doc: unknown;
        try {
          doc = JSON.parse(text);
        } catch {
          throw new Error('catalog is not valid JSON');
        }
        let host = url;
        try { host = new URL(url).host; } catch { /* keep raw */ }
        const parsed = parseSkillCatalogDocument(doc, host);
        const fresh: CachedCatalog = { ...parsed, fetchedAt: now() };
        memory.set(url, fresh);
        await persistDiskCache();
        return summary(url, fresh, { stale: false });
      } catch (err) {
        const message = sanitizeCatalogText(err instanceof Error ? err.message : String(err), 300);
        const previous = memory.get(url);
        return summary(url, previous, { stale: Boolean(previous), error: message || 'catalog fetch failed' });
      } finally {
        inflight.delete(url);
      }
    })();
    inflight.set(url, task);
    return task;
  }

  async function list(
    sources: SkillCatalogSources,
    { refresh = false }: { refresh?: boolean } = {},
  ): Promise<SkillCatalogListResponse> {
    await loadDiskCache();
    const catalogs = await Promise.all(sources.urls.map((url) => loadOne(url, refresh)));
    return { origin: sources.origin, catalogs, invalidSources: sources.invalid };
  }

  async function findEntry(
    sources: SkillCatalogSources,
    catalogId: string,
    entryId: string,
  ): Promise<SkillCatalogEntry> {
    const url = sources.urls.find((candidate) => skillCatalogIdForUrl(candidate) === catalogId);
    if (!url) throw new SkillCatalogError('NOT_FOUND', 'catalog is not configured on this instance');
    await loadDiskCache();
    const catalog = await loadOne(url, false);
    const entry = catalog.entries.find((candidate) => candidate.id === entryId);
    if (!entry) throw new SkillCatalogError('NOT_FOUND', 'catalog entry not found');
    return entry;
  }

  async function preview(
    sources: SkillCatalogSources,
    catalogId: string,
    entryId: string,
  ): Promise<SkillCatalogPreview> {
    const entry = await findEntry(sources, catalogId, entryId);
    // Content at a commit never changes, so a preview can be reused across
    // catalogs and refreshes as long as the pinned source is identical.
    const cacheKey = entry.source;
    const cached = previews.get(cacheKey);
    if (cached) {
      previews.delete(cacheKey);
      previews.set(cacheKey, cached);
      return { ...cached, catalogId, entry };
    }
    // Concurrent previews of the same pinned source share one download.
    let pending = previewsInFlight.get(cacheKey);
    if (!pending) {
      pending = buildPreview(entry, archiveFetcher).finally(() => previewsInFlight.delete(cacheKey));
      previewsInFlight.set(cacheKey, pending);
    }
    const built = await pending;
    previews.set(cacheKey, built);
    while (previews.size > MAX_CACHED_PREVIEWS) {
      const oldest = previews.keys().next().value;
      if (oldest === undefined) break;
      previews.delete(oldest);
    }
    return { ...built, catalogId, entry };
  }

  function installEntry(
    userSkillsRoot: string,
    entry: SkillCatalogEntry,
    installOptions: Pick<SkillRemoteInstallOptions, 'allowInstallIdentity'> = {},
  ): Promise<SkillRemoteInstallResult> {
    return installPinnedGithubSkill(
      userSkillsRoot,
      { owner: entry.owner, repo: entry.repo, path: entry.path, commit: entry.commit },
      {
        ...installOptions,
        expectedId: entry.name,
        fetcher: archiveFetcher,
      },
    );
  }

  return { list, findEntry, preview, installEntry };
}

function detectSpdx(text: string): string | undefined {
  const head = text.slice(0, 4096);
  if (/Apache License[\s\S]{0,40}Version 2\.0/i.test(head)) return 'Apache-2.0';
  if (/\bMIT License\b/i.test(head) || /Permission is hereby granted, free of charge/i.test(head)) return 'MIT';
  if (/GNU AFFERO GENERAL PUBLIC LICENSE/i.test(head)) return 'AGPL-3.0';
  if (/GNU LESSER GENERAL PUBLIC LICENSE/i.test(head)) return 'LGPL';
  if (/GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 3/i.test(head)) return 'GPL-3.0';
  if (/GNU GENERAL PUBLIC LICENSE[\s\S]{0,80}Version 2/i.test(head)) return 'GPL-2.0';
  if (/Mozilla Public License,? (?:Version|v\.?) ?2\.0/i.test(head)) return 'MPL-2.0';
  if (/This is free and unencumbered software released into the public domain/i.test(head)) return 'Unlicense';
  if (/Creative Commons Attribution 4\.0/i.test(head)) return 'CC-BY-4.0';
  if (/ISC License/i.test(head)) return 'ISC';
  if (/BSD 3-Clause|Redistributions of source code must retain[\s\S]*Neither the name/i.test(head)) return 'BSD-3-Clause';
  if (/BSD 2-Clause|Redistributions of source code must retain/i.test(head)) return 'BSD-2-Clause';
  return undefined;
}

async function readHead(file: string, bytes: number): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function findLicenses(dir: string, scope: 'folder' | 'repository', repoRoot: string): Promise<SkillCatalogPreviewLicense[]> {
  const out: SkillCatalogPreviewLicense[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (!entry.isFile() || !LICENSE_FILE_RE.test(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const text = (await readHead(full, 4096)).toString('utf8');
    const spdx = detectSpdx(text);
    out.push({
      file: path.relative(repoRoot, full).split(path.sep).join('/'),
      scope,
      ...(spdx ? { spdx } : {}),
    });
  }
  return out.sort((a, b) => a.file.localeCompare(b.file));
}

async function buildPreview(
  entry: SkillCatalogEntry,
  archiveFetcher: SkillArchiveFetcher,
): Promise<Omit<SkillCatalogPreview, 'catalogId' | 'entry'>> {
  const ref: PinnedGithubSkillRef = {
    owner: entry.owner,
    repo: entry.repo,
    path: entry.path,
    commit: entry.commit,
  };
  const downloaded = await downloadSkillArchive(pinnedGithubArchiveUrl(ref), { fetcher: archiveFetcher });
  if (!downloaded.ok) throw new SkillCatalogError(downloaded.code, downloaded.error);
  try {
    const located = await findSkillRoot(downloaded.extractRoot, ref.repo, ref.path);
    if (typeof located !== 'string') {
      throw new SkillCatalogError(located.ok ? 'INTERNAL_ERROR' : located.code, located.ok ? 'unexpected result' : located.error);
    }
    const skillRoot: string = located;
    const identity = await readSkillIdentity(skillRoot);
    if ('ok' in identity) {
      throw new SkillCatalogError(identity.ok ? 'INTERNAL_ERROR' : identity.code, identity.ok ? 'unexpected result' : identity.error);
    }
    // GitHub archives wrap the tree in exactly one `<repo>-<sha>/` directory.
    const wrappers = (await readdir(downloaded.extractRoot, { withFileTypes: true })).filter((d) => d.isDirectory());
    const repoRoot = wrappers.length === 1 ? path.join(downloaded.extractRoot, wrappers[0]!.name) : downloaded.extractRoot;

    const files: SkillCatalogPreviewFile[] = [];
    let totalBytes = 0;
    async function walk(dir: string): Promise<void> {
      const entries = await readdir(dir, { withFileTypes: true });
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      for (const item of entries) {
        if (files.length >= MAX_PREVIEW_FILES) {
          throw new SkillCatalogError('INVALID_ARCHIVE', `skill folder has more than ${MAX_PREVIEW_FILES} files`);
        }
        const full = path.join(dir, item.name);
        if (item.isDirectory()) {
          await walk(full);
          continue;
        }
        const stats = await lstat(full);
        if (!stats.isFile()) continue;
        totalBytes += stats.size;
        const ext = path.extname(item.name).toLowerCase();
        let executable = (stats.mode & 0o111) !== 0 || SCRIPT_EXTENSIONS.has(ext);
        if (!executable && stats.size >= 2) {
          const head = await readHead(full, 2);
          executable = head.toString('latin1') === '#!';
        }
        files.push({
          path: path.relative(skillRoot, full).split(path.sep).join('/'),
          size: stats.size,
          executable,
        });
      }
    }
    await walk(skillRoot);

    const licenses = await findLicenses(skillRoot, 'folder', repoRoot);
    if (licenses.length === 0 && path.resolve(skillRoot) !== path.resolve(repoRoot)) {
      licenses.push(...await findLicenses(repoRoot, 'repository', repoRoot));
    }

    const markdownBuffer = await readFile(path.join(skillRoot, 'SKILL.md'));
    const truncated = markdownBuffer.byteLength > MAX_SKILL_MARKDOWN_BYTES;
    const skillMarkdown = markdownBuffer.subarray(0, MAX_SKILL_MARKDOWN_BYTES).toString('utf8');
    const { data } = parseFrontmatter(markdownBuffer.toString('utf8')) as { data?: Record<string, unknown> };
    const frontmatterLicense = sanitizeCatalogText(data?.license, 200);

    return {
      skillName: identity.id,
      ...(frontmatterLicense ? { frontmatterLicense } : {}),
      licenses,
      files,
      totalBytes,
      scripts: files.filter((file) => file.executable).map((file) => file.path),
      skillMarkdown,
      skillMarkdownTruncated: truncated,
    };
  } finally {
    await downloaded.cleanup();
  }
}
