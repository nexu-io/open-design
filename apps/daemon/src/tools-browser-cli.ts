type JsonObject = Record<string, unknown>;

interface ToolCliResult {
  exitCode: number;
}

interface ParsedOptions {
  command: string | undefined;
  url?: string;
  tabId?: string;
  maxChars?: number;
  out?: string;
  newTab: boolean;
  focus: boolean;
  help: boolean;
}

const BROWSER_TOOL_USAGE = `Usage:
  od tools browser open --url <url> [--new-tab] [--tab-id <id>] [--no-focus]
  od tools browser list
  od tools browser focus --tab-id <id>
  od tools browser refresh --tab-id <id> [--no-focus]
  od tools browser text [--tab-id <id>] [--max-chars <n>]
  od tools browser screenshot [--tab-id <id>] [--out <path>]

Environment:
  OD_NODE_BIN     Node-compatible runtime for agent wrapper invocations
  OD_BIN          OpenDesign CLI script for agent wrapper invocations
  OD_DAEMON_URL   Daemon base URL injected into agent runs
  OD_TOOL_TOKEN   Bearer token injected into agent runs

Agent runtime invocation:
  "$OD_NODE_BIN" "$OD_BIN" tools browser open --url https://example.com
  "$OD_NODE_BIN" "$OD_BIN" tools browser text --max-chars 20000
  "$OD_NODE_BIN" "$OD_BIN" tools browser screenshot
`;

function writeJson(value: unknown, stream: NodeJS.WriteStream = process.stdout): void {
  stream.write(`${JSON.stringify(value)}\n`);
}

function fail(message: string, details?: unknown): ToolCliResult {
  writeJson(
    { ok: false, error: { message, ...(details === undefined ? {} : { details }) } },
    process.stderr,
  );
  return { exitCode: 1 };
}

function parseOptions(args: string[]): ParsedOptions | { error: string } {
  const [command, ...rest] = args;
  const options: ParsedOptions = {
    command: command === '-h' || command === '--help' ? undefined : command,
    newTab: false,
    focus: true,
    help: command === '-h' || command === '--help',
  };

  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (arg === '--url') {
      const value = rest[++index];
      if (!value) return { error: '--url requires a URL' };
      options.url = value;
    } else if (arg === '--tab-id') {
      const value = rest[++index];
      if (!value) return { error: '--tab-id requires a browser tab id' };
      options.tabId = value;
    } else if (arg === '--max-chars') {
      const value = rest[++index];
      if (!value) return { error: '--max-chars requires a positive integer' };
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed < 1) {
        return { error: '--max-chars must be a positive integer' };
      }
      options.maxChars = parsed;
    } else if (arg === '--out') {
      const value = rest[++index];
      if (!value) return { error: '--out requires an output file path' };
      options.out = value;
    } else if (arg === '--new-tab') {
      options.newTab = true;
    } else if (arg === '--no-focus') {
      options.focus = false;
    } else if (arg === '--focus') {
      options.focus = true;
    } else if (arg === '-h' || arg === '--help') {
      options.help = true;
    } else {
      return { error: `unknown option: ${arg}` };
    }
  }

  return options;
}

function daemonUrl(): URL | { error: string } {
  const rawUrl = process.env.OD_DAEMON_URL;
  if (!rawUrl) return { error: 'OD_DAEMON_URL is required' };
  try {
    const url = new URL(rawUrl);
    url.pathname = url.pathname.replace(/\/+$/u, '');
    url.search = '';
    url.hash = '';
    return url;
  } catch {
    return { error: 'OD_DAEMON_URL must be a valid URL' };
  }
}

function toolToken(): string | { error: string } {
  const token = process.env.OD_TOOL_TOKEN;
  if (!token) return { error: 'OD_TOOL_TOKEN is required' };
  return token;
}

function endpoint(baseUrl: URL, pathname: string): string {
  const url = new URL(baseUrl.toString());
  url.pathname = `${url.pathname}${pathname}`.replace(/\/+/gu, '/');
  return url.toString();
}

const DEFAULT_BROWSER_CLI_TIMEOUT_MS = 30_000;

