// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { McpCatalogEntry, McpCatalogResponse } from '@open-design/contracts';
import { McpClientSection } from '../../src/components/McpClientSection';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const REMOTE_ENTRY: McpCatalogEntry = {
  name: 'com.example/weather',
  suggestedId: 'weather',
  title: 'Weather',
  description: 'Forecasts for any city.',
  version: '1.0.0',
  status: 'active',
  repositoryUrl: 'https://github.com/example/weather',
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
};

const LOCAL_ENTRY: McpCatalogEntry = {
  name: 'io.github.example/files',
  suggestedId: 'files',
  title: 'Files',
  description: '<img src=x onerror=alert(1)> Local files.',
  version: '2.1.0',
  status: 'deprecated',
  install: [
    {
      kind: 'package',
      transport: 'stdio',
      registryType: 'npm',
      command: 'npx',
      args: ['-y', '@example/files-mcp@2.1.0'],
      envFields: [
        { key: 'FILES_TOKEN', required: true, secret: true },
        { key: 'FILES_ROOT', defaultValue: '/tmp' },
      ],
    },
  ],
};

function catalogPage(overrides: Partial<McpCatalogResponse> = {}): McpCatalogResponse {
  return {
    servers: [REMOTE_ENTRY, LOCAL_ENTRY],
    nextCursor: null,
    source: { url: 'https://registry.modelcontextprotocol.io', official: true },
    fetchedAt: 1_700_000_000_000,
    stale: false,
    unavailable: false,
    ...overrides,
  };
}

interface Setup {
  catalogEnabled?: boolean;
  catalog?: (url: string) => Response | Promise<Response>;
}

function setup({ catalogEnabled = true, catalog = () => jsonResponse(catalogPage()) }: Setup = {}) {
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    if (url.endsWith('/api/mcp/servers') && init?.method === 'PUT') {
      const body = JSON.parse(String(init.body));
      return jsonResponse({ servers: body.servers, templates: [], catalogEnabled });
    }
    if (url.endsWith('/api/mcp/servers')) {
      return jsonResponse({
        servers: [{ id: 'weather', transport: 'http', enabled: true, url: 'https://other.example.com/mcp' }],
        templates: [],
        catalogEnabled,
      });
    }
    if (url.startsWith('/api/mcp/catalog')) return catalog(url);
    if (url.startsWith('/api/mcp/oauth/status')) return jsonResponse({ connected: false });
    return jsonResponse({});
  });
  vi.stubGlobal('fetch', fetchMock);
  render(<McpClientSection />);
  const putCalls = () =>
    fetchMock.mock.calls.filter(([, init]) => (init as RequestInit | undefined)?.method === 'PUT');
  return { fetchMock, putCalls };
}

async function openCatalog() {
  fireEvent.click(await screen.findByRole('button', { name: /Add server/i }));
  fireEvent.click(screen.getByRole('tab', { name: /Browse catalog/i }));
}

