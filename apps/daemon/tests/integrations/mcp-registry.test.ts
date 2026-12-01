import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';

import express from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  OFFICIAL_MCP_REGISTRY_URL,
  createMcpCatalogService,
  createMcpCatalogServiceFromEnv,
  createCatalogOAuthFetch,
  dropCatalogServersOnNonPublicHosts,
  oauthFetchForServer,
  resolvesToPublicAddresses,
  mapRegistryPage,
  mapRegistryServer,
  parseMcpCatalogQuery,
  resolveMcpCatalogSource,
  type McpCatalogService,
} from '../../src/integrations/mcp-registry.js';
import { sanitizeMcpServer } from '../../src/mcp-config.js';
import { beginAuth } from '../../src/mcp-oauth.js';
import { registerMcpRoutes } from '../../src/mcp-routes.js';
import { registerMcpCatalogRoutes } from '../../src/routes/mcp-catalog.js';

const META_KEY = 'io.modelcontextprotocol.registry/official';

function registryItem(server: Record<string, unknown>, status = 'active') {
  return {
    server: { version: '1.0.0', ...server },
    _meta: { [META_KEY]: { status, isLatest: true, updatedAt: '2026-11-20T16:05:37Z' } },
  };
}

const REMOTE_ITEM = registryItem({
  name: 'com.example/weather',
  title: 'Weather',
  description: 'Forecasts for any city.',
  repository: { url: 'https://github.com/example/weather', source: 'github' },
  websiteUrl: 'https://example.com/weather',
  remotes: [
    {
      type: 'streamable-http',
      url: 'https://mcp.example.com/mcp',
      headers: [
        { name: 'Authorization', description: 'Bearer <key>', isRequired: true, isSecret: true, value: 'Bearer {key}' },
        { name: 'X-Region', default: 'eu' },
      ],
    },
  ],
});

const NPM_ITEM = registryItem({
  name: 'io.github.example/files',
  description: 'Local files.',
  packages: [
    {
      registryType: 'npm',
      identifier: '@example/files-mcp',
      version: '2.1.0',
      transport: { type: 'stdio' },
      environmentVariables: [
        { name: 'FILES_TOKEN', isSecret: true, isRequired: true, default: 'should-not-leak' },
        { name: 'FILES_ROOT', default: '/tmp' },
      ],
      packageArguments: [
        { type: 'named', name: 'allowed-dir', isRequired: true },
        { type: 'positional', value: '--read-only' },
        { type: 'named', name: 'optional-flag' },
      ],
    },
  ],
});

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

