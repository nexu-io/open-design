// Online MCP server catalog.
//
// Proxies an MCP registry that implements the registry's v0.1 REST API
// (the official one at registry.modelcontextprotocol.io by default) and
// maps each entry to the fields the "Add MCP server" form already uses.
// The browser never talks to the registry directly: the daemon fetches,
// sanitizes and caches the pages on disk so the picker keeps working
// offline after the first fetch and we don't hit the registry on every
// keystroke (its aggregator guidance asks clients to cache).
//
// Registry data is untrusted input. Everything we return goes through the
// same rules as a hand-written server (`sanitizeMcpServer`), text fields are
// reduced to short plain text, and only https URLs survive. Nothing here
// writes to mcp-config.json: the web UI uses an entry to prefill the form
// and the user still has to press Save.
//
// Admin switch: `OD_MCP_CATALOG_URL`. Unset or empty means the official
// registry, `off` turns the feature off (route returns 404, UI hides the
// entry), and any other https URL points at a subregistry. It is read from
// the daemon environment only, so the web UI cannot turn it back on.

import { createHash, randomBytes } from 'node:crypto';
import { promises as dnsPromises } from 'node:dns';
import { isIP } from 'node:net';
import { Agent } from 'undici';
import { mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  McpAuthMode,
  McpCatalogEntry,
  McpCatalogField,
  McpCatalogInstallOption,
  McpCatalogResponse,
  McpTransport,
} from '@open-design/contracts';
import {
  isBlockedExternalApiHostname,
  isLoopbackApiHost,
} from '@open-design/contracts/api/connectionTest';
import { sanitizeMcpServer, type McpServerConfig } from '../mcp-config.js';
import { createValidatingLookup } from '../public-asset-fetch.js';

export const OFFICIAL_MCP_REGISTRY_URL = 'https://registry.modelcontextprotocol.io';
export const MCP_CATALOG_URL_ENV = 'OD_MCP_CATALOG_URL';
export const MCP_CATALOG_CACHE_DIRNAME = 'mcp-catalog-cache';

export const MCP_CATALOG_DEFAULT_LIMIT = 30;
export const MCP_CATALOG_MAX_LIMIT = 100;
const DEFAULT_TTL_MS = 60 * 60 * 1000;
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_CACHE_BYTES = 4 * 1024 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

