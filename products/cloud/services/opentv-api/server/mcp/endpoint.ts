import { McpSetupError } from './hosts.ts';

export function validateLoopbackMcpEndpoint(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new McpSetupError('MCP_ENDPOINT_INVALID', `Invalid MCP endpoint URL: ${rawUrl}`, 400);
  }
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);
  if (
    parsed.protocol !== 'http:' ||
    !allowedHosts.has(parsed.hostname.toLowerCase()) ||
    parsed.pathname !== '/mcp' ||
    parsed.search ||
    parsed.hash
  ) {
    throw new McpSetupError(
      'MCP_ENDPOINT_INVALID',
      'Only loopback http://127.0.0.1:<port>/mcp or http://localhost:<port>/mcp endpoints are allowed.',
      400,
    );
  }
  return parsed.toString();
}
