import messages from '../../i18n/html-community-ui.json';
import { afterEach, expect, it, vi } from 'vitest';
import { buildCloudIntegrationInfo } from '../../../../shared/integration';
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
    expect(locale['MCP sign-in required']).toBeTruthy();
    expect(locale['MCP sign-in optional']).toBeTruthy();
    expect(JSON.stringify(locale)).not.toMatch(/Bearer/i);
  }
});