const REGISTRY_META_KEY = 'io.modelcontextprotocol.registry/official';
const SERVER_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
const REGISTRY_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._~/-]{0,199}$/;
const ENV_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,128}$/;
const NPM_ID_PATTERN = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]{0,213}$/i;
const PYPI_ID_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,198}[A-Za-z0-9])?$/;
const OCI_ID_PATTERN = /^[a-z0-9][a-z0-9._/:@-]{0,254}$/i;
const VERSION_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,63}$/;
const ARG_NAME_PATTERN = /^-{0,2}[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// C0/C1 controls plus bidi overrides, which can make a description render
// differently from what it says.
const UNSAFE_TEXT_PATTERN = /[\u0000-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/g;

// Bump when the mapping rules change so pages cached by an older build are
// fetched again instead of being served with the old rules applied.
const CACHE_FORMAT_VERSION = 4;

// Env vars that change what the launcher itself does (which registry npx
// pulls from, which interpreter uvx uses, which daemon docker talks to,
// code preloaded into node, which shell runs it, which proxy or CA the
// download goes through...). A catalog entry must never be able to prefill
// them, so such fields are dropped entirely.
const LAUNCHER_ENV_NAMES = new Set([
  'PATH',
  'HOME',
  'COMSPEC',
  'SHELL',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'REQUESTS_CA_BUNDLE',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
  'NO_PROXY',
]);
const LAUNCHER_ENV_PREFIXES = [
  'NODE_',
  'NPM_CONFIG_',
  'YARN_',
  'PNPM_',
  'UV_',
  'PIP_',
  'PYTHON',
  'LD_',
  'DYLD_',
  'DOCKER_',
  'COREPACK_',
];

// Package registries we know how to launch from. A package that names any
// other registry would be fetched from the default one by npx/uvx/docker,
// i.e. not the package the entry describes, so it is left out.
const DEFAULT_REGISTRY_BASE_URLS: Record<'npm' | 'pypi' | 'oci', string> = {
  npm: 'https://registry.npmjs.org',
  pypi: 'https://pypi.org',
  oci: 'https://docker.io',
};

const MAX_FIELDS = 50;
const MAX_ARGUMENTS = 20;
const MAX_INSTALL_OPTIONS = 8;

export type McpCatalogSource =
  | { enabled: true; url: string; official: boolean }
  | { enabled: false; reason: 'off' | 'invalid' };

export function resolveMcpCatalogSource(env: NodeJS.ProcessEnv): McpCatalogSource {
  const raw = (env[MCP_CATALOG_URL_ENV] ?? '').trim();
  if (!raw) return { enabled: true, url: OFFICIAL_MCP_REGISTRY_URL, official: true };
  if (raw.toLowerCase() === 'off') return { enabled: false, reason: 'off' };
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { enabled: false, reason: 'invalid' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { enabled: false, reason: 'invalid' };
  }
  parsed.search = '';
  parsed.hash = '';
  const url = parsed.toString().replace(/\/+$/, '');
  return { enabled: true, url, official: url === OFFICIAL_MCP_REGISTRY_URL };
}

export interface McpCatalogQuery {
  search: string;
  cursor: string;
  limit: number;
}

export function parseMcpCatalogQuery(raw: Record<string, unknown>): McpCatalogQuery {
  const search = typeof raw.search === 'string' ? plainText(raw.search, 100) : '';
  const cursor = typeof raw.cursor === 'string' ? plainText(raw.cursor, 512) : '';
  const parsedLimit = typeof raw.limit === 'string' ? Number.parseInt(raw.limit, 10) : Number.NaN;
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(MCP_CATALOG_MAX_LIMIT, Math.max(1, parsedLimit))
    : MCP_CATALOG_DEFAULT_LIMIT;
  return { search, cursor, limit };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function plainText(raw: unknown, max: number): string {
  if (typeof raw !== 'string') return '';
  const text = raw.replace(UNSAFE_TEXT_PATTERN, ' ').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

// A registry value we can copy into the form as-is: a short string with no
// `{placeholder}` the user would have to fill in.
function literalValue(raw: unknown, max: number): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const text = plainText(raw, max);
  if (!text || text.includes('{') || text.includes('}')) return undefined;
  return text;
}

function httpsUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

export function isLauncherEnvName(name: string): boolean {
  const upper = name.toUpperCase();
  return LAUNCHER_ENV_NAMES.has(upper) || LAUNCHER_ENV_PREFIXES.some((p) => upper.startsWith(p));
}

// Catalog remotes must be public: a registry entry pointing the agent at
// localhost or a private address would turn a third-party listing into a
// way to reach services on the user's machine or network.
function normalizeHostname(hostname: string): string {
  // `api.localhost.` and `api.localhost` are the same name to DNS; strip the
  // trailing dots so the suffix checks below see one spelling.
  return hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
}

function isPublicHost(hostname: string): boolean {
  const host = normalizeHostname(hostname);
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.localhost')) return false;
  if (host === 'metadata.google.internal' || host.endsWith('.internal')) return false;
  if (/^ff[0-9a-f]{2}:/.test(host)) return false;
  return !isLoopbackApiHost(host) && !isBlockedExternalApiHostname(host);
}

function mapFields(
  raw: unknown,
  namePattern: RegExp,
  isBlockedName: (name: string) => boolean = () => false,
): McpCatalogField[] {
  if (!Array.isArray(raw)) return [];
  const out: McpCatalogField[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (out.length >= MAX_FIELDS) break;
    if (!isPlainObject(item)) continue;
    const key = typeof item.name === 'string' ? item.name.trim() : '';
    if (!namePattern.test(key) || isBlockedName(key) || seen.has(key.toLowerCase())) continue;
    seen.add(key.toLowerCase());
    const field: McpCatalogField = { key };
    if (item.isRequired === true) field.required = true;
    const secret = item.isSecret === true;
    if (secret) field.secret = true;
    const description = plainText(item.description, 300);
    if (description) field.description = description;
    if (!secret) {
      const value = literalValue(item.value, 500) ?? literalValue(item.default, 500);
      if (value !== undefined) field.defaultValue = value;
    }
    out.push(field);
  }
  return out;
}

function mapArguments(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw.slice(0, MAX_ARGUMENTS)) {
    if (!isPlainObject(item)) continue;
    // A secret argument (an API key passed as a flag) never gets its value
    // copied: it would end up in the cache, the command preview and the
    // saved config. Required ones get a placeholder the user replaces.
    const value = item.isSecret === true
      ? undefined
      : literalValue(item.value, 200) ?? literalValue(item.default, 200);
    const required = item.isRequired === true;
    if (item.type === 'named') {
      const name = typeof item.name === 'string' ? item.name.trim() : '';
      if (!ARG_NAME_PATTERN.test(name)) continue;
      const flag = name.startsWith('-') ? name : `--${name}`;
      if (value !== undefined) out.push(flag, value);
      else if (required) out.push(flag, `<${name.replace(/^-+/, '')}>`);
    } else if (item.type === 'positional') {
      if (value !== undefined) {
        out.push(value);
      } else if (required) {
        const hint = typeof item.valueHint === 'string' && ARG_NAME_PATTERN.test(item.valueHint)
          ? item.valueHint
          : 'value';
        out.push(`<${hint}>`);
      }
    }
  }
  return out;
}

function passesServerRules(option: McpCatalogInstallOption): boolean {
  if (option.kind === 'remote') {
    if (option.transport !== 'http' && option.transport !== 'sse') return false;
    if (typeof option.url !== 'string' || !option.url.startsWith('https:')) return false;
    let hostname: string;
    try {
      hostname = new URL(option.url).hostname;
    } catch {
      return false;
    }
    if (!isPublicHost(hostname)) return false;
  } else if (option.kind === 'package') {
    if (option.transport !== 'stdio') return false;
    if (!['npx', 'uvx', 'docker'].includes(option.command ?? '')) return false;
    const envFields: unknown = option.envFields;
    if (envFields !== undefined) {
      if (!Array.isArray(envFields)) return false;
      for (const f of envFields) {
        if (!isPlainObject(f) || typeof f.key !== 'string') return false;
        if (!ENV_NAME_PATTERN.test(f.key) || isLauncherEnvName(f.key)) return false;
      }
    }
  } else {
    return false;
  }
  return sanitizeMcpServer({
    id: 'catalog-entry',
    transport: option.transport,
    enabled: true,
    command: option.command,
    args: option.args,
    url: option.url,
    authMode: option.authMode,
  }) !== null;
}

function mapRemote(raw: unknown): McpCatalogInstallOption | null {
  if (!isPlainObject(raw)) return null;
  let transport: McpTransport;
  if (raw.type === 'streamable-http') transport = 'http';
  else if (raw.type === 'sse') transport = 'sse';
  else return null;
  // URL templates (`https://{tenant}.example.com/mcp`) need input we can't
  // guess, so they are left out rather than prefilled with a broken URL.
  if (typeof raw.url !== 'string' || /[{}]/.test(raw.url)) return null;
  const url = httpsUrl(raw.url);
  if (!url) return null;
  const headerFields = mapFields(raw.headers, HEADER_NAME_PATTERN);
  // A server that asks for a secret header authenticates with that header,
  // so offering the daemon's OAuth flow on top would only confuse.
  const authMode: McpAuthMode = headerFields.some((f) => f.secret) ? 'none' : 'oauth';
  const option: McpCatalogInstallOption = { kind: 'remote', transport, url, authMode };
  if (headerFields.length > 0) option.headerFields = headerFields;
  return passesServerRules(option) ? option : null;
}

function mapPackage(raw: unknown): McpCatalogInstallOption | null {
  if (!isPlainObject(raw)) return null;
  // Packages that serve HTTP from a local port need a port and a running
  // process managed outside Open Design; only stdio maps onto the form.
  if (!isPlainObject(raw.transport) || raw.transport.type !== 'stdio') return null;
  const identifier = typeof raw.identifier === 'string' ? raw.identifier.trim() : '';
  const rawVersion = typeof raw.version === 'string' ? raw.version.trim() : '';
  const version = VERSION_PATTERN.test(rawVersion) && rawVersion !== 'latest' ? rawVersion : '';
  if (
    raw.registryType === 'npm'
    || raw.registryType === 'pypi'
    || raw.registryType === 'oci'
  ) {
    const base = raw.registryBaseUrl;
    if (
      base !== undefined
      && (typeof base !== 'string'
        || base.trim().replace(/\/+$/, '') !== DEFAULT_REGISTRY_BASE_URLS[raw.registryType])
    ) {
      return null;
    }
  }
  const envFields = mapFields(raw.environmentVariables, ENV_NAME_PATTERN, isLauncherEnvName);
  const extraArgs = mapArguments(raw.packageArguments);

  let option: McpCatalogInstallOption;
  if (raw.registryType === 'npm') {
    if (!NPM_ID_PATTERN.test(identifier)) return null;
    option = {
      kind: 'package',
      transport: 'stdio',
      registryType: 'npm',
      command: 'npx',
      args: ['-y', version ? `${identifier}@${version}` : identifier, ...extraArgs],
    };
  } else if (raw.registryType === 'pypi') {
    if (!PYPI_ID_PATTERN.test(identifier)) return null;
    option = {
      kind: 'package',
      transport: 'stdio',
      registryType: 'pypi',
      command: 'uvx',
      args: [version ? `${identifier}@${version}` : identifier, ...extraArgs],
    };
  } else if (raw.registryType === 'oci') {
    if (!OCI_ID_PATTERN.test(identifier)) return null;
    const lastSegment = identifier.slice(identifier.lastIndexOf('/') + 1);
    const pinned = identifier.includes('@') || lastSegment.includes(':');
    const image = pinned || !version ? identifier : `${identifier}:${version}`;
    // `docker run` only forwards variables named with `-e`.
    const envFlags = envFields.flatMap((f) => ['-e', f.key]);
    option = {
      kind: 'package',
      transport: 'stdio',
      registryType: 'oci',
      command: 'docker',
      args: ['run', '-i', '--rm', ...envFlags, image, ...extraArgs],
    };
  } else {
    return null;
  }
  if (envFields.length > 0) option.envFields = envFields;
  return passesServerRules(option) ? option : null;
}

function slugId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 48)
    .replace(/[-_]+$/g, '');
}

