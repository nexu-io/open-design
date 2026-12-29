import { supportsChatgptCloud } from '../../../shared/integration-info';
import type { IntegrationHost, IntegrationInfo } from '../../../shared/integration';

export const mcpClients = [
  { id: 'codex', name: 'Codex', brand: 'codex', host: 'codex' },
  { id: 'claude', name: 'Claude Code', brand: 'claude-code', host: 'claude' },
  { id: 'desktop', name: 'Claude Desktop', brand: 'claude-desktop', host: 'mcp' },
  { id: 'cursor', name: 'Cursor', brand: 'cursor-agent', host: 'mcp' },
  { id: 'deepseek', name: 'DeepSeek Harness', brand: 'deepseek', host: 'deepseek' },
  { id: 'chatgpt', name: 'ChatGPT', brand: 'openai', host: 'chatgpt' },
  { id: 'mcp', name: 'Other MCP clients', brand: 'mcp', host: 'mcp' },
] as const satisfies readonly { id: string; name: string; brand: string; host: IntegrationHost }[];

export type McpClient = typeof mcpClients[number]['id'];

type Client = typeof mcpClients[number];

export function supportsLocalConnection(client: Client): client is Exclude<Client, { host: 'chatgpt' }> {
  return client.host !== 'chatgpt';
}

export function supportsConnection(
  client: typeof mcpClients[number],
  info: IntegrationInfo | null | undefined,
): boolean {
  if (client.host !== 'chatgpt') return true;
  return supportsChatgptCloud(info);
}
