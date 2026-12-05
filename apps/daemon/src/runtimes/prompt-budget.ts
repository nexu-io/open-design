import type { RuntimeAgentDef, RuntimePromptBudgetError } from './types.js';

function promptArgvBudgetMessage(
  def: RuntimeAgentDef,
  bytes: number,
  limit: number,
): string {
  if (def.id === 'deepseek') {
    return (
      `${def.name} currently accepts prompts only as a command-line argument, and this run's composed prompt exceeds the safe size (${bytes} > ${limit} bytes). ` +
      'Reduce the selected skills/design-system context or conversation length, or use DeepSeek through an API/provider model connection for large contexts. Pick a stdin-capable adapter when the prompt must include large local context.'
    );
  }
  return (
    `${def.name} requires the prompt as a command-line argument and this run's composed prompt exceeds the safe size (${bytes} > ${limit} bytes). ` +
    'Reduce the selected skills/design-system context, shorten the conversation, or pick an adapter with stdin support.'
  );
}

// `maxPromptArgBytes` is sized for Windows' ~32 KB CreateProcess
// command-line limit (see deepseek.ts). On POSIX the per-arg ceiling is far
// higher — Linux's MAX_ARG_STRLEN is 128 KB and macOS's ARG_MAX is 256 KB
// (total argv+env) — and the *real* Windows command-line cap is guarded
// precisely post-buildArgs by checkWindowsCmdShim/DirectExeCommandLineBudget.
// So applying the conservative Windows byte budget unconditionally on
// macOS/Linux false-positives on normal projects (system prompt + DESIGN.md +
// skills ≈ 50-70 KB) with a confusing "prompt too long" (issue #4473). On
// POSIX we keep a much larger guard — still below Linux's 128 KiB per-arg
// ceiling — purely so a runaway prompt still fails fast with the actionable
// message instead of a generic spawn E2BIG.
const POSIX_ARGV_PROMPT_BUDGET = 120_000;

function resolveArgvPromptBudget(
  maxPromptArgBytes: number,
  platform: NodeJS.Platform,
): number {
  if (platform === 'win32') return maxPromptArgBytes;
  return Math.max(maxPromptArgBytes, POSIX_ARGV_PROMPT_BUDGET);
}

export function checkPromptArgvBudget(
  def: RuntimeAgentDef | null | undefined,
  composed: unknown,
  platform: NodeJS.Platform = process.platform,
): RuntimePromptBudgetError | null {
  if (!def || typeof def.maxPromptArgBytes !== 'number') return null;
  const bytes = Buffer.byteLength(
    typeof composed === 'string' ? composed : '',
    'utf8',
  );
  const limit = resolveArgvPromptBudget(def.maxPromptArgBytes, platform);
  if (bytes <= limit) return null;
  return {
    code: 'AGENT_PROMPT_TOO_LARGE',
    message: promptArgvBudgetMessage(def, bytes, limit),
    bytes,
    limit,
  };
}

