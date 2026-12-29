import { MAX_SUPER_AGENT_TOKEN_COUNT, normalizeSuperAgentUsage, sanitizeSuperAgentTokenCount } from './super-agent-usage.ts';
import { AGENT_RUNTIMES_API, BRIDGE_SCRIPT_VERSION } from '../shared/agent-runtimes.ts';
import { localAgents } from '../shared/local-agents.ts';
import { RuntimeEnv } from '../shared/runtime-env.ts';
import {
  BLOCKED_EXTERNAL_CLI_PATTERNS,
  BLOCKED_SENSITIVE_PATH_PATTERNS,
  ISOLATED_CODEX_FEATURES_BLOCK,
  PRESERVED_CODEX_CONFIG_KEYS,
  SYSTEM_READONLY_PATH_RE,
  WRITE_TARGET_CONTEXT_RE,
} from './super-agent-codex.ts';

const SAFE_TOKEN = /^[A-Za-z0-9_-]{12,128}$/;

export function renderBridgeInstallShellScript(options: { serverUrl: string; token: string }): string {
  const token = String(options.token || '').trim();
  if (!SAFE_TOKEN.test(token)) {
    throw new Error('Invalid bridge token');
  }
  const parsed = new URL(options.serverUrl);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Invalid server URL');
  }
  const serverUrl = parsed.origin;
  if (/['"\r\n\0\\$`<>|;&()]/.test(serverUrl)) {
    throw new Error('Server URL contains unsupported shell characters');
  }
  const scriptUrl = `${serverUrl}${AGENT_RUNTIMES_API}/bridge/script`;
  const configJson = JSON.stringify({ serverUrl, token }, null, 2);

  return `#!/usr/bin/env bash
set -euo pipefail

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js (>= 20) is required to run OpenMotion Agent Bridge." >&2
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Error: Node.js >= 20 is required (found $(node -v))." >&2
  exit 1
fi

BRIDGE_DIR="\${HOME}/.openmotion-bridge"
mkdir -p "$BRIDGE_DIR"
chmod 700 "$BRIDGE_DIR"

curl -fsSL '${scriptUrl}' -o "$BRIDGE_DIR/openmotion-agent-bridge.mjs"
chmod 600 "$BRIDGE_DIR/openmotion-agent-bridge.mjs"

cat > "$BRIDGE_DIR/config.json" <<'EOF'
${configJson}
EOF
chmod 600 "$BRIDGE_DIR/config.json"

echo "OpenMotion Agent Bridge installed in $BRIDGE_DIR"
exec node "$BRIDGE_DIR/openmotion-agent-bridge.mjs" --config "$BRIDGE_DIR/config.json" "$@"
`;
}

export function renderBridgeInstallPowerShellScript(options: { serverUrl: string; token: string }): string {
  const token = String(options.token || '').trim();
  if (!SAFE_TOKEN.test(token)) {
    throw new Error('Invalid bridge token');
  }
  const parsed = new URL(options.serverUrl);
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error('Invalid server URL');
  }
  const serverUrl = parsed.origin;
  if (/['"\r\n\0\\$`<>|;&()]/.test(serverUrl)) {
    throw new Error('Server URL contains unsupported shell characters');
  }
  const scriptUrl = `${serverUrl}${AGENT_RUNTIMES_API}/bridge/script`;
  const configJson = JSON.stringify({ serverUrl, token }, null, 2);

  return `$ErrorActionPreference = 'Stop'

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error 'Node.js (>= 20) is required to run OpenMotion Agent Bridge.'
  exit 1
}

$nodeMajor = [int](& node -p 'process.versions.node.split(".")[0]')
if ($nodeMajor -lt 20) {
  Write-Error "Node.js >= 20 is required (found $(& node -v))."
  exit 1
}

$bridgeDir = Join-Path $HOME '.openmotion-bridge'
New-Item -ItemType Directory -Force -Path $bridgeDir | Out-Null

$scriptPath = Join-Path $bridgeDir 'openmotion-agent-bridge.mjs'
Invoke-WebRequest -UseBasicParsing -Uri '${scriptUrl}' -OutFile $scriptPath

$configPath = Join-Path $bridgeDir 'config.json'
@'
${configJson}
'@ | Set-Content -Path $configPath -Encoding UTF8

Write-Host "OpenMotion Agent Bridge installed in $bridgeDir"
& node $scriptPath --config $configPath @args
`;
}