describe('McpClientSection online catalog', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('hides the catalog entry when the daemon reports it disabled', async () => {
    setup({ catalogEnabled: false });
    fireEvent.click(await screen.findByRole('button', { name: /Add server/i }));
    expect(screen.getByText('Pick a template')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Browse catalog/i })).toBeNull();
  });

  it('lists entries with remote, local and deprecated badges as plain text', async () => {
    setup();
    await openCatalog();

    const weather = await screen.findByRole('button', { name: /Weather/ });
    expect(within(weather).getByText('Remote')).toBeTruthy();
    const files = screen.getByRole('button', { name: /Files/ });
    expect(within(files).getByText('Runs locally')).toBeTruthy();
    expect(within(files).getByText('Deprecated')).toBeTruthy();
    expect(within(files).getByText(/<img src=x onerror=alert\(1\)>/)).toBeTruthy();
    expect(document.querySelector('img[src="x"]')).toBeNull();
    expect(screen.getByText(/Data from the Official MCP Registry/)).toBeTruthy();
  });

  it('prefills a remote server with empty secrets and saves nothing until Save', async () => {
    const { putCalls } = setup();
    await openCatalog();

    fireEvent.click(await screen.findByRole('button', { name: /Weather/ }));
    expect(screen.getByRole('note').textContent).toMatch(/Third-party server, not reviewed by Open Design/);
    expect(screen.getByText('Authorization')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Install$/ }));

    const notice = await screen.findByText(/From the catalog: com.example\/weather/);
    expect(notice.closest('[role="note"]')?.textContent).toMatch(/not reviewed by Open Design/);
    expect((screen.getByLabelText('ID') as HTMLInputElement).value).toBe('weather-2');
    expect((screen.getByLabelText('URL') as HTMLInputElement).value).toBe('https://mcp.example.com/mcp');
    expect((screen.getByLabelText('Headers (KEY=VALUE)') as HTMLTextAreaElement).value).toBe(
      'Authorization=\nX-Region=eu',
    );
    expect((screen.getByLabelText('OAuth mode') as HTMLSelectElement).value).toBe('none');
    expect(putCalls()).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
    await waitFor(() => expect(putCalls()).toHaveLength(1));
    const saved = JSON.parse(String((putCalls()[0]![1] as RequestInit).body)).servers;
    expect(saved[1]).toEqual({
      id: 'weather-2',
      label: 'Weather',
      origin: 'catalog',
      transport: 'http',
      enabled: true,
      authMode: 'none',
      url: 'https://mcp.example.com/mcp',
      // Empty values are dropped by the daemon's sanitizer, same as a
      // template's blank fields.
      headers: { Authorization: '', 'X-Region': 'eu' },
    });
  });

  it('prefills a stdio package and warns that it runs a local process', async () => {
    const { putCalls } = setup();
    await openCatalog();

    fireEvent.click(await screen.findByRole('button', { name: /Files/ }));
    expect(screen.getByText(/Runs a local process \(npx\) on this machine/)).toBeTruthy();
    expect(screen.getByText(/marked it as deprecated/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /^Install$/ }));

    await screen.findByText(/From the catalog: io.github.example\/files/);
    expect((screen.getByLabelText('Command') as HTMLInputElement).value).toBe('npx');
    expect((screen.getByLabelText('Args') as HTMLInputElement).value).toBe('-y @example/files-mcp@2.1.0');
    expect((screen.getByLabelText('Env (KEY=VALUE)') as HTMLTextAreaElement).value).toBe(
      'FILES_TOKEN=\nFILES_ROOT=/tmp',
    );
    expect(screen.getAllByText(/Runs a local process \(npx\)/).length).toBeGreaterThan(0);
    expect(putCalls()).toHaveLength(0);
  });

  it('shows an unavailable state and keeps the built-in templates reachable', async () => {
    setup({ catalog: () => jsonResponse(catalogPage({ servers: [], fetchedAt: null, unavailable: true })) });
    await openCatalog();

    expect(await screen.findByText(/Catalog unavailable/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Pick a template/i }));
    expect(screen.getByRole('button', { name: /Custom server/i })).toBeTruthy();
  });

  it('says when results come from the cache', async () => {
    setup({ catalog: () => jsonResponse(catalogPage({ stale: true })) });
    await openCatalog();
    expect(await screen.findByText(/Registry unreachable. Showing results cached on/)).toBeTruthy();
  });

  it('hides the catalog when the route answers 404', async () => {
    setup({ catalog: () => jsonResponse({ error: { code: 'NOT_FOUND' } }, 404) });
    await openCatalog();
    await waitFor(() => expect(screen.queryByRole('tab', { name: /Browse catalog/i })).toBeNull());
    expect(screen.getByText('Pick a template')).toBeTruthy();
  });

  it('loads the next page with the cursor', async () => {
    const pages = [
      catalogPage({ servers: [REMOTE_ENTRY], nextCursor: 'page-2' }),
      catalogPage({ servers: [LOCAL_ENTRY], nextCursor: null }),
    ];
    const { fetchMock } = setup({ catalog: () => jsonResponse(pages.shift()) });
    await openCatalog();

    fireEvent.click(await screen.findByRole('button', { name: /Load more/i }));
    expect(await screen.findByRole('button', { name: /Files/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Weather/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Load more/i })).toBeNull();
    const catalogUrls = fetchMock.mock.calls
      .map(([input]) => String(input))
      .filter((u) => u.startsWith('/api/mcp/catalog'));
    expect(catalogUrls[1]).toContain('cursor=page-2');
  });

  it('re-enables Load more when a new search starts while a page is loading', async () => {
    setup({
      catalog: (url) => {
        if (url.includes('cursor=')) return new Promise<Response>(() => {});
        return jsonResponse(catalogPage({ servers: [REMOTE_ENTRY], nextCursor: 'page-2' }));
      },
    });
    await openCatalog();

    fireEvent.click(await screen.findByRole('button', { name: /Load more/i }));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: /Loading/i }) as HTMLButtonElement).disabled).toBe(true),
    );

    fireEvent.change(screen.getByRole('searchbox', { name: /Search the catalog/i }), {
      target: { value: 'weather' },
    });
    const more = await screen.findByRole('button', { name: /Load more/i }, { timeout: 2000 });
    expect((more as HTMLButtonElement).disabled).toBe(false);
  });

  it('keeps loaded results when the next page is unavailable', async () => {
    const pages = [
      catalogPage({ servers: [REMOTE_ENTRY], nextCursor: 'page-2' }),
      catalogPage({ servers: [], nextCursor: null, fetchedAt: null, unavailable: true }),
    ];
    setup({ catalog: () => jsonResponse(pages.shift() ?? catalogPage({ servers: [LOCAL_ENTRY], nextCursor: null })) });
    await openCatalog();

    fireEvent.click(await screen.findByRole('button', { name: /Load more/i }));
    expect(await screen.findByText(/Couldn't load more results/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Weather/ })).toBeTruthy();
    expect(screen.queryByText(/Catalog unavailable/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Load more/i }));
    expect(await screen.findByRole('button', { name: /Files/ })).toBeTruthy();
    expect(screen.queryByText(/Couldn't load more results/)).toBeNull();
  });
});
