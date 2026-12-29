import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../shared/entry.ts';
import {
  buildLineOffsets,
  extractBalancedParenContent,
  hasScopedVarInitializerToken,
  isCommentLine,
  splitTopLevelArgs,
  stripJsComments,
} from './security-scan-utils.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const baselinePath = path.join(root, '.security/baseline.json');

export type SecurityRuleTier = 'L0' | 'L1';

export interface SecurityFinding {
  ruleId: string;
  tier: SecurityRuleTier;
  file: string;
  line: number;
  snippet: string;
  message: string;
}

export interface SecurityBaseline {
  version: 1;
  description: string;
  counts: Record<string, Record<string, number>>;
}

interface SecurityRule {
  id: string;
  tier: SecurityRuleTier;
  message: string;
  fileFilter: (relPath: string) => boolean;
  scan: (relPath: string, content: string, lines: string[]) => SecurityFinding[];
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  'docs-site',
]);

const CODE_SCAN_ROOTS = ['src', 'shared', 'gateway', 'studio/src'];
const DEPLOY_SCAN_ROOTS = ['deploy'];

const WAIVER_REGEX = /security-waiver:\s*(.+?)\s*\(owner:\s*(@[A-Za-z0-9_/-]+),\s*expires:\s*(\d{4}-\d{2}-\d{2})\)/;

function isTestFile(relPath: string): boolean {
  return (
    relPath.startsWith('tests/') ||
    /(?:^|\/)[^/]+\.(?:test|spec)\.[cm]?[jt]sx?$/.test(relPath) ||
    relPath.includes('/__tests__/')
  );
}

function isProductionTsOrJs(relPath: string): boolean {
  return /\.[cm]?[jt]sx?$/.test(relPath) && !relPath.endsWith('.d.ts') && !isTestFile(relPath);
}

export function parseInlineWaiver(
  lines: string[],
  lineIndex: number,
  nowDate = new Date(),
): { valid: boolean; reason?: string; error?: string } {
  const candidates = [lines[lineIndex] ?? '', lines[lineIndex - 1] ?? ''];
  for (const text of candidates) {
    if (!text.includes('security-waiver:')) continue;
    const match = text.match(WAIVER_REGEX);
    if (!match) {
      return {
        valid: false,
        error: 'Malformed security-waiver comment; expected: // security-waiver: <reason> (owner: @handle, expires: YYYY-MM-DD)',
      };
    }
    const [, reason, , expires] = match;
    const today = nowDate.toISOString().slice(0, 10);
    if (expires < today) {
      return {
        valid: false,
        error: `Expired security-waiver (${expires} < ${today}): ${reason.trim()}`,
      };
    }
    return { valid: true, reason: reason.trim() };
  }
  return { valid: false };
}

function makeLineRegexRule(options: {
  id: string;
  tier: SecurityRuleTier;
  message: string;
  fileFilter: (relPath: string) => boolean;
  regex: RegExp;
  skipLine?: (line: string, relPath: string, lines: string[], idx: number) => boolean;
}): SecurityRule {
  return {
    id: options.id,
    tier: options.tier,
    message: options.message,
    fileFilter: options.fileFilter,
    scan(relPath, _content, lines) {
      const findings: SecurityFinding[] = [];
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isCommentLine(line)) continue;
        if (!options.regex.test(line)) continue;
        if (options.skipLine?.(line, relPath, lines, i)) continue;
        findings.push({
          ruleId: options.id,
          tier: options.tier,
          file: relPath,
          line: i + 1,
          snippet: line.trim().slice(0, 160),
          message: options.message,
        });
      }
      return findings;
    },
  };
}