// Mirror of packages/platform's `quoteWindowsCommandArg`, kept local so
// `checkWindowsCmdShimCommandLineBudget` can run on macOS/Linux against
// a fake `.cmd` path in tests without forking on `process.platform`.
// Must stay byte-for-byte identical to the platform copy — the helper's
// whole point is to compute the exact `cmd.exe /d /s /c "<inner>"` line
// the spawn path will produce on Windows. The `%` → `"^%"` substitution
// neutralizes cmd.exe's percent-expansion for prompts that ride argv
// (DeepSeek TUI today): `%name%` pairs would otherwise be expanded from
// the daemon environment before the child reads them, leaking secrets
// like `%DEEPSEEK_API_KEY%` whenever the prompt mentions an env-var name.
function quoteForWindowsCmdShim(value: unknown): string {
  const str = String(value ?? '');
  if (!/[\s"&<>|^%]/.test(str)) return str;
  const escaped = str.replace(/"/g, '""').replace(/%/g, '"^%"');
  return `"${escaped}"`;
}

// Mirror of libuv's `quote_cmd_arg` (process-stdio.c), the exact rule
// Node uses on Windows when it composes a CreateProcess command line for
// a direct executable spawn (not a `.cmd` / `.bat` shim, which goes
// through `quoteForWindowsCmdShim` above). Each embedded `"` becomes
// `\"`, every backslash that ends up adjacent to a quote (or to the
// closing wrap quote) gets doubled, and an arg with whitespace or a
// quote is wrapped in outer `"..."`. Kept local so the budget check
// works on macOS/Linux test hosts against a fake `C:\…\foo.exe` path.
function quoteForWindowsDirectExe(value: unknown): string {
  const str = String(value ?? '');
  // libuv emits a literal `""` for an empty argv entry so it survives
  // CommandLineToArgvW round-tripping; mirror that.
  if (str.length === 0) return '""';
  // Fast path: no whitespace and no quote — pass through unchanged. This
  // matches libuv's `wcspbrk(source, L" \t\"")` early return.
  if (!/[\s"]/.test(str)) return str;
  // No quote, no backslash: simple wrap, no per-char escaping needed.
  if (!/[\\"]/.test(str)) return `"${str}"`;
  // Slow path: walk the string, counting consecutive backslashes so we
  // can double them whenever they precede a `"` or the closing wrap
  // quote. Following the documented Windows convention:
  //   - 2n  backslashes + `"`  →  emit `\\` × 2n  + `\"`
  //   - 2n+1 backslashes + `"` →  emit `\\` × (2n+1) + `\"`
  //   - n backslashes not before `"`  →  emit `\\` × n unchanged
  //   - trailing backslashes (before the closing wrap quote)  →  doubled
  let result = '"';
  let backslashes = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '\\') {
      backslashes++;
    } else if (ch === '"') {
      result += '\\'.repeat(2 * backslashes + 1) + '"';
      backslashes = 0;
    } else {
      result += '\\'.repeat(backslashes) + ch;
      backslashes = 0;
    }
  }
  result += '\\'.repeat(2 * backslashes) + '"';
  return result;
}

// Windows' CreateProcess caps `lpCommandLine` at 32_767 chars. Going
// through a `.cmd` / `.bat` shim adds a `cmd.exe /d /s /c "<inner>"`
// wrapper, and `quoteForWindowsCmdShim` doubles every embedded `"` plus
// wraps any whitespace/special-char arg in outer quotes — so a prompt
// well under `maxPromptArgBytes` can still expand past the kernel cap
// once it's run through the shim. Leave headroom for any per-CLI flag
// the adapter might tack on at exec time and for cmd.exe's own framing.
const WINDOWS_CREATE_PROCESS_LIMIT = 32_767;
const WINDOWS_CREATE_PROCESS_HEADROOM = 256;

// Post-buildArgs guard for argv-bound adapters whose binary resolves to
// a Windows `.cmd` / `.bat` shim. Computes the exact command line shape
// `createCommandInvocation` (in packages/platform) hands to `spawn` —
// `cmd.exe /d /s /c "<quoted command + quoted args>"` — and refuses the
// run when that line would exceed the CreateProcess limit (less a small
// headroom). Returns the same `AGENT_PROMPT_TOO_LARGE` shape as
// `checkPromptArgvBudget` so the SSE error path in `/api/chat` doesn't
// have to special-case it.
//
// No-op when:
//   - the adapter doesn't declare `maxPromptArgBytes` (stdin adapters
//     never go through this path);
//   - the resolved binary isn't a `.cmd` / `.bat` (POSIX hosts and
//     direct `.exe` resolutions on Windows skip the cmd.exe wrap);
//   - the assembled line fits comfortably under the kernel cap.
//
// Pure: takes `resolvedBin` explicitly so a test on macOS can pass a
// fake `C:\\…\\deepseek.cmd` path and exercise the same math the daemon
// would run on Windows.
export function checkWindowsCmdShimCommandLineBudget(
  def: RuntimeAgentDef | null | undefined,
  resolvedBin: unknown,
  args: unknown,
): RuntimePromptBudgetError | null {
  if (!def || typeof def.maxPromptArgBytes !== 'number') return null;
  if (typeof resolvedBin !== 'string' || !/\.(bat|cmd)$/i.test(resolvedBin))
    return null;
  const argList = Array.isArray(args) ? args : [];
  const inner = [resolvedBin, ...argList].map(quoteForWindowsCmdShim).join(' ');
  // `cmd.exe /d /s /c "<inner>"` — same shape as buildCmdShimInvocation
  // in packages/platform; the leading 'cmd.exe ' + '/d /s /c ' framing
  // plus the two outer quote chars rounds out the full command line.
  const commandLineLength = 'cmd.exe /d /s /c '.length + inner.length + 2;
  const safeLimit =
    WINDOWS_CREATE_PROCESS_LIMIT - WINDOWS_CREATE_PROCESS_HEADROOM;
  if (commandLineLength <= safeLimit) return null;
  return {
    code: 'AGENT_PROMPT_TOO_LARGE',
    message:
      `${def.name} on Windows runs through a .cmd shim and this run's prompt would expand past the CreateProcess command-line limit ` +
      `after cmd.exe quote-doubling (${commandLineLength} > ${safeLimit} chars). ` +
      'Reduce quote-heavy content in the selected skills/design-system context, shorten the conversation, or pick an adapter with stdin support.',
    commandLineLength,
    limit: safeLimit,
  };
}

// Heuristic: does `resolvedBin` look like a Windows path? Used by the
// direct-exe guard so a test on a POSIX host can drive a fake
// `C:\…\foo.exe` path through the same math the daemon would run on
// Windows, while still skipping POSIX-shaped paths (which never go
// through CreateProcess).
function looksLikeWindowsPath(p: unknown): boolean {
  if (typeof p !== 'string' || p.length === 0) return false;
  // Drive-letter (`C:\…`, `C:/…`) or UNC (`\\server\share\…`).
  return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('\\\\');
}

// Companion to `checkWindowsCmdShimCommandLineBudget` for argv-bound
// adapters whose binary resolves directly to a Windows executable
// (a cargo-installed `deepseek.exe`, a hand-built release, or any other
// non-shim install path). `createCommandInvocation` does *not* wrap the
// call in `cmd.exe /d /s /c "<inner>"` for those — but Node/libuv still
// composes a CreateProcess `lpCommandLine` by walking each argv entry
// through `quote_cmd_arg`, which doubles backslashes adjacent to quotes
// and escapes every embedded `"` as `\"`. A quote-heavy prompt that fits
// under the raw `maxPromptArgBytes` budget can therefore still expand
// past the kernel's 32_767-char `lpCommandLine` cap on a direct `.exe`
// spawn, surfacing as a generic `spawn ENAMETOOLONG` instead of the
// adapter-named `AGENT_PROMPT_TOO_LARGE` the budget guard exists to
// emit. Returns the same error shape as the cmd-shim guard so the SSE
// error path in `/api/chat` doesn't have to special-case it.
//
// No-op when:
//   - the adapter doesn't declare `maxPromptArgBytes` (stdin adapters
//     never go through this path);
//   - the resolved binary is a `.cmd` / `.bat` shim — that's handled by
//     `checkWindowsCmdShimCommandLineBudget` so we don't double-emit;
//   - the resolved binary is not a Windows path (no CreateProcess
//     command-line shape to budget);
//   - the assembled command line fits under the safe limit.
//
// Pure: takes `resolvedBin` and `args` explicitly so a test on macOS can
// pass a fake `C:\…\deepseek.exe` and exercise the same math the daemon
// would run on Windows. The libuv quoting math lives in
// `quoteForWindowsDirectExe` above.
export function checkWindowsDirectExeCommandLineBudget(
  def: RuntimeAgentDef | null | undefined,
  resolvedBin: unknown,
  args: unknown,
): RuntimePromptBudgetError | null {
  if (!def || typeof def.maxPromptArgBytes !== 'number') return null;
  if (typeof resolvedBin !== 'string' || resolvedBin.length === 0) return null;
  // The cmd-shim guard owns `.bat` / `.cmd`; skip those here so a single
  // oversized prompt doesn't trip both guards.
  if (/\.(bat|cmd)$/i.test(resolvedBin)) return null;
  // Only fire for Windows-shaped resolved binaries. On POSIX-shaped
  // paths, `execvp` accepts each argv entry as a separate buffer —
  // there's no command-line concatenation step that could expand past a
  // kernel cap, so we have nothing to guard.
  if (!looksLikeWindowsPath(resolvedBin)) return null;
  const argList = Array.isArray(args) ? args : [];
  // `[command, ...args].map(quote).join(' ')` is the exact shape libuv
  // builds before handing it to CreateProcess.
  const commandLineLength = [resolvedBin, ...argList]
    .map(quoteForWindowsDirectExe)
    .join(' ').length;
  const safeLimit =
    WINDOWS_CREATE_PROCESS_LIMIT - WINDOWS_CREATE_PROCESS_HEADROOM;
  if (commandLineLength <= safeLimit) return null;
  return {
    code: 'AGENT_PROMPT_TOO_LARGE',
    message:
      `${def.name} on Windows builds a CreateProcess command line and this run's prompt would expand past the limit ` +
      `after libuv quote-escaping (${commandLineLength} > ${safeLimit} chars). ` +
      'Reduce quote-heavy content in the selected skills/design-system context, shorten the conversation, or pick an adapter with stdin support.',
    commandLineLength,
    limit: safeLimit,
  };
}

/**
 * Default UTF-8 byte ceiling for `priorTranscript` across OD Next, handoff,
 * and stateless CLI runs. Matches the web client's `MAX_TRANSCRIPT_TOTAL_BYTES`
 * so direct API / MCP / handoff callers get the same protection.
 */
export const DEFAULT_MAX_PRIOR_TRANSCRIPT_BYTES = 24 * 1024;

const MIN_USEFUL_PRIOR_TRANSCRIPT_BYTES = 160;
const TRANSCRIPT_HEADING_SPLIT_RE =
  /\n\n(?=(?:## (?:user|assistant|context warning)[ \t]*(?:\r?\n|$)))/;

function utf8CodePointBytes(cp: number): number {
  if (cp <= 0x7f) return 1;
  if (cp <= 0x7ff) return 2;
  if (cp <= 0xffff) return 3;
  return 4;
}

function slicePrefixToUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  let bytes = 0;
  let end = 0;
  while (end < text.length) {
    const cp = text.codePointAt(end) ?? 0;
    const stepBytes = utf8CodePointBytes(cp);
    if (bytes + stepBytes > maxBytes) break;
    bytes += stepBytes;
    end += cp > 0xffff ? 2 : 1;
  }
  return text.slice(0, end);
}

function sliceSuffixToUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  let bytes = 0;
  let start = text.length;
  while (start > 0) {
    let charStart = start - 1;
    const low = text.charCodeAt(charStart);
    if (low >= 0xdc00 && low <= 0xdfff && charStart > 0) {
      const high = text.charCodeAt(charStart - 1);
      if (high >= 0xd800 && high <= 0xdbff) {
        charStart -= 1;
      }
    }
    const cp = text.codePointAt(charStart) ?? 0;
    const stepBytes = utf8CodePointBytes(cp);
    if (bytes + stepBytes > maxBytes) break;
    bytes += stepBytes;
    start = charStart;
  }
  return text.slice(start);
}

function splitTranscriptBlocks(text: string): string[] {
  if (/(?:^|\n\n)## (?:user|assistant|context warning)[ \t]*(?:\r?\n|$)/.test(text)) {
    return text.split(TRANSCRIPT_HEADING_SPLIT_RE).filter((block) => block.length > 0);
  }
  return text.split(/\n\n+/).filter((block) => block.length > 0);
}

function trimPriorBlockToUtf8Bytes(block: string, maxBytes: number): string {
  const totalBytes = Buffer.byteLength(block, 'utf8');
  if (totalBytes <= maxBytes) return block;
  if (maxBytes <= 0) return '';

  const newlineIndex = block.indexOf('\n');
  const hasHeader =
    newlineIndex >= 0 &&
    /^(?:## (?:user|assistant|context warning)|(?:user|assistant):)/.test(block);
  const header = hasHeader ? block.slice(0, newlineIndex + 1) : '';
  const body = hasHeader ? block.slice(newlineIndex + 1) : block;
  const headerBytes = Buffer.byteLength(header, 'utf8');
  const bodyBudget = maxBytes - headerBytes;
  if (bodyBudget <= 0) {
    return slicePrefixToUtf8Bytes(block, maxBytes);
  }

  const probeMarker = `\n\n[OpenDesign truncated ${totalBytes} bytes from this prior message to stay within the prompt budget. Full content remains in persisted history.]\n\n`;
  const markerReserve = Buffer.byteLength(probeMarker, 'utf8');
  if (bodyBudget <= markerReserve + 64) {
    const compactMarker = '\n\n[OpenDesign truncated prior message to stay within prompt budget.]';
    const compactReserve = Buffer.byteLength(compactMarker, 'utf8');
    if (bodyBudget <= compactReserve) {
      return slicePrefixToUtf8Bytes(block, maxBytes);
    }
    return `${header}${slicePrefixToUtf8Bytes(body, bodyBudget - compactReserve)}${compactMarker}`;
  }

  const availableBodyBytes = bodyBudget - markerReserve;
  const headBudget = Math.floor(availableBodyBytes * 0.65);
  const tailBudget = availableBodyBytes - headBudget;
  const head = slicePrefixToUtf8Bytes(body, headBudget);
  const tail = sliceSuffixToUtf8Bytes(body, tailBudget);
  const omittedBytes = Math.max(
    1,
    Buffer.byteLength(body, 'utf8') -
      Buffer.byteLength(head, 'utf8') -
      Buffer.byteLength(tail, 'utf8'),
  );
  const marker = `\n\n[OpenDesign truncated ${omittedBytes} bytes from this prior message to stay within the prompt budget. Full content remains in persisted history.]\n\n`;
  return `${header}${head}${marker}${tail}`;
}

function omittedEarlierBlocksNotice(count: number): string {
  return `[OpenDesign omitted ${count} earlier message${count === 1 ? '' : 's'} to stay within the prompt budget. Full history remains in persisted storage.]`;
}

/**
 * Bound a rendered prior-conversation transcript to `maxBytes` UTF-8 bytes by
 * pruning the oldest turns first and preserving the most recent turns.
 *
 * Returns `priorTranscript` byte-for-byte unchanged when it already fits.
 */
export function fitPriorTranscriptToByteBudget(
  priorTranscript: string,
  maxBytes: number,
): string {
  if (!priorTranscript) return '';
  if (Buffer.byteLength(priorTranscript, 'utf8') <= maxBytes) {
    return priorTranscript;
  }
  if (maxBytes < MIN_USEFUL_PRIOR_TRANSCRIPT_BYTES) {
    return '';
  }

  const blocks = splitTranscriptBlocks(priorTranscript);
  if (blocks.length === 0) return '';

  const sepBytes = 2; // '\n\n'
  const kept: string[] = [];
  let keptBytes = 0;
  let omittedCount = 0;

  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block === undefined) continue;
    const blockBytes = Buffer.byteLength(block, 'utf8');
    const noticeBytes =
      i > 0 ? Buffer.byteLength(omittedEarlierBlocksNotice(i), 'utf8') + sepBytes : 0;
    const extraSep = kept.length > 0 ? sepBytes : 0;

    if (keptBytes + extraSep + blockBytes + noticeBytes <= maxBytes) {
      kept.unshift(block);
      keptBytes += extraSep + blockBytes;
      continue;
    }

    if (kept.length === 0) {
      const available = Math.max(0, maxBytes - noticeBytes);
      if (available >= MIN_USEFUL_PRIOR_TRANSCRIPT_BYTES) {
        kept.unshift(trimPriorBlockToUtf8Bytes(block, available));
      } else if (i === 0) {
        kept.unshift(trimPriorBlockToUtf8Bytes(block, maxBytes));
      }
      omittedCount = i;
      break;
    }

    omittedCount = i + 1;
    break;
  }

  if (omittedCount > 0) {
    const notice = omittedEarlierBlocksNotice(omittedCount);
    const noticeBytes = Buffer.byteLength(notice, 'utf8');
    if (kept.length === 0) {
      return noticeBytes <= maxBytes ? notice : '';
    }
    const candidate = `${notice}\n\n${kept.join('\n\n')}`;
    if (Buffer.byteLength(candidate, 'utf8') <= maxBytes) {
      return candidate;
    }
  }
  return kept.join('\n\n');
}

/**
 * Bound a combined `## user` / `## assistant` transcript message to `maxBytes`
 * UTF-8 bytes while ALWAYS preserving the final `## user` turn verbatim.
 *
 * Used on the legacy stateless path (e.g. Antigravity) so an oversized history
 * never pushes the latest user message past the CLI's tail-truncation ceiling.
 */
export function fitTranscriptMessageToByteBudget(
  message: string,
  currentPrompt: string | undefined,
  maxBytes: number,
): string {
  if (!message) return '';
  if (Buffer.byteLength(message, 'utf8') <= maxBytes) {
    return message;
  }

  const hasFramedTurns =
    /(?:^|\n\n)## (?:user|assistant|context warning)[ \t]*(?:\r?\n|$)/.test(message);
  if (!hasFramedTurns) {
    const trimmedCurrent = typeof currentPrompt === 'string' ? currentPrompt.trim() : '';
    if (trimmedCurrent && trimmedCurrent !== message.trim()) {
      return trimmedCurrent;
    }
    return message;
  }

  const blocks = message
    .split(TRANSCRIPT_HEADING_SPLIT_RE)
    .filter((block) => block.length > 0);
  let latestUserBlockIndex = -1;
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const candidate = blocks[i];
    if (candidate !== undefined && /^## user[ \t]*(?:\r?\n|$)/.test(candidate)) {
      latestUserBlockIndex = i;
      break;
    }
  }
  if (latestUserBlockIndex < 0) {
    return fitPriorTranscriptToByteBudget(message, maxBytes);
  }

  const preservedTail = blocks.slice(latestUserBlockIndex).join('\n\n');
  const priorBlocks = blocks.slice(0, latestUserBlockIndex);
  if (priorBlocks.length === 0) {
    return preservedTail;
  }

  const tailBytes = Buffer.byteLength(preservedTail, 'utf8');
  const remainingForPrior = maxBytes - tailBytes - 2;
  if (remainingForPrior < MIN_USEFUL_PRIOR_TRANSCRIPT_BYTES) {
    return preservedTail;
  }

  const budgetedPrior = fitPriorTranscriptToByteBudget(
    priorBlocks.join('\n\n'),
    remainingForPrior,
  );
  return budgetedPrior ? `${budgetedPrior}\n\n${preservedTail}` : preservedTail;
}
