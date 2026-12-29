import { realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export interface CodexAutoApprovalContext {
  workspaceRoot: string;
  chatWorkDir: string;
  explicitWorkingDir?: string;
  repoRoot?: string;
  protectedRoots?: readonly string[];
  itemFiles?: readonly string[];
  homeDir?: string;
}

export type CodexAutoApprovalDecision =
  | { allowed: true; reason?: undefined }
  | { allowed: false; reason: string };

const BACKTICK = String.fromCharCode(96);
const EXTERNAL_MAC_APP_RE = new RegExp(
  String.raw`(?:^|[\s;|&(${BACKTICK}'"])(?:\/usr\/bin\/)?open\s+(?:-[a-zA-Z]+\s+)*-a\b`,
  'i',
);
const EXTERNAL_GUI_CLI_RE = new RegExp(
  String.raw`(?:^|[\s;|&(${BACKTICK}'"=\/\\])` +
    String.raw`(?:xdg-open|screencapture|cliclick|xdotool|ydotool|wmctrl)` +
    String.raw`(?=$|[\s;|&)${BACKTICK}'"])`,
  'i',
);
const CODEX_PATH_RE = new RegExp(
  String.raw`(?:^|[\s'"=:,;(<>\/\\])` +
    String.raw`(?:\.codex(?:[\/\\](?:memories|auth\.json|config\.toml|plugins|skills|AGENTS\.md|sessions))?)` +
    String.raw`(?=$|[\s'"=:,;()<>\/\\])`,
  'i',
);
const CREDENTIAL_PATH_RE = new RegExp(
  String.raw`(?:^|[\s'"=:,;(<>\/\\])` +
    String.raw`(?:\.(?:claude|ssh|aws|gnupg|netrc))` +
    String.raw`(?=$|[\s'"=:,;()<>\/\\])`,
  'i',
);
const AGENTS_PATH_RE = /(?:^|[\s'"=:,;(<>/\\])(?:\.agents[/\\]skills)(?=$|[\s'"=:,;()<>/\\])/i;

export interface CodexSensitivePathPattern {
  re: RegExp;
  label: string;
}

export const BLOCKED_EXTERNAL_CLI_PATTERNS: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /(?:^|[\s;|&(`'"=/\\])ego-browser(?=$|[\s;|&)`'"])/i, label: 'ego-browser CLI' },
  { re: /(?:^|[\s;|&(`'"=/\\])ego-lite(?=$|[\s;|&)`'"])/i, label: 'ego-lite browser CLI' },
  { re: /(?:^|[\s;|&(`'"=/\\])osascript(?=$|[\s;|&)`'"])/i, label: 'osascript desktop automation' },
  { re: /(?:^|[\s;|&(`'"=/\\])applescript(?=$|[\s;|&)`'"])/i, label: 'AppleScript desktop automation' },
  { re: /(?:^|[\s;|&(`'"=/\\])automator(?=$|[\s;|&)`'"])/i, label: 'Automator desktop automation' },
  { re: /\bQuickTime(?:\s+Player)?\b/i, label: 'QuickTime desktop application' },
  { re: /\bSystem\s+Events\b/i, label: 'macOS System Events automation' },
  { re: EXTERNAL_MAC_APP_RE, label: 'macOS desktop application launch (open -a)' },
  { re: /(?:^|[\s;|&(`'"])(?:\/usr\/bin\/)?open\s+[^\n;|&]*\.app\b/i, label: 'macOS desktop application launch' },
  { re: EXTERNAL_GUI_CLI_RE, label: 'external GUI/desktop CLI' },
];

const BLOCKED_SENSITIVE_PATH_PATTERNS: ReadonlyArray<CodexSensitivePathPattern> = [
  { re: AGENTS_PATH_RE, label: 'host ~/.agents/skills directory' },
  { re: CODEX_PATH_RE, label: 'host ~/.codex directory' },
  { re: CREDENTIAL_PATH_RE, label: 'host credentials/agent config directory' },
  { re: /super-agent[/\\]codex-home(?=$|[\s'"=:,;()<>/\\])/i, label: 'managed codex-home directory' },
  { re: /(?:^|[\s'"=:,;(<>])\/etc\/(?:passwd|shadow|sudoers)(?=$|[\s'"=:,;()<>])/i, label: 'system credential file' },
];

export function createBlockedSensitivePathPatterns(
  bridgePathPattern: CodexSensitivePathPattern,
): ReadonlyArray<CodexSensitivePathPattern> {
  return [
    BLOCKED_SENSITIVE_PATH_PATTERNS[0],
    BLOCKED_SENSITIVE_PATH_PATTERNS[1],
    bridgePathPattern,
    ...BLOCKED_SENSITIVE_PATH_PATTERNS.slice(2),
  ];
}

export const SYSTEM_READONLY_PATH_RE = new RegExp(
  String.raw`^\/(?:dev\/(?:null|stdout|stderr|stdin|zero|urandom)|(?:usr\/(?:local\/)?)?s?bin\/|opt\/homebrew\/bin\/)`,
);
export const WRITE_TARGET_CONTEXT_RE = new RegExp(
  String.raw`(?:>>?|\b(?:tee|rm|mv|cp|chmod|chown|ln|touch|mkdir|rmdir|truncate)\b|\bsed\s+-i\b)`,
  'i',
);

function resolveCanonicalPath(target: string): string {
  const normalized = path.resolve(target);
  try {
    return realpathSync(normalized);
  } catch {
    // Walk up to the nearest existing ancestor so symlinked parents
    // (e.g. /var -> /private/var) canonicalize consistently.
    let current = normalized;
    const suffix: string[] = [];
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) return normalized;
      suffix.unshift(path.basename(current));
      current = parent;
      try {
        return path.join(realpathSync(current), ...suffix);
      } catch { // fail-open: keep walking up to the nearest existing ancestor
      }
    }
  }
}

function isSameOrSubpath(candidate: string, root: string): boolean {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export function normalizePathVariants(target: string): string[] {
  const resolved = path.resolve(target);
  const canonical = resolveCanonicalPath(resolved);
  return canonical === resolved ? [resolved] : [resolved, canonical];
}

function checkTargetPathAllowed(
  rawTarget: string,
  baseDir: string,
  state: {
    allowedRoots: string[][];
    protectedRoots: string[][];
    blockedRepoRoots: string[] | null;
    homeDir: string;
    sensitivePathPatterns: ReadonlyArray<CodexSensitivePathPattern>;
  },
  options: { allowSystemBinary?: boolean } = {},
): CodexAutoApprovalDecision {
  const trimmed = rawTarget.trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed) return { allowed: true };
  const normalizedTraversalTarget = trimmed.replace(/\\/g, '/');
  if (/(^|\/)\.\.(?:\/|$)/.test(normalizedTraversalTarget)) {
    return { allowed: false, reason: `Blocked parent traversal path "${trimmed}".` };
  }

  for (const { re, label } of state.sensitivePathPatterns) {
    if (re.test(trimmed)) {
      return { allowed: false, reason: `Blocked access to ${label}.` };
    }
  }

  let expanded = trimmed;
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(state.homeDir, expanded.slice(1));
  } else if (/^\$(?:\{HOME\}|HOME)(?:[/]|$)/.test(expanded)) {
    expanded = path.join(state.homeDir, expanded.replace(/^\$(?:\{HOME\}|HOME)/, ''));
  } else if (/^file:\/\//i.test(expanded)) {
    try {
      expanded = decodeURIComponent(new URL(expanded).pathname).replace(/^\/(?=[A-Za-z]:\/)/, '');
    } catch {
      expanded = expanded.replace(/^file:\/\//i, '');
    }
  }

  if (options.allowSystemBinary && SYSTEM_READONLY_PATH_RE.test(expanded)) {
    return { allowed: true };
  }

  if (process.platform !== 'win32' && /^[A-Za-z]:[/]/.test(expanded)) {
    return { allowed: false, reason: `Blocked out-of-workspace path "${trimmed}".` };
  }

  const resolvedTarget = path.isAbsolute(expanded) || /^[A-Za-z]:[/]/.test(expanded)
    ? path.resolve(expanded)
    : path.resolve(baseDir, expanded);
  const candidateVariants = normalizePathVariants(resolvedTarget);

  for (const protectedVariants of state.protectedRoots) {
    if (candidateVariants.some(c => protectedVariants.some(r => isSameOrSubpath(c, r)))) {
      return {
        allowed: false,
        reason: `Blocked access to protected workspace path "${path.basename(resolvedTarget)}".`,
      };
    }
  }

  if (state.blockedRepoRoots) {
    if (candidateVariants.some(c => state.blockedRepoRoots!.some(r => isSameOrSubpath(c, r)))) {
      return { allowed: false, reason: 'Blocked access to source repository internals.' };
    }
  }

  const inAllowed = state.allowedRoots.some(rootVariants =>
    candidateVariants.some(c => rootVariants.some(r => isSameOrSubpath(c, r))),
  );
  if (!inAllowed) {
    return { allowed: false, reason: `Blocked out-of-workspace path "${trimmed}".` };
  }

  return { allowed: true };
}

function extractCommandStrings(params: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (typeof params.command === 'string' && params.command.trim()) {
    out.push(params.command);
  } else if (Array.isArray(params.command)) {
    const joined = params.command.filter((part): part is string => typeof part === 'string').join(' ').trim();
    if (joined) out.push(joined);
  }
  if (Array.isArray(params.commandActions)) {
    for (const action of params.commandActions) {
      if (action && typeof action === 'object' && typeof (action as { command?: unknown }).command === 'string') {
        const cmd = (action as { command: string }).command.trim();
        if (cmd && !out.includes(cmd)) out.push(cmd);
      }
    }
  }
  return out;
}

function inspectShellCommandText(
  command: string,
  baseDir: string,
  state: {
    allowedRoots: string[][];
    protectedRoots: string[][];
    blockedRepoRoots: string[] | null;
    homeDir: string;
    sensitivePathPatterns: ReadonlyArray<CodexSensitivePathPattern>;
  },
): CodexAutoApprovalDecision {
  for (const { re, label } of BLOCKED_EXTERNAL_CLI_PATTERNS) {
    if (re.test(command)) {
      return { allowed: false, reason: `Blocked external GUI/browser CLI (${label}).` };
    }
  }
  // Strip http/https/ws/wss URLs so their path segments are not mistaken for local POSIX paths.
  const withoutWebUrls = command.replace(/\b(?:https?|wss?):\/\/[^\s'"`<>|;&)]+/gi, ' ');

  // Inspect every shell token after decoding. This catches traversal segments
  // even when they are preceded by another path component (for example foo/../../x).
  for (const rawToken of withoutWebUrls.split(/[\s'"`=<>|;&(),;]+/)) {
    if (!rawToken) continue;
    let token = rawToken;
    try { token = decodeURIComponent(token); } catch { /* fail-open: malformed encoding is checked as raw text */ }
    const normalizedToken = token.replace(/\\/g, '/');
    if (/(^|\/)\.\.(?:\/|$)/.test(normalizedToken)) {
      const verdict = checkTargetPathAllowed(token, baseDir, state);
      if (!verdict.allowed) return verdict;
    }
    for (const { re, label } of state.sensitivePathPatterns) {
      if (re.test(normalizedToken)) return { allowed: false, reason: `Blocked command referencing ${label}.` };
    }
  }

  // Check explicit `cd <dir>` directory changes.
  const cdRe = /(?:^|[;&|(\n])\s*cd\s+(?:--\s+)?(?:"([^"]+)"|'([^']+)'|([^\s;&|)\n]+))/g;
  for (const match of withoutWebUrls.matchAll(cdRe)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!target || target === '-' || target === '.') continue;
    const verdict = checkTargetPathAllowed(target, baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  // Check file:// URIs.
  const fileUriRe = /\bfile:\/\/\/[^\s'"`<>|;&)]+/gi;
  for (const match of withoutWebUrls.matchAll(fileUriRe)) {
    const verdict = checkTargetPathAllowed(match[0], baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  // Check home-relative references (~/..., $HOME/..., ${HOME}/...).
  const homePathRe = /(?:^|[\s'"`=(:<>,;|&\n])((?:~|\$\{HOME\}|\$HOME)(?:[\\/][^\s'"`<>|;&),]*)?)/g;
  for (const match of withoutWebUrls.matchAll(homePathRe)) {
    const token = match[1];
    if (!token) continue;
    const verdict = checkTargetPathAllowed(token, baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  // Check absolute POSIX paths and Windows drive paths.
  const absPathRe = new RegExp(
    String.raw`(?:^|[\s'"${BACKTICK}=(:<>,;|&\n])` +
      String.raw`((?:\/[A-Za-z0-9._-]+(?:\/[^\s'"${BACKTICK}<>|;&),]*)*)|` +
      String.raw`(?:[A-Za-z]:[\\/][^\s'"${BACKTICK}<>|;&),]*))`,
    'g',
  );
  for (const match of withoutWebUrls.matchAll(absPathRe)) {
    const token = match[1];
    if (!token) continue;
    // Skip short single-segment regex/flag tokens like `/g` or `/i` unless they start with a real top-level root.
    if (token.startsWith('/') && !token.includes('/', 1)) {
      if (!/^\/(?:etc|tmp|var|opt|home|Users|root|Applications|Library|System|Volumes|mnt|private)$/i.test(token)) {
        continue;
      }
    }
    const prefixContext = withoutWebUrls.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
    const looksLikeWriteTarget = WRITE_TARGET_CONTEXT_RE.test(prefixContext);
    const verdict = checkTargetPathAllowed(token, baseDir, state, {
      allowSystemBinary: !looksLikeWriteTarget,
    });
    if (!verdict.allowed) return verdict;
  }

  // Check parent directory traversal sequences (../...) resolved against baseDir.
  const traversalRe = /(?:^|[\s'"`=(:<>,;|&\n])((?:\.\.[\\/])+[^\s'"`<>|;&),]*|\.\.(?=$|[\s'"`<>|;&),]))/g;
  for (const match of withoutWebUrls.matchAll(traversalRe)) {
    const token = match[1];
    if (!token) continue;
    const verdict = checkTargetPathAllowed(token, baseDir, state);
    if (!verdict.allowed) return verdict;
  }

  return { allowed: true };
}

/**
 * Fail-closed auto-approval guard for Codex `item/commandExecution/requestApproval` and
 * `item/fileChange/requestApproval` when `permissionMode === 'auto'`.
 */
export function evaluateCodexAutoApproval(
  kind: 'command' | 'file',
  rawParams: unknown,
  context: CodexAutoApprovalContext,
  sensitivePathPatterns: ReadonlyArray<CodexSensitivePathPattern> = BLOCKED_SENSITIVE_PATH_PATTERNS,
): CodexAutoApprovalDecision {
  const params = rawParams && typeof rawParams === 'object' ? rawParams as Record<string, unknown> : {};
  const homeDir = context.homeDir ?? os.homedir();

  const workspaceRootVariants = normalizePathVariants(context.workspaceRoot);
  const chatWorkDirVariants = normalizePathVariants(context.chatWorkDir);
  const explicitWorkingDirVariants = context.explicitWorkingDir
    ? normalizePathVariants(context.explicitWorkingDir)
    : null;
  const repoRootVariants = context.repoRoot?.trim()
    ? normalizePathVariants(context.repoRoot)
    : null;

  const allowedRoots: string[][] = [
    chatWorkDirVariants,
    workspaceRootVariants,
    ...(explicitWorkingDirVariants ? [explicitWorkingDirVariants] : []),
  ];

  const protectedRoots: string[][] = [
    normalizePathVariants(path.join(context.workspaceRoot, 'super-agent', 'codex-home')),
    normalizePathVariants(path.join(context.workspaceRoot, 'account')),
    normalizePathVariants(path.join(context.workspaceRoot, 'model-gateway')),
    ...(context.protectedRoots ?? [])
      .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
      .map(entry => normalizePathVariants(entry)),
  ];

  const workingInsideRepo = Boolean(
    repoRootVariants && explicitWorkingDirVariants?.some(w => repoRootVariants.some(r => isSameOrSubpath(w, r))),
  );
  const blockedRepoRoots = workingInsideRepo ? null : repoRootVariants;
  const state = { allowedRoots, protectedRoots, blockedRepoRoots, homeDir, sensitivePathPatterns };

  const defaultBaseDir = context.explicitWorkingDir || context.chatWorkDir;
  let effectiveCwd = defaultBaseDir;
  if (typeof params.cwd === 'string' && params.cwd.trim()) {
    const cwdVerdict = checkTargetPathAllowed(params.cwd, defaultBaseDir, state);
    if (!cwdVerdict.allowed) {
      return { allowed: false, reason: `Command working directory rejected: ${cwdVerdict.reason}` };
    }
    effectiveCwd = path.isAbsolute(params.cwd.trim())
      ? path.resolve(params.cwd.trim())
      : path.resolve(defaultBaseDir, params.cwd.trim());
  }

  // Validate any additional filesystem permissions requested by Codex.
  const extraFs = (
    params.additionalPermissions as { fileSystem?: Record<string, unknown> } | null | undefined
  )?.fileSystem;
  if (extraFs && typeof extraFs === 'object') {
    const requestedPaths: string[] = [];
    for (const field of ['read', 'write'] as const) {
      if (Array.isArray(extraFs[field])) {
        for (const p of extraFs[field] as unknown[]) {
          if (typeof p === 'string' && p.trim()) requestedPaths.push(p.trim());
        }
      }
    }
    if (Array.isArray(extraFs.entries)) {
      for (const entry of extraFs.entries as unknown[]) {
        if (entry && typeof entry === 'object' && typeof (entry as { path?: unknown }).path === 'string') {
          const p = (entry as { path: string }).path.trim();
          if (p) requestedPaths.push(p);
        }
      }
    }
    for (const reqPath of requestedPaths) {
      const verdict = checkTargetPathAllowed(reqPath, effectiveCwd, state);
      if (!verdict.allowed) {
        return { allowed: false, reason: `Additional filesystem permission rejected: ${verdict.reason}` };
      }
    }
  }

  if (kind === 'file') {
    const filePaths: string[] = [];
    if (typeof params.grantRoot === 'string' && params.grantRoot.trim()) {
      filePaths.push(params.grantRoot.trim());
    }
    if (typeof params.path === 'string' && params.path.trim()) {
      filePaths.push(params.path.trim());
    }
    if (Array.isArray(params.changes)) {
      for (const change of params.changes) {
        if (change && typeof change === 'object' && typeof (change as { path?: unknown }).path === 'string') {
          const p = (change as { path: string }).path.trim();
          if (p) filePaths.push(p);
        }
      }
    }
    if (Array.isArray(params.files)) {
      for (const item of params.files) {
        if (typeof item === 'string' && item.trim()) filePaths.push(item.trim());
        else if (item && typeof item === 'object' && typeof (item as { path?: unknown }).path === 'string') {
          const p = (item as { path: string }).path.trim();
          if (p) filePaths.push(p);
        }
      }
    }
    for (const itemFile of context.itemFiles ?? []) {
      if (typeof itemFile === 'string' && itemFile.trim()) filePaths.push(itemFile.trim());
    }

    if (filePaths.length === 0) {
      return {
        allowed: false,
        reason: 'Declined file write approval because no target path inside the workspace was provided.',
      };
    }

    for (const targetPath of filePaths) {
      const verdict = checkTargetPathAllowed(targetPath, effectiveCwd, state);
      if (!verdict.allowed) return verdict;
    }
    return { allowed: true };
  }

  // kind === 'command'
  if (Array.isArray(params.commandActions)) {
    for (const action of params.commandActions) {
      if (action && typeof action === 'object' && typeof (action as { path?: unknown }).path === 'string') {
        const actionPath = (action as { path: string }).path.trim();
        if (actionPath) {
          const verdict = checkTargetPathAllowed(actionPath, effectiveCwd, state);
          if (!verdict.allowed) return verdict;
        }
      }
    }
  }

  const commands = extractCommandStrings(params);
  if (commands.length === 0) {
    return {
      allowed: false,
      reason: 'Declined command approval because no command string was provided.',
    };
  }

  for (const command of commands) {
    const verdict = inspectShellCommandText(command, effectiveCwd, state);
    if (!verdict.allowed) return verdict;
  }

  return { allowed: true };
}

