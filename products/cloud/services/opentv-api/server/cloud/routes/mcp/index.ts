import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  extractRejectedField,
  mapStatusToFailureCode,
  type CloudMonitor,
  type OpenTvFailureCode,
} from '../../metrics.ts';
import { Denied, router, subject } from '../../pilot/access.ts';
import { kernel } from '../../pilot/kernel.ts';
import { media } from '../../pilot/media.ts';
import { credentials } from './credentials.ts';

function content(value: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(value) }] };
}

function extractFieldFromValidationMessage(text: string): string | undefined {
  // `@modelcontextprotocol/sdk` formats Zod issues as `<message> at <dotPath>`.
  const atMatch = /\bat\s+([A-Za-z0-9_.-]{1,128})(?:\s*(?:$|\r?\n))/.exec(text);
  if (atMatch?.[1]) {
    const cleaned = atMatch[1].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128);
    if (cleaned) return cleaned;
  }
  const bracketIndex = text.indexOf('[');
  if (bracketIndex !== -1) {
    try {
      const parsed = JSON.parse(text.slice(bracketIndex)) as Array<{ path?: unknown }>;
      const firstPath = Array.isArray(parsed) ? parsed[0]?.path : undefined;
      if (Array.isArray(firstPath) && firstPath.length > 0) {
        const cleaned = firstPath.map(String).join('.').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128);
        if (cleaned) return cleaned;
      }
    } catch {
      // Fall back to regex extraction when the trailing validation message is non-JSON.
    }
  }
  const pathMatch = /"path"\s*:\s*\[\s*"([^"]+)"/.exec(text);
  if (pathMatch?.[1]) {
    const cleaned = pathMatch[1].replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 128);
    if (cleaned) return cleaned;
  }
  return undefined;
}

function inspectMcpJsonRpcPayload(bodyText: string): {
  readonly failureCode?: OpenTvFailureCode;
  readonly rejectedField?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bodyText);
  } catch {
    return {};
  }
  const messages = Array.isArray(parsed) ? parsed : [parsed];
  for (const item of messages) {
    if (!item || typeof item !== 'object') continue;
    const msg = item as {
      error?: { code?: unknown; message?: unknown };
      result?: { isError?: unknown; content?: Array<{ type?: unknown; text?: unknown }> };
    };
    if (msg.error && typeof msg.error === 'object') {
      const code = msg.error.code;
      const message = typeof msg.error.message === 'string' ? msg.error.message : '';
      if (code === -32602 || code === -32600 || code === -32700) {
        return { failureCode: 'invalid_input', rejectedField: extractFieldFromValidationMessage(message) };
      }
      if (code === -32601) return { failureCode: 'not_found' };
      return { failureCode: 'other' };
    }
    if (msg.result?.isError === true) {
      const firstText = Array.isArray(msg.result.content)
        ? msg.result.content.find((entry) => entry?.type === 'text' && typeof entry.text === 'string')?.text
        : undefined;
      const text = typeof firstText === 'string' ? firstText : '';
      if (/Tool .+ not found/i.test(text)) return { failureCode: 'not_found' };
      if (/Input validation error|Invalid arguments for tool|MCP error -32602/i.test(text)) {
        return { failureCode: 'invalid_input', rejectedField: extractFieldFromValidationMessage(text) };
      }
      return { failureCode: 'other' };
    }
  }
  return {};
}

