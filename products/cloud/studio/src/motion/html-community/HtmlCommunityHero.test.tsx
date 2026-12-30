// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MCP_STATUS_API } from '../../../../shared/mcp-http';
import { I18nProvider } from '../../i18n/I18n';
import { HtmlCommunityHero } from './HtmlCommunityHero';

const integration = vi.hoisted(() => ({ info: null as unknown }));
vi.mock('../useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: integration.info, failed: false }) }));

const LOCAL_ENDPOINT = 'https://local.example.test/custom-mcp';
let root: Root;
let host: HTMLDivElement;
let request: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  request = vi.fn(async () => Response.json({ publicEndpoint: LOCAL_ENDPOINT, authRequired: false }));
  vi.stubGlobal('fetch', request);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function openMcpDialog() {
  const noop = () => {};
  await act(async () => {
    root.render(
      <I18nProvider initialLocale="en">
        <HtmlCommunityHero
          hasDetailOpen={false} dragging={false} mcpModalOpen
          onDragOver={noop} onDragLeave={noop} onDropFiles={noop} onSelectFiles={noop} onOpenProfile={noop}
          onOpenUpload={noop} onOpenPasteUpload={noop} onOpenMcpModal={noop} onCloseMcpModal={noop} onOpenMcpSettings={noop}
        />
      </I18nProvider>,
    );
  });
}
const statusRequests = () => request.mock.calls.filter(([url]) => String(url).includes(MCP_STATUS_API));

it('uses the cloud MCP address without asking for a local server status', async () => {
  const url = 'https://cloud.example.test/mcp';
  integration.info = { deployment: { type: 'cloud' }, transport: { type: 'streamable-http', url, auth: {} }, tools: [] };
  await openMcpDialog();
  expect(statusRequests()).toEqual([]);
  expect(document.body.textContent).toContain(url);
});

it('still reads the status from a local server', async () => {
  integration.info = { transport: { type: 'stdio', command: 'node', args: [], env: {} }, tools: [] };
  await openMcpDialog();
  expect(statusRequests()).toHaveLength(1);
  expect(document.body.textContent).toContain(LOCAL_ENDPOINT);
});
