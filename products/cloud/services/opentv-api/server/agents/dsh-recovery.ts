import { BRAND } from '../../../../packages/opentv-shared/brand.ts';
import { randomUUID } from 'node:crypto';

export interface ParsedDshToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  status: 'running' | 'completed' | 'error';
  resultSummary?: string;
}

export interface ParsedDshOutputLine {
  kind: 'delta' | 'tool' | 'error' | 'ignore';
  text?: string;
  snapshot?: boolean;
  toolCall?: ParsedDshToolCall;
}

export interface BuildDshHeadlessArgsOptions {
  prompt: string;
  model?: string;
  mode?: 'auto' | 'plan' | 'canvas-only';
  mcpUrl?: string;
  cwd?: string;
  profile?: string;
  patchPath?: string;
  env?: NodeJS.ProcessEnv;
}

const ANSI_ESCAPE_RE =
  /[\u001B\u009B][[\]()#;?]*(?:(?:(?:[a-zA-Z\d]*(?:;[-a-zA-Z\d/#&.:=?%@~_]*)*)?\u0007)|(?:(?:\d{1,4}(?:;\d{0,4})*)?[\dA-PR-TZcf-nq-uy=><~]))/g;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE_RE, '');
}

/**
 * Escape raw newlines, carriage returns, and tabs that appear inside double-quoted JSON strings.
 */
function escapeControlCharsInJsonStrings(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        out += ch;
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        out += '\\r';
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') {
        inString = true;
      }
      out += ch;
    }
  }

  return out;
}

/**
 * Strip trailing commas before `}` or `]` outside JSON string literals.
 */
function stripTrailingCommas(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === ',') {
      let j = i + 1;
      while (j < input.length && /\s/.test(input[j])) {
        j += 1;
      }
      if (j < input.length && (input[j] === '}' || input[j] === ']')) {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

/**
 * Extract the outermost balanced `{ ... }` substring from a string, honoring quoted strings.
 */
function extractBracedObject(input: string): string | null {
  const start = input.indexOf('{');
  if (start < 0) return null;

  let depth = 0;
  let inString = false;
  let quoteChar = '"';
  let escaped = false;

  for (let i = start; i < input.length; i += 1) {
    const ch = input[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quoteChar) {
        inString = false;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      quoteChar = ch;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return input.slice(start, i + 1);
      }
    }
  }

  return null;
}

/**
 * Normalize JS-like object syntax (unquoted keys / single-quoted strings) into strict JSON.
 */
function normalizeRelaxedJsonObject(input: string): string {
  // Replace single-quoted string literals with double-quoted JSON strings.
  let normalized = '';
  let i = 0;
  let inDouble = false;
  let escaped = false;

  while (i < input.length) {
    const ch = input[i];
    if (inDouble) {
      normalized += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inDouble = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"') {
      inDouble = true;
      normalized += ch;
      i += 1;
      continue;
    }

    if (ch === "'") {
      normalized += '"';
      i += 1;
      let sqEscaped = false;
      while (i < input.length) {
        const inner = input[i];
        if (sqEscaped) {
          normalized += inner === "'" ? "'" : `\\${inner}`;
          sqEscaped = false;
        } else if (inner === '\\') {
          sqEscaped = true;
        } else if (inner === "'") {
          normalized += '"';
          i += 1;
          break;
        } else if (inner === '"') {
          normalized += '\\"';
        } else if (inner === '\n') {
          normalized += '\\n';
        } else if (inner === '\r') {
          normalized += '\\r';
        } else if (inner === '\t') {
          normalized += '\\t';
        } else {
          normalized += inner;
        }
        i += 1;
      }
      continue;
    }

    normalized += ch;
    i += 1;
  }

  // Quote bare identifier keys immediately after `{` or `,`.
  normalized = normalized.replace(
    /([{,]\s*)([A-Za-z_][A-Za-z0-9_-]*)(\s*:)/g,
    '$1"$2"$3',
  );

  return stripTrailingCommas(escapeControlCharsInJsonStrings(normalized));
}

function tryParseJsonObject(candidate: string): Record<string, unknown> | null {
  const trimmed = candidate.trim();
  if (!trimmed) return null;

  const attempts = [
    trimmed,
    escapeControlCharsInJsonStrings(trimmed),
    stripTrailingCommas(escapeControlCharsInJsonStrings(trimmed)),
    normalizeRelaxedJsonObject(trimmed),
  ];

  for (const text of attempts) {
    try {
      const parsed: unknown = JSON.parse(text);
      if (isPlainObject(parsed)) {
        return parsed;
      }
      // Handle double-encoded JSON strings (e.g. "\"{\\\"a\\\":1}\"")
      if (typeof parsed === 'string') {
        const inner = parsed.trim();
        if (inner.startsWith('{') && inner.endsWith('}')) {
          const innerParsed: unknown = JSON.parse(
            stripTrailingCommas(escapeControlCharsInJsonStrings(inner)),
          );
          if (isPlainObject(innerParsed)) {
            return innerParsed;
          }
        }
      }
    } catch {
      // Try next repair strategy.
    }
  }

  return null;
}

function parseLooseScalar(rawValue: string): unknown {
  const trimmed = rawValue.trim();
  if (!trimmed) return '';

  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      return JSON.parse(stripTrailingCommas(escapeControlCharsInJsonStrings(trimmed)));
    } catch {
      if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
        return trimmed.slice(1, -1);
      }
    }
  }

  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/\\'/g, "'");
  }

  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;

  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(trimmed)) {
    const num = Number(trimmed);
    if (Number.isFinite(num)) return num;
  }

  return trimmed;
}