export function mcp(
  db: Pool,
  env: NodeJS.ProcessEnv,
  monitor?: CloudMonitor,
  request: typeof fetch = fetch,
) {
  return router()
    .route('/', credentials(db))
    .post('/mcp', async (c) => {
      c.set('callerSource', 'external_mcp');
      const activeMonitor = monitor ?? c.get('monitor');
      const recordOutcome = (outcome: 'ok' | 'error', failureCode: OpenTvFailureCode) => {
        c.set('mcpOutcome', { outcome, failureCode });
        if (outcome === 'error' && failureCode !== 'none') c.set('failureCode', failureCode);
        if (!c.get('mcpAccounted')) {
          activeMonitor?.recordMcpRequest({ callerSource: 'external_mcp', outcome, failureCode });
        }
      };

      try {
        const actor = await subject(db, c);
        const { tools, execute } = kernel(db, media(env, request, activeMonitor, 'external_mcp'), actor);
        const transport = new WebStandardStreamableHTTPServerTransport({
          sessionIdGenerator: undefined,
          enableJsonResponse: true,
        });
        const server = new McpServer({ name: 'opentv', version: '1' });
        server.registerTool('project_scope', { description: 'Show the current project and write scope' }, () =>
          content({ projectId: actor.projectId, canWrite: actor.writable }),
        );
        let status = 200;
        let toolFailureCode: OpenTvFailureCode | undefined;
        for (const [name, inputSchema] of Object.entries(tools)) {
          server.registerTool(name, { inputSchema }, async (args: unknown) => {
            try {
              return content(await execute(name, args));
            } catch (error) {
              if (error instanceof z.ZodError) {
                const rejectedField = extractRejectedField(error);
                if (rejectedField) c.set('rejectedField', rejectedField);
                status = 400;
                toolFailureCode = 'invalid_input';
                c.set('failureCode', 'invalid_input');
                return { ...content({ error: 'INVALID_INPUT' }), isError: true };
              }
              if (error instanceof Denied) {
                status = error.status;
                toolFailureCode = mapStatusToFailureCode(error.status, error.message);
                c.set('failureCode', toolFailureCode);
                if (error.status >= 500) {
                  activeMonitor?.captureError(error, {
                    area: 'mcp_tool',
                    feature: name,
                    method: c.req.method,
                    route: c.req.path,
                    callerSource: 'external_mcp',
                    failureCode: toolFailureCode,
                  });
                }
                return { ...content({ error: error.message }), isError: true };
              }
              status = 503;
              toolFailureCode = 'service_unavailable';
              c.set('failureCode', toolFailureCode);
              activeMonitor?.captureError(error, {
                area: 'mcp_tool',
                feature: name,
                method: c.req.method,
                route: c.req.path,
                callerSource: 'external_mcp',
                failureCode: toolFailureCode,
              });
              return { ...content({ error: 'TOOL_UNAVAILABLE' }), isError: true };
            }
          });
        }
        await server.connect(transport);
        try {
          const response = await transport.handleRequest(c.req.raw);
          const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
          if (status === 200 && response.status < 400 && contentType.includes('application/json')) {
            const bodyText = await response.text();
            const inspected = inspectMcpJsonRpcPayload(bodyText);
            if (inspected.rejectedField && !c.get('rejectedField')) {
              c.set('rejectedField', inspected.rejectedField);
            }
            if (inspected.failureCode) {
              recordOutcome('error', inspected.failureCode);
            } else {
              recordOutcome('ok', 'none');
            }
            return new Response(bodyText, { status: response.status, headers: response.headers });
          }
          const finalStatus = status === 200 ? response.status : status;
          const failureCode = toolFailureCode ?? mapStatusToFailureCode(finalStatus);
          recordOutcome(finalStatus < 400 ? 'ok' : 'error', failureCode);
          return status === 200 ? response : new Response(response.body, { status, headers: response.headers });
        } finally {
          await server.close();
        }
      } catch (error) {
        if (error instanceof Denied) {
          recordOutcome('error', mapStatusToFailureCode(error.status, error.message));
        } else if (error instanceof z.ZodError || error instanceof SyntaxError) {
          recordOutcome('error', 'invalid_input');
        } else {
          recordOutcome('error', 'service_unavailable');
        }
        throw error;
      }
    })
    .on(['GET', 'DELETE'], '/mcp', (c) => c.body(null, 405, { Allow: 'POST' }));
}