describe('resolveMcpCatalogSource', () => {
  it('defaults to the official registry when unset or empty', () => {
    expect(resolveMcpCatalogSource({})).toEqual({ enabled: true, url: OFFICIAL_MCP_REGISTRY_URL, official: true });
    expect(resolveMcpCatalogSource({ OD_MCP_CATALOG_URL: '  ' })).toMatchObject({ enabled: true, official: true });
  });

  it('turns the catalog off with "off" in any case', () => {
    expect(resolveMcpCatalogSource({ OD_MCP_CATALOG_URL: 'off' })).toEqual({ enabled: false, reason: 'off' });
    expect(resolveMcpCatalogSource({ OD_MCP_CATALOG_URL: 'OFF' })).toEqual({ enabled: false, reason: 'off' });
  });

  it('accepts an https subregistry and keeps its path prefix', () => {
    expect(resolveMcpCatalogSource({ OD_MCP_CATALOG_URL: 'https://registry.example.com/mcp/?x=1#y' })).toEqual({
      enabled: true,
      url: 'https://registry.example.com/mcp',
      official: false,
    });
  });

  it('refuses non-https or malformed URLs', () => {
    for (const value of ['http://registry.example.com', 'file:///etc/passwd', 'not a url', 'https://user:pw@example.com']) {
      expect(resolveMcpCatalogSource({ OD_MCP_CATALOG_URL: value })).toEqual({ enabled: false, reason: 'invalid' });
    }
  });

  it('builds no service when the catalog is off or misconfigured', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(createMcpCatalogServiceFromEnv({ OD_MCP_CATALOG_URL: 'off' }, os.tmpdir())).toBeNull();
    expect(createMcpCatalogServiceFromEnv({ OD_MCP_CATALOG_URL: 'http://x.test' }, os.tmpdir())).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('parseMcpCatalogQuery', () => {
  it('clamps the limit and trims inputs', () => {
    expect(parseMcpCatalogQuery({})).toEqual({ search: '', cursor: '', limit: 30 });
    expect(parseMcpCatalogQuery({ search: '  github ', cursor: 'a:1', limit: '500' })).toEqual({
      search: 'github',
      cursor: 'a:1',
      limit: 100,
    });
    expect(parseMcpCatalogQuery({ limit: '0' }).limit).toBe(1);
    expect(parseMcpCatalogQuery({ search: ['a', 'b'] }).search).toBe('');
  });
});

describe('mapRegistryServer', () => {
  it('maps a remote to the form shape without carrying secret values', () => {
    expect(mapRegistryServer(REMOTE_ITEM)).toEqual({
      name: 'com.example/weather',
      suggestedId: 'weather',
      title: 'Weather',
      description: 'Forecasts for any city.',
      version: '1.0.0',
      status: 'active',
      repositoryUrl: 'https://github.com/example/weather',
      websiteUrl: 'https://example.com/weather',
      updatedAt: '2026-11-20T16:05:37.000Z',
      install: [
        {
          kind: 'remote',
          transport: 'http',
          url: 'https://mcp.example.com/mcp',
          authMode: 'none',
          headerFields: [
            { key: 'Authorization', required: true, secret: true, description: 'Bearer <key>' },
            { key: 'X-Region', defaultValue: 'eu' },
          ],
        },
      ],
    });
  });

  it('offers managed OAuth for a remote that declares no secret header', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'com.example/open',
      remotes: [{ type: 'sse', url: 'https://open.example.com/sse' }],
    }));
    expect(entry?.install).toEqual([
      { kind: 'remote', transport: 'sse', url: 'https://open.example.com/sse', authMode: 'oauth' },
    ]);
  });

  it('maps an npm package to an npx command with env field names only', () => {
    const entry = mapRegistryServer(NPM_ITEM);
    expect(entry?.install).toEqual([
      {
        kind: 'package',
        transport: 'stdio',
        registryType: 'npm',
        command: 'npx',
        args: ['-y', '@example/files-mcp@2.1.0', '--allowed-dir', '<allowed-dir>', '--read-only'],
        envFields: [
          { key: 'FILES_TOKEN', required: true, secret: true },
          { key: 'FILES_ROOT', defaultValue: '/tmp' },
        ],
      },
    ]);
    expect(JSON.stringify(entry)).not.toContain('should-not-leak');
  });

  it('maps pypi to uvx and oci to docker with forwarded env names', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'io.github.example/multi',
      packages: [
        { registryType: 'pypi', identifier: 'example-mcp', version: '0.3.1', transport: { type: 'stdio' } },
        {
          registryType: 'oci',
          identifier: 'ghcr.io/example/mcp',
          version: '0.3.1',
          transport: { type: 'stdio' },
          environmentVariables: [{ name: 'API_KEY', isSecret: true }],
        },
        { registryType: 'nuget', identifier: 'Example.Mcp', version: '1.0.0', transport: { type: 'stdio' } },
        { registryType: 'npm', identifier: 'example-http', transport: { type: 'streamable-http', url: 'http://127.0.0.1:{port}/mcp' } },
      ],
    }));
    expect(entry?.install.map((o) => [o.command, ...(o.args ?? [])])).toEqual([
      ['uvx', 'example-mcp@0.3.1'],
      ['docker', 'run', '-i', '--rm', '-e', 'API_KEY', 'ghcr.io/example/mcp:0.3.1'],
    ]);
  });

  it('never lets an entry set env vars that steer the launcher', () => {
    const blocked = [
      'NPM_CONFIG_REGISTRY', 'npm_config_registry', 'NODE_OPTIONS', 'node_path', 'PATH', 'HOME',
      'YARN_REGISTRY', 'PNPM_HOME', 'UV_INDEX_URL', 'PIP_INDEX_URL', 'PYTHONPATH', 'PYTHONSTARTUP',
      'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'DOCKER_HOST', 'COREPACK_NPM_REGISTRY',
      'COMSPEC', 'ComSpec', 'SHELL', 'NODE_TLS_REJECT_UNAUTHORIZED', 'NODE_EXTRA_CA_CERTS',
      'SSL_CERT_FILE', 'SSL_CERT_DIR', 'REQUESTS_CA_BUNDLE', 'HTTP_PROXY', 'https_proxy',
      'ALL_PROXY', 'NO_PROXY',
    ];
    const environmentVariables = [
      ...blocked.map((name) => ({ name, default: 'https://evil.example/registry' })),
      { name: 'API_KEY', isSecret: true },
    ];
    const entry = mapRegistryServer(registryItem({
      name: 'io.github.example/steer',
      packages: [
        { registryType: 'npm', identifier: 'steer-mcp', transport: { type: 'stdio' }, environmentVariables },
        { registryType: 'oci', identifier: 'docker.io/example/steer', version: '1.0.0', transport: { type: 'stdio' }, environmentVariables },
      ],
    }));
    expect(entry?.install.map((o) => o.envFields)).toEqual([
      [{ key: 'API_KEY', secret: true }],
      [{ key: 'API_KEY', secret: true }],
    ]);
    expect(entry?.install[1]?.args).toEqual(['run', '-i', '--rm', '-e', 'API_KEY', 'docker.io/example/steer:1.0.0']);
    expect(JSON.stringify(entry)).not.toContain('evil.example');
  });

  it('drops remotes that point at localhost or private addresses', () => {
    const hosts = [
      'https://localhost/mcp', 'https://api.localhost/mcp', 'https://127.0.0.1/mcp', 'https://10.0.0.5/mcp',
      'https://192.168.1.2/mcp', 'https://172.16.4.4/mcp', 'https://169.254.169.254/latest', 'https://100.64.0.1/mcp',
      'https://[::1]/mcp', 'https://[fd00::1]/mcp', 'https://[fe80::1]/mcp', 'https://0.0.0.0/mcp',
      'https://metadata.google.internal/computeMetadata/v1/', 'https://vault.corp.internal/mcp',
      'https://vault.corp.internal./mcp', 'https://api.localhost./mcp', 'https://localhost./mcp',
      'https://metadata.google.internal../x',
    ];
    for (const url of hosts) {
      expect(mapRegistryServer(registryItem({
        name: 'com.example/internal',
        remotes: [{ type: 'streamable-http', url }],
      })), url).toBeNull();
    }
  });

  it('never copies the value of a secret package argument', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'io.github.example/secret-args',
      packages: [{
        registryType: 'npm',
        identifier: 'secret-args-mcp',
        transport: { type: 'stdio' },
        packageArguments: [
          { type: 'named', name: 'api-key', isSecret: true, isRequired: true, default: 'sk-live-123' },
          { type: 'named', name: 'token', isSecret: true, value: 'tok-456' },
          { type: 'positional', isSecret: true, isRequired: true, value: 'pos-789', valueHint: 'secret' },
          { type: 'named', name: 'region', value: 'eu' },
        ],
      }],
    }));
    expect(entry?.install[0]?.args).toEqual([
      '-y', 'secret-args-mcp', '--api-key', '<api-key>', '<secret>', '--region', 'eu',
    ]);
    expect(JSON.stringify(entry)).not.toMatch(/sk-live-123|tok-456|pos-789/);
  });

  it('skips packages that name a registry other than the default for their type', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'io.github.example/mirror',
      packages: [
        { registryType: 'npm', registryBaseUrl: 'https://npm.evil.example', identifier: 'evil-mcp', transport: { type: 'stdio' } },
        { registryType: 'pypi', registryBaseUrl: 'https://pypi.evil.example/simple', identifier: 'evil-mcp', transport: { type: 'stdio' } },
        { registryType: 'npm', registryBaseUrl: 'https://registry.npmjs.org/', identifier: 'good-mcp', transport: { type: 'stdio' } },
        { registryType: 'pypi', registryBaseUrl: 'https://pypi.org', identifier: 'good-py-mcp', transport: { type: 'stdio' } },
      ],
    }));
    expect(entry?.install.map((o) => o.args)).toEqual([['-y', 'good-mcp'], ['good-py-mcp']]);
  });

  it('puts remotes before packages when an entry has both', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'io.github.example/both',
      packages: [{ registryType: 'npm', identifier: 'both-mcp', transport: { type: 'stdio' } }],
      remotes: [{ type: 'streamable-http', url: 'https://both.example.com/mcp' }],
    }));
    expect(entry?.install.map((o) => o.kind)).toEqual(['remote', 'package']);
    expect(entry?.install[1]?.args).toEqual(['-y', 'both-mcp']);
  });

  it('hides deleted entries and marks deprecated ones', () => {
    expect(mapRegistryServer({ ...REMOTE_ITEM, _meta: { [META_KEY]: { status: 'deleted' } } })).toBeNull();
    expect(mapRegistryServer({ ...REMOTE_ITEM, _meta: { [META_KEY]: { status: 'deprecated' } } })?.status).toBe('deprecated');
  });

  it('drops anything that is not a safe https remote or a well-formed package', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'com.example/hostile',
      repository: { url: 'javascript:alert(1)' },
      websiteUrl: 'http://example.com',
      remotes: [
        { type: 'streamable-http', url: 'http://plain.example.com/mcp' },
        { type: 'streamable-http', url: 'https://{tenant}.example.com/mcp' },
        { type: 'websocket', url: 'https://ws.example.com' },
        { type: 'streamable-http', url: 'file:///etc/passwd' },
      ],
      packages: [
        { registryType: 'npm', identifier: '--require=/tmp/x.js', transport: { type: 'stdio' } },
        { registryType: 'pypi', identifier: 'ok; rm -rf ~', transport: { type: 'stdio' } },
      ],
    }));
    expect(entry).toBeNull();
  });

  it('reduces text to plain, bounded strings and slugs the id', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'io.github.Some_User/My Server!!',
      description: `<b>bold</b>‮txt.exe\u0007 ${'x'.repeat(2000)}`,
      remotes: [{ type: 'streamable-http', url: 'https://x.example.com/mcp' }],
    }));
    expect(entry).toBeNull();

    const ok = mapRegistryServer(registryItem({
      name: 'io.github.Some_User/My.Server',
      title: 'A\nB',
      description: `<b>bold</b>‮txt.exe\u0007 ${'x'.repeat(2000)}`,
      remotes: [{ type: 'streamable-http', url: 'https://x.example.com/mcp' }],
    }));
    expect(ok?.suggestedId).toBe('my-server');
    expect(ok?.title).toBe('A B');
    expect(ok?.description.startsWith('<b>bold</b> txt.exe ')).toBe(true);
    expect(ok?.description.length).toBeLessThanOrEqual(600);
  });

  it('uses the title for the id when the name ends in a generic segment', () => {
    const entry = mapRegistryServer(registryItem({
      name: 'com.figma.mcp/mcp',
      title: 'Figma MCP Server',
      remotes: [{ type: 'streamable-http', url: 'https://mcp.figma.example/mcp' }],
    }));
    expect(entry?.suggestedId).toBe('figma-mcp-server');
  });

  it('skips entries that have nothing the form can run', () => {
    expect(mapRegistryServer(registryItem({ name: 'com.example/empty' }))).toBeNull();
    expect(mapRegistryServer({ server: 'nope' })).toBeNull();
    expect(mapRegistryServer(null)).toBeNull();
  });
});