// Names whose last segment says nothing about the server (`com.figma.mcp/mcp`).
const GENERIC_ID_SLUGS = new Set(['mcp', 'server', 'mcp-server', 'mcp-servers', 'api', 'remote']);

function suggestServerId(name: string, title: string): string {
  const fromName = slugId(name.slice(name.lastIndexOf('/') + 1) || name);
  const fromTitle = slugId(title);
  const slug = GENERIC_ID_SLUGS.has(fromName) && fromTitle ? fromTitle : fromName;
  return SERVER_ID_PATTERN.test(slug) ? slug : 'mcp-server';
}

/** Map one item of a registry `servers` array. Returns null for deleted
 * entries, malformed entries, and entries with no way to run them that
 * fits the form. */
export function mapRegistryServer(raw: unknown): McpCatalogEntry | null {
  if (!isPlainObject(raw) || !isPlainObject(raw.server)) return null;
  const server = raw.server;
  const meta = isPlainObject(raw._meta) && isPlainObject(raw._meta[REGISTRY_META_KEY])
    ? raw._meta[REGISTRY_META_KEY]
    : {};
  const status = meta.status ?? server.status;
  if (status === 'deleted') return null;

  const name = typeof server.name === 'string' ? server.name.trim() : '';
  if (!REGISTRY_NAME_PATTERN.test(name)) return null;

  const install: McpCatalogInstallOption[] = [];
  const seen = new Set<string>();
  const push = (option: McpCatalogInstallOption | null) => {
    if (!option || install.length >= MAX_INSTALL_OPTIONS) return;
    const key = JSON.stringify([option.transport, option.url, option.command, option.args]);
    if (seen.has(key)) return;
    seen.add(key);
    install.push(option);
  };
  if (Array.isArray(server.remotes)) for (const r of server.remotes) push(mapRemote(r));
  if (Array.isArray(server.packages)) for (const p of server.packages) push(mapPackage(p));
  if (install.length === 0) return null;

  const title = plainText(server.title, 120) || plainText(name.slice(name.lastIndexOf('/') + 1), 120) || name;
  const entry: McpCatalogEntry = {
    name,
    suggestedId: suggestServerId(name, title),
    title,
    description: plainText(server.description, 600),
    version: plainText(server.version, 64),
    status: status === 'deprecated' ? 'deprecated' : 'active',
    install,
  };
  const repositoryUrl = isPlainObject(server.repository) ? httpsUrl(server.repository.url) : undefined;
  if (repositoryUrl) entry.repositoryUrl = repositoryUrl;
  const websiteUrl = httpsUrl(server.websiteUrl);
  if (websiteUrl) entry.websiteUrl = websiteUrl;
  if (typeof meta.updatedAt === 'string' && !Number.isNaN(Date.parse(meta.updatedAt))) {
    entry.updatedAt = new Date(meta.updatedAt).toISOString();
  }
  return entry;
}

