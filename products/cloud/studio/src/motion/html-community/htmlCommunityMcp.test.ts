import { expect, it } from 'vitest';
import { buildCloudIntegrationInfo } from '../../../../shared/integration';
import { htmlPublishTool, htmlWorkflow } from '../../../../shared/html-community-mcp';
import { buildHtmlCommunityMcpSnippets } from './htmlCommunityMcp';

it('shows the HTML workflow only for a cloud connection that advertises the tool', () => {
  const options = { publicOrigin: 'https://studio.example.test', version: '1', authMode: 'oidc' as const };
  const cloud = (tools: typeof htmlPublishTool[]) =>
    buildHtmlCommunityMcpSnippets(buildCloudIntegrationInfo({ ...options, tools }), null);
  expect(cloud([]).prompt).toBe('');
  const snippets = cloud([htmlPublishTool]);
  expect(snippets.prompt).toContain(htmlWorkflow.uri);
  expect(snippets.endpoint).toBe(options.publicOrigin + '/mcp');
  expect(snippets.authRequired).toBe(true);
  for (const action of ['prepare_upload', 'publish', 'list', 'status', 'submit', 'withdraw', 'approvalUrl', 'approvalId']) {
    expect(snippets.prompt).toContain(action);
  }
});
