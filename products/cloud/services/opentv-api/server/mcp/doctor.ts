import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { loopbackFetch } from '../loopback-fetch.ts';
import { authorization, type McpSession } from './session.ts';
import { agentInvocation } from '../agents/invocation.ts';
import { buildExternalAgentEnv } from '../agents/environment.ts';
import { spawn } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

export interface StdioMcpTransportConfig {
  type?: 'stdio';
  command: string;
  args: string[];
  cwd?: string;
  env?: Record<string, string>;
}

export interface McpCheckResult {
  ok: boolean;
  transport: 'stdio' | 'http';
  target: string;
  serverName?: string;
  serverVersion?: string;
  protocolVersion?: string;
  toolCount?: number;
  resourceCount?: number;
  tools?: string[];
  resources?: string[];
  projectCount?: number;
  latencyMs: number;
  code?: string;
  error?: string;
}

const REQUIRED_CORE_TOOLS = [
  'opentv_list_projects',
  'opentv_get_canvas',
  'opentv_add_node',
  'opentv_connect_nodes',
  'opentv_batch_build_workflow',
  'opentv_stitch_video',
] as const;

export function redactSecrets(
  message: string,
  environment: Record<string, string | undefined> = process.env,
): string {
  let out = String(message ?? '');
  for (const [key, value] of Object.entries(environment)) {
    if (
      /token|secret|password|authorization|api.?key|cookie|credential/i.test(key) &&
      typeof value === 'string' &&
      value.length >= 4
    ) {
      out = out.replaceAll(value, '[redacted]');
    }
  }
  return out
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(
      /([\w-]*(?:token|secret|password|authorization|api.?key|cookie)[\w-]*["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'[^']*'|[^\s,;}]+)/gi,
      '$1[redacted]',
    )
    .slice(-1500);
}

export function validateStdioTransport(
  config: { enabled?: boolean; transport?: Partial<StdioMcpTransportConfig> } | Partial<StdioMcpTransportConfig> | null | undefined,
): StdioMcpTransportConfig {
  if (!config) {
    throw Object.assign(new Error(`${BRAND.displayName} MCP is not configured.`), {
      code: 'MCP_NOT_REGISTERED',
    });
  }
  if ('enabled' in config && config.enabled === false) {
    throw Object.assign(new Error(`${BRAND.displayName} MCP is disabled in this host configuration.`), {
      code: 'MCP_DISABLED',
    });
  }
  const transport = ('transport' in config && config.transport ? config.transport : config) as Partial<StdioMcpTransportConfig>;
  if (transport.type && transport.type !== 'stdio') {
    throw Object.assign(new Error(`Expected stdio transport, got "${transport.type}".`), {
      code: 'MCP_CONFIG_INVALID',
    });
  }
  if (
    typeof transport.command !== 'string' ||
    !transport.command.trim() ||
    !Array.isArray(transport.args) ||
    transport.args.some((arg) => typeof arg !== 'string')
  ) {
    throw Object.assign(new Error('Stdio MCP requires an executable command and string args array.'), {
      code: 'MCP_CONFIG_INVALID',
    });
  }
  if (transport.cwd !== undefined && typeof transport.cwd !== 'string') {
    throw Object.assign(new Error('MCP working directory must be a string.'), {
      code: 'MCP_CONFIG_INVALID',
    });
  }
  if (
    transport.env !== undefined &&
    (typeof transport.env !== 'object' ||
      transport.env === null ||
      Array.isArray(transport.env) ||
      Object.values(transport.env).some((v) => typeof v !== 'string'))
  ) {
    throw Object.assign(new Error('MCP env overrides must be a string-to-string record.'), {
      code: 'MCP_CONFIG_INVALID',
    });
  }
  if (JSON.stringify([transport.command, transport.cwd, transport.args]).includes('${')) {
    throw Object.assign(
      new Error('Resolved MCP command contains an unexpanded placeholder (${...}).'),
      { code: 'MCP_CONFIG_INVALID' },
    );
  }
  if (
    transport.cwd &&
    (!path.isAbsolute(transport.cwd) ||
      !existsSync(transport.cwd) ||
      !statSync(transport.cwd).isDirectory())
  ) {
    throw Object.assign(
      new Error('Resolved MCP working directory does not exist or is not absolute.'),
      { code: 'MCP_CONFIG_INVALID' },
    );
  }
  return {
    type: 'stdio',
    command: transport.command,
    args: transport.args,
    ...(transport.cwd ? { cwd: transport.cwd } : {}),
    ...(transport.env ? { env: transport.env } : {}),
  };
}

export async function checkStdioMcpTransport(
  config: StdioMcpTransportConfig | { enabled?: boolean; transport?: StdioMcpTransportConfig },
  options: { timeoutMs?: number; minTools?: number; hostedSkillsCatalogEnabled?: boolean } = {},
): Promise<McpCheckResult> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 15_000;
  const minTools = options.minTools ?? 18;
  let transport: StdioMcpTransportConfig;
  try {
    transport = validateStdioTransport(config);
  } catch (error) {
    const err = error as Error & { code?: string };
    return {
      ok: false,
      transport: 'stdio',
      target: '',
      latencyMs: Date.now() - startedAt,
      code: err.code ?? 'MCP_CONFIG_INVALID',
      error: redactSecrets(err.message),
    };
  }

  const target = [transport.command, ...transport.args].join(' ');
  const command = await agentInvocation(transport.command, transport.args).catch(() => null);
  if (!command) return {
    ok: false, transport: 'stdio', target, latencyMs: Date.now() - startedAt,
    code: 'MCP_CONFIG_INVALID', error: 'Unsupported or unreadable stdio launcher.',
  };
  const env = buildExternalAgentEnv(process.env, undefined, {
    ...transport.env,
    ...command.spawnOptions?.env,
    // Apply the live restriction only to this probe, never persist it in host configuration.
    ...(options.hostedSkillsCatalogEnabled === false && { OPENTV_SKILLS_SOURCE: 'repository' }),
  });

  return await new Promise<McpCheckResult>((resolve) => {
    let settled = false;
    let stdoutBuf = '';
    let stderrTail = '';
    const nonJsonLines: string[] = [];
    const responses = new Map<number, any>();

    const child = spawn(command.bin, command.args, {
      cwd: transport.cwd,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const killChildSafely = () => {
      try {
        child.stdin?.end();
      } catch {
        // Ignore
      }
      if (child.exitCode !== null) return;
      try {
        child.kill('SIGTERM');
      } catch {
        return;
      }
      const forceTimer = setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL');
          } catch {
            // Ignore
          }
        }
      }, 1_000);
      forceTimer.unref();
    };

    const finish = (result: McpCheckResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      killChildSafely();
      resolve(result);
    };

    const fail = (code: string, message: string) =>
      finish({
        ok: false,
        transport: 'stdio',
        target,
        latencyMs: Date.now() - startedAt,
        code,
        error: redactSecrets(message, env),
      });

    const timer = setTimeout(() => {
      if (nonJsonLines.length > 0) {
        fail(
          'MCP_PROTOCOL_INVALID',
          `MCP stdout contains non-JSON output before handshake completed: ${nonJsonLines[0]}`,
        );
        return;
      }
      fail(
        'MCP_PROBE_TIMEOUT',
        `Stdio MCP handshake timed out after ${timeoutMs}ms. ${stderrTail.trim()}`,
      );
    }, timeoutMs);
    timer.unref();

    const evaluateWhenReady = () => {
      if (!responses.has(1) || !responses.has(2) || !responses.has(3) || !responses.has(4)) {
        return;
      }
      if (nonJsonLines.length > 0) {
        fail(
          'MCP_PROTOCOL_INVALID',
          `MCP stdout contains non-JSON output (keep diagnostic logs on stderr): ${nonJsonLines[0]}`,
        );
        return;
      }
      const initMsg = responses.get(1);
      const toolsMsg = responses.get(2);
      const resourcesMsg = responses.get(3);
      const probeMsg = responses.get(4);

      const serverInfo = initMsg?.result?.serverInfo;
      if (!serverInfo?.name) {
        fail('MCP_INITIALIZATION_FAILED', 'MCP initialize response missing serverInfo.');
        return;
      }
      const tools = Array.isArray(toolsMsg?.result?.tools)
        ? (toolsMsg.result.tools as Array<{ name?: string }>)
            .map((t) => t?.name)
            .filter((n): n is string => typeof n === 'string')
        : [];
      if (tools.length < minTools || !REQUIRED_CORE_TOOLS.every((name) => tools.includes(name))) {
        fail(
          'MCP_TOOLS_MISMATCH',
          `Expected >= ${minTools} ${BRAND.displayName} MCP tools including core tools, got ${tools.length}.`,
        );
        return;
      }
      if (resourcesMsg?.error) {
        fail(
          'MCP_RESOURCES_FAILED',
          `resources/list failed: ${JSON.stringify(resourcesMsg.error)}`,
        );
        return;
      }
      const resources = Array.isArray(resourcesMsg?.result?.resources)
        ? (resourcesMsg.result.resources as Array<{ uri?: string }>)
            .map((r) => r?.uri)
            .filter((u): u is string => typeof u === 'string')
        : [];
      if (probeMsg?.error || probeMsg?.result?.isError) {
        fail(
          'MCP_READ_FAILED',
          `opentv_list_projects probe failed: ${JSON.stringify(probeMsg?.error || probeMsg?.result)}`,
        );
        return;
      }
      let projectCount: number | undefined;
      try {
        const parsed = JSON.parse(probeMsg?.result?.content?.[0]?.text ?? '{}') as {
          totalCount?: number;
        };
        if (typeof parsed.totalCount === 'number') projectCount = parsed.totalCount;
      } catch {
        // Non-fatal
      }

      finish({
        ok: true,
        transport: 'stdio',
        target,
        serverName: String(serverInfo.name),
        serverVersion: serverInfo.version ? String(serverInfo.version) : undefined,
        protocolVersion: initMsg?.result?.protocolVersion
          ? String(initMsg.result.protocolVersion)
          : undefined,
        toolCount: tools.length,
        resourceCount: resources.length,
        tools,
        resources,
        projectCount,
        latencyMs: Date.now() - startedAt,
      });
    };

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-8_192);
    });

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdoutBuf += chunk;
      let nl: number;
      while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (!line) continue;
        try {
          const parsed = JSON.parse(line) as { jsonrpc?: string; id?: number | string };
          if (!parsed || parsed.jsonrpc !== '2.0') {
            if (nonJsonLines.length < 20) nonJsonLines.push(line.slice(0, 500));
            continue;
          }
          if (typeof parsed.id === 'number') {
            responses.set(parsed.id, parsed);
          }
        } catch {
          if (nonJsonLines.length < 20) nonJsonLines.push(line.slice(0, 500));
        }
      }
      evaluateWhenReady();
    });

    child.once('error', (error) => {
      fail('MCP_STARTUP_FAILED', `Failed to spawn stdio MCP process: ${error.message}`);
    });

    child.once('close', (code) => {
      if (settled) return;
      if (nonJsonLines.length > 0) {
        fail(
          'MCP_PROTOCOL_INVALID',
          `MCP stdout contains non-JSON output: ${nonJsonLines[0]}`,
        );
        return;
      }
      fail(
        'MCP_STARTUP_FAILED',
        `MCP process exited (code ${code ?? 'unknown'}) before completing handshake. ${stderrTail.trim()}`,
      );
    });

    const probeMessages = [
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'opentv-mcp-doctor', version: '0.1.0' },
        },
      },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} },
      {
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'opentv_list_projects', arguments: { limit: 1 } },
      },
    ];

    child.stdin?.on('error', () => undefined);
    for (const msg of probeMessages) {
      child.stdin?.write(JSON.stringify(msg) + '\n');
    }
  });
}