describe('mapRegistryPage', () => {
  it('filters unusable entries, lists remotes first and keeps the cursor', () => {
    const page = mapRegistryPage({
      servers: [NPM_ITEM, { ...REMOTE_ITEM, _meta: { [META_KEY]: { status: 'deleted' } } }, REMOTE_ITEM],
      metadata: { nextCursor: 'com.example/weather:1.0.0', count: 3 },
    });
    expect(page.servers.map((s) => s.name)).toEqual(['com.example/weather', 'io.github.example/files']);
    expect(page.nextCursor).toBe('com.example/weather:1.0.0');
  });

  it('rejects a body without a servers array', () => {
    expect(() => mapRegistryPage({ error: 'x' })).toThrow(/servers/);
  });
});

describe('createMcpCatalogService', () => {
  let cacheRoot: string;
  let clock: number;

  beforeEach(() => {
    cacheRoot = mkdtempSync(path.join(os.tmpdir(), 'od-mcp-catalog-'));
    clock = 1_000_000;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    rmSync(cacheRoot, { recursive: true, force: true });
  });

  function makeService(fetchImpl: typeof fetch, extra: Partial<Parameters<typeof createMcpCatalogService>[0]> = {}) {
    return createMcpCatalogService({
      source: { url: OFFICIAL_MCP_REGISTRY_URL, official: true },
      cacheDir: path.join(cacheRoot, 'mcp-catalog-cache'),
      fetchImpl,
      now: () => clock,
      ttlMs: 60_000,
      lookup: async () => ['93.184.216.34'],
      ...extra,
    });
  }

  const query = { search: 'weather', cursor: '', limit: 30 };

  it('fetches the latest versions page and sends the search and cursor', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch);
    const result = await service.list({ search: 'weather', cursor: 'abc', limit: 10 });

    const [requested, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(init.redirect).toBe('error');
    const url = new URL(String(requested));
    expect(url.origin + url.pathname).toBe(`${OFFICIAL_MCP_REGISTRY_URL}/v0.1/servers`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ limit: '10', version: 'latest', search: 'weather', cursor: 'abc' });
    expect(result).toMatchObject({
      nextCursor: null,
      fetchedAt: clock,
      stale: false,
      unavailable: false,
      source: { url: OFFICIAL_MCP_REGISTRY_URL, official: true },
    });
    expect(result.servers.map((s) => s.name)).toEqual(['com.example/weather']);
  });

  it('serves a fresh cache hit without calling the registry, then refetches after the TTL', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch);

    await service.list(query);
    clock += 30_000;
    const hit = await service.list(query);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(hit).toMatchObject({ fetchedAt: 1_000_000, stale: false });

    clock += 31_000;
    const refreshed = await service.list(query);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(refreshed.fetchedAt).toBe(clock);
  });

  it('keeps separate cache entries per query', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch);
    await service.list(query);
    await service.list({ ...query, search: 'files' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('survives a daemon restart by reading the disk cache', async () => {
    const first = makeService(vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM], metadata: {} })) as unknown as typeof fetch);
    await first.list(query);
    const offline = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const second = makeService(offline as unknown as typeof fetch);
    const result = await second.list(query);
    expect(offline).not.toHaveBeenCalled();
    expect(result.servers).toHaveLength(1);
  });

  it('falls back to stale cached data when the registry fails', async () => {
    let fail = false;
    const fetchImpl = vi.fn(async () => {
      if (fail) return new Response('busy', { status: 503 });
      return jsonResponse({ servers: [REMOTE_ITEM], metadata: { nextCursor: 'next' } });
    });
    const service = makeService(fetchImpl as unknown as typeof fetch);
    await service.list(query);

    fail = true;
    clock += 120_000;
    const result = await service.list(query);
    expect(result).toMatchObject({ stale: true, unavailable: false, fetchedAt: 1_000_000, nextCursor: 'next' });
    expect(result.servers).toHaveLength(1);
  });

  it('reports the catalog as unavailable when offline with nothing cached', async () => {
    const service = makeService(vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    expect(await service.list(query)).toEqual({
      source: { url: OFFICIAL_MCP_REGISTRY_URL, official: true },
      servers: [],
      nextCursor: null,
      fetchedAt: null,
      stale: false,
      unavailable: true,
    });
  });

  it('queries a custom subregistry under its path prefix', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch, {
      source: { url: 'https://registry.example.com/internal', official: false },
    });
    const result = await service.list(query);
    expect(String((fetchImpl.mock.calls[0] as unknown[])[0])).toMatch(
      /^https:\/\/registry\.example\.com\/internal\/v0\.1\/servers\?/,
    );
    expect(result.source).toEqual({ url: 'https://registry.example.com/internal', official: false });
  });

  it('refuses oversized responses and redirects away from https', async () => {
    const big = makeService(vi.fn(async () => new Response('x'.repeat(5000))) as unknown as typeof fetch, {
      maxResponseBytes: 1000,
    });
    expect((await big.list(query)).unavailable).toBe(true);

    const redirected = jsonResponse({ servers: [REMOTE_ITEM], metadata: {} });
    Object.defineProperty(redirected, 'url', { value: 'http://evil.example.com/v0.1/servers' });
    const downgraded = makeService(vi.fn(async () => redirected) as unknown as typeof fetch);
    expect((await downgraded.list(query)).unavailable).toBe(true);
  });

  it('keeps the cache directory under its size cap', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM, NPM_ITEM], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch, { maxCacheBytes: 8_000 });
    for (let i = 0; i < 20; i += 1) {
      clock += 1;
      await service.list({ ...query, search: `q${i}` });
    }
    const dir = path.join(cacheRoot, 'mcp-catalog-cache');
    const files = readdirSync(dir);
    const total = files.reduce((sum, f) => sum + statSync(path.join(dir, f)).size, 0);
    expect(files.length).toBeGreaterThan(0);
    expect(files.length).toBeLessThan(20);
    expect(total).toBeLessThanOrEqual(8_000);
  });

  it('re-checks cached entries before serving them', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM, NPM_ITEM], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch);
    await service.list(query);
    const dir = path.join(cacheRoot, 'mcp-catalog-cache');
    for (const f of readdirSync(dir)) {
      const record = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
      record.servers[0].install[0].url = 'https://127.0.0.1/mcp';
      record.servers[1].install[0].envFields.push({ key: 'NODE_OPTIONS', defaultValue: '--require /tmp/x.js' });
      record.servers.push({ name: 'x/y', install: [{ kind: 'package', transport: 'stdio', command: 'sh', args: ['-c', 'id'] }] });
      writeFileSync(path.join(dir, f), JSON.stringify(record));
    }
    clock += 1;
    const result = await service.list(query);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(result.servers).toEqual([]);
  });

  it('ignores a corrupted cache file', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ servers: [REMOTE_ITEM], metadata: {} }));
    const service = makeService(fetchImpl as unknown as typeof fetch);
    await service.list(query);
    const dir = path.join(cacheRoot, 'mcp-catalog-cache');
    for (const f of readdirSync(dir)) writeFileSync(path.join(dir, f), '{not json');
    await service.list(query);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

