import type { Readable, Writable } from 'node:stream';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { oauthFetchForServer } from './mcp-registry.js';

interface BridgeTarget {
  url: string;
  transport: 'http' | 'sse';
  headers?: Record<string, string>;
}

/** Relay MCP messages unchanged while the trusted transport owns every outbound socket. */
export async function runCatalogBridge(): Promise<void> {
  return relayCatalogMessages(JSON.parse(process.env.OD_MCP_CATALOG_TARGET ?? '{}'), process.stdin, process.stdout);
}

export async function relayCatalogMessages(
  target: BridgeTarget, input: Readable, output: Writable,
  request = oauthFetchForServer({ origin: 'catalog' }),
): Promise<void> {
  const endpoint = new URL(target.url);
  if (!['http', 'sse'].includes(target.transport) || endpoint.protocol !== 'https:') {
    throw new Error('Invalid catalog transport configuration');
  }
  const options = { fetch: request, requestInit: target.headers ? { headers: target.headers } : {} };
  const remote = target.transport === 'sse'
    ? new SSEClientTransport(endpoint, options)
    : new StreamableHTTPClientTransport(endpoint, options);
  const local = new StdioServerTransport(input, output);
  return new Promise<void>((resolve, reject) => {
    let closed = false;
    const finish = async (failed = false) => {
      if (closed) return;
      closed = true;
      input.off('end', onEnd);
      await Promise.allSettled([local.close(), remote.close()]);
      if (failed) reject(new Error('Catalog MCP connection failed'));
      else resolve();
    };
    const onEnd = () => { void finish(); };
    input.once('end', onEnd);
    local.onclose = remote.onclose = onEnd;
    local.onerror = remote.onerror = () => { void finish(true); };
    let initializeId: string | number | undefined;
    local.onmessage = (message) => {
      if ('method' in message && message.method === 'initialize' && 'id' in message) initializeId = message.id;
      void remote.send(message).catch(() => finish(true));
    };
    remote.onmessage = (message) => {
      if ('result' in message && message.id === initializeId && typeof message.result.protocolVersion === 'string') {
        if (remote instanceof StreamableHTTPClientTransport) remote.setProtocolVersion(message.result.protocolVersion);
      }
      void local.send(message).catch(() => finish(true));
    };
    void remote.start().then(() => closed ? undefined : local.start()).catch(() => finish(true));
  });
}