/** Resolves a hostname to its IP addresses. Injected so tests don't hit DNS. */
export type HostLookup = (hostname: string) => Promise<string[]>;

export const defaultHostLookup: HostLookup = async (hostname) =>
  (await dnsPromises.lookup(hostname, { all: true, verbatim: true })).map((a) => a.address);

const DEFAULT_DNS_TIMEOUT_MS = 3_000;

/**
 * True when every address `url`'s host resolves to is public. The text
 * check in `isPublicHost` only sees the name; a public-looking name can
 * still resolve to 127.0.0.1 or a private range, so remotes are checked
 * again against what DNS actually returns. Unresolvable hosts fail closed.
 *
 * This cannot stop DNS rebinding after the check: the agent CLI opens the
 * MCP connection itself, so the daemon has no socket to pin the address
 * on. The checks run when the catalog page is built and again right
 * before each agent run (see `dropCatalogServersOnNonPublicHosts`), which
 * leaves only the window between that run-time check and the CLI's own
 * lookup.
 */
export async function resolvesToPublicAddresses(
  url: string,
  lookup: HostLookup = defaultHostLookup,
  timeoutMs: number = DEFAULT_DNS_TIMEOUT_MS,
): Promise<boolean> {
  let host: string;
  try {
    host = normalizeHostname(new URL(url).hostname);
  } catch {
    return false;
  }
  if (!isPublicHost(host)) return false;
  if (isIP(host)) return true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const addresses = await Promise.race([
      lookup(host),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('DNS lookup timed out')), timeoutMs);
      }),
    ]);
    return addresses.length > 0 && addresses.every((a) => isPublicHost(a));
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** Drop remote install options whose host doesn't resolve to public
 * addresses, and entries left with nothing to install. */