async function requestJson(
  baseUrl: URL,
  token: string,
  pathname: string,
  init: RequestInit = {},
): Promise<{ status: number; body: unknown }> {
  const signal =
    init.signal ??
    (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(DEFAULT_BROWSER_CLI_TIMEOUT_MS)
      : undefined);
  const response = await fetch(endpoint(baseUrl, pathname), {
    ...init,
    ...(signal ? { signal } : {}),
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...init.headers,
    },
  });
  const text = await response.text();
  let body: unknown = text;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = { message: text };
    }
  }
  return { status: response.status, body };
}

function normalizeCliError(body: unknown): JsonObject {
  const rawError = body && typeof body === 'object' && 'error' in body ? (body as JsonObject).error : body;
  if (typeof rawError === 'string') return { message: rawError };
  if (!rawError || typeof rawError !== 'object') return { message: String(rawError ?? 'request failed') };
  const error = rawError as JsonObject;
  return {
    ...(typeof error.code === 'string' ? { code: error.code } : {}),
    message: typeof error.message === 'string' ? error.message : String(error.error ?? 'request failed'),
    ...(error.details === undefined ? {} : { details: error.details }),
  };
}

function printApiResult(response: { status: number; body: unknown }): ToolCliResult {
  if (response.status < 200 || response.status >= 300) {
    writeJson({ ok: false, status: response.status, error: normalizeCliError(response.body) }, process.stderr);
    return { exitCode: 1 };
  }
  const body = response.body && typeof response.body === 'object' && !Array.isArray(response.body)
    ? response.body as JsonObject
    : { result: response.body };
  writeJson({ ok: true, ...body });
  return { exitCode: 0 };
}

export async function runBrowserToolCli(args: string[]): Promise<ToolCliResult> {
  const options = parseOptions(args);
  if ('error' in options) return fail(options.error);
  if (options.help || !options.command) {
    process.stdout.write(BROWSER_TOOL_USAGE);
    return { exitCode: options.help ? 0 : 1 };
  }

  const baseUrl = daemonUrl();
  if ('error' in baseUrl) return fail(baseUrl.error);
  const token = toolToken();
  if (typeof token !== 'string') return fail(token.error);

  try {
    if (options.command === 'open') {
      if (!options.url) return fail('open requires --url <url>');
      if (options.newTab && options.tabId) {
        return fail('--new-tab and --tab-id cannot be used together');
      }
      return printApiResult(
        await requestJson(baseUrl, token, '/api/tools/browser/open', {
          method: 'POST',
          body: JSON.stringify({
            url: options.url,
            newTab: options.newTab,
            focus: options.focus,
            ...(options.tabId ? { tabId: options.tabId } : {}),
          }),
        }),
      );
    }

    if (options.command === 'list') {
      return printApiResult(
        await requestJson(baseUrl, token, '/api/tools/browser/list', {
          method: 'GET',
        }),
      );
    }

    if (options.command === 'focus') {
      if (!options.tabId) return fail('focus requires --tab-id <id>');
      return printApiResult(
        await requestJson(baseUrl, token, '/api/tools/browser/focus', {
          method: 'POST',
          body: JSON.stringify({ tabId: options.tabId }),
        }),
      );
    }

    if (options.command === 'refresh') {
      if (!options.tabId) return fail('refresh requires --tab-id <id>');
      return printApiResult(
        await requestJson(baseUrl, token, '/api/tools/browser/refresh', {
          method: 'POST',
          body: JSON.stringify({ tabId: options.tabId, focus: options.focus }),
        }),
      );
    }

    if (options.command === 'text') {
      return printApiResult(
        await requestJson(baseUrl, token, '/api/tools/browser/text', {
          method: 'POST',
          body: JSON.stringify({
            ...(options.tabId ? { tabId: options.tabId } : {}),
            ...(options.maxChars !== undefined ? { maxChars: options.maxChars } : {}),
          }),
        }),
      );
    }

    if (options.command === 'screenshot') {
      return printApiResult(
        await requestJson(baseUrl, token, '/api/tools/browser/screenshot', {
          method: 'POST',
          body: JSON.stringify({
            ...(options.tabId ? { tabId: options.tabId } : {}),
            ...(options.out ? { out: options.out } : {}),
          }),
        }),
      );
    }

    return fail(`unknown browser command: ${options.command}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return fail(message);
  }
}