export function renderStandaloneBridgeScript(options: {
  defaultServerUrl?: string;
  version?: string;
} = {}): string {
  const defaultServerUrl = options.defaultServerUrl || '';
  const version = options.version || BRIDGE_SCRIPT_VERSION;
  const embeddedAgents = JSON.stringify(localAgents, null, 2);
  const embeddedPreservedCodexKeys = JSON.stringify(PRESERVED_CODEX_CONFIG_KEYS);
  const embeddedCodexFeatures = JSON.stringify(ISOLATED_CODEX_FEATURES_BLOCK);
  const embeddedBlockedCliPatterns = JSON.stringify(
    BLOCKED_EXTERNAL_CLI_PATTERNS.map(({ re, label }) => ({ source: re.source, flags: re.flags, label })),
  );
  const embeddedBlockedPathPatterns = JSON.stringify(
    BLOCKED_SENSITIVE_PATH_PATTERNS.map(({ re, label }) => ({ source: re.source, flags: re.flags, label })),
  );
  const embeddedSystemReadonlyRe = JSON.stringify({ source: SYSTEM_READONLY_PATH_RE.source, flags: SYSTEM_READONLY_PATH_RE.flags });
  const embeddedWriteTargetRe = JSON.stringify({ source: WRITE_TARGET_CONTEXT_RE.source, flags: WRITE_TARGET_CONTEXT_RE.flags });

  return `#!/usr/bin/env node
import { execFile, execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, realpathSync } from 'node:fs';
import { access, chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readlink, realpath, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const MAX_SUPER_AGENT_TOKEN_COUNT = ${MAX_SUPER_AGENT_TOKEN_COUNT};
const sanitizeSuperAgentTokenCount = ${sanitizeSuperAgentTokenCount.toString()};
const normalizeSuperAgentUsage = ${normalizeSuperAgentUsage.toString()};

const BRIDGE_VERSION = ${JSON.stringify(version)};
const API_PREFIX = ${JSON.stringify(AGENT_RUNTIMES_API)};
const DEFAULT_SERVER_URL = ${JSON.stringify(defaultServerUrl)};
const LOCAL_AGENTS = ${embeddedAgents};
const SCRIPT_PATH = fileURLToPath(import.meta.url);
const BRIDGE_ENV = ${JSON.stringify({ server: RuntimeEnv.nameOf('bridgeServer'), token: RuntimeEnv.nameOf('bridgeToken'), runId: RuntimeEnv.nameOf('bridgeRunId'), tools: RuntimeEnv.nameOf('bridgeToolsB64') })};

const PRESERVED_TOP_LEVEL_KEYS = new Set(${embeddedPreservedCodexKeys});
const ISOLATED_CODEX_FEATURES_BLOCK = ${embeddedCodexFeatures};
const BLOCKED_EXTERNAL_CLI_PATTERNS = (${embeddedBlockedCliPatterns}).map(p => ({ re: new RegExp(p.source, p.flags), label: p.label }));
const BLOCKED_SENSITIVE_PATH_PATTERNS = (${embeddedBlockedPathPatterns}).map(p => ({ re: new RegExp(p.source, p.flags), label: p.label }));
const SYSTEM_READONLY_PATH_RE = (r => new RegExp(r.source, r.flags))(${embeddedSystemReadonlyRe});
const WRITE_TARGET_CONTEXT_RE = (r => new RegExp(r.source, r.flags))(${embeddedWriteTargetRe});

function shouldPreserveHostCodexHome(env = process.env) {
  const raw = env.OPENMOTION_PRESERVE_CODEX_HOME?.trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes';
}

function stripTomlInlineComment(line) {
  let inSingle = false, inDouble = false, escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === '#') return line.slice(0, i);
  }
  return line;
}

function parseTomlSectionHeader(trimmed) {
  if (!trimmed.startsWith('[')) return null;
  const noComment = stripTomlInlineComment(trimmed).trim();
  if (noComment.startsWith('[[') && noComment.endsWith(']]')) return noComment.slice(2, -2).trim();
  if (noComment.startsWith('[') && noComment.endsWith(']')) return noComment.slice(1, -1).trim();
  return null;
}

function parseTomlKeySegments(raw) {
  const input = raw.trim();
  if (!input) return null;
  const segments = [];
  let i = 0;
  while (i < input.length) {
    while (i < input.length && /\\s/.test(input[i])) i += 1;
    if (i >= input.length) break;
    const ch = input[i];
    if (ch === '"') {
      let j = i + 1, escaped = false;
      while (j < input.length) {
        if (escaped) escaped = false;
        else if (input[j] === '\\\\') escaped = true;
        else if (input[j] === '"') break;
        j += 1;
      }
      if (j >= input.length) return null;
      const rawQuoted = input.slice(i, j + 1);
      try { segments.push(JSON.parse(rawQuoted)); } catch { segments.push(rawQuoted.slice(1, -1)); }
      i = j + 1;
    } else if (ch === "'") {
      const end = input.indexOf("'", i + 1);
      if (end < 0) return null;
      segments.push(input.slice(i + 1, end));
      i = end + 1;
    } else {
      const start = i;
      while (i < input.length && /[A-Za-z0-9_-]/.test(input[i])) i += 1;
      if (i === start) return null;
      segments.push(input.slice(start, i));
    }
    while (i < input.length && /\\s/.test(input[i])) i += 1;
    if (i < input.length) {
      if (input[i] !== '.') return null;
      i += 1;
      while (i < input.length && /\\s/.test(input[i])) i += 1;
      if (i >= input.length) return null;
    }
  }
  return segments.length > 0 ? segments : null;
}

function splitTomlKeyValue(trimmedLine) {
  let inSingle = false, inDouble = false, escaped = false;
  for (let i = 0; i < trimmedLine.length; i += 1) {
    const ch = trimmedLine[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === '#') return null;
    else if (ch === '=') {
      const keyRaw = trimmedLine.slice(0, i).trim();
      if (!keyRaw) return null;
      return { keyRaw, rhs: trimmedLine.slice(i + 1) };
    }
  }
  return null;
}

function parseTomlStringValue(rawRhs) {
  const value = stripTomlInlineComment(rawRhs).trim();
  if (!value) return null;
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    try {
      const parsed = JSON.parse(value);
      return typeof parsed === 'string' && parsed.trim() ? parsed : null;
    } catch {
      const inner = value.slice(1, -1);
      return inner.trim() ? inner : null;
    }
  }
  if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    const inner = value.slice(1, -1);
    return inner.trim() ? inner : null;
  }
  return null;
}

function formatTomlKeySegment(segment) {
  return /^[A-Za-z0-9_-]+$/.test(segment) ? segment : JSON.stringify(segment);
}

function isPreservedCodexTable(header) {
  const segments = parseTomlKeySegments(header);
  return Boolean(segments && segments[0] === 'model_providers');
}

function extractProfileTableName(header) {
  const segments = parseTomlKeySegments(header);
  if (!segments || segments.length !== 2 || segments[0] !== 'profiles') return null;
  return segments[1] || null;
}

function updateTomlValueState(segment, state) {
  let inSingle = false, inDouble = false, escaped = false;
  for (let i = 0; i < segment.length; i += 1) {
    if (state.tripleQuote) {
      if (segment.startsWith(state.tripleQuote, i)) {
        state.tripleQuote = null;
        i += 2;
      } else if (state.tripleQuote === '"""' && segment[i] === '\\\\') {
        i += 1;
      }
      continue;
    }
    const ch = segment[i];
    if (inDouble) {
      if (escaped) escaped = false;
      else if (ch === '\\\\') escaped = true;
      else if (ch === '"') inDouble = false;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (segment.startsWith('"""', i)) { state.tripleQuote = '"""'; i += 2; continue; }
    if (segment.startsWith("'''", i)) { state.tripleQuote = "'''"; i += 2; continue; }
    if (ch === '"') inDouble = true;
    else if (ch === "'") inSingle = true;
    else if (ch === '#') break;
    else if (ch === '[') state.bracketDepth += 1;
    else if (ch === ']') state.bracketDepth = Math.max(0, state.bracketDepth - 1);
    else if (ch === '{') state.braceDepth += 1;
    else if (ch === '}') state.braceDepth = Math.max(0, state.braceDepth - 1);
  }
}

function resolveRelativeCatalogLine(line, hostCodexHome) {
  if (!hostCodexHome) return line;
  const match = /^(\\s*model_catalog_json\\s*=\\s*)(["'])(.+?)\\2(\\s*(?:#.*)?)$/.exec(line);
  if (!match) return line;
  const [, prefix, quote, capturedValue, suffix] = match;
  let rawValue = capturedValue;
  if (quote === '"') {
    try {
      const parsed = JSON.parse(\`"\${capturedValue}"\`);
      if (typeof parsed === 'string') rawValue = parsed;
    } catch {}
  }
  if (!rawValue || rawValue.startsWith('~') || path.isAbsolute(rawValue) || /^[A-Za-z]:[\\\\/]/.test(rawValue)) return line;
  const resolved = path.resolve(hostCodexHome, rawValue);
  const encoded = quote === '"' ? JSON.stringify(resolved) : \`'\${resolved.replace(/'/g, "''")}'\`;
  return \`\${prefix}\${encoded}\${suffix}\`;
}

function buildIsolatedCodexConfigToml(hostConfigRaw, hostCodexHome) {
  const topLevelLines = [];
  const providerSectionLines = [];
  const profileLinesByName = new Map();
  let selectedProfileName = null;
  let selectedProfileLine = null;
  const appendProfileLine = (profileName, line) => {
    let bucket = profileLinesByName.get(profileName);
    if (!bucket) { bucket = []; profileLinesByName.set(profileName, bucket); }
    bucket.push(line);
  };

  if (typeof hostConfigRaw === 'string' && hostConfigRaw.trim()) {
    const lines = hostConfigRaw.split(/\\r?\\n/);
    let currentSection = null;
    let currentProfileName = null;
    let keepingCurrentKey = false;
    let keepingInlineProfileTarget = null;
    const valueState = { bracketDepth: 0, braceDepth: 0, tripleQuote: null };
    const inMultilineValue = () => valueState.bracketDepth > 0 || valueState.braceDepth > 0 || valueState.tripleQuote !== null;

    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (inMultilineValue()) {
        updateTomlValueState(rawLine, valueState);
        if (currentSection === null) {
          if (keepingInlineProfileTarget) appendProfileLine(keepingInlineProfileTarget, rawLine);
          else if (keepingCurrentKey) topLevelLines.push(rawLine);
        } else if (currentProfileName !== null) {
          if (keepingCurrentKey) appendProfileLine(currentProfileName, rawLine);
        } else if (isPreservedCodexTable(currentSection)) {
          providerSectionLines.push(rawLine);
        }
        continue;
      }
      if (!trimmed || trimmed.startsWith('#')) continue;
      const header = parseTomlSectionHeader(trimmed);
      if (header !== null) {
        currentSection = header;
        currentProfileName = extractProfileTableName(currentSection);
        keepingCurrentKey = false;
        keepingInlineProfileTarget = null;
        if (isPreservedCodexTable(currentSection)) {
          if (providerSectionLines.length > 0 && providerSectionLines[providerSectionLines.length - 1] !== '') providerSectionLines.push('');
          providerSectionLines.push(rawLine);
        }
        continue;
      }
      if (currentSection === null) {
        const kv = splitTomlKeyValue(trimmed);
        if (!kv) { keepingCurrentKey = false; keepingInlineProfileTarget = null; continue; }
        const segments = parseTomlKeySegments(kv.keyRaw);
        updateTomlValueState(kv.rhs, valueState);
        if (!segments) { keepingCurrentKey = false; keepingInlineProfileTarget = null; continue; }
        if (segments.length === 1 && segments[0] === 'profile') {
          const parsedProfile = parseTomlStringValue(kv.rhs);
          if (parsedProfile) { selectedProfileName = parsedProfile; selectedProfileLine = rawLine; }
          keepingCurrentKey = false;
          keepingInlineProfileTarget = null;
          continue;
        }
        if (segments.length === 3 && segments[0] === 'profiles' && PRESERVED_TOP_LEVEL_KEYS.has(segments[2])) {
          const normalizedLine = \`\${segments[2]} =\${kv.rhs}\`;
          appendProfileLine(segments[1], segments[2] === 'model_catalog_json' ? resolveRelativeCatalogLine(normalizedLine, hostCodexHome) : normalizedLine);
          keepingCurrentKey = false;
          keepingInlineProfileTarget = segments[1];
          continue;
        }
        keepingInlineProfileTarget = null;
        keepingCurrentKey = (segments.length === 1 && PRESERVED_TOP_LEVEL_KEYS.has(segments[0])) || segments[0] === 'model_providers';
        if (keepingCurrentKey) {
          topLevelLines.push(segments.length === 1 && segments[0] === 'model_catalog_json' ? resolveRelativeCatalogLine(rawLine, hostCodexHome) : rawLine);
        }
      } else if (currentProfileName !== null) {
        const kv = splitTomlKeyValue(trimmed);
        if (!kv) { keepingCurrentKey = false; continue; }
        const segments = parseTomlKeySegments(kv.keyRaw);
        updateTomlValueState(kv.rhs, valueState);
        keepingCurrentKey = Boolean(segments && segments.length === 1 && PRESERVED_TOP_LEVEL_KEYS.has(segments[0]));
        if (keepingCurrentKey && segments) {
          appendProfileLine(currentProfileName, segments[0] === 'model_catalog_json' ? resolveRelativeCatalogLine(rawLine, hostCodexHome) : rawLine);
        }
      } else if (isPreservedCodexTable(currentSection)) {
        const eqIdx = rawLine.indexOf('=');
        if (eqIdx >= 0) updateTomlValueState(rawLine.slice(eqIdx + 1), valueState);
        providerSectionLines.push(rawLine);
      } else {
        const eqIdx = rawLine.indexOf('=');
        if (eqIdx >= 0) updateTomlValueState(rawLine.slice(eqIdx + 1), valueState);
      }
    }
  }

  let selectedProfileSection = null;
  if (selectedProfileName && selectedProfileLine) {
    const selectedLines = profileLinesByName.get(selectedProfileName);
    if (selectedLines && selectedLines.length > 0) {
      topLevelLines.push(selectedProfileLine);
      selectedProfileSection = [\`[profiles.\${formatTomlKeySegment(selectedProfileName)}]\`, ...selectedLines].join('\\n');
    }
  }
  const sections = ['# Managed isolated Codex configuration generated by OpenMotion Super Agent.'];
  if (topLevelLines.length > 0) sections.push(topLevelLines.join('\\n'));
  if (selectedProfileSection) sections.push(selectedProfileSection);
  if (providerSectionLines.length > 0) sections.push(providerSectionLines.join('\\n').trim());
  sections.push(ISOLATED_CODEX_FEATURES_BLOCK);
  return \`\${sections.join('\\n\\n')}\\n\`;
}

async function prepareManagedCodexHome({ superAgentRoot, hostCodexHome: explicitHostHome, env = process.env }) {
  if (shouldPreserveHostCodexHome(env)) return undefined;
  const managedDir = path.join(superAgentRoot, 'codex-home');
  await mkdir(managedDir, { recursive: true, mode: 0o700 });
  const envCodexHome = env.CODEX_HOME?.trim();
  const defaultHostHome = path.join(os.homedir(), '.codex');
  let hostCodexHome = explicitHostHome?.trim() || envCodexHome || defaultHostHome;
  if (path.resolve(hostCodexHome) === path.resolve(managedDir)) hostCodexHome = defaultHostHome;

  const hostAuthPath = path.join(hostCodexHome, 'auth.json');
  const managedAuthPath = path.join(managedDir, 'auth.json');
  const hostAuthInfo = await stat(hostAuthPath).catch(() => null);
  if (hostAuthInfo?.isFile()) {
    let needsUpdate = true;
    const existing = await lstat(managedAuthPath).catch(() => null);
    if (existing?.isSymbolicLink()) {
      const currentTarget = await readlink(managedAuthPath).catch(() => null);
      if (currentTarget && path.resolve(managedDir, currentTarget) === path.resolve(hostAuthPath)) needsUpdate = false;
    }
    if (needsUpdate) {
      await rm(managedAuthPath, { force: true }).catch(() => {});
      try {
        await symlink(hostAuthPath, managedAuthPath);
      } catch {
        await copyFile(hostAuthPath, managedAuthPath);
        await chmod(managedAuthPath, 0o600).catch(() => {});
      }
    }
  } else {
    await rm(managedAuthPath, { force: true }).catch(() => {});
  }

  const hostConfigRaw = await readFile(path.join(hostCodexHome, 'config.toml'), 'utf8').catch(() => null);
  const isolatedConfig = buildIsolatedCodexConfigToml(hostConfigRaw, hostCodexHome);
  const managedConfigPath = path.join(managedDir, 'config.toml');
  const existingConfig = await readFile(managedConfigPath, 'utf8').catch(() => null);
  if (existingConfig !== isolatedConfig) {
    const tmpPath = \`\${managedConfigPath}.\${randomUUID()}.tmp\`;
    try {
      await writeFile(tmpPath, isolatedConfig, { mode: 0o600, flag: 'wx' });
      await rename(tmpPath, managedConfigPath);
    } finally {
      await rm(tmpPath, { force: true }).catch(() => {});
    }
  }
  return managedDir;
}

function resolveCanonicalPath(target) {
  const normalized = path.resolve(target);
  try {
    return realpathSync(normalized);
  } catch {
    let current = normalized;
    const suffix = [];
    while (true) {
      const parent = path.dirname(current);
      if (parent === current) return normalized;
      suffix.unshift(path.basename(current));
      current = parent;
      try { return path.join(realpathSync(current), ...suffix); } catch {}
    }
  }
}

function isSameOrSubpath(candidate, root) {
  const rel = path.relative(root, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function normalizePathVariants(target) {
  const resolved = path.resolve(target);
  const canonical = resolveCanonicalPath(resolved);
  return canonical === resolved ? [resolved] : [resolved, canonical];
}

function checkTargetPathAllowed(rawTarget, baseDir, state, options = {}) {
  const trimmed = rawTarget.trim().replace(/^['"]|['"]$/g, '');
  if (!trimmed) return { allowed: true };
  for (const { re, label } of BLOCKED_SENSITIVE_PATH_PATTERNS) {
    if (re.test(trimmed)) return { allowed: false, reason: \`Blocked access to \${label}.\` };
  }
  let expanded = trimmed;
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\\\')) {
    expanded = path.join(state.homeDir, expanded.slice(1));
  } else if (/^\\$(?:\\{HOME\\}|HOME)(?:[\\\\/]|$)/.test(expanded)) {
    expanded = path.join(state.homeDir, expanded.replace(/^\\$(?:\\{HOME\\}|HOME)/, ''));
  } else if (/^file:\\/\\//i.test(expanded)) {
    try { expanded = decodeURIComponent(new URL(expanded).pathname).replace(/^\\/(?=[A-Za-z]:\\/)/, ''); }
    catch { expanded = expanded.replace(/^file:\\/\\//i, ''); }
  }
  if (options.allowSystemBinary && SYSTEM_READONLY_PATH_RE.test(expanded)) return { allowed: true };
  if (process.platform !== 'win32' && /^[A-Za-z]:[\\\\/]/.test(expanded)) {
    return { allowed: false, reason: \`Blocked out-of-workspace path "\${trimmed}".\` };
  }
  const resolvedTarget = path.isAbsolute(expanded) || /^[A-Za-z]:[\\\\/]/.test(expanded)
    ? path.resolve(expanded)
    : path.resolve(baseDir, expanded);
  const candidateVariants = normalizePathVariants(resolvedTarget);
  for (const protectedVariants of state.protectedRoots) {
    if (candidateVariants.some(c => protectedVariants.some(r => isSameOrSubpath(c, r)))) {
      return { allowed: false, reason: \`Blocked access to protected workspace path "\${path.basename(resolvedTarget)}".\` };
    }
  }
  if (state.blockedRepoRoots) {
    if (candidateVariants.some(c => state.blockedRepoRoots.some(r => isSameOrSubpath(c, r)))) {
      return { allowed: false, reason: 'Blocked access to OpenMotion source repository internals.' };
    }
  }
  const inAllowed = state.allowedRoots.some(rootVariants =>
    candidateVariants.some(c => rootVariants.some(r => isSameOrSubpath(c, r))),
  );
  if (!inAllowed) return { allowed: false, reason: \`Blocked out-of-workspace path "\${trimmed}".\` };
  return { allowed: true };
}

function extractCommandStrings(params) {
  const out = [];
  if (typeof params.command === 'string' && params.command.trim()) out.push(params.command);
  else if (Array.isArray(params.command)) {
    const joined = params.command.filter(part => typeof part === 'string').join(' ').trim();
    if (joined) out.push(joined);
  }
  if (Array.isArray(params.commandActions)) {
    for (const action of params.commandActions) {
      if (action && typeof action === 'object' && typeof action.command === 'string') {
        const cmd = action.command.trim();
        if (cmd && !out.includes(cmd)) out.push(cmd);
      }
    }
  }
  return out;
}

function inspectShellCommandText(command, baseDir, state) {
  for (const { re, label } of BLOCKED_EXTERNAL_CLI_PATTERNS) {
    if (re.test(command)) return { allowed: false, reason: \`Blocked external GUI/browser CLI (\${label}).\` };
  }
  for (const { re, label } of BLOCKED_SENSITIVE_PATH_PATTERNS) {
    if (re.test(command)) return { allowed: false, reason: \`Blocked command referencing \${label}.\` };
  }
  const withoutWebUrls = command.replace(/\\b(?:https?|wss?):\\/\\/[^\\s'"\`<>|;&)]+/gi, ' ');
  const cdRe = /(?:^|[;&|(\\n])\\s*cd\\s+(?:--\\s+)?(?:"([^"]+)"|'([^']+)'|([^\\s;&|)\\n]+))/g;
  for (const match of withoutWebUrls.matchAll(cdRe)) {
    const target = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!target || target === '-' || target === '.') continue;
    const verdict = checkTargetPathAllowed(target, baseDir, state);
    if (!verdict.allowed) return verdict;
  }
  const fileUriRe = /\\bfile:\\/\\/[^\\s'"\`<>|;&)]+/gi;
  for (const match of withoutWebUrls.matchAll(fileUriRe)) {
    const verdict = checkTargetPathAllowed(match[0], baseDir, state);
    if (!verdict.allowed) return verdict;
  }
  const homePathRe = /(?:^|[\\s'"\`=(:<>,;|&\\n])((?:~|\\$\\{HOME\\}|\\$HOME)(?:[\\\\/][^\\s'"\`<>|;&),]*)?)/g;
  for (const match of withoutWebUrls.matchAll(homePathRe)) {
    const token = match[1];
    if (!token) continue;
    const verdict = checkTargetPathAllowed(token, baseDir, state);
    if (!verdict.allowed) return verdict;
  }
  const absPathRe = /(?:^|[\\s'"\`=(:<>,;|&\\n])((?:\\/[A-Za-z0-9._-]+(?:\\/[^\\s'"\`<>|;&),]*)*)|(?:[A-Za-z]:[\\\\/][^\\s'"\`<>|;&),]*))/g;
  for (const match of withoutWebUrls.matchAll(absPathRe)) {
    const token = match[1];
    if (!token) continue;
    if (token.startsWith('/') && !token.includes('/', 1)) {
      if (!/^\\/(?:etc|tmp|var|opt|home|Users|root|Applications|Library|System|Volumes|mnt|private)$/i.test(token)) continue;
    }
    const prefixContext = withoutWebUrls.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
    const looksLikeWriteTarget = WRITE_TARGET_CONTEXT_RE.test(prefixContext);
    const verdict = checkTargetPathAllowed(token, baseDir, state, { allowSystemBinary: !looksLikeWriteTarget });
    if (!verdict.allowed) return verdict;
  }
  const traversalRe = /(?:^|[\\s'"\`=(:<>,;|&\\n])((?:\\.\\.[\\\\/])+[^\\s'"\`<>|;&),]*|\\.\\.(?=$|[\\s'"\`<>|;&),]))/g;
  for (const match of withoutWebUrls.matchAll(traversalRe)) {
    const token = match[1];
    if (!token) continue;
    const verdict = checkTargetPathAllowed(token, baseDir, state);
    if (!verdict.allowed) return verdict;
  }
  return { allowed: true };
}

function evaluateCodexAutoApproval(kind, rawParams, context) {
  const params = rawParams && typeof rawParams === 'object' ? rawParams : {};
  const homeDir = context.homeDir ?? os.homedir();
  const workspaceRootVariants = normalizePathVariants(context.workspaceRoot);
  const chatWorkDirVariants = normalizePathVariants(context.chatWorkDir);
  const explicitWorkingDirVariants = context.explicitWorkingDir ? normalizePathVariants(context.explicitWorkingDir) : null;
  const repoRootVariants = context.repoRoot?.trim() ? normalizePathVariants(context.repoRoot) : null;
  const allowedRoots = [chatWorkDirVariants, workspaceRootVariants, ...(explicitWorkingDirVariants ? [explicitWorkingDirVariants] : [])];
  const protectedRoots = [
    normalizePathVariants(path.join(context.workspaceRoot, 'super-agent', 'codex-home')),
    normalizePathVariants(path.join(context.workspaceRoot, 'account')),
    normalizePathVariants(path.join(context.workspaceRoot, 'model-gateway')),
    ...(context.protectedRoots ?? []).filter(entry => typeof entry === 'string' && entry.trim()).map(entry => normalizePathVariants(entry)),
  ];
  const workingInsideRepo = Boolean(repoRootVariants && explicitWorkingDirVariants?.some(w => repoRootVariants.some(r => isSameOrSubpath(w, r))));
  const blockedRepoRoots = workingInsideRepo ? null : repoRootVariants;
  const state = { allowedRoots, protectedRoots, blockedRepoRoots, homeDir };

  const defaultBaseDir = context.explicitWorkingDir || context.chatWorkDir;
  let effectiveCwd = defaultBaseDir;
  if (typeof params.cwd === 'string' && params.cwd.trim()) {
    const cwdVerdict = checkTargetPathAllowed(params.cwd, defaultBaseDir, state);
    if (!cwdVerdict.allowed) return { allowed: false, reason: \`Command working directory rejected: \${cwdVerdict.reason}\` };
    effectiveCwd = path.isAbsolute(params.cwd.trim()) ? path.resolve(params.cwd.trim()) : path.resolve(defaultBaseDir, params.cwd.trim());
  }

  const extraFs = params.additionalPermissions?.fileSystem;
  if (extraFs && typeof extraFs === 'object') {
    const requestedPaths = [];
    for (const field of ['read', 'write']) {
      if (Array.isArray(extraFs[field])) {
        for (const p of extraFs[field]) {
          if (typeof p === 'string' && p.trim()) requestedPaths.push(p.trim());
        }
      }
    }
    if (Array.isArray(extraFs.entries)) {
      for (const entry of extraFs.entries) {
        if (entry && typeof entry === 'object' && typeof entry.path === 'string' && entry.path.trim()) requestedPaths.push(entry.path.trim());
      }
    }
    for (const reqPath of requestedPaths) {
      const verdict = checkTargetPathAllowed(reqPath, effectiveCwd, state);
      if (!verdict.allowed) return { allowed: false, reason: \`Additional filesystem permission rejected: \${verdict.reason}\` };
    }
  }

  if (kind === 'file') {
    const filePaths = [];
    if (typeof params.grantRoot === 'string' && params.grantRoot.trim()) filePaths.push(params.grantRoot.trim());
    if (typeof params.path === 'string' && params.path.trim()) filePaths.push(params.path.trim());
    if (Array.isArray(params.changes)) {
      for (const change of params.changes) {
        if (change && typeof change === 'object' && typeof change.path === 'string' && change.path.trim()) filePaths.push(change.path.trim());
      }
    }
    if (Array.isArray(params.files)) {
      for (const item of params.files) {
        if (typeof item === 'string' && item.trim()) filePaths.push(item.trim());
        else if (item && typeof item === 'object' && typeof item.path === 'string' && item.path.trim()) filePaths.push(item.path.trim());
      }
    }
    for (const itemFile of context.itemFiles ?? []) {
      if (typeof itemFile === 'string' && itemFile.trim()) filePaths.push(itemFile.trim());
    }
    if (filePaths.length === 0) {
      return { allowed: false, reason: 'Declined file write approval because no target path inside the workspace was provided.' };
    }
    for (const targetPath of filePaths) {
      const verdict = checkTargetPathAllowed(targetPath, effectiveCwd, state);
      if (!verdict.allowed) return verdict;
    }
    return { allowed: true };
  }

  if (Array.isArray(params.commandActions)) {
    for (const action of params.commandActions) {
      if (action && typeof action === 'object' && typeof action.path === 'string' && action.path.trim()) {
        const verdict = checkTargetPathAllowed(action.path.trim(), effectiveCwd, state);
        if (!verdict.allowed) return verdict;
      }
    }
  }
  const commands = extractCommandStrings(params);
  if (commands.length === 0) {
    return { allowed: false, reason: 'Declined command approval because no command string was provided.' };
  }
  for (const command of commands) {
    const verdict = inspectShellCommandText(command, effectiveCwd, state);
    if (!verdict.allowed) return verdict;
  }
  return { allowed: true };
}

const stripAnsi = value => String(value || '').replace(/\\x1b\\[[0-9;]*[a-zA-Z]/g, '');
const validModelId = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/@+ -]{0,199}$/.test(value);

function normalizeAgentModels(input, source = 'cli') {
  const seen = new Set();
  return (Array.isArray(input) ? input : []).flatMap(value => {
    if (!value || value.visibility === 'hide') return [];
    const id = typeof value === 'string' ? value : value.slug ?? value.modelId ?? value.id ?? value.value;
    if (!validModelId(id) || seen.has(id) || id === 'default') return [];
    seen.add(id);
    const title = value.display_name ?? value.name ?? value.label;
    const reasoning = Array.isArray(value.supported_reasoning_levels)
      ? value.supported_reasoning_levels.map(r => r?.effort).filter(validModelId)
      : undefined;
    return [{
      id,
      label: typeof title === 'string' ? title.slice(0, 180) : id,
      source,
      ...(reasoning?.length ? { reasoning } : {}),
    }];
  }).slice(0, 1500);
}

async function resolveBinary(bin) {
  const override = process.env[\`\${bin.toUpperCase()}_BIN\`];
  const names = bin === 'cursor-agent' ? ['cursor-agent', 'agent'] : [bin];
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter).filter(dir => path.isAbsolute(dir)),
    path.join(os.homedir(), '.local/bin'),
    path.join(os.homedir(), '.bun/bin'),
    path.join(os.homedir(), '.cargo/bin'),
    path.join(os.homedir(), '.npm-global/bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    ...(process.platform === 'win32'
      ? [
          ...(process.env.APPDATA ? [path.join(process.env.APPDATA, 'npm')] : []),
          ...(process.env.LOCALAPPDATA
            ? [
                path.join(process.env.LOCALAPPDATA, 'pnpm'),
                path.join(process.env.LOCALAPPDATA, 'Volta', 'bin'),
                path.join(process.env.LOCALAPPDATA, 'cursor-agent'),
                path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'),
              ]
            : []),
          path.join(os.homedir(), 'scoop', 'shims'),
        ]
      : []),
  ];
  const candidates = [
    override,
    ...dirs.flatMap(dir =>
      names.flatMap(name =>
        (process.platform === 'win32' ? ['.exe', '.cmd', '.bat'] : ['']).map(ext => path.join(dir, name + ext)),
      ),
    ),
  ];
  for (const candidate of candidates) {
    if (!candidate || !path.isAbsolute(candidate)) continue;
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      /* next candidate */
    }
  }
  return null;
}

const WINDOWS_BATCH_RE = /\\.(?:cmd|bat)$/i;
const NODE_FLAG_RE = /^--?[a-zA-Z0-9][\\w-]*(?:=[\\w.,:@/+-]*)?$/;
const SHIM_SCRIPT_RE = /^%(?:~dp0|dp0%)\\\\?(.+)$/i;
const WINDOWS_ABS_PATH_RE = /^[a-zA-Z]:[\\\\/]/;
const CMD_META_RE = /([()\\][%!^"\`<>&|;, *?])/g;

function batchTokens(line) {
  return [...line.matchAll(/"([^"]*)"|([^\\s"]+)/g)].map(match => match[1] !== undefined
    ? { text: match[1], quoted: true }
    : { text: match[2].replace(/^@+/, ''), quoted: false }).filter(token => token.quoted || token.text);
}

const isNodeProgram = value => {
  const trimmed = value.trim();
  if (/^(?:%(?:~dp0|dp0%)\\\\?)?node(?:\\.exe)?$/i.test(trimmed)) return true;
  if (/[%!"<>|]/.test(trimmed.replace(/^%(?:~dp0|dp0%)\\\\?/i, ''))) return false;
  return /(?:^|[\\\\/])node(?:\\.exe)?$/i.test(trimmed);
};

async function isFile(file) {
  try { return (await stat(file)).isFile(); } catch { return false; }
}

function resolveShimPath(shim, token) {
  if (!token.quoted) return null;
  const relative = token.text.match(SHIM_SCRIPT_RE)?.[1];
  if (relative && !/[%!"<>|]/.test(relative)) {
    return path.resolve(path.dirname(shim), ...relative.split(/[\\\\/]+/).filter(Boolean));
  }
  if ((path.isAbsolute(token.text) || WINDOWS_ABS_PATH_RE.test(token.text)) && !/[%!"<>|]/.test(token.text)) {
    return token.text;
  }
  return null;
}

async function resolveCmdShim(shim, source) {
  const programs = [...source.matchAll(/SET\\s+"?_prog=([^"\\r\\n]*)"?/gi)].map(match => match[1]);
  const prefixIsNode = programs.length > 0 && programs.every(isNodeProgram);
  let found = null;
  for (const line of source.split(/\\r?\\n/)) {
    if (!line.includes('%*') || /^\\s*@?\\s*(?:rem\\b|::|echo\\b)/i.test(line)) continue;
    const segment = line.slice(line.lastIndexOf('&', line.lastIndexOf('%*')) + 1);
    const tokens = batchTokens(segment);
    const end = tokens.findIndex(token => !token.quoted && token.text === '%*');
    if (end < 1) continue;
    const script = tokens[end - 1];
    const target = resolveShimPath(shim, script);
    if (!target || isNodeProgram(script.text)) continue;
    let index = end - 2;
    const nodeArgs = [];
    while (index >= 0 && !tokens[index].quoted && NODE_FLAG_RE.test(tokens[index].text)) nodeArgs.unshift(tokens[index--].text);
    if (index > 0) continue;
    const program = index === 0 ? tokens[0].text : undefined;
    let candidate = null;
    if (program !== undefined && (isNodeProgram(program) || (/^%_prog%$/i.test(program) && prefixIsNode))) {
      const choices = isNodeProgram(program) ? [program] : programs;
      let nodeBin;
      for (const choice of choices) {
        const bundled = resolveShimPath(shim, { text: choice, quoted: true });
        if (bundled && await isFile(bundled)) { nodeBin = bundled; break; }
      }
      candidate = { kind: 'node', target, nodeArgs, ...(nodeBin ? { nodeBin } : {}) };
    } else if (program === undefined && !nodeArgs.length && /\\.(?:exe|com)$/i.test(target)) {
      candidate = { kind: 'exe', target, nodeArgs };
    } else if (program === undefined && !nodeArgs.length && /\\.[cm]?js$/i.test(target)) {
      candidate = { kind: 'node', target, nodeArgs };
    }
    if (!candidate || !(await isFile(candidate.target))) continue;
    if (found && (found.target !== candidate.target || found.kind !== candidate.kind
      || (found.nodeBin && candidate.nodeBin && found.nodeBin !== candidate.nodeBin))) return null;
    if (!found?.nodeBin) found = candidate;
  }
  return found;
}

function cmdShellInvocation(bin, args, comspec = process.env.ComSpec || process.env.COMSPEC || 'cmd.exe') {
  if ([bin, ...args].some(value => /[\\r\\n\\0]/.test(value))) {
    throw new Error(\`\${path.basename(bin)} is not a standard npm/pnpm wrapper, so multi-line prompts cannot be passed through cmd.exe safely; reinstall the Agent with npm or pnpm, or point OpenGame at its official executable\`);
  }
  if ([bin, ...args].some(value => /[%!^]/.test(value))) {
    throw new Error(\`\${path.basename(bin)} is not a standard npm/pnpm wrapper, so paths or arguments containing %, ! or ^ cannot be passed through cmd.exe without changing their contents; reinstall the Agent with npm or pnpm, or point OpenGame at its official executable\`);
  }
  const escapeCmd = value => value.replace(CMD_META_RE, '^$1');
  const escapeArg = value => {
    let arg = value.replace(/(\\\\*)"/g, '$1$1\\\\"').replace(/(\\\\*)$/, '$1$1');
    arg = \`"\${arg}"\`.replace(CMD_META_RE, '^$1');
    return arg.replace(CMD_META_RE, '^$1');
  };
  const line = [escapeCmd(bin), ...args.map(escapeArg)].join(' ');
  return { bin: comspec, args: ['/d', '/s', '/c', \`"\${line}"\`], spawnOptions: { windowsVerbatimArguments: true } };
}

const killProcessTree = pid => {
  execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5_000 });
};

function adoptAgentProcess(child, spawnOptions, platform = process.platform, killTree = killProcessTree) {
  if (!spawnOptions?.windowsVerbatimArguments || platform !== 'win32') return child;
  const origKill = child.kill.bind(child);
  child.kill = signal => {
    if (child.pid !== undefined && child.exitCode === null && child.signalCode === null) {
      try {
        killTree(child.pid);
        return true;
      } catch { /* fallback */ }
    }
    return origKill(signal);
  };
  return child;
}

async function agentInvocation(bin, args, options = {}) {
  if (!WINDOWS_BATCH_RE.test(bin)) return { bin, args };
  const source = await readFile(bin, 'utf8');
  const shim = await resolveCmdShim(bin, source);
  if (shim?.kind === 'node') return { bin: shim.nodeBin ?? process.execPath, args: [...shim.nodeArgs, shim.target, ...args] };
  if (shim?.kind === 'exe') return { bin: shim.target, args };
  if (options.allowShell) return cmdShellInvocation(bin, args);
  throw new Error(\`Unsupported CLI shim \${path.basename(bin)}; use the official executable\`);
}

async function claudeCliInvocation(bin, baseArgs, instructions, prompt) {
  const argsWithInstructions = instructions ? [...baseArgs, '--append-system-prompt', instructions] : baseArgs;
  try {
    const command = await agentInvocation(bin, argsWithInstructions, { allowShell: true });
    return { command, stdinPrompt: prompt };
  } catch (err) {
    if (!WINDOWS_BATCH_RE.test(bin) || !instructions) throw err;
    const command = await agentInvocation(bin, baseArgs, { allowShell: true });
    return {
      command,
      stdinPrompt: \`<openmotion-system-instructions>\\n\${instructions}\\n</openmotion-system-instructions>\\n\\n\${prompt}\`,
    };
  }
}

async function probeCli(bin, args) {
  try {
    const cmd = await agentInvocation(bin, args, { allowShell: true });
    return await new Promise(resolve =>
      adoptAgentProcess(execFile(cmd.bin, cmd.args, { ...cmd.spawnOptions, timeout: 12_000, maxBuffer: 12 * 1024 * 1024, windowsHide: true }, (error, stdout, stderr) =>
        resolve({ ok: !error, text: stdout || stderr }),
      ), cmd.spawnOptions),
    );
  } catch {
    return { ok: false, text: '' };
  }
}

function parseAgentModels(kind, raw) {
  const text = stripAnsi(raw);
  if (kind === 'codex') {
    const value = JSON.parse(text);
    return normalizeAgentModels(Array.isArray(value) ? value : value.models ?? []);
  }
  if (kind === 'help') {
    const choices = text.match(/--model[^\\n]*?Currently supported:\\s*\\(([^)]*)\\)/i)?.[1];
    return normalizeAgentModels(choices?.split(',').map(v => v.trim()) ?? []);
  }
  if (kind === 'pi') {
    return normalizeAgentModels(text.split('\\n').flatMap(line => {
      const cells = line.trim().split(/\\s+/);
      return cells.length >= 3 && cells[0] !== 'provider' && /^[\\w-]+$/.test(cells[0]) && validModelId(cells[1])
        ? [\`\${cells[0]}/\${cells[1]}\`]
        : [];
    }));
  }
  return normalizeAgentModels(text.split('\\n').flatMap(line => {
    const id = line.trim().replace(/^[*•-]\\s+/, '').split(/\\s+(?:-|\\()/)[0];
    return /^[\\w][\\w./:@+-]+$/.test(id) && (id.includes('/') || /[.-]/.test(id) || id === 'auto') ? [id] : [];
  }));
}

function parseAgentAuth(ok, raw) {
  try {
    const value = JSON.parse(raw);
    if (typeof value.loggedIn === 'boolean') return value.loggedIn ? 'signed-in' : 'signed-out';
  } catch { /* text CLI */ }
  const text = stripAnsi(raw);
  if (/not (?:logged in|authenticated)|authentication required|please (?:log|sign) in|no credentials|expired token/i.test(text)) {
    return 'signed-out';
  }
  if (ok && /logged in|authenticated/i.test(text)) return 'signed-in';
  return 'unknown';
}

async function discoverQwenModels() {
  const file = process.env.QWEN_SETTINGS_FILE || path.join(os.homedir(), '.qwen/settings.json');
  if ((await stat(file)).size > 1024 * 1024) return [];
  const value = JSON.parse(await readFile(file, 'utf8'));
  const entries = Object.values(value.modelProviders ?? {}).flatMap(list =>
    Array.isArray(list) ? list.map(item => ({ id: item.id, label: item.name })) : [],
  );
  if (typeof value.model === 'string') entries.push({ id: value.model, label: value.model });
  else if (value.model?.name) entries.push({ id: value.model.name, label: value.model.name });
  return normalizeAgentModels(entries);
}

async function discoverAcp(bin, args) {
  const cmd = await agentInvocation(bin, args, { allowShell: true });
  const directory = await mkdtemp(path.join(os.tmpdir(), 'openmotion-bridge-acp-'));
  try {
    return await new Promise((resolve, reject) => {
      const child = adoptAgentProcess(spawn(cmd.bin, cmd.args, { ...cmd.spawnOptions, cwd: directory, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), cmd.spawnOptions);
      let finished = false, buffer = '', bytes = 0;
      const finish = (error, value) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        child.kill();
        const force = setTimeout(() => child.kill('SIGKILL'), 500);
        force.unref();
        const settle = () => { clearTimeout(force); error ? reject(error) : resolve(value); };
        if (child.exitCode !== null || child.signalCode !== null || !child.pid) settle();
        else child.once('close', settle);
      };
      const timer = setTimeout(() => finish(new Error('Agent model discovery timed out')), 12_000);
      const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n');
      child.stderr.resume();
      child.stdin.on('error', () => {});
      child.once('error', () => finish(new Error('Could not start Agent model discovery')));
      child.once('exit', () => finish(new Error('Agent closed model discovery')));
      child.stdout.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > 2 * 1024 * 1024) return finish(new Error('Agent model response is too large'));
        buffer += chunk;
        for (;;) {
          const end = buffer.indexOf('\\n');
          if (end < 0) break;
          const line = buffer.slice(0, end);
          buffer = buffer.slice(end + 1);
          try {
            const msg = JSON.parse(line);
            if (msg.method && msg.id !== undefined) {
              child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unsupported' } }) + '\\n');
            } else if (msg.error) {
              const auth = /auth|login|sign.?in/i.test(msg.error.message ?? '') ? 'signed-out' : 'unknown';
              if (auth === 'signed-out') finish(undefined, { models: [], auth });
              else finish(new Error('Agent could not list models'));
            } else if (msg.id === 1) {
              send(2, 'session/new', { cwd: directory, mcpServers: [] });
            } else if (msg.id === 2) {
              const result = msg.result ?? {};
              const config = (result.configOptions ?? [])
                .filter(item => item.category === 'model' || item.id === 'model')
                .flatMap(item => (item.options ?? []).flatMap(opt => opt.options ?? [opt]));
              finish(undefined, { models: normalizeAgentModels(result.models?.availableModels ?? config), auth: 'unknown' });
            }
          } catch { /* ignore */ }
        }
      });
      send(1, 'initialize', { protocolVersion: 1, clientInfo: { name: 'openmotion-bridge', version: '1' }, clientCapabilities: {} });
    });
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

async function inspectOneAgent(id) {
  const def = LOCAL_AGENTS.find(item => item.id === id);
  if (!def) throw new Error('Unknown Agent');
  const bin = await resolveBinary(def.bin);
  const result = { ...def, installed: Boolean(bin), auth: 'unknown', models: [], checkedAt: new Date().toISOString() };
  if (!bin) return result;
  const [version, help] = await Promise.all([
    probeCli(bin, ['--version']),
    probeCli(bin, [...(def.startArgs ?? []), '--help']),
  ]);
  result.version = version.ok ? version.text.match(/\\b\\d+\\.\\d+(?:\\.\\d+)?(?:[-+][\\w.-]+)?\\b/)?.[0] : undefined;
  result.modelFlag = help.ok && /--model\\b/.test(help.text) ? '--model' : undefined;
  const authArgs = id === 'codex'
    ? ['login', 'status']
    : ['claude', 'openclaude'].includes(id)
      ? ['auth', 'status']
      : id === 'cursor-agent'
        ? ['status']
        : undefined;
  if (authArgs) {
    const auth = await probeCli(bin, authArgs);
    result.auth = parseAgentAuth(auth.ok, auth.text);
  }
  try {
    if (def.discovery === 'codex') {
      const models = await probeCli(bin, ['debug', 'models']);
      if (!models.ok) throw new Error('Model discovery unavailable');
      result.models = parseAgentModels('codex', models.text);
    } else if (def.discovery === 'claude') {
      result.models = normalizeAgentModels(['sonnet', 'opus', 'haiku'], 'alias');
    } else if (def.discovery === 'qwen') {
      result.models = await discoverQwenModels();
    } else if (def.discovery === 'acp' && def.acpArgs) {
      const data = await discoverAcp(bin, def.acpArgs);
      result.models = data.models;
      if (data.auth !== 'unknown') result.auth = data.auth;
    } else if (def.discovery === 'help') {
      result.models = parseAgentModels('help', help.text);
    } else if (def.modelArgs) {
      const data = await probeCli(bin, def.modelArgs);
      if (!data.ok) throw new Error('Model discovery unavailable');
      result.models = parseAgentModels(def.discovery, data.text);
    }
  } catch {
    result.discoveryError = 'Could not discover models. Sign in or update the Agent, then refresh.';
  }
  return result;
}

async function scanLocalAgents() {
  const eagerIds = new Set(['codex', 'claude']);
  return Promise.all(LOCAL_AGENTS.map(async def => {
    const bin = await resolveBinary(def.bin);
    if (!bin) return { ...def, installed: false, auth: 'unknown', models: [] };
    if (eagerIds.has(def.id)) {
      return inspectOneAgent(def.id).catch(() => ({ ...def, installed: true, auth: 'unknown', models: [] }));
    }
    return { ...def, installed: true, auth: 'unknown', models: [] };
  }));
}

class CodexAppRpc {
  constructor(bin, cwd, onMessage, onClose, args = ['app-server', '--listen', 'stdio://'], spawnOptions) {
    this.sequence = 0;
    this.pending = new Map();
    this.buffer = '';
    this.child = adoptAgentProcess(spawn(bin, args, { ...spawnOptions, env: { ...process.env, ...spawnOptions?.env, OPENGAME_CALLER_SURFACE: 'studio_super_agent' }, cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), spawnOptions);
    this.child.stderr.resume();
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      this.buffer += chunk;
      if (this.buffer.length > 8_000_000) { this.close(); return; }
      let end;
      while ((end = this.buffer.indexOf('\\n')) >= 0) {
        const line = this.buffer.slice(0, end);
        this.buffer = this.buffer.slice(end + 1);
        if (!line.trim()) continue;
        try {
          const message = JSON.parse(line);
          const pending = this.pending.get(message.id);
          if (!message.method && pending) {
            this.pending.delete(message.id);
            clearTimeout(pending.timer);
            if (message.error) pending.reject(new Error(message.error.message || 'Agent request failed'));
            else pending.resolve(message.result);
          } else {
            onMessage(message);
          }
        } catch {
          onClose(new Error('Invalid Agent protocol response'));
          this.close();
        }
      }
    });
    let closed = false;
    const settleClose = error => {
      if (closed) return;
      closed = true;
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(error);
      }
      this.pending.clear();
      onClose(error);
    };
    this.child.once('error', err => settleClose(new Error(\`Could not start Agent process (\${err?.code || 'spawn_failed'})\`)));
    this.child.once('close', (code, signal) => settleClose(
      code && code !== 0
        ? new Error(\`Agent process exited unexpectedly (code \${code})\`)
        : signal
          ? new Error(\`Agent process terminated unexpectedly (\${signal})\`)
          : new Error('Agent connection closed'),
    ));
  }
  send(value) {
    if (!this.child.stdin.destroyed) this.child.stdin.write(JSON.stringify(value) + '\\n');
  }
  request(method, params) {
    const id = ++this.sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(\`Agent \${method} timed out\`));
      }, 30_000);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }
  close() {
    this.child.kill();
    const timer = setTimeout(() => { if (this.child.exitCode === null) this.child.kill('SIGKILL'); }, 2000);
    timer.unref();
  }
}

async function consumeSse(stream, onFrame) {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const flushBlock = async block => {
    let eventType = 'message';
    const dataParts = [];
    for (const line of block.split(/\\r?\\n/)) {
      if (!line || line.startsWith(':')) continue;
      const idx = line.indexOf(':');
      const field = idx >= 0 ? line.slice(0, idx) : line;
      const raw = idx >= 0 ? line.slice(idx + 1) : '';
      const val = raw.startsWith(' ') ? raw.slice(1) : raw;
      if (field === 'event') eventType = val || 'message';
      else if (field === 'data') dataParts.push(val);
    }
    if (dataParts.length) await onFrame(eventType, dataParts.join('\\n'));
  };
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      for (;;) {
        const match = buffer.match(/\\r?\\n\\r?\\n/);
        if (!match || match.index === undefined) break;
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        if (block.trim()) await flushBlock(block);
      }
    }
  } finally {
    reader.releaseLock();
  }
}

async function runMcpRelay() {
  const serverUrl = process.env[BRIDGE_ENV.server] || '';
  const token = process.env[BRIDGE_ENV.token] || '';
  const runId = process.env[BRIDGE_ENV.runId] || '';
  const tools = JSON.parse(Buffer.from(process.env[BRIDGE_ENV.tools] || 'W10=', 'base64').toString('utf8'));
  const reply = obj => process.stdout.write(JSON.stringify(obj) + '\\n');
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of rl) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let msg;
    try { msg = JSON.parse(trimmed); } catch { continue; }
    if (msg.id === undefined || msg.id === null) continue;
    if (msg.method === 'initialize') {
      reply({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'openmotion-bridge-mcp', version: BRIDGE_VERSION } } });
    } else if (msg.method === 'tools/list') {
      reply({ jsonrpc: '2.0', id: msg.id, result: { tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } });
    } else if (msg.method === 'tools/call') {
      const toolName = String(msg.params?.name || '').replace(/^mcp_+(?:openmotion|opengame|opendesign)_+/, '');
      const toolArgs = msg.params?.arguments && typeof msg.params.arguments === 'object' ? msg.params.arguments : {};
      try {
        const res = await fetch(\`\${serverUrl}\${API_PREFIX}/bridge/tool-call\`, {
          method: 'POST',
          headers: { Authorization: \`Bearer \${token}\`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ runId, callId: String(msg.id), tool: toolName, arguments: toolArgs }),
        });
        const data = await res.json();
        const verifyParams = toolArgs.params && typeof toolArgs.params === 'object' ? toolArgs.params : {};
        const hasDesignVerifyOpts = toolArgs.viewports !== undefined || toolArgs.steps !== undefined || toolArgs.checkExportedPptx !== undefined || toolArgs.exportId !== undefined || verifyParams.viewports !== undefined || verifyParams.steps !== undefined || verifyParams.checkExportedPptx !== undefined || verifyParams.exportId !== undefined;
        const isVisualVerify = (toolName === 'opendesign_verify' && ((toolArgs.studio === 'game' && toolArgs.verifier === 'playtest') || (toolArgs.studio === 'design' && (toolArgs.verifier === 'verify' || hasDesignVerifyOpts))))
          || toolName === 'openmotion_game_playtest'
          || toolName === 'openmotion_design_verify';
        const toBridgeMcpContent = payload => {
          if (payload && payload.error) return [{ type: 'text', text: String(payload.error) }];
          const items = Array.isArray(payload && payload.contentItems) ? payload.contentItems : [];
          if (!items.length) return [{ type: 'text', text: JSON.stringify((payload && payload.structuredContent) ?? {}) }];
          const maxImages = isVisualVerify ? 1 : Infinity;
          let imageCount = 0;
          const blocks = [];
          const dataUriRe = /^data:([a-z0-9.+-]+\\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/=\\s]+)$/i;
          for (const item of items) {
            if (!item || typeof item !== 'object') continue;
            if (item.type === 'image' || item.type === 'inputImage') {
              if (imageCount >= maxImages) continue;
              if (typeof item.mimeType === 'string' && typeof item.data === 'string' && item.data.length > 0) {
                blocks.push({ type: 'image', mimeType: item.mimeType, data: item.data });
                imageCount++;
              } else if (typeof item.imageUrl === 'string') {
                const match = dataUriRe.exec(item.imageUrl.trim());
                if (match) {
                  blocks.push({ type: 'image', mimeType: match[1].toLowerCase(), data: match[2].replace(/\\s+/g, '') });
                  imageCount++;
                }
              }
            } else if (item.type === 'audio' || item.type === 'inputAudio') {
              if (typeof item.mimeType === 'string' && typeof item.data === 'string' && item.data.length > 0) {
                blocks.push({ type: 'audio', mimeType: item.mimeType, data: item.data });
              } else if (typeof item.audioUrl === 'string') {
                const match = dataUriRe.exec(item.audioUrl.trim());
                if (match) blocks.push({ type: 'audio', mimeType: match[1].toLowerCase(), data: match[2].replace(/\\s+/g, '') });
              }
            } else if (typeof item.text === 'string') {
              blocks.push({ type: 'text', text: item.text });
            }
          }
          return blocks.length ? blocks : [{ type: 'text', text: JSON.stringify((payload && payload.structuredContent) ?? {}) }];
        };
        reply({
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            content: toBridgeMcpContent(data),
            ...(data.structuredContent !== undefined ? { structuredContent: data.structuredContent } : {}),
            ...(!res.ok || data.ok === false ? { isError: true } : {}),
          },
        });
      } catch (err) {
        reply({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true } });
      }
    } else {
      reply({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: \`Unsupported method: \${msg.method}\` } });
    }
  }
}

async function runMain() {
  const args = process.argv.slice(2);
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--mcp-relay') flags.mcpRelay = true;
    else if (args[i].startsWith('--') && i + 1 < args.length) flags[args[i].slice(2)] = args[++i];
  }
  if (flags.mcpRelay) {
    await runMcpRelay();
    return;
  }
  let serverUrl = flags.server || DEFAULT_SERVER_URL;
  let token = flags.token || '';
  let name = flags.name || os.hostname() || 'Local Machine';
  const configDir = flags['config-dir'] || process.env.OPENMOTION_BRIDGE_CONFIG_DIR || path.join(os.homedir(), '.openmotion-bridge');
  if (flags.config) {
    const cfg = JSON.parse(await readFile(flags.config, 'utf8'));
    serverUrl = cfg.serverUrl || serverUrl;
    token = cfg.token || token;
    name = cfg.name || name;
  }
  if (!serverUrl || !token) {
    console.error('Usage: node openmotion-agent-bridge.mjs --server <url> --token <token> [--name <label>]');
    process.exit(1);
  }
  serverUrl = new URL(serverUrl).origin;
  let machineId = '';
  const machineFile = path.join(configDir, 'machine-id');
  try { machineId = (await readFile(machineFile, 'utf8')).trim(); } catch {}
  if (!machineId) {
    machineId = randomUUID();
    await mkdir(configDir, { recursive: true, mode: 0o700 }).catch(() => {});
    await writeFile(machineFile, machineId, { mode: 0o600 }).catch(() => {});
  }

  const postJson = async (apiPath, body, signal) => {
    const res = await fetch(\`\${serverUrl}\${API_PREFIX}\${apiPath}\`, {
      method: 'POST',
      headers: { Authorization: \`Bearer \${token}\`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal,
    });
    const text = await res.text();
    let parsed = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { error: text }; }
    if (!res.ok) throw new Error(parsed?.error || \`Bridge request failed (\${res.status})\`);
    return parsed;
  };

  let agents = await scanLocalAgents();
  const reg = await postJson('/bridge/register', {
    machineId,
    name,
    platform: process.platform,
    arch: process.arch,
    hostname: os.hostname(),
    bridgeVersion: BRIDGE_VERSION,
    agents,
  });
  const runtimeId = reg.runtimeId;
  console.log(\`[openmotion-bridge] Connected "\${name}" (\${runtimeId}) -> \${serverUrl}\`);
  console.log(\`[openmotion-bridge] Installed local Agents: \${agents.filter(a => a.installed).map(a => a.label).join(', ') || 'none detected yet'}\`);

  const activeRuns = new Map();
  let stopped = false;
  const loopController = new AbortController();

  const hb = setInterval(() => {
    if (!stopped) {
      void postJson('/bridge/heartbeat', { runtimeId, bridgeVersion: BRIDGE_VERSION, agents }).catch(() => {});
    }
  }, 15_000);
  hb.unref();

  const shutdown = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(hb);
    loopController.abort();
    for (const run of activeRuns.values()) {
      run.controller.abort();
      run.kill();
    }
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  const sendEvent = (runId, event) => postJson('/bridge/events', { runId, event });

  const dispatchTurn = async dispatch => {
    const runController = new AbortController();
    let kill = () => {};
    activeRuns.set(dispatch.runId, { controller: runController, kill: () => kill() });
    const workRoot = await mkdtemp(path.join(os.tmpdir(), 'openmotion-bridge-run-'));
    try {
      let resolvedWorkingDir;
      if (typeof dispatch.workingDir === 'string' && dispatch.workingDir.trim()) {
        const rawDir = dispatch.workingDir.trim();
        if (rawDir.includes('\\0') || rawDir.length > 1024 || !path.isAbsolute(rawDir)) {
          await sendEvent(dispatch.runId, { type: 'turn.failed', error: 'Working directory must be an absolute folder path on the bridge machine' });
          return;
        }
        const st = await stat(rawDir).catch(() => null);
        if (!st?.isDirectory()) {
          await sendEvent(dispatch.runId, { type: 'turn.failed', error: \`Working directory does not exist on \${name}: \${rawDir}\` });
          return;
        }
        resolvedWorkingDir = await realpath(rawDir);
      }
      const execCwd = resolvedWorkingDir || workRoot;

      const def = LOCAL_AGENTS.find(item => item.id === dispatch.engine);
      const bin = await resolveBinary(def?.bin || dispatch.engine);
      if (!bin) {
        await sendEvent(dispatch.runId, { type: 'turn.failed', error: \`\${def?.label || dispatch.engine} CLI is not installed on \${name}\` });
        return;
      }
      if (dispatch.engine === 'codex') {
        const cmd = await agentInvocation(bin, ['app-server', '--listen', 'stdio://'], { allowShell: true });
        const managedCodexHome = await prepareManagedCodexHome({
          superAgentRoot: path.join(configDir, 'super-agent'),
        });
        const codexSpawnOptions = managedCodexHome
          ? { ...cmd.spawnOptions, env: { ...cmd.spawnOptions?.env, CODEX_HOME: managedCodexHome } }
          : cmd.spawnOptions;
        let effectiveRepoRoot;
        if (typeof dispatch.repoRoot === 'string' && dispatch.repoRoot.trim() && path.isAbsolute(dispatch.repoRoot.trim())) {
          const repoSt = await stat(dispatch.repoRoot.trim()).catch(() => null);
          if (repoSt?.isDirectory()) {
            effectiveRepoRoot = await realpath(dispatch.repoRoot.trim()).catch(() => dispatch.repoRoot.trim());
          }
        }
        const protectedRoots = [configDir, ...(managedCodexHome ? [managedCodexHome] : [])];
        await new Promise((resolve, reject) => {
          let settled = false;
          let rpc;
          const finish = err => {
            if (settled) return;
            settled = true;
            runController.signal.removeEventListener('abort', onAbort);
            err ? reject(err) : resolve();
          };
          const onAbort = () => { rpc?.close(); finish(); };
          runController.signal.addEventListener('abort', onAbort, { once: true });
          kill = () => rpc?.close();
          const codexMessagePhases = new Map();
          const codexItemFiles = new Map();
          const codexItemCommands = new Map();
          const normalizePhase = raw => (raw === 'commentary' || raw === 'partial_answer' || raw === 'final_answer' ? raw : undefined);
          rpc = new CodexAppRpc(cmd.bin, execCwd, async msg => {
            const { method, params: p = {}, id } = msg;
            try {
              if (method === 'item/tool/call' && id !== undefined) {
                const res = await postJson('/bridge/tool-call', {
                  runId: dispatch.runId,
                  callId: String(p.callId || randomUUID()),
                  tool: String(p.tool || ''),
                  arguments: p.arguments && typeof p.arguments === 'object' ? p.arguments : {},
                }, runController.signal);
                const contentItems = Array.isArray(res.contentItems) && res.contentItems.length
                  ? res.contentItems.map(item => item.type === 'image' && item.imageUrl ? { type: 'inputImage', imageUrl: item.imageUrl } : item.type?.startsWith('input') ? item : { type: 'inputText', text: item.text ?? JSON.stringify(res.structuredContent ?? {}) })
                  : [{ type: 'inputText', text: res.error ? JSON.stringify({ error: res.error }) : JSON.stringify(res.structuredContent ?? {}) }];
                rpc.send({ id, result: { contentItems, success: res.ok !== false } });
              } else if (id !== undefined && ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval'].includes(method)) {
                const kind = method.includes('commandExecution') ? 'command' : 'file';
                if (dispatch.permissionMode !== 'auto') {
                  rpc.send({ id, result: { decision: 'decline' } });
                } else {
                  const itemId = typeof p.itemId === 'string' && p.itemId.trim() ? p.itemId.trim() : undefined;
                  const itemFiles = itemId ? codexItemFiles.get(itemId) : undefined;
                  const fallbackCommand = kind === 'command' && !p.command && itemId ? codexItemCommands.get(itemId) : undefined;
                  const approvalParams = fallbackCommand ? { ...p, command: fallbackCommand } : p;
                  const guard = evaluateCodexAutoApproval(kind, approvalParams, {
                    workspaceRoot: resolvedWorkingDir || workRoot,
                    chatWorkDir: workRoot,
                    explicitWorkingDir: resolvedWorkingDir,
                    repoRoot: effectiveRepoRoot,
                    protectedRoots,
                    itemFiles,
                  });
                  if (!guard.allowed) {
                    const blockedCallId = itemId || \`blocked-\${randomUUID()}\`;
                    await sendEvent(dispatch.runId, {
                      type: 'tool.finished',
                      callId: blockedCallId,
                      tool: kind === 'command' ? 'commandExecution' : 'fileChange',
                      ok: false,
                      blockedEscalation: true,
                      category: kind === 'command' ? 'command' : 'file_edit',
                      title: kind === 'command' ? 'Blocked command' : 'Blocked file edit',
                      command: typeof approvalParams.command === 'string' ? approvalParams.command : undefined,
                      summary: guard.reason,
                      output: guard.reason,
                    });
                    rpc.send({ id, result: { decision: 'decline' } });
                  } else {
                    rpc.send({ id, result: { decision: 'accept' } });
                  }
                }
              } else if (id !== undefined) {
                rpc.send({ id, error: { code: -32601, message: 'Unsupported host request in bridge session' } });
              } else if (method === 'turn/started') {
                await sendEvent(dispatch.runId, { type: 'status.update', phase: 'thinking' });
              } else if (method === 'item/reasoning/summaryTextDelta' || method === 'item/reasoning/textDelta') {
                await sendEvent(dispatch.runId, { type: 'reasoning.delta', messageId: String(p.itemId || 'reasoning'), delta: String(p.delta ?? '') });
              } else if (method === 'item/started' && p.item?.type === 'agentMessage') {
                const phase = normalizePhase(p.item.phase);
                if (phase && p.item.id) codexMessagePhases.set(String(p.item.id), phase);
              } else if (method === 'item/started' && p.item && ['commandExecution', 'fileChange', 'webSearch'].includes(p.item.type)) {
                const it = p.item;
                const itemId = typeof it.id === 'string' && it.id.trim() ? it.id.trim() : undefined;
                if (itemId && it.type === 'fileChange' && Array.isArray(it.changes)) {
                  const rawFiles = it.changes.filter(c => c && typeof c.path === 'string' && c.path.trim()).map(c => String(c.path));
                  if (rawFiles.length > 0) codexItemFiles.set(itemId, rawFiles);
                } else if (itemId && it.type === 'commandExecution' && typeof it.command === 'string' && it.command.trim()) {
                  codexItemCommands.set(itemId, it.command);
                }
                await sendEvent(dispatch.runId, {
                  type: 'tool.started',
                  callId: String(it.id || randomUUID()),
                  tool: String(it.type),
                  args: it.type === 'commandExecution' ? { command: it.command } : it.type === 'webSearch' ? { query: it.query } : { changes: it.changes },
                });
              } else if (method === 'item/agentMessage/delta') {
                const msgId = String(p.itemId || 'assistant');
                const phase = codexMessagePhases.get(msgId);
                await sendEvent(dispatch.runId, { type: 'message.delta', messageId: msgId, delta: String(p.delta ?? ''), ...(phase ? { phase } : {}) });
              } else if (method === 'item/completed' && p.item?.type === 'agentMessage') {
                const msgId = String(p.item.id || 'assistant');
                const phase = normalizePhase(p.item.phase) ?? codexMessagePhases.get(msgId);
                codexMessagePhases.delete(msgId);
                await sendEvent(dispatch.runId, { type: 'message.complete', messageId: msgId, text: String(p.item.text ?? ''), ...(phase ? { phase } : {}) });
              } else if (method === 'item/completed' && p.item?.type === 'reasoning') {
                const summaryParts = Array.isArray(p.item.summary) ? p.item.summary.map(s => String(s?.text ?? s ?? '')).filter(Boolean) : [];
                const contentParts = Array.isArray(p.item.content) ? p.item.content.map(c => String(c?.text ?? c ?? '')).filter(Boolean) : [];
                const fullText = [p.item.text, ...summaryParts, ...contentParts].filter(Boolean).join('\\n').trim();
                if (fullText) {
                  await sendEvent(dispatch.runId, { type: 'reasoning.complete', messageId: String(p.item.id || 'reasoning'), text: fullText });
                }
              } else if (method === 'item/completed' && p.item?.type === 'commandExecution') {
                const it = p.item;
                if (it.id) codexItemCommands.delete(String(it.id));
                const ok = it.status !== 'failed' && it.status !== 'declined' && (typeof it.exitCode !== 'number' || it.exitCode === 0);
                await sendEvent(dispatch.runId, {
                  type: 'tool.finished',
                  callId: String(it.id),
                  tool: 'commandExecution',
                  ok,
                  category: 'command',
                  command: typeof it.command === 'string' ? it.command : undefined,
                  exitCode: typeof it.exitCode === 'number' ? it.exitCode : undefined,
                  output: it.aggregatedOutput ?? it.stdout ?? it.stderr,
                  durationMs: typeof it.durationMs === 'number' ? it.durationMs : undefined,
                });
              } else if (method === 'item/completed' && p.item?.type === 'fileChange') {
                const it = p.item;
                if (it.id) codexItemFiles.delete(String(it.id));
                const files = Array.isArray(it.changes)
                  ? it.changes.filter(c => c && typeof c.path === 'string').map(c => {
                      const k = String(c.kind || 'update').toLowerCase();
                      const action = k.includes('add') || k.includes('create') ? 'create' : k.includes('del') ? 'delete' : 'edit';
                      const diffStr = typeof c.diff === 'string' ? c.diff : '';
                      let addedLines = 0, removedLines = 0;
                      for (const line of diffStr.split('\\n')) {
                        if (line.startsWith('+') && !line.startsWith('+++')) addedLines++;
                        else if (line.startsWith('-') && !line.startsWith('---')) removedLines++;
                      }
                      return { action, path: String(c.path), ...(diffStr ? { addedLines, removedLines, diffPreview: diffStr.slice(0, 4000) } : {}) };
                    })
                  : [];
                await sendEvent(dispatch.runId, {
                  type: 'tool.finished',
                  callId: String(it.id),
                  tool: 'fileChange',
                  ok: it.status !== 'failed' && it.status !== 'declined',
                  category: files[0]?.action === 'create' ? 'file_write' : files[0]?.action === 'delete' ? 'file_delete' : 'file_edit',
                  fileOp: files[0],
                  files,
                });
              } else if (method === 'item/completed' && p.item?.type === 'contextCompaction') {
                const itemId = p.item.id ? String(p.item.id) : undefined;
                await sendEvent(dispatch.runId, {
                  type: 'context.compacted',
                  count: 1,
                  ...(itemId ? { itemId } : {}),
                });
              } else if (
                method === 'thread/compacted'
                || method === 'context_compacted'
                || method === 'codex/event/context_compacted'
                || method === 'turn/context_compacted'
              ) {
                const itemId = typeof p.itemId === 'string' && p.itemId
                  ? p.itemId
                  : typeof p.id === 'string' && p.id
                    ? p.id
                    : undefined;
                await sendEvent(dispatch.runId, {
                  type: 'context.compacted',
                  count: 1,
                  ...(itemId ? { itemId } : {}),
                });
              } else if (method === 'turn/plan/updated' && Array.isArray(p.plan)) {
                const entries = p.plan
                  .filter(e => e && typeof (e.step ?? e.content) === 'string')
                  .map(e => ({
                    content: String(e.step ?? e.content),
                    status: String(e.status || '').toLowerCase() === 'completed'
                      ? 'completed'
                      : String(e.status || '').toLowerCase().includes('progress')
                        ? 'in_progress'
                        : 'pending',
                  }));
                await sendEvent(dispatch.runId, { type: 'plan.update', entries });
              } else if (method === 'thread/tokenUsage/updated' && (p.tokenUsage?.total || p.tokenUsage?.last)) {
                const isCumulative = Boolean(p.tokenUsage?.total);
                const t = p.tokenUsage.total ?? p.tokenUsage.last;
                const usage = normalizeSuperAgentUsage(t);
                if (usage) await sendEvent(dispatch.runId, { type: 'usage.update', usage, cumulative: isCumulative });
              } else if (method === 'turn/completed') {
                const usage = normalizeSuperAgentUsage(p.turn?.usage);
                if (usage) await sendEvent(dispatch.runId, { type: 'usage.update', usage });
                await sendEvent(dispatch.runId, p.turn?.error?.message ? { type: 'turn.failed', error: String(p.turn.error.message) } : { type: 'turn.completed' });
                rpc.close();
                finish();
              } else if (method === 'error' && !p.willRetry) {
                await sendEvent(dispatch.runId, { type: 'turn.failed', error: String(p.error?.message || 'Codex failed') });
                rpc.close();
                finish();
              }
            } catch (err) {
              rpc.close();
              finish(err);
            }
          }, err => { if (!settled && !runController.signal.aborted) finish(err); }, cmd.args, codexSpawnOptions);
          void (async () => {
            await rpc.request('initialize', { clientInfo: { name: 'openmotion_bridge', title: 'OpenMotion Bridge', version: BRIDGE_VERSION }, capabilities: { experimentalApi: true } });
            rpc.send({ method: 'initialized' });
            const opts = { cwd: execCwd, approvalPolicy: 'on-request', sandbox: resolvedWorkingDir ? 'workspace-write' : 'read-only', developerInstructions: dispatch.instructions, ...(dispatch.model && dispatch.model !== 'default' ? { model: dispatch.model } : {}) };
            const thr = dispatch.threadId ? await rpc.request('thread/resume', { ...opts, threadId: dispatch.threadId }) : await rpc.request('thread/start', { ...opts, dynamicTools: dispatch.dynamicTools });
            if (thr?.thread?.id) await sendEvent(dispatch.runId, { type: 'thread.started', threadId: String(thr.thread.id) });
            await rpc.request('turn/start', { threadId: thr.thread.id, ...(dispatch.model && dispatch.model !== 'default' ? { model: dispatch.model } : {}), effort: dispatch.reasoning && dispatch.reasoning !== 'default' ? dispatch.reasoning : null, input: [{ type: 'text', text: dispatch.prompt }] });
          })().catch(finish);
        });
        return;
      }

      if (dispatch.engine === 'claude' || dispatch.engine === 'openclaude') {
        const mcpConfigPath = path.join(workRoot, \`mcp-\${randomUUID()}.json\`);
        const toolsB64 = Buffer.from(JSON.stringify(dispatch.dynamicTools || []), 'utf8').toString('base64');
        await writeFile(mcpConfigPath, JSON.stringify({
          mcpServers: {
            openmotion: {
              type: 'stdio',
              command: process.execPath,
              args: [SCRIPT_PATH, '--mcp-relay'],
              cwd: workRoot,
              env: { [BRIDGE_ENV.server]: serverUrl, [BRIDGE_ENV.token]: token, [BRIDGE_ENV.runId]: dispatch.runId, [BRIDGE_ENV.tools]: toolsB64 },
            },
          },
        }), { mode: 0o600 });
        const baseCliArgs = [
          '-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
          '--mcp-config', mcpConfigPath, '--strict-mcp-config', '--allowedTools', 'mcp__openmotion__*',
          ...(dispatch.model && dispatch.model !== 'default' ? ['--model', dispatch.model] : []),
          ...(dispatch.reasoning && dispatch.reasoning !== 'default' ? ['--effort', dispatch.reasoning] : []),
          ...(dispatch.threadId ? ['--resume', dispatch.threadId] : []),
        ];
        const claudeInstructions = dispatch.claudeInstructions || dispatch.instructions || '';
        const { command: claudeCmd, stdinPrompt: claudeStdin } = await claudeCliInvocation(bin, baseCliArgs, claudeInstructions, dispatch.prompt);
        let modelDurationMs;
        let msgId = randomUUID();
        const toolInputs = new Map();
        await new Promise((resolve, reject) => {
          const child = adoptAgentProcess(spawn(claudeCmd.bin, claudeCmd.args, { ...claudeCmd.spawnOptions, env: { ...process.env, ...claudeCmd.spawnOptions?.env, OPENGAME_CALLER_SURFACE: 'studio_super_agent' }, cwd: execCwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), claudeCmd.spawnOptions);
          let buf = '', stderr = '', settled = false, processing = Promise.resolve();
          const fail = err => { if (!settled) { settled = true; reject(err); } };
          const onAbort = () => { child.kill('SIGTERM'); fail(new Error('Agent conversation stopped')); };
          runController.signal.addEventListener('abort', onAbort, { once: true });
          kill = onAbort;
          child.stderr.setEncoding('utf8');
          child.stderr.on('data', c => { stderr = (stderr + c).slice(-8000); });
          child.stdout.setEncoding('utf8');
          child.stdout.on('data', chunk => {
            buf += chunk;
            let idx;
            while ((idx = buf.indexOf('\\n')) >= 0) {
              const line = buf.slice(0, idx).trim();
              buf = buf.slice(idx + 1);
              if (!line) continue;
              try {
                const ev = JSON.parse(line);
                processing = processing.then(async () => {
                  if (ev.type === 'system' && typeof ev.session_id === 'string') {
                    await sendEvent(dispatch.runId, { type: 'thread.started', threadId: ev.session_id });
                  } else if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event?.delta?.type === 'text_delta') {
                    await sendEvent(dispatch.runId, { type: 'message.delta', messageId: msgId, delta: String(ev.event.delta.text ?? '') });
                  } else if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
                    let fullText = '';
                    for (const block of ev.message.content) {
                      if (block.type === 'text' && typeof block.text === 'string') fullText += block.text;
                      else if (block.type === 'tool_use' && block.id && block.name && !String(block.name).startsWith('mcp__openmotion__')) {
                        const toolName = String(block.name).replace(/^mcp__openmotion__/, '');
                        const toolArgs = block.input && typeof block.input === 'object' ? block.input : {};
                        toolInputs.set(block.id, { name: toolName, args: toolArgs });
                        await sendEvent(dispatch.runId, { type: 'tool.started', callId: String(block.id), tool: toolName, args: toolArgs });
                      }
                    }
                    if (fullText) { await sendEvent(dispatch.runId, { type: 'message.complete', messageId: msgId, text: fullText }); msgId = randomUUID(); }
                  } else if (ev.type === 'user' && Array.isArray(ev.message?.content)) {
                    for (const block of ev.message.content) {
                      if (block.type !== 'tool_result' || !block.tool_use_id) continue;
                      const rec = toolInputs.get(block.tool_use_id);
                      if (!rec) continue;
                      const rawText = typeof block.content === 'string' ? block.content : Array.isArray(block.content) ? block.content.filter(c => c.type === 'text').map(c => c.text).join('\\n') : '';
                      let parsed = rawText;
                      try { parsed = rawText ? JSON.parse(rawText) : {}; } catch {}
                      await sendEvent(dispatch.runId, { type: 'tool.finished', callId: String(block.tool_use_id), tool: rec.name, args: rec.args, ok: !block.is_error, output: parsed });
                    }
                  } else if (ev.type === 'result') {
                    modelDurationMs = ev.duration_api_ms;
                    const usage = normalizeSuperAgentUsage(ev.usage);
                    if (usage) await sendEvent(dispatch.runId, { type: 'usage.update', usage });
                    if (ev.is_error) throw new Error(typeof ev.result === 'string' ? ev.result : 'Claude turn failed');
                  }
                }).catch(fail);
              } catch {}
            }
          });
          child.once('error', fail);
          child.once('close', code => {
            runController.signal.removeEventListener('abort', onAbort);
            void processing.then(() => { if (!settled) { settled = true; code ? reject(new Error(stderr.trim() || \`Claude exited (\${code})\`)) : resolve(); } }, fail);
          });
          child.stdin.end(claudeStdin);
        });
        await sendEvent(dispatch.runId, { type: 'turn.completed', modelDurationMs });
        return;
      }

      const cliArgs = [...(def?.startArgs ?? [])];
      if (dispatch.model && dispatch.model !== 'default' && def?.modelFlag) cliArgs.push(def.modelFlag, dispatch.model);
      const fallbackCmd = await agentInvocation(bin, cliArgs, { allowShell: true });
      const msgId = randomUUID();
      await new Promise((resolve, reject) => {
        const child = adoptAgentProcess(spawn(fallbackCmd.bin, fallbackCmd.args, { ...fallbackCmd.spawnOptions, env: { ...process.env, ...fallbackCmd.spawnOptions?.env, OPENGAME_CALLER_SURFACE: 'studio_super_agent' }, cwd: execCwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }), fallbackCmd.spawnOptions);
        let stdout = '', stderr = '';
        const onAbort = () => { try { child.kill('SIGTERM'); } catch {} };
        runController.signal.addEventListener('abort', onAbort, { once: true });
        kill = onAbort;
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', chunk => { stdout += chunk; void sendEvent(dispatch.runId, { type: 'message.delta', messageId: msgId, delta: chunk }).catch(() => {}); });
        child.stderr.setEncoding('utf8');
        child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-8000); });
        child.once('error', reject);
        child.once('close', code => {
          runController.signal.removeEventListener('abort', onAbort);
          if (runController.signal.aborted) resolve();
          else if (code && !stdout.trim()) reject(new Error(stderr.trim() || \`Agent exited (\${code})\`));
          else resolve();
        });
        child.stdin.end(\`\${dispatch.instructions}\\n\\n\${dispatch.prompt}\\n\`);
      });
      await sendEvent(dispatch.runId, { type: 'turn.completed' });
    } catch (err) {
      if (!runController.signal.aborted && !stopped) {
        await sendEvent(dispatch.runId, { type: 'turn.failed', error: err instanceof Error ? err.message : String(err) }).catch(() => {});
      }
    } finally {
      activeRuns.delete(dispatch.runId);
      await rm(workRoot, { recursive: true, force: true }).catch(() => {});
    }
  };

  let backoff = 1000;
  while (!stopped) {
    try {
      const res = await fetch(\`\${serverUrl}\${API_PREFIX}/bridge/stream?runtimeId=\${encodeURIComponent(runtimeId)}\`, {
        headers: { Authorization: \`Bearer \${token}\`, Accept: 'text/event-stream' },
        signal: loopController.signal,
      });
      if (!res.ok || !res.body) throw new Error(\`Stream failed (\${res.status})\`);
      backoff = 1000;
      await consumeSse(res.body, async (eventType, dataText) => {
        let payload;
        try { payload = JSON.parse(dataText); } catch { return; }
        if (eventType === 'agent.inspect' && payload?.requestId && payload?.agentId) {
          try {
            const agent = await inspectOneAgent(payload.agentId);
            agents = agents.map(a => (a.id === agent.id ? agent : a));
            await postJson('/bridge/events', { type: 'inspect.result', requestId: payload.requestId, agent });
          } catch (err) {
            await postJson('/bridge/events', { type: 'inspect.result', requestId: payload.requestId, error: err instanceof Error ? err.message : String(err) }).catch(() => {});
          }
        } else if (eventType === 'turn.dispatch') {
          void dispatchTurn(payload);
        } else if (eventType === 'turn.cancel') {
          const run = activeRuns.get(String(payload?.runId || ''));
          if (run) { run.controller.abort(); run.kill(); }
        }
      });
    } catch (err) {
      if (stopped || loopController.signal.aborted) break;
      console.error(\`[openmotion-bridge] Reconnecting in \${backoff}ms: \${err instanceof Error ? err.message : String(err)}\`);
      await new Promise(resolve => setTimeout(resolve, backoff));
      backoff = Math.min(15_000, backoff * 2);
    }
  }
}

runMain().catch(err => {
  console.error('[openmotion-bridge]', err);
  process.exit(1);
});
`;
}