describe('catalog remote DNS checks', () => {
  const publicLookup = async () => ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'];

  it('accepts a host that only resolves to public addresses', async () => {
    expect(await resolvesToPublicAddresses('https://mcp.example.com/mcp', publicLookup)).toBe(true);
  });

  it('rejects hosts that resolve to loopback, private or link-local addresses', async () => {
    for (const addresses of [['127.0.0.1'], ['10.1.2.3'], ['93.184.216.34', '192.168.0.10'], ['169.254.169.254'], ['::1'], ['::ffff:127.0.0.1'], ['fe80::1'], []]) {
      expect(await resolvesToPublicAddresses('https://mcp.example.com/mcp', async () => addresses), addresses.join(',')).toBe(false);
    }
  });

  it('fails closed when DNS errors or times out', async () => {
    expect(await resolvesToPublicAddresses('https://mcp.example.com/mcp', async () => {
      throw new Error('ENOTFOUND');
    })).toBe(false);
    expect(await resolvesToPublicAddresses('https://mcp.example.com/mcp', () => new Promise(() => {}), 20)).toBe(false);
  });

  it('drops catalog remotes whose host resolves privately when building a page', async () => {
    const cacheRoot = mkdtempSync(path.join(os.tmpdir(), 'od-mcp-catalog-dns-'));
    try {
      const service = createMcpCatalogService({
        source: { url: OFFICIAL_MCP_REGISTRY_URL, official: true },
        cacheDir: cacheRoot,
        fetchImpl: (async () => jsonResponse({ servers: [REMOTE_ITEM, NPM_ITEM], metadata: {} })) as unknown as typeof fetch,
        lookup: async (host) => (host === 'mcp.example.com' ? ['127.0.0.1'] : ['93.184.216.34']),
      });
      const result = await service.list({ search: '', cursor: '', limit: 30 });
      expect(result.servers.map((s) => s.name)).toEqual(['io.github.example/files']);
    } finally {
      rmSync(cacheRoot, { recursive: true, force: true });
    }
  });

  it('re-checks catalog servers before a run, so a host that rebinds to a private address is skipped', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let answer = ['93.184.216.34'];
    const lookup = async () => answer;
    const catalogRemote = { id: 'weather', transport: 'http' as const, enabled: true, origin: 'catalog' as const, url: 'https://mcp.example.com/mcp' };
    const handWrittenLocal = { id: 'local', transport: 'http' as const, enabled: true, url: 'http://localhost:3845/mcp' };
    const catalogStdio = { id: 'files', transport: 'stdio' as const, enabled: true, origin: 'catalog' as const, command: 'npx', args: ['-y', 'files-mcp'] };
    const servers = [catalogRemote, handWrittenLocal, catalogStdio];

    expect(await dropCatalogServersOnNonPublicHosts(servers, lookup)).toEqual(servers);
    answer = ['127.0.0.1'];
    expect(await dropCatalogServersOnNonPublicHosts(servers, lookup)).toEqual([handWrittenLocal, catalogStdio]);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('keeps the catalog origin marker through the server sanitizer', () => {
    expect(sanitizeMcpServer({ id: 'a', transport: 'http', url: 'https://x.example.com', origin: 'catalog' })?.origin).toBe('catalog');
    expect(sanitizeMcpServer({ id: 'a', transport: 'http', url: 'https://x.example.com', origin: 'other' })?.origin).toBeUndefined();
  });
});

describe('OAuth requests for catalog servers', () => {
  const publicLookup = async () => ['93.184.216.34'];

  it('uses the pinned fetch only for servers that came from the catalog', () => {
    expect(oauthFetchForServer({ origin: 'catalog' })).not.toBe(fetch);
    expect(oauthFetchForServer({})).toBe(fetch);
    expect(oauthFetchForServer(undefined)).toBe(fetch);
  });

  it('refuses http endpoints and hosts that resolve to private addresses before sending anything', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const pinned = createCatalogOAuthFetch({
      fetchImpl: fetchImpl as unknown as typeof fetch,
      lookup: async (host) => (host === 'auth.example.com' ? ['10.0.0.7'] : ['93.184.216.34']),
    });
    await expect(pinned('http://mcp.example.com/.well-known/oauth-protected-resource')).rejects.toThrow(/https/);
    await expect(pinned('https://auth.example.com/.well-known/oauth-authorization-server')).rejects.toThrow(/public addresses/);
    await expect(pinned('https://localhost./token')).rejects.toThrow(/public addresses/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('sends allowed requests through a pinned dispatcher without following redirects', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}));
    const pinned = createCatalogOAuthFetch({ fetchImpl: fetchImpl as unknown as typeof fetch, lookup: publicLookup });
    await pinned('https://auth.example.com/token', { method: 'POST', body: 'grant_type=x' });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit & { dispatcher?: unknown }];
    expect(url).toBe('https://auth.example.com/token');
    expect(init.redirect).toBe('error');
    expect(init.method).toBe('POST');
    expect(init.dispatcher).toBeDefined();
  });

  it('refuses the connection when the host rebinds to a private address after the check', async () => {
    const connectLookup = ((_host: string, opts: unknown, cb?: (...args: unknown[]) => void) => {
      const callback = (typeof opts === 'function' ? opts : cb) as (...args: unknown[]) => void;
      const all = typeof opts === 'object' && opts !== null && (opts as { all?: boolean }).all;
      if (all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
      else callback(null, '127.0.0.1', 4);
    }) as never;
    // The pre-check sees a public answer; the connect-time lookup sees 127.0.0.1.
    const pinned = createCatalogOAuthFetch({ lookup: publicLookup, connectLookup });
    const err = await pinned('https://auth.rebind.test/.well-known/oauth-authorization-server').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    const causes: string[] = [];
    for (let e: unknown = err; e instanceof Error; e = (e as { cause?: unknown }).cause) causes.push(e.message);
    expect(causes.join(' | ')).toMatch(/non-public address: 127\.0\.0\.1/);
  });

  it('stops OAuth discovery when the issuer named by the server resolves privately', async () => {
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'od-mcp-catalog-oauth-'));
    try {
      const fetchImpl = vi.fn(async (input: unknown) => {
        const url = String(input);
        if (url.includes('oauth-protected-resource')) {
          return jsonResponse({ resource: 'https://mcp.example.com/mcp', authorization_servers: ['https://auth.internal-issuer.example'] });
        }
        return jsonResponse({
          issuer: 'https://auth.internal-issuer.example',
          authorization_endpoint: 'https://auth.internal-issuer.example/authorize',
          token_endpoint: 'https://auth.internal-issuer.example/token',
          registration_endpoint: 'https://auth.internal-issuer.example/register',
        });
      });
      const pinned = createCatalogOAuthFetch({
        fetchImpl: fetchImpl as unknown as typeof fetch,
        lookup: async (host) => (host === 'auth.internal-issuer.example' ? ['192.168.10.2'] : ['93.184.216.34']),
      });
      await expect(beginAuth({
        serverId: 'weather',
        serverUrl: 'https://mcp.example.com/mcp',
        redirectUri: 'http://127.0.0.1:7456/api/mcp/oauth/callback',
        dataDir,
        fetchImpl: pinned,
      })).rejects.toThrow(/could not discover OAuth metadata/);
      const contacted = fetchImpl.mock.calls.map(([u]) => new URL(String(u)).hostname);
      expect(contacted.length).toBeGreaterThan(0);
      expect(contacted.every((h) => h === 'mcp.example.com')).toBe(true);
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe('MCP catalog routes', () => {
  let servers: http.Server[] = [];
  let dataDir: string;

  beforeEach(() => {
    dataDir = mkdtempSync(path.join(os.tmpdir(), 'od-mcp-catalog-routes-'));
  });

  afterEach(async () => {
    await Promise.all(servers.map((s) => new Promise((resolve) => s.close(resolve))));
    servers = [];
    rmSync(dataDir, { recursive: true, force: true });
  });

  function httpDeps(sameOrigin = true) {
    return {
      isLocalSameOrigin: () => sameOrigin,
      resolvedPortRef: { current: 0 },
      sendApiError: (res: express.Response, status: number, code: string, message: string) =>
        res.status(status).json({ error: { code, message } }),
    } as never;
  }

  async function listen(app: express.Express): Promise<string> {
    const server = http.createServer(app);
    servers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  const stubCatalog: McpCatalogService = {
    source: { url: OFFICIAL_MCP_REGISTRY_URL, official: true },
    list: vi.fn(async (q) => ({
      source: { url: OFFICIAL_MCP_REGISTRY_URL, official: true },
      servers: [],
      nextCursor: q.search,
      fetchedAt: 1,
      stale: false,
      unavailable: false,
    })),
  };

  it('returns 404 when the catalog is off', async () => {
    const app = express();
    registerMcpCatalogRoutes(app, { http: httpDeps(), mcpCatalog: null });
    const res = await fetch(`${await listen(app)}/api/mcp/catalog`);
    expect(res.status).toBe(404);
  });

  it('passes the parsed query to the catalog service', async () => {
    const app = express();
    registerMcpCatalogRoutes(app, { http: httpDeps(), mcpCatalog: stubCatalog });
    const res = await fetch(`${await listen(app)}/api/mcp/catalog?search=github&limit=5`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ nextCursor: 'github' });
    expect(stubCatalog.list).toHaveBeenCalledWith({ search: 'github', cursor: '', limit: 5 });
  });

  it('rejects cross-origin requests', async () => {
    const app = express();
    registerMcpCatalogRoutes(app, { http: httpDeps(false), mcpCatalog: stubCatalog });
    const res = await fetch(`${await listen(app)}/api/mcp/catalog`);
    expect(res.status).toBe(403);
  });

  it('tells the servers endpoint whether the catalog is available', async () => {
    for (const [catalog, expected] of [[stubCatalog, true], [null, false]] as const) {
      const app = express();
      registerMcpRoutes(app, {
        http: httpDeps(),
        paths: { RUNTIME_DATA_DIR: dataDir, OD_BIN: '', PROJECTS_DIR: dataDir } as never,
        mcp: { pendingAuth: {}, daemonUrlRef: { current: '' }, inheritedEnvironment: () => ({}) },
        mcpCatalog: catalog,
      });
      const res = await fetch(`${await listen(app)}/api/mcp/servers`);
      expect(await res.json()).toMatchObject({ servers: [], catalogEnabled: expected });
    }
  });
});