export const SECURITY_RULES: readonly SecurityRule[] = [
  // L0: Zero-tolerance rules (cannot be baselined or waived)
  makeLineRegexRule({
    id: 'forbid-node-vm',
    tier: 'L0',
    message: 'Do not use node:vm (not a security boundary). Use QuickJS WASM or an isolated subprocess.',
    fileFilter: isProductionTsOrJs,
    regex: /(?:(?:from|import)\s+['"](?:node:)?vm['"]|(?:require|import)\s*\(\s*['"](?:node:)?vm['"]\s*\))/,
  }),
  makeLineRegexRule({
    id: 'forbid-shell-true',
    tier: 'L0',
    message: 'Do not pass shell: true to child_process calls; use explicit argument arrays.',
    fileFilter: isProductionTsOrJs,
    regex: /\bshell\s*:\s*true\b/,
  }),
  makeLineRegexRule({
    id: 'forbid-sql-raw',
    tier: 'L0',
    message: 'Do not use sql.raw(); use parameterized Drizzle queries or explicit allowlists.',
    fileFilter: isProductionTsOrJs,
    regex: /\bsql\.raw\s*\(/,
  }),
  {
    id: 'forbid-k8s-dev-auth',
    tier: 'L0',
    message: 'Never enable AUTH_MODE=dev or ALLOW_INSECURE_DEV_AUTH in deploy/k8s manifests.',
    fileFilter: (relPath) => relPath.startsWith('deploy/k8s/') && /\.(?:ya?ml)$/.test(relPath),
    scan(relPath, _content, lines) {
      const findings: SecurityFinding[] = [];
      const inlineRegex = /(?:AUTH_MODE["']?\s*[:=]\s*["']?dev\b|ALLOW_INSECURE_DEV_AUTH["']?\s*[:=]\s*["']?(?:true|1)\b)/i;
      const flowMapRegex = /\{[^}]*\bname\s*:\s*["']?(AUTH_MODE|ALLOW_INSECURE_DEV_AUTH)["']?[^}]*\bvalue\s*:\s*["']?([^"',}\s]+)["']?|\{[^}]*\bvalue\s*:\s*["']?([^"',}\s]+)["']?[^}]*\bname\s*:\s*["']?(AUTH_MODE|ALLOW_INSECURE_DEV_AUTH)["']?/i;
      const stripYamlComment = (raw: string): string => raw.replace(/\s+#.*$/, '');
      const isForbiddenEnvPair = (name: string, value: string): boolean => {
        const normName = name.toUpperCase();
        const normVal = value.toLowerCase();
        if (normName === 'AUTH_MODE') return normVal === 'dev';
        if (normName === 'ALLOW_INSECURE_DEV_AUTH') return normVal === 'true' || normVal === '1';
        return false;
      };
      const reportedLines = new Set<number>();
      const pushFinding = (lineNum: number, snippet: string) => {
        if (reportedLines.has(lineNum)) return;
        reportedLines.add(lineNum);
        findings.push({
          ruleId: 'forbid-k8s-dev-auth',
          tier: 'L0',
          file: relPath,
          line: lineNum,
          snippet: snippet.trim().slice(0, 160),
          message: 'Never enable AUTH_MODE=dev or ALLOW_INSECURE_DEV_AUTH in deploy/k8s manifests.',
        });
      };

      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isCommentLine(line)) continue;
        const cleanLine = stripYamlComment(line);
        if (inlineRegex.test(cleanLine)) {
          pushFinding(i + 1, line);
          continue;
        }
        const flowMatch = cleanLine.match(flowMapRegex);
        if (flowMatch) {
          const envName = flowMatch[1] ?? flowMatch[4] ?? '';
          const envVal = flowMatch[2] ?? flowMatch[3] ?? '';
          if (isForbiddenEnvPair(envName, envVal)) {
            pushFinding(i + 1, line);
            continue;
          }
        }
        const listStart = cleanLine.match(/^(\s*)-\s+(.*)$/);
        if (!listStart) continue;
        const dashIndent = listStart[1].length;
        const parseEnvField = (text: string): { field: 'name' | 'value'; value: string } | null => {
          const nameMatch = text.match(/^\s*name\s*:\s*["']?([^"'\s#]+)["']?\s*$/);
          if (nameMatch) return { field: 'name', value: nameMatch[1] };
          const valMatch = text.match(/^\s*value\s*:\s*["']?([^"'\s#]+)["']?\s*$/);
          if (valMatch) return { field: 'value', value: valMatch[1] };
          return null;
        };

        let envName: string | undefined;
        let envVal: string | undefined;
        let nameLine = i + 1;
        let valLine = i + 1;

        const firstField = parseEnvField(listStart[2]);
        if (firstField?.field === 'name') {
          envName = firstField.value;
        } else if (firstField?.field === 'value') {
          envVal = firstField.value;
        }
        for (let j = i + 1; j < lines.length; j++) {
          const nextRaw = lines[j];
          const trimmed = nextRaw.trim();
          if (trimmed === '' || trimmed.startsWith('#')) continue;
          const indent = nextRaw.match(/^(\s*)/)?.[1].length ?? 0;
          if (indent <= dashIndent) break;
          const nextField = parseEnvField(stripYamlComment(nextRaw));
          if (nextField?.field === 'name') {
            envName = nextField.value;
            nameLine = j + 1;
          } else if (nextField?.field === 'value') {
            envVal = nextField.value;
            valLine = j + 1;
          }
        }
        if (envName !== undefined && envVal !== undefined && isForbiddenEnvPair(envName, envVal)) {
          const reportIdx = Math.max(nameLine, valLine);
          pushFinding(reportIdx, `${envName}=${envVal} (${lines[reportIdx - 1].trim()})`);
        }
      }
      return findings;
    },
  },

  // L1: Baseline-tracked rules (new violations fail CI; fix debt to ratchet baseline down)
  makeLineRegexRule({
    id: 'forbid-browser-no-sandbox',
    tier: 'L1',
    message: 'Do not hardcode --no-sandbox / --disable-setuid-sandbox; use launchDesignHeadlessBrowser.',
    fileFilter: isProductionTsOrJs,
    regex: /--(?:no-sandbox|disable-setuid-sandbox)/,
  }),
  makeLineRegexRule({
    id: 'forbid-worker-full-env-inherit',
    tier: 'L1',
    message: 'Worker subprocesses must strip host secrets via buildRenderSubprocessEnv instead of inheriting process.env.',
    fileFilter: (relPath) => isProductionTsOrJs(relPath) && relPath.startsWith('src/workers/'),
    regex: /\benv\s*:\s*(?:process\.env|\{\s*\.\.\.process\.env\b)/,
  }),
  makeLineRegexRule({
    id: 'forbid-worker-direct-game-projects-import',
    tier: 'L1',
    message: 'Cloud workers must not load game-projects.ts in-process (leaks worker secrets into browser/FFmpeg); run via isolated subprocess with buildRenderSubprocessEnv.',
    fileFilter: (relPath) => isProductionTsOrJs(relPath) && relPath.startsWith('src/workers/'),
    regex: /(?:from\s+|import\(\s*|new\s+URL\(\s*)['"][^'"]*game-projects(?:\.ts)?['"]/,
  }),
  {
    id: 'require-ffmpeg-protocol-whitelist',
    tier: 'L1',
    message: 'ffmpeg/ffprobe invocations must explicitly pass -protocol_whitelist (e.g. file) to prevent HLS/SSRF local file reads.',
    fileFilter: isProductionTsOrJs,
    scan(relPath, content, lines) {
      const findings: SecurityFinding[] = [];
      const lineOffsets = buildLineOffsets(lines);
      const callRegex = /\b(?:execFile|spawn)(?:Sync)?\s*\(/g;
      const targetRegex = /^(?:['"](?:ffmpeg|ffprobe)['"]|(?:ffmpeg|ffprobe)(?:Path|Bin)?)$/;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isCommentLine(line)) continue;
        const codeLine = stripJsComments(line);
        for (const match of codeLine.matchAll(callRegex)) {
          const openParenIdx = lineOffsets[i] + (match.index ?? 0) + match[0].length - 1;
          const argSlice = extractBalancedParenContent(content, openParenIdx);
          if (argSlice === null) continue;
          const callArgs = splitTopLevelArgs(argSlice);
          if (callArgs.length < 2) continue;
          const firstArg = stripJsComments(callArgs[0]).trim();
          if (!targetRegex.test(firstArg)) continue;
          const secondArgCode = stripJsComments(callArgs[1]);
          if (secondArgCode.includes('protocol_whitelist')) continue;
          // Allow a local args array variable defined in the same lexical scope if its nearest declaration explicitly sets protocol_whitelist and it is not reassigned before use.
          const identMatch = secondArgCode.trim().match(/^([A-Za-z_$][A-Za-z0-9_$]*)$/);
          if (identMatch) {
            const varName = identMatch[1];
            const callOffset = lineOffsets[i] + (match.index ?? 0);
            if (hasScopedVarInitializerToken(content, callOffset, varName, 'protocol_whitelist')) {
              continue;
            }
          }
          findings.push({
            ruleId: 'require-ffmpeg-protocol-whitelist',
            tier: 'L1',
            file: relPath,
            line: i + 1,
            snippet: line.trim().slice(0, 160),
            message: 'ffmpeg/ffprobe invocations must explicitly pass -protocol_whitelist (e.g. file) to prevent HLS/SSRF local file reads.',
          });
        }
      }
      return findings;
    },
  },
  {
    id: 'require-sharp-pixel-limit',
    tier: 'L1',
    message: 'sharp(input) must specify limitInputPixels to prevent image decompression bombs / OOM.',
    fileFilter: isProductionTsOrJs,
    scan(relPath, content, lines) {
      const findings: SecurityFinding[] = [];
      const lineOffsets = buildLineOffsets(lines);
      const sharpCallRegex = /\bsharp\s*\(/g;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isCommentLine(line)) continue;
        const codeLine = stripJsComments(line);
        for (const match of codeLine.matchAll(sharpCallRegex)) {
          const col = match.index ?? 0;
          const prefix = codeLine.slice(Math.max(0, col - 12), col);
          if (/(?:\.|function\s+)$/.test(prefix)) continue;
          const openParenIdx = lineOffsets[i] + col + match[0].length - 1;
          const argSlice = extractBalancedParenContent(content, openParenIdx);
          if (argSlice === null) continue;
          const callArgs = splitTopLevelArgs(argSlice);
          if (callArgs.length === 0) continue;
          // Skip synthetic canvas creation: sharp({ create: ... })
          const firstArg = stripJsComments(callArgs[0]).trim();
          if (firstArg.startsWith('{')) continue;
          const secondArgCode = callArgs[1] ? stripJsComments(callArgs[1]) : '';
          if (/\blimitInputPixels\b/.test(secondArgCode)) continue;
          findings.push({
            ruleId: 'require-sharp-pixel-limit',
            tier: 'L1',
            file: relPath,
            line: i + 1,
            snippet: line.trim().slice(0, 160),
            message: 'sharp(input) must specify limitInputPixels to prevent image decompression bombs / OOM.',
          });
        }
      }
      return findings;
    },
  },
  {
    id: 'forbid-500-raw-error-message',
    tier: 'L1',
    message: 'Do not leak raw error.message in HTTP 500 JSON responses; sanitize or delegate to root app.onError.',
    fileFilter: (relPath) => isProductionTsOrJs(relPath) && relPath.startsWith('src/'),
    scan(relPath, content, lines) {
      const findings: SecurityFinding[] = [];
      const lineOffsets = buildLineOffsets(lines);
      const jsonCallRegex = /\.json\s*\(/g;
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (isCommentLine(line)) continue;
        const codeLine = stripJsComments(line);
        for (const match of codeLine.matchAll(jsonCallRegex)) {
          const openParenIdx = lineOffsets[i] + (match.index ?? 0) + match[0].length - 1;
          const argSlice = extractBalancedParenContent(content, openParenIdx);
          if (argSlice === null) continue;
          const callArgs = splitTopLevelArgs(argSlice);
          if (callArgs.length < 2) continue;
          const statusArg = stripJsComments(callArgs[1]).trim();
          if (!/^500\b/.test(statusArg)) continue;
          const bodyArg = stripJsComments(callArgs[0]);
          if (!/(?:error|message)\s*:\s*[^,}]*\.message\b/.test(bodyArg)) continue;
          findings.push({
            ruleId: 'forbid-500-raw-error-message',
            tier: 'L1',
            file: relPath,
            line: i + 1,
            snippet: line.trim().slice(0, 160),
            message: 'Do not leak raw error.message in HTTP 500 JSON responses; sanitize or delegate to root app.onError.',
          });
        }
      }
      return findings;
    },
  },
  makeLineRegexRule({
    id: 'forbid-deploy-latest-tag',
    tier: 'L1',
    message: 'Do not use mutable :latest container image tags in deploy/k8s manifests; pin an immutable tag or digest.',
    fileFilter: (relPath) => relPath.startsWith('deploy/k8s/') && /\.(?:ya?ml)$/.test(relPath),
    regex: /^\s*(?:-\s*)?image\s*:\s*["']?[^"'\s#]+:latest["']?\s*(?:#.*)?$/,
  }),
];

async function collectFiles(baseDir: string, dirRel: string, out: string[]): Promise<void> {
  const fullDir = path.join(baseDir, dirRel);
  if (!existsSync(fullDir)) return;
  const entries = await readdir(fullDir, { withFileTypes: true });
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const rel = dirRel ? `${dirRel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      await collectFiles(baseDir, rel, out);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
}

export async function collectSecurityScanFiles(baseDir = root): Promise<string[]> {
  const files: string[] = [];
  for (const dir of [...CODE_SCAN_ROOTS, ...DEPLOY_SCAN_ROOTS]) {
    await collectFiles(baseDir, dir, files);
  }
  const rootEntries = await readdir(baseDir, { withFileTypes: true });
  for (const entry of rootEntries) {
    if (entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      files.push(entry.name);
    }
  }
  return files.sort();
}

export function scanFileContent(
  relPath: string,
  content: string,
  nowDate = new Date(),
): { findings: SecurityFinding[]; waiverErrors: SecurityFinding[] } {
  const lines = content.split('\n');
  const findings: SecurityFinding[] = [];
  const waiverErrors: SecurityFinding[] = [];

  for (const rule of SECURITY_RULES) {
    if (!rule.fileFilter(relPath)) continue;
    for (const finding of rule.scan(relPath, content, lines)) {
      const waiver = parseInlineWaiver(lines, finding.line - 1, nowDate);
      if (waiver.error) {
        waiverErrors.push({
          ...finding,
          message: waiver.error,
        });
        continue;
      }
      if (waiver.valid) {
        if (rule.tier === 'L0') {
          waiverErrors.push({
            ...finding,
            message: `L0 rule "${rule.id}" cannot be waived: ${rule.message}`,
          });
        }
        continue;
      }
      findings.push(finding);
    }
  }

  return { findings, waiverErrors };
}

export function buildBaselineFromFindings(findings: SecurityFinding[]): SecurityBaseline {
  const counts: Record<string, Record<string, number>> = {};
  for (const finding of findings) {
    if (finding.tier === 'L0') continue;
    counts[finding.ruleId] ??= {};
    counts[finding.ruleId][finding.file] = (counts[finding.ruleId][finding.file] ?? 0) + 1;
  }
  const sortedCounts: Record<string, Record<string, number>> = {};
  for (const ruleId of Object.keys(counts).sort()) {
    sortedCounts[ruleId] = {};
    for (const file of Object.keys(counts[ruleId]).sort()) {
      sortedCounts[ruleId][file] = counts[ruleId][file];
    }
  }
  return {
    version: 1,
    description: 'Pre-existing L1 security gate findings tracked for progressive remediation. L0 rules cannot be baselined. Never increase counts; ratchet down via `npm run security:check -- --update-baseline` after fixing debt.',
    counts: sortedCounts,
  };
}

export interface SecurityCheckResult {
  ok: boolean;
  blocking: SecurityFinding[];
  waiverErrors: SecurityFinding[];
  baselinedCount: number;
  staleBaselineEntries: string[];
  allFindings: SecurityFinding[];
}

export async function runSecurityScan(options?: {
  baseDir?: string;
  baseline?: SecurityBaseline;
  nowDate?: Date;
}): Promise<SecurityCheckResult> {
  const baseDir = options?.baseDir ?? root;
  const nowDate = options?.nowDate ?? new Date();
  const files = await collectSecurityScanFiles(baseDir);

  const allFindings: SecurityFinding[] = [];
  const waiverErrors: SecurityFinding[] = [];

  for (const relPath of files) {
    const content = await readFile(path.join(baseDir, relPath), 'utf8');
    const result = scanFileContent(relPath, content, nowDate);
    allFindings.push(...result.findings);
    waiverErrors.push(...result.waiverErrors);
  }

  const baseline = options?.baseline ?? (existsSync(path.join(baseDir, '.security/baseline.json'))
    ? (JSON.parse(await readFile(path.join(baseDir, '.security/baseline.json'), 'utf8')) as SecurityBaseline)
    : { version: 1, description: '', counts: {} });

  const grouped = new Map<string, SecurityFinding[]>();
  for (const finding of allFindings) {
    const key = `${finding.ruleId}::${finding.file}`;
    const list = grouped.get(key) ?? [];
    list.push(finding);
    grouped.set(key, list);
  }

  const blocking: SecurityFinding[] = [];
  let baselinedCount = 0;

  for (const [key, list] of grouped.entries()) {
    const [ruleId, file] = key.split('::');
    const tier = list[0].tier;
    if (tier === 'L0') {
      blocking.push(...list);
      continue;
    }
    const allowed = baseline.counts[ruleId]?.[file] ?? 0;
    if (list.length <= allowed) {
      baselinedCount += list.length;
    } else {
      baselinedCount += allowed;
      blocking.push(...list.slice(allowed));
    }
  }

  const staleBaselineEntries: string[] = [];
  for (const [ruleId, fileMap] of Object.entries(baseline.counts)) {
    for (const [file, expectedCount] of Object.entries(fileMap)) {
      const actualCount = grouped.get(`${ruleId}::${file}`)?.length ?? 0;
      if (actualCount < expectedCount) {
        staleBaselineEntries.push(`${ruleId} in ${file}: baseline=${expectedCount}, actual=${actualCount}`);
      }
    }
  }

  return {
    ok: blocking.length === 0 && waiverErrors.length === 0,
    blocking,
    waiverErrors,
    baselinedCount,
    staleBaselineEntries,
    allFindings,
  };
}

export async function checkSecurity(options?: { updateBaseline?: boolean }): Promise<void> {
  const result = await runSecurityScan();

  if (options?.updateBaseline) {
    assert.equal(
      result.waiverErrors.length,
      0,
      `Cannot update baseline while waiver errors exist:\n${result.waiverErrors.map((f) => `- ${f.file}:${f.line} [${f.ruleId}] ${f.message}`).join('\n')}`,
    );
    const l0Findings = result.allFindings.filter((f) => f.tier === 'L0');
    assert.equal(
      l0Findings.length,
      0,
      `L0 findings cannot be baselined:\n${l0Findings.map((f) => `- ${f.file}:${f.line} [${f.ruleId}] ${f.message}`).join('\n')}`,
    );
    const nextBaseline = buildBaselineFromFindings(result.allFindings);
    await mkdir(path.dirname(baselinePath), { recursive: true });
    await writeFile(baselinePath, `${JSON.stringify(nextBaseline, null, 2)}\n`, 'utf8');
    console.log(`Updated .security/baseline.json with ${result.allFindings.length} tracked L1 findings.`);
    return;
  }

  const failures = [...result.waiverErrors, ...result.blocking];
  if (failures.length > 0) {
    const formatted = failures
      .map((f) => `- [${f.tier}][${f.ruleId}] ${f.file}:${f.line}\n  ${f.message}\n  > ${f.snippet}`)
      .join('\n');
    assert.fail(`Security gate failed (${failures.length} blocking violation(s)):\n${formatted}`);
  }

  if (result.staleBaselineEntries.length > 0) {
    console.log(
      `Security gate passed (${result.baselinedCount} baselined L1 items). ` +
      `Tip: ${result.staleBaselineEntries.length} baseline entry(ies) can be ratcheted down via \`npm run security:check -- --update-baseline\`.`,
    );
  }
}

if (isMain(import.meta.url)) {
  const updateBaseline = process.argv.includes('--update-baseline');
  await checkSecurity({ updateBaseline });
  if (!updateBaseline) {
    console.log('Security gate checks passed.');
  }
}
