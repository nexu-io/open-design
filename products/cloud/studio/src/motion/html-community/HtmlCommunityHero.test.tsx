// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { htmlPublishTool } from '../../../../shared/html-community-mcp';
import { buildCloudIntegrationInfo } from '../../../../shared/integration';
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
  vi.unstubAllEnvs();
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

it('defaults to the full prompt after discovery unless the user has selected another tab', async () => {
  vi.stubEnv('HTML_COMMUNITY_ENABLED', 'true');
  const options = { publicOrigin: 'https://studio.example.test', version: '1', authMode: 'oidc' as const };
  integration.info = buildCloudIntegrationInfo({ ...options, tools: [] });
  await openMcpDialog();
  const active = () => document.querySelector('.om-html-mcp-tab[data-active]')?.textContent;
  expect(active()).toBe('Cloud Remote MCP');

  integration.info = buildCloudIntegrationInfo({ ...options, tools: [htmlPublishTool] });
  await openMcpDialog();
  expect(active()).toBe('Full Agent Prompt');
  const prompt = document.querySelector('.om-html-mcp-code')?.textContent;
  expect(prompt).toContain(options.publicOrigin + '/mcp');
  expect(prompt).toContain('open the browser so I can sign in with OAuth');

  const cli = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-html-mcp-tab'))
    .find(tab => tab.textContent === 'CLI One-Liner');
  await act(async () => cli?.click());
  await openMcpDialog();
  expect(active()).toBe('CLI One-Liner');
});

it('clears the remote JSON copy confirmation when discovery switches to the full prompt', async () => {
  vi.stubEnv('HTML_COMMUNITY_ENABLED', 'true');
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText }, userAgent: navigator.userAgent });
  const options = { publicOrigin: 'https://studio.example.test', version: '1', authMode: 'oidc' as const };
  integration.info = buildCloudIntegrationInfo({ ...options, tools: [] });
  await openMcpDialog();
  const remote = document.querySelector('.om-html-mcp-code')?.textContent;
  const copy = Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Copy');
  await act(async () => copy?.click());
  expect(writeText).toHaveBeenCalledWith(remote);
  expect(copy?.textContent).toBe('Copied');

  integration.info = buildCloudIntegrationInfo({ ...options, tools: [htmlPublishTool] });
  await openMcpDialog();
  expect(document.querySelector('.om-html-mcp-tab[data-active]')?.textContent).toBe('Full Agent Prompt');
  expect(copy?.textContent).toBe('Copy');
});
