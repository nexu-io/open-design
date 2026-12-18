import { closeSync, openSync, readSync } from 'node:fs';
import { parseArgs, promisify, TextDecoder } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport, StreamableHTTPError } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { DesignMcpTools, DesignMcpWriteInput } from '@open-design/contracts';

const help = `Usage:
  od design-entry state --token-fd 3 [--json]
  od design-entry read --token-fd 3 [--json]
  od design-entry write --token-fd 3 --request-id <uuid-v4> --expected-revision <revision> --path <entry> --prompt-file <path|-> [--json]

Supply the raw Design Test PAT on a private descriptor (3 or higher).
Without --json, read writes raw UTF-8 text to piped stdout without adding a newline.
Write reads exact UTF-8 text from a file or stdin. Save the request ID before writing.
Reuse the same ID and input after a lost response. Read again before resolving a revision conflict.`;

const tools = { state: 'design_get_state', read: 'design_read_entry', write: 'design_write_entry' } as const satisfies Record<string, keyof DesignMcpTools>;

class PayloadTooLarge extends Error {}

// Bound both pipes and regular files before allocating or decoding untrusted input.
function readInput(source: string | number, kind: 'token' | 'content') {
  const limit = kind === 'token' ? 52 : 262144;
  const fd = typeof source === 'number' ? source : openSync(source, 'r');
  try {
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length <= limit) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > limit && kind === 'content') throw new PayloadTooLarge();
    if (!length || length > limit) throw new Error();
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, length));
  } finally {
    if (typeof source === 'string') closeSync(fd);
  }
}

function parse(args: string[]) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    'token-fd': { type: 'string' }, 'request-id': { type: 'string' }, 'expected-revision': { type: 'string' },
    path: { type: 'string' }, 'prompt-file': { type: 'string' }, json: { type: 'boolean' },
  } });
  const [action] = positionals;
  const fd = values['token-fd'];
  if (positionals.length !== 1 || (action !== 'read' && action !== 'write' && action !== 'state') ||
      !fd || !/^[1-9]\d*$/.test(fd) || Number(fd) < 3 || !Number.isSafeInteger(Number(fd))) throw new Error();
  const { path, 'prompt-file': file, 'request-id': requestId, 'expected-revision': expectedRevision } = values;
  const bearer = readInput(Number(fd), 'token').replace(/\r?\n$/, '');
  if (!/^od_mcp_[\w-]{43}$/.test(bearer)) throw new Error();
  let input: DesignMcpWriteInput | Record<string, never> = {};
  if (action === 'write') {
    if (!file || !path || !requestId || !expectedRevision) throw new Error();
    const content = readInput(file === '-' ? 0 : file, 'content');
    input = { requestId, expectedRevision, path, content };
    if (content.includes('\0') || JSON.stringify(input).includes(bearer)) throw new Error();
  } else if ([file, path, requestId, expectedRevision].some(value => value !== undefined)) throw new Error();
  return { action, input, bearer } as const;
}

function success(action: keyof typeof tools, data: Record<string, unknown>, request: string | undefined) {
  const { projectId, versionId, revision, path, content, requestId, idempotentReplay,
    entryPath, headRevision, currentVersionId, versionCount } = data;
  if (typeof projectId !== 'string' || !projectId) throw new Error();
  if (action === 'state') {
    if (typeof entryPath !== 'string' || typeof headRevision !== 'string' || !Number.isSafeInteger(versionCount) ||
        (currentVersionId !== null && typeof currentVersionId !== 'string')) throw new Error();
    return { projectId, entryPath, headRevision, currentVersionId, versionCount };
  }
  if (typeof versionId !== 'string' || typeof revision !== 'string') throw new Error();
  if (action === 'read') {
    if (typeof path !== 'string' || typeof content !== 'string') throw new Error();
    return { projectId, versionId, revision, path, content };
  }
  if (!request || requestId !== request || typeof idempotentReplay !== 'boolean') throw new Error();
  return { projectId, requestId, versionId, revision, idempotentReplay };
}

function retryDelay(header: string | null) {
  if (!header) return;
  if (/^\d+$/.test(header)) {
    const ms = Number(header) * 1000;
    return Number.isSafeInteger(ms) ? ms : undefined;
  }
  const date = new Date(header);
  if (date.toUTCString() === header && Number.isFinite(date.getTime())) return Math.max(0, date.getTime() - Date.now());
}

export async function runDesignEntry(args: string[]) {
  if (!args.length || args.includes('--help') || args.includes('-h')) return console.log(help);
  const json = args.includes('--json');
  const client = new Client({ name: 'od-design-entry', version: '1' });
  let failure = 'INVALID_ARGUMENT';
  let rateLimitDelay: number | undefined;
  function fail(code: string, retryable = false, retryAfterMs?: number) {
    process.exitCode = 1;
    const error = { code, retryable, ...(retryAfterMs !== undefined && { retryAfterMs }) };
    if (json) console.log(JSON.stringify({ error }));
    else console.error('Design entry failed:', code, retryAfterMs === undefined ? '' : 'Retry after ' + retryAfterMs + ' ms.');
  }
  try {
    const { action, input, bearer } = parse(args);
    failure = 'SERVICE_UNAVAILABLE';
    const transport = new StreamableHTTPClientTransport(new URL('https://open-design-cloud.powerformer.net/mcp'), {
      requestInit: { headers: { authorization: 'Bearer ' + bearer } },
      // This endpoint is stateless and POST-only. Skip the SDK's optional SSE probe.
      fetch: async (url, init) => {
        if (init?.method !== 'POST') return new Response(null, { status: 405 });
        const response = await fetch(url, { ...init, redirect: 'error' });
        if (response.ok) return response;
        // The SDK otherwise embeds the upstream body in the exception and drops Retry-After.
        if (response.status === 429) rateLimitDelay = retryDelay(response.headers.get('retry-after'));
        await response.body?.cancel().catch(() => {});
        throw new StreamableHTTPError(response.status, 'Request failed');
      },
    });
    // SDK 1.29's concrete sessionId getter includes undefined, unlike its optional interface property.
    await client.connect(transport as Parameters<Client['connect']>[0]);
    const result = await client.callTool({ name: tools[action], arguments: { ...input } });
    const data = result.structuredContent;
    if (!data || typeof data !== 'object') throw new Error();
    if (result.isError) {
      const { code, retryable, retryAfterMs } = (data as Record<string, unknown>).error as Record<string, unknown>;
      if (typeof code !== 'string' || !/^[A-Z_]{1,48}$/.test(code)) throw new Error();
      return fail(code, retryable === true, retryable === true && typeof retryAfterMs === 'number' &&
        Number.isSafeInteger(retryAfterMs) && retryAfterMs >= 0 ? retryAfterMs : undefined);
    }
    const output = success(action, data as Record<string, unknown>, input.requestId);
    const serialized = JSON.stringify(output);
    if (serialized.includes(bearer)) throw new Error();
    // cli.ts exits immediately after the handler. Drain large writes to pipes first.
    const text = !json && !process.stdout.isTTY && 'content' in output ? output.content : serialized + '\n';
    await promisify(process.stdout.write.bind(process.stdout))(text);
  } catch (error) {
    // Transport and argument errors can include secrets or the entire upstream body.
    if (error instanceof PayloadTooLarge) return fail('PAYLOAD_TOO_LARGE');
    if (error instanceof StreamableHTTPError && error.code === 429) return fail('HTTP_429', true, rateLimitDelay);
    fail(error instanceof StreamableHTTPError && error.code ? 'HTTP_' + error.code : failure);
  } finally {
    await client.close().catch(() => {});
  }
}
