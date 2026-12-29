import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { RuntimeEnv, runtimeEnv, type EnvSource } from '../shared/runtime-env.ts';

/**
 * Exceeds the longest legitimate synchronous tool budget (15m 3D/World scripts and 30m video jobs)
 * while still hard-bounding hung half-open HTTP sockets.
 */
export const DEFAULT_MCP_RELAY_TIMEOUT_MS = 35 * 60_000;

export function resolveMcpRelayTimeoutMs(env?: EnvSource): number {
  const source = env ? new RuntimeEnv(env) : runtimeEnv;
  const parsed = Number.parseInt(source.raw('mcpRelayTimeoutMs') ?? '', 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MCP_RELAY_TIMEOUT_MS;
}

const isMainEntry = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainEntry) {
  const mcpUrl = runtimeEnv.raw('mcpUrl');
  const mcpToken = runtimeEnv.raw('mcpToken');
  const callerSurface = (process.env.OPENGAME_CALLER_SURFACE || process.env.OPENMOTION_CALLER_SURFACE || '').trim();
  const relayTimeoutMs = resolveMcpRelayTimeoutMs();

  if (!mcpUrl || !mcpToken) {
    process.stderr.write(`mcp-http-relay requires ${RuntimeEnv.nameOf('mcpUrl')} and ${RuntimeEnv.nameOf('mcpToken')}\n`);
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  let queue: Promise<void> = Promise.resolve();

  const writeRpcError = (id: unknown, code: number, message: string) => {
    if (id === undefined) return;
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, error: { code, message } }) + '\n');
  };

  const forwardLine = async (line: string) => {
    let payload: any;
    try {
      payload = JSON.parse(line);
    } catch {
      return;
    }
    const hasId = payload && typeof payload === 'object' && payload.id !== undefined;
    try {
      const res = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${mcpToken}`,
          ...(callerSurface ? { 'X-OpenGame-Caller-Surface': callerSurface } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(relayTimeoutMs),
      });
      if (res.status === 202 || !hasId) {
        return;
      }
      const text = await res.text();
      if (!res.ok) {
        writeRpcError(payload.id, -32603, text || `MCP HTTP ${res.status}`);
        return;
      }
      if (!text.trim()) return;
      const parsed = JSON.parse(text);
      process.stdout.write(JSON.stringify(parsed) + '\n');
    } catch (error) {
      writeRpcError(payload?.id, -32603, error instanceof Error ? error.message : 'MCP relay request failed');
    }
  };

  rl.on('line', line => {
    const trimmed = line.trim();
    if (!trimmed) return;
    queue = queue.then(() => forwardLine(trimmed));
  });

  rl.on('close', () => {
    void queue.then(() => process.exit(0));
  });
}
