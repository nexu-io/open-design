// @vitest-environment jsdom
import messages from '../../i18n/html-community-ui.json';
import { afterEach, expect, it, vi } from 'vitest';
import { buildRemoteMcpConfigs } from '../../../../shared/mcp-http';
import { buildCloudIntegrationInfo, integrationConfig } from '../../../../shared/integration';
import { htmlPublishTool, htmlWorkflow } from '../../../../shared/html-community-mcp';
import { buildHtmlCommunityMcpSnippets } from './htmlCommunityMcp';

afterEach(() => { vi.unstubAllEnvs(); });

it('shows the HTML workflow only for a cloud connection that advertises the tool', () => {
  const options = { publicOrigin: 'https://studio.example.test', version: '1', authMode: 'oidc' as const };
  const cloud = (tools: typeof htmlPublishTool[]) =>
    buildHtmlCommunityMcpSnippets(buildCloudIntegrationInfo({ ...options, tools }), null);
  vi.stubEnv('HTML_COMMUNITY_ENABLED', 'false');
  expect(cloud([htmlPublishTool]).prompt).toBe('');
  vi.stubEnv('HTML_COMMUNITY_ENABLED', 'true');
  expect(cloud([]).prompt).toBe('');
  const snippets = cloud([htmlPublishTool]);
  expect(snippets.prompt).toContain(snippets.endpoint);
  expect(snippets.prompt).toContain('open the browser so I can sign in with OAuth');
  expect(snippets.prompt).toContain(htmlWorkflow.uri);
  expect(snippets.prompt).toContain('PUT raw bytes once');
  expect(snippets.prompt).toContain('No auth header');
  expect(snippets.prompt).not.toMatch(/Bearer|configured upload credentials/i);
  expect(snippets.endpoint).toBe(options.publicOrigin + '/mcp');
  expect(snippets.authRequired).toBe(true);
  for (const action of ['prepare_upload', 'publish', 'list', 'status', 'submit', 'withdraw', 'approvalUrl', 'approvalId']) {
    expect(snippets.prompt).toContain(action);
  }
});

it('describes temporary uploads in every HTML community locale', () => {
  for (const locale of Object.values(messages)) {
    expect(locale['Sign in through your cloud MCP client. Each upload uses a temporary, single-use URL.']).toBeTruthy();
    expect(locale['Connect to the cloud MCP endpoint at {endpoint}. If needed, open the browser so I can sign in with OAuth.']).toContain('{endpoint}');
    expect(locale['MCP sign-in required']).toBeTruthy();
    expect(locale['MCP sign-in optional']).toBeTruthy();
    expect(JSON.stringify(locale)).not.toMatch(/Bearer/i);
  }
});

it('uses OAuth discovery for both cloud setup tabs and includes the client sign-in step', () => {
  const info = buildCloudIntegrationInfo({
    product: 'opengame', publicOrigin: 'https://apps.open-design.ai', version: '1', authMode: 'oidc', tools: [],
  });
  const { remote, cli } = buildHtmlCommunityMcpSnippets(info, null);
  const url = 'https://apps.open-design.ai/mcp';
  expect(JSON.parse(remote)).toEqual({ mcpServers: { opendesign: { type: 'http', url } } });
  expect(cli).toContain(`claude mcp add --transport http --scope user opendesign '${url}'`);
  expect(cli).toContain('Run claude, enter /mcp, and select opendesign to sign in.');
  for (const snippet of [remote, cli]) {
    expect(snippet).not.toMatch(/Authorization|Bearer|YOUR_OM_MCP_TOKEN|OPENMOTION_TOKEN|--header/i);
  }
});

it('preserves local gateway snippets with and without an issued token', () => {
  const endpoint = 'https://local.example.test/mcp';
  const info = {
    name: 'OpenMotion', version: '1', previewUrl: '', dataDirectory: '', tools: [],
    transport: { type: 'stdio' as const, command: 'node', args: ['mcp'], env: {} },
    httpTransport: { type: 'streamable-http' as const, url: endpoint, authScheme: 'bearer' as const, authRequired: true },
  };
  const configs = buildRemoteMcpConfigs(endpoint, 'fixture-token');
  const status = {
    endpoint, publicEndpoint: endpoint, authRequired: true, activeSessions: 0, protocolVersions: [], tokens: [], configs,
  };
  for (const gateway of [null, status]) {
    const snippets = buildHtmlCommunityMcpSnippets(info, gateway);
    const expected = gateway?.configs ?? buildRemoteMcpConfigs(endpoint);
    expect(snippets.remote).toBe(expected.streamableHttpJson);
    expect(snippets.cli).toBe(expected.claudeCli);
    expect(snippets.local).toBe(integrationConfig(info, 'mcp').text.trim());
  }
});

it('avoids a token placeholder while the cloud shell waits for integration metadata', () => {
  const runtime = document.createElement('meta');
  runtime.name = 'openmotion-runtime';
  runtime.content = 'cloud-diskless';
  document.head.append(runtime);
  try {
    const { remote, cli, authRequired } = buildHtmlCommunityMcpSnippets(null, null);
    expect(authRequired).toBe(true);
    expect(remote + cli).not.toMatch(/Authorization|Bearer|YOUR_OM_MCP_TOKEN/i);
  } finally {
    runtime.remove();
  }
});