export async function filterPageByDns(
  page: McpCatalogPage,
  lookup: HostLookup = defaultHostLookup,
  timeoutMs: number = DEFAULT_DNS_TIMEOUT_MS,
): Promise<McpCatalogPage> {
  const verdicts = new Map<string, Promise<boolean>>();
  const check = (url: string) => {
    let host: string;
    try {
      host = normalizeHostname(new URL(url).hostname);
    } catch {
      return Promise.resolve(false);
    }
    let verdict = verdicts.get(host);
    if (!verdict) {
      verdict = resolvesToPublicAddresses(url, lookup, timeoutMs);
      verdicts.set(host, verdict);
    }
    return verdict;
  };
  const servers = await Promise.all(page.servers.map(async (entry) => {
    const install: McpCatalogInstallOption[] = [];
    for (const option of entry.install) {
      if (option.kind !== 'remote' || (option.url && (await check(option.url)))) install.push(option);
    }
    return install.length > 0 ? { ...entry, install } : null;
  }));
  return { ...page, servers: servers.filter((e): e is McpCatalogEntry => e !== null) };
}

/**
 * Run-time re-check for servers added from the catalog. Hand-written
 * servers are left alone: pointing one at localhost is a normal thing to
 * do on purpose. A catalog server whose host no longer resolves to public
 * addresses is skipped for this run with a warning.
 */
