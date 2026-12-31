import { htmlPublishTool } from '../../../../shared/html-community-mcp';
import { htmlCommunityAvailable } from '../../utils/htmlCommunityAvailable';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import type { Translate } from '../../i18n/I18n';
import { currentProductId } from '../../../../shared/product-identity';
import { buildCloudIntegrationInfo, integrationConfig, manualConnection, type IntegrationInfo } from '../../../../shared/integration';
import { buildRemoteMcpConfigs, MCP_HTTP_PATH, type McpHttpStatus } from '../../../../shared/mcp-http';

export type HtmlMcpTabId = 'remote' | 'local' | 'cli' | 'prompt';

function resolveHtmlMcpEndpoint(
  info: IntegrationInfo | null,
  status: McpHttpStatus | null,
): string {
  if (status?.publicEndpoint) return status.publicEndpoint;
  if (info?.transport.type === 'streamable-http') return info.transport.url;
  if (info?.httpTransport?.url) return info.httpTransport.url;
  if (typeof window !== 'undefined' && window.location?.origin) {
    return `${window.location.origin}${MCP_HTTP_PATH}`;
  }
  return `https://apps.open-design.ai${MCP_HTTP_PATH}`;
}

export function buildHtmlCommunityMcpSnippets(
  info: IntegrationInfo | null,
  status: McpHttpStatus | null,
  translate?: Translate,
): {
  endpoint: string;
  authRequired: boolean;
  remote: string;
  local: string;
  cli: string;
  prompt: string;
} {
  const endpoint = resolveHtmlMcpEndpoint(info, status);
  // The cloud shell can open the dialog before integration metadata arrives.
  const cloudInfo = !info && !status && getCachedCloudDisklessMode()
    ? buildCloudIntegrationInfo({
        publicOrigin: new URL(endpoint).origin,
        product: currentProductId(),
        version: '',
        authMode: 'oidc',
        tools: [],
      })
    : info?.transport.type === 'streamable-http' ? info : null;
  const authRequired = status?.authRequired ?? info?.httpTransport?.authRequired ?? Boolean(cloudInfo);
  const connect = 'Connect to the cloud MCP endpoint at {endpoint}. If needed, open the browser so I can sign in with OAuth.';
  const prompt = cloudInfo && htmlCommunityAvailable() && cloudInfo.tools.some(tool => tool.name === htmlPublishTool.name)
    ? [
        translate ? translate(connect, { endpoint }) : connect.replace('{endpoint}', endpoint),
        'Check tools/list for opendesign_publish. Ask me which file or directory to publish and how it should be shared.',
        htmlPublishTool.description,
        'Use the temporary upload URL only at this origin. Never ask for credentials. Stop on decline and report the final link and moderation status.',
      ].join('\n\n')
    : '';
  if (!status && cloudInfo) {
    return {
      endpoint,
      authRequired,
      remote: integrationConfig(cloudInfo, 'mcp').text.trim(),
      local: '',
      cli: manualConnection(cloudInfo, 'claude', 'en', translate),
      prompt,
    };
  }
  const remoteConfigs = status?.configs ?? buildRemoteMcpConfigs(endpoint);
  const local = info?.transport.type === 'stdio'
    ? integrationConfig(info, 'mcp').text.trim()
    : '';

  return {
    endpoint,
    authRequired,
    remote: remoteConfigs.streamableHttpJson,
    local,
    cli: remoteConfigs.claudeCli,
    prompt,
  };
}