/**
 * Recover partial `key=value` argument lists sometimes emitted by DSH / DeepSeek-V4.1-Flash-1214.
 * Supports comma-separated or newline-separated pairs such as:
 *   `projectId="proj-1", aspectRatio="9:16", durationSec=5`
 */
function parseKeyValuePairs(input: string): Record<string, unknown> | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.startsWith('[') || trimmed.startsWith('{')) {
    return null;
  }

  // Require clear key=value syntax right from the start to avoid matching arbitrary prose.
  if (!/^[A-Za-z_][A-Za-z0-9_.-]*\s*=/.test(trimmed)) {
    return null;
  }

  const result: Record<string, unknown> = {};
  let i = 0;
  let pairCount = 0;

  while (i < trimmed.length) {
    while (i < trimmed.length && /[\s,;]/.test(trimmed[i])) {
      i += 1;
    }
    if (i >= trimmed.length) break;

    const keyMatch = /^[A-Za-z_][A-Za-z0-9_.-]*/.exec(trimmed.slice(i));
    if (!keyMatch) {
      return null;
    }
    const key = keyMatch[0];
    i += key.length;

    while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) {
      i += 1;
    }
    if (trimmed[i] !== '=') {
      return null;
    }
    i += 1;

    while (i < trimmed.length && (trimmed[i] === ' ' || trimmed[i] === '\t')) {
      i += 1;
    }

    if (i >= trimmed.length) {
      result[key] = '';
      pairCount += 1;
      break;
    }

    const startVal = i;
    const first = trimmed[i];
    if (first === '"' || first === "'") {
      const quote = first;
      i += 1;
      let escaped = false;
      while (i < trimmed.length) {
        const ch = trimmed[i];
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === quote) {
          i += 1;
          break;
        }
        i += 1;
      }
      result[key] = parseLooseScalar(trimmed.slice(startVal, i));
      pairCount += 1;
    } else if (first === '{' || first === '[') {
      const open = first;
      const close = open === '{' ? '}' : ']';
      let depth = 0;
      let inQuote: string | null = null;
      let escaped = false;
      while (i < trimmed.length) {
        const ch = trimmed[i];
        if (inQuote) {
          if (escaped) {
            escaped = false;
          } else if (ch === '\\') {
            escaped = true;
          } else if (ch === inQuote) {
            inQuote = null;
          }
        } else if (ch === '"' || ch === "'") {
          inQuote = ch;
        } else if (ch === open) {
          depth += 1;
        } else if (ch === close) {
          depth -= 1;
          if (depth === 0) {
            i += 1;
            break;
          }
        }
        i += 1;
      }
      result[key] = parseLooseScalar(trimmed.slice(startVal, i));
      pairCount += 1;
    } else {
      while (i < trimmed.length && trimmed[i] !== ',' && trimmed[i] !== ';' && trimmed[i] !== '\n' && trimmed[i] !== '\r') {
        i += 1;
      }
      result[key] = parseLooseScalar(trimmed.slice(startVal, i));
      pairCount += 1;
    }
  }

  return pairCount > 0 ? result : null;
}