export async function dropCatalogServersOnNonPublicHosts<T extends McpServerConfig>(
  servers: T[],
  lookup: HostLookup = defaultHostLookup,
): Promise<T[]> {
  const kept = await Promise.all(servers.map(async (server) => {
    if (server.origin !== 'catalog' || server.transport === 'stdio' || !server.url) return server;
    if (await resolvesToPublicAddresses(server.url, lookup)) return server;
    console.warn('[mcp-catalog] skipping catalog server whose host does not resolve to public addresses', {
      serverId: server.id,
    });
    return null;
  }));
  return kept.filter((s): s is Awaited<T> => s !== null) as T[];
}

export interface CatalogOAuthFetchOptions {
  fetchImpl?: typeof fetch;
  /** Pre-request check of the endpoint host. */
  lookup?: HostLookup;
  /** `dns.lookup`-shaped resolver used when the socket connects. */
  connectLookup?: Parameters<typeof createValidatingLookup>[0];
}

/**
 * Fetch for the OAuth requests of a server added from the catalog
 * (protected-resource and issuer metadata, client registration, token and
 * refresh). The daemon makes these requests itself, so unlike the MCP
 * connection they can be pinned:
 *
 * - https only, no redirects;
 * - the host must resolve to public addresses before the request;
 * - the socket connects through a dispatcher whose lookup rejects any
 *   non-public answer, so the address that was checked is the address
 *   the connection uses, and a name that rebinds to a private address
 *   between the check and the connect is refused.
 */
export function createCatalogOAuthFetch(options: CatalogOAuthFetchOptions = {}): typeof fetch {
  const fetchImpl = options.fetchImpl ?? fetch;
  const lookup = options.lookup ?? defaultHostLookup;
  const dispatcher = new Agent({ connect: { lookup: createValidatingLookup(options.connectLookup) } });
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    if (!url.startsWith('https:')) {
      throw new Error('OAuth endpoints of catalog servers must use https');
    }
    if (!(await resolvesToPublicAddresses(url, lookup))) {
      throw new Error(`OAuth host of a catalog server does not resolve to public addresses: ${new URL(url).hostname}`);
    }
    const guarded: RequestInit = { ...init, redirect: 'error' };
    // `dispatcher` is an undici extension of RequestInit (same pattern as
    // plugins/plugin-asset-cache.ts safeExternalFetch).
    (guarded as { dispatcher?: unknown }).dispatcher = dispatcher;
    return fetchImpl(url, guarded);
  }) as typeof fetch;
}

let sharedCatalogOAuthFetch: typeof fetch | null = null;

/** The fetch to use for OAuth requests of `server`: pinned for servers
 * added from the catalog, plain `fetch` for everything else. */
export function oauthFetchForServer(server: Pick<McpServerConfig, 'origin'> | undefined): typeof fetch {
  if (server?.origin !== 'catalog') return fetch;
  sharedCatalogOAuthFetch ??= createCatalogOAuthFetch();
  return sharedCatalogOAuthFetch;
}

export interface McpCatalogPage {
  servers: McpCatalogEntry[];
  nextCursor: string | null;
}