export async function checkHttpMcpEndpoint(
  endpoint: string,
  options: { timeoutMs?: number; minTools?: number; session?: McpSession } = {},
): Promise<McpCheckResult> {
  const auth = authorization(endpoint, options.session);
  const send = auth.Authorization ? loopbackFetch : fetch;
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const minTools = options.minTools ?? 18;
  let sessionId: string | null = null;

  const fail = (code: string, message: string): McpCheckResult => ({
    ok: false,
    transport: 'http',
    target: endpoint,
    latencyMs: Date.now() - startedAt,
    code,
    error: redactSecrets(message),
  });

  try {
    const initRes = await send(endpoint, { redirect: 'error',
      method: 'POST',
      headers: { ...auth, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'opentv-mcp-doctor', version: '0.1.0' },
        },
      }),
    });
    if (!initRes.ok) {
      return fail(
        'MCP_HTTP_INIT_FAILED',
        `HTTP ${initRes.status} from ${endpoint}: ${await initRes.text()}`,
      );
    }
    sessionId = initRes.headers.get('mcp-session-id');
    const initJson = (await initRes.json()) as {
      result?: { serverInfo?: { name?: string; version?: string }; protocolVersion?: string };
      error?: { message?: string };
    };
    if (!sessionId || !initJson.result?.serverInfo?.name) {
      return fail(
        'MCP_INITIALIZATION_FAILED',
        'HTTP /mcp initialize did not return Mcp-Session-Id and serverInfo.',
      );
    }

    const headers: Record<string, string> = {
      ...auth, 'Content-Type': 'application/json',
      'Mcp-Session-Id': sessionId,
    };

    const notifRes = await send(endpoint, { redirect: 'error',
      method: 'POST',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    if (notifRes.status !== 202 && notifRes.status !== 200) {
      return fail('MCP_PROTOCOL_INVALID', `Expected 202 for notifications/initialized, got ${notifRes.status}.`);
    }

    const [toolsRes, resourcesRes, probeRes] = await Promise.all([
      send(endpoint, { redirect: 'error',
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      }),
      send(endpoint, { redirect: 'error',
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} }),
      }),
      send(endpoint, { redirect: 'error',
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(timeoutMs),
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'opentv_list_projects', arguments: { limit: 1 } },
        }),
      }),
    ]);

    for (const [label, res] of [
      ['tools/list', toolsRes],
      ['resources/list', resourcesRes],
      ['tools/call', probeRes],
    ] as const) {
      if (!res.ok) {
        return fail(
          'MCP_HTTP_ERROR',
          `HTTP ${res.status} on ${label}: ${await res.text()}`,
        );
      }
    }

    const toolsJson = (await toolsRes.json()) as {
      result?: { tools?: Array<{ name?: string }> };
      error?: { message?: string };
    };
    const resourcesJson = (await resourcesRes.json()) as {
      result?: { resources?: Array<{ uri?: string }> };
      error?: { message?: string };
    };
    const probeJson = (await probeRes.json()) as {
      result?: { isError?: boolean; content?: Array<{ text?: string }> };
      error?: { message?: string };
    };

    if (toolsJson.error) {
      return fail('MCP_TOOLS_MISMATCH', `tools/list failed: ${JSON.stringify(toolsJson.error)}`);
    }
    const tools = (toolsJson.result?.tools ?? [])
      .map((t) => t?.name)
      .filter((n): n is string => typeof n === 'string');
    if (tools.length < minTools || !REQUIRED_CORE_TOOLS.every((name) => tools.includes(name))) {
      return fail(
        'MCP_TOOLS_MISMATCH',
        `Expected >= ${minTools} ${BRAND.displayName} MCP tools, got ${tools.length}.`,
      );
    }
    if (resourcesJson.error) {
      return fail('MCP_RESOURCES_FAILED', `resources/list failed: ${JSON.stringify(resourcesJson.error)}`);
    }
    const resources = (resourcesJson.result?.resources ?? [])
      .map((r) => r?.uri)
      .filter((u): u is string => typeof u === 'string');
    if (probeJson.error || probeJson.result?.isError) {
      return fail(
        'MCP_READ_FAILED',
        `opentv_list_projects probe failed: ${JSON.stringify(probeJson.error || probeJson.result)}`,
      );
    }

    let projectCount: number | undefined;
    try {
      const parsed = JSON.parse(probeJson.result?.content?.[0]?.text ?? '{}') as {
        totalCount?: number;
      };
      if (typeof parsed.totalCount === 'number') projectCount = parsed.totalCount;
    } catch {
      // Non-fatal
    }

    return {
      ok: true,
      transport: 'http',
      target: endpoint,
      serverName: String(initJson.result.serverInfo.name),
      serverVersion: initJson.result.serverInfo.version
        ? String(initJson.result.serverInfo.version)
        : undefined,
      protocolVersion: initJson.result.protocolVersion
        ? String(initJson.result.protocolVersion)
        : undefined,
      toolCount: tools.length,
      resourceCount: resources.length,
      tools,
      resources,
      projectCount,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail('MCP_HTTP_UNREACHABLE', message);
  } finally {
    if (sessionId) {
      await send(endpoint, { redirect: 'error',
        method: 'DELETE',
        headers: { ...auth, 'Mcp-Session-Id': sessionId },
        signal: AbortSignal.timeout(3_000),
      }).catch(() => undefined);
    }
  }
}