/**
 * Recover tool-call arguments from valid or slightly malformed JSON / fenced JSON /
 * partial `key=value` output emitted by DSH or DeepSeek-V4.1-Flash-1214.
 */
export function recoverDshToolArguments(raw: string): Record<string, unknown> | null {
  if (typeof raw !== 'string') return null;
  const trimmed = stripAnsi(raw).trim();
  if (!trimmed) return null;

  // 1. Direct JSON / lightly repaired JSON attempt.
  const direct = tryParseJsonObject(trimmed);
  if (direct) return direct;

  // 2. Markdown code fences (```json ... ``` or ``` ... ```).
  const fenceRegex = /```(?:json|json5|javascript|js)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const inner = match[1]?.trim();
    if (!inner) continue;
    const fromFence = tryParseJsonObject(inner);
    if (fromFence) return fromFence;
    const fromFenceBraces = extractBracedObject(inner);
    if (fromFenceBraces) {
      const parsed = tryParseJsonObject(fromFenceBraces);
      if (parsed) return parsed;
    }
  }

  // 3. Extract outermost `{ ... }` block from mixed prose.
  const braced = extractBracedObject(trimmed);
  if (braced) {
    const fromBraces = tryParseJsonObject(braced);
    if (fromBraces) return fromBraces;
  }

  // 4. Partial key=value fallback (e.g. `prompt="neon rain", durationSec=5`).
  const kv = parseKeyValuePairs(trimmed);
  if (kv) return kv;

  return null;
}

function coerceToolArguments(raw: unknown): Record<string, unknown> {
  if (isPlainObject(raw)) return raw;
  if (typeof raw === 'string') {
    const recovered = recoverDshToolArguments(raw);
    if (recovered) return recovered;
    const trimmed = raw.trim();
    return trimmed ? { raw: trimmed } : {};
  }
  return {};
}

function summarizeResult(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return trimmed ? trimmed.slice(0, 400) : undefined;
  }
  if (Array.isArray(raw)) {
    const textParts = raw
      .map((item) => {
        if (typeof item === 'string') return item;
        if (isPlainObject(item) && typeof item.text === 'string') return item.text;
        return '';
      })
      .filter(Boolean);
    if (textParts.length > 0) {
      return textParts.join('\n').trim().slice(0, 400);
    }
  }
  try {
    const serialized = JSON.stringify(raw);
    return serialized ? serialized.slice(0, 400) : undefined;
  } catch {
    return String(raw).slice(0, 400);
  }
}

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((block) => {
        if (typeof block === 'string') return block;
        if (isPlainObject(block) && block.type === 'text' && typeof block.text === 'string') {
          return block.text;
        }
        return '';
      })
      .join('');
  }
  return '';
}

function normalizeToolStatus(
  rawStatus: unknown,
  defaultStatus: 'running' | 'completed' | 'error',
): 'running' | 'completed' | 'error' {
  if (typeof rawStatus !== 'string') return defaultStatus;
  const lowered = rawStatus.toLowerCase();
  if (lowered === 'error' || lowered === 'failed' || lowered === 'fail' || lowered === 'rejected') {
    return 'error';
  }
  if (lowered === 'completed' || lowered === 'done' || lowered === 'ok' || lowered === 'success') {
    return 'completed';
  }
  if (lowered === 'running' || lowered === 'started' || lowered === 'in_progress' || lowered === 'pending') {
    return 'running';
  }
  return defaultStatus;
}

/**
 * Parse a single stdout/stderr line emitted by `dsh` into a normalized stream event.
 */
export function parseDshOutputLine(line: string): ParsedDshOutputLine {
  const cleaned = stripAnsi(line).trim();
  if (!cleaned) {
    return { kind: 'ignore' };
  }

  // Ignore internal Cordis / DSH loader diagnostics that are not user output.
  if (
    /^\[dsh(?::[a-z0-9_-]+)?\]\s+(?:boot|loaded|ready|listening|profile|patch)\b/i.test(cleaned) ||
    /^cordis(?:\s+loader)?:/i.test(cleaned)
  ) {
    return { kind: 'ignore' };
  }

  // 1. Try JSON event stream (NDJSON).
  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    let ev: unknown;
    try {
      ev = JSON.parse(cleaned);
    } catch {
      ev = null;
    }

    if (isPlainObject(ev)) {
      const evType =
        typeof ev.type === 'string'
          ? ev.type
          : typeof ev.event === 'string'
            ? ev.event
            : '';

      // Error events
      if (
        evType === 'error' ||
        evType === 'turn.failed' ||
        evType === 'run.failed' ||
        evType === 'fatal'
      ) {
        const errObj = isPlainObject(ev.error) ? ev.error : null;
        const message =
          (typeof errObj?.message === 'string' && errObj.message) ||
          (typeof ev.message === 'string' && ev.message) ||
          (typeof ev.error === 'string' && ev.error) ||
          cleaned;
        return { kind: 'error', text: message.trim() };
      }

      // Non-content lifecycle/telemetry events
      if (
        evType === 'ping' ||
        evType === 'heartbeat' ||
        evType === 'usage' ||
        evType === 'stats' ||
        evType === 'session.started' ||
        evType === 'session.created' ||
        evType === 'turn.started' ||
        evType === 'turn.completed' ||
        evType === 'done'
      ) {
        return { kind: 'ignore' };
      }

      // Tool events (DSH / Cordis / OpenAI / Anthropic / Codex-compatible shapes)
      if (
        evType === 'tool.start' ||
        evType === 'tool.call' ||
        evType === 'tool_call' ||
        evType === 'tool_use' ||
        evType === 'tool.result' ||
        evType === 'tool_result' ||
        evType === 'tool.end' ||
        evType === 'tool.completed' ||
        evType === 'tool.error'
      ) {
        const fnObj = isPlainObject(ev.function) ? ev.function : null;
        const toolObj = isPlainObject(ev.tool) ? ev.tool : null;
        const toolName = String(
          ev.toolName ||
            ev.tool_name ||
            (typeof ev.tool === 'string' ? ev.tool : '') ||
            toolObj?.name ||
            fnObj?.name ||
            ev.name ||
            'tool',
        );
        const toolId = String(ev.callId || ev.call_id || ev.toolCallId || ev.id || randomUUID());
        const rawArgs =
          ev.arguments ?? ev.args ?? ev.input ?? ev.parameters ?? fnObj?.arguments ?? toolObj?.arguments;
        const isError =
          evType === 'tool.error' || ev.isError === true || ev.is_error === true || Boolean(ev.error);
        const defaultStatus: 'running' | 'completed' | 'error' =
          isError
            ? 'error'
            : evType === 'tool.start' || evType === 'tool.call' || evType === 'tool_call' || evType === 'tool_use'
              ? 'running'
              : 'completed';
        const status = normalizeToolStatus(ev.status, defaultStatus);
        const resultSummary = summarizeResult(ev.error ?? ev.result ?? ev.output ?? ev.content);

        return {
          kind: 'tool',
          toolCall: {
            id: toolId,
            name: toolName,
            arguments: coerceToolArguments(rawArgs),
            status,
            ...(resultSummary ? { resultSummary } : {}),
          },
        };
      }

      // Item-wrapped events (Codex / harness stream style)
      if ((evType === 'item.started' || evType === 'item.completed') && isPlainObject(ev.item)) {
        const item = ev.item;
        if (item.type === 'agent_message' && typeof item.text === 'string') {
          return { kind: 'delta', text: item.text };
        }
        if (item.type === 'tool_call' || item.type === 'mcp_tool_call' || item.type === 'command_execution') {
          const isFailed =
            item.status === 'failed' ||
            item.status === 'error' ||
            (typeof item.exit_code === 'number' && item.exit_code !== 0);
          return {
            kind: 'tool',
            toolCall: {
              id: String(item.id || randomUUID()),
              name: String(item.tool || item.name || item.type),
              arguments: coerceToolArguments(
                item.arguments ?? (item.command ? { command: item.command } : {}),
              ),
              status:
                evType === 'item.started' ? 'running' : isFailed ? 'error' : 'completed',
              ...(summarizeResult(item.output ?? item.aggregated_output ?? item.result)
                ? { resultSummary: summarizeResult(item.output ?? item.aggregated_output ?? item.result) }
                : {}),
            },
          };
        }
      }

      // Text delta / assistant message events
      if (
        evType === 'delta' ||
        evType === 'text' ||
        evType === 'text_delta' ||
        evType === 'assistant.delta' ||
        evType === 'message.delta' ||
        evType === 'assistant' ||
        evType === 'message' ||
        evType === 'result' ||
        evType === 'final'
      ) {
        const msgObj = isPlainObject(ev.message) ? ev.message : null;
        const text =
          (typeof ev.delta === 'string' && ev.delta) ||
          (typeof ev.text === 'string' && ev.text) ||
          (typeof ev.text_delta === 'string' && ev.text_delta) ||
          extractTextFromContent(ev.content) ||
          extractTextFromContent(msgObj?.content) ||
          (typeof ev.result === 'string' ? ev.result : '');

        if (text) {
          return evType === 'final' ? { kind: 'delta', text, snapshot: true } : { kind: 'delta', text };
        }
        return { kind: 'ignore' };
      }

      // Bare error object without `type`
      if (typeof ev.error === 'string' || (isPlainObject(ev.error) && typeof ev.error.message === 'string')) {
        const message =
          typeof ev.error === 'string' ? ev.error : String((ev.error as Record<string, unknown>).message);
        return { kind: 'error', text: message.trim() };
      }

      // Headless DSH can print the answer itself as a single JSON line.
      // Preserve its spelling and line boundary, but keep unknown events out of chat.
      if (!evType) return { kind: 'delta', text: `${cleaned}\n`, snapshot: true };
      return { kind: 'ignore' };
    }
  }

  // 2. Plain-text tool invocation lines (e.g. `Calling tool mcp__opentv__add_node({"type":"image"})`)
  const plainToolMatch =
    /^(?:\[tool(?::(running|completed|error))?\]|Calling tool:?|Tool call:?)\s+([A-Za-z0-9_.:/-]+)(?:\s*\((.*)\)|\s+(.+))?$/i.exec(
      cleaned,
    );
  if (plainToolMatch) {
    const rawStatus = plainToolMatch[1];
    const name = plainToolMatch[2];
    const argSnippet = (plainToolMatch[3] ?? plainToolMatch[4] ?? '').trim();
    return {
      kind: 'tool',
      toolCall: {
        id: randomUUID(),
        name,
        arguments: argSnippet ? coerceToolArguments(argSnippet) : {},
        status: normalizeToolStatus(rawStatus, 'running'),
      },
    };
  }

  // 3. Fatal CLI error lines
  if (/^(?:Error|Fatal|HarnessError|TypeError|SyntaxError|UnhandledPromiseRejection):/i.test(cleaned)) {
    return { kind: 'error', text: cleaned };
  }

  // 4. Plain text assistant output delta
  return { kind: 'delta', text: `${cleaned}\n` };
}

/**
 * Build CLI arguments for invoking `dsh` in headless single-task mode.
 * Real `dsh --profile headless "<task>"` takes the task string after launcher flags.
 * Supports profile and patch overrides via `OPENTV_DSH_PROFILE` and `OPENTV_DSH_PATCH`.
 */
export function buildDshHeadlessArgs(opts: BuildDshHeadlessArgsOptions): string[] {
  const env = opts.env ?? process.env;
  const profile = opts.profile?.trim() || env.OPENTV_DSH_PROFILE?.trim() || 'headless';
  const patchPath = opts.patchPath?.trim() || env.OPENTV_DSH_PATCH?.trim() || '';

  const args: string[] = ['--profile', profile];
  if (patchPath) {
    args.push('--patch', patchPath);
  }

  const directives: string[] = [];
  if (opts.mode && opts.mode !== 'auto') {
    directives.push(`mode=${opts.mode}`);
  }
  if (opts.model?.trim()) {
    directives.push(`model=${opts.model.trim()}`);
  }
  if (opts.mcpUrl?.trim()) {
    directives.push(`mcp=${opts.mcpUrl.trim()}`);
  }
  if (opts.cwd?.trim()) {
    directives.push(`cwd=${opts.cwd.trim()}`);
  }

  const prompt = opts.prompt.trim();
  const taskText =
    directives.length > 0 ? `[${BRAND.displayName} Context: ${directives.join(' | ')}]\n${prompt}` : prompt;

  args.push(taskText);
  return args;
}