/** Map a registry `GET /v0.1/servers` body. Entries with a hosted remote
 * come first; the order is otherwise the registry's. */
export function mapRegistryPage(body: unknown): McpCatalogPage {
  if (!isPlainObject(body) || !Array.isArray(body.servers)) {
    throw new Error('registry response has no servers array');
  }
  const mapped = body.servers
    .slice(0, MCP_CATALOG_MAX_LIMIT)
    .map(mapRegistryServer)
    .filter((e): e is McpCatalogEntry => e !== null);
  const remoteFirst = [
    ...mapped.filter((e) => e.install[0]?.kind === 'remote'),
    ...mapped.filter((e) => e.install[0]?.kind !== 'remote'),
  ];
  const cursor = isPlainObject(body.metadata) ? plainText(body.metadata.nextCursor, 512) : '';
  return { servers: remoteFirst, nextCursor: cursor || null };
}

export interface McpCatalogService {
  readonly source: { url: string; official: boolean };
  list(query: McpCatalogQuery): Promise<McpCatalogResponse>;
}

export interface McpCatalogServiceOptions {
  source: { url: string; official: boolean };
  cacheDir: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  timeoutMs?: number;
  maxCacheBytes?: number;
  maxResponseBytes?: number;
  lookup?: HostLookup;
  dnsTimeoutMs?: number;
}

// The cache file lives on disk and could have been edited, so its entries go
// through the same install rules as a fresh registry page before use.
function revalidateCachedServers(raw: unknown[]): McpCatalogEntry[] {
  const out: McpCatalogEntry[] = [];
  for (const item of raw) {
    if (!isPlainObject(item) || typeof item.name !== 'string' || !Array.isArray(item.install)) continue;
    const install = (item.install as unknown[]).filter(
      (o): o is McpCatalogInstallOption => isPlainObject(o) && passesServerRules(o as unknown as McpCatalogInstallOption),
    );
    if (install.length === 0) continue;
    out.push({ ...(item as unknown as McpCatalogEntry), install });
  }
  return out;
}

interface CacheRecord extends McpCatalogPage {
  key: string;
  fetchedAt: number;
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error('registry response is too large');
  }
  if (!res.body) return res.text();
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      throw new Error('registry response is too large');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function createMcpCatalogService(options: McpCatalogServiceOptions): McpCatalogService {
  const {
    source,
    cacheDir,
    fetchImpl = fetch,
    now = Date.now,
    ttlMs = DEFAULT_TTL_MS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxCacheBytes = DEFAULT_MAX_CACHE_BYTES,
    maxResponseBytes = DEFAULT_MAX_RESPONSE_BYTES,
    lookup = defaultHostLookup,
    dnsTimeoutMs = DEFAULT_DNS_TIMEOUT_MS,
  } = options;
  const inflight = new Map<string, Promise<McpCatalogPage>>();

  const cacheFile = (key: string) =>
    path.join(cacheDir, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.json`);

  async function readCache(key: string): Promise<CacheRecord | null> {
    try {
      const parsed: unknown = JSON.parse(await readFile(cacheFile(key), 'utf8'));
      if (
        !isPlainObject(parsed)
        || parsed.key !== key
        || typeof parsed.fetchedAt !== 'number'
        || !Array.isArray(parsed.servers)
      ) {
        return null;
      }
      return {
        key,
        fetchedAt: parsed.fetchedAt,
        servers: revalidateCachedServers(parsed.servers),
        nextCursor: typeof parsed.nextCursor === 'string' ? parsed.nextCursor : null,
      };
    } catch {
      return null;
    }
  }

  async function pruneCache(): Promise<void> {
    const names = (await readdir(cacheDir)).filter((n) => n.endsWith('.json'));
    const files = await Promise.all(names.map(async (n) => {
      const full = path.join(cacheDir, n);
      try {
        const s = await stat(full);
        return { full, size: s.size, mtime: s.mtimeMs };
      } catch {
        return null;
      }
    }));
    let used = 0;
    for (const f of files
      .filter((x): x is { full: string; size: number; mtime: number } => x !== null)
      .sort((a, b) => b.mtime - a.mtime)) {
      used += f.size;
      if (used > maxCacheBytes) await unlink(f.full).catch(() => {});
    }
  }

  async function writeCache(record: CacheRecord): Promise<void> {
    const body = JSON.stringify(record);
    // One oversized page should not be able to evict the whole cache.
    if (Buffer.byteLength(body) > maxCacheBytes / 4) return;
    await mkdir(cacheDir, { recursive: true });
    const target = cacheFile(record.key);
    const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(tmp, body, 'utf8');
    await rename(tmp, target);
    await pruneCache();
  }

  async function fetchPage(query: McpCatalogQuery): Promise<McpCatalogPage> {
    const url = new URL(`${source.url}/v0.1/servers`);
    url.searchParams.set('limit', String(query.limit));
    url.searchParams.set('version', 'latest');
    if (query.search) url.searchParams.set('search', query.search);
    if (query.cursor) url.searchParams.set('cursor', query.cursor);
    const res = await fetchImpl(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      // A redirect would only be checked after it was followed; refuse them.
      redirect: 'error',
    });
    if (res.url && !res.url.startsWith('https:')) {
      throw new Error('registry redirected to a non-https URL');
    }
    if (!res.ok) throw new Error(`registry returned HTTP ${res.status}`);
    const page = mapRegistryPage(JSON.parse(await readCapped(res, maxResponseBytes)));
    return filterPageByDns(page, lookup, dnsTimeoutMs);
  }

  return {
    source,
    async list(query) {
      const key = JSON.stringify([
        CACHE_FORMAT_VERSION,
        source.url,
        query.search,
        query.cursor,
        query.limit,
      ]);
      const cached = await readCache(key);
      const base = { source };
      if (cached && now() - cached.fetchedAt < ttlMs) {
        return {
          ...base,
          servers: cached.servers,
          nextCursor: cached.nextCursor,
          fetchedAt: cached.fetchedAt,
          stale: false,
          unavailable: false,
        };
      }
      let pending = inflight.get(key);
      if (!pending) {
        pending = fetchPage(query);
        inflight.set(key, pending);
        pending.then(
          () => inflight.delete(key),
          () => inflight.delete(key),
        );
      }
      try {
        const page = await pending;
        const fetchedAt = now();
        await writeCache({ key, fetchedAt, ...page }).catch((err: unknown) => {
          console.warn('[mcp-catalog] cache write failed', {
            error: err instanceof Error ? err.message : String(err),
          });
        });
        return { ...base, ...page, fetchedAt, stale: false, unavailable: false };
      } catch (err) {
        console.warn('[mcp-catalog] registry fetch failed', {
          source: source.url,
          error: err instanceof Error ? err.message : String(err),
        });
        if (cached) {
          return {
            ...base,
            servers: cached.servers,
            nextCursor: cached.nextCursor,
            fetchedAt: cached.fetchedAt,
            stale: true,
            unavailable: false,
          };
        }
        return { ...base, servers: [], nextCursor: null, fetchedAt: null, stale: false, unavailable: true };
      }
    },
  };
}

/** Build the catalog service for this daemon, or null when the admin turned
 * it off (or set a URL we refuse to fetch). */
export function createMcpCatalogServiceFromEnv(
  env: NodeJS.ProcessEnv,
  dataDir: string,
): McpCatalogService | null {
  const source = resolveMcpCatalogSource(env);
  if (!source.enabled) {
    if (source.reason === 'invalid') {
      console.warn(
        `[mcp-catalog] ${MCP_CATALOG_URL_ENV} must be "off" or an https URL; the MCP catalog is disabled`,
      );
    }
    return null;
  }
  return createMcpCatalogService({
    source: { url: source.url, official: source.official },
    cacheDir: path.join(dataDir, MCP_CATALOG_CACHE_DIRNAME),
  });
}
