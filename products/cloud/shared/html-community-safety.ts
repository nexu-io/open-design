/**
 * Pluggable pre-publish safety & moderation preflight pipeline for OpenDesign Explore.
 *
 * Combines:
 * 1. Bundle integrity & SEO quality checks (empty/thin HTML, crypto-miner signatures, meta-refresh phishing, SVG scripts)
 * 2. Acorn AST phishing scan (adapted from PR #1021 cloud-lint): catches dynamic JS `el.type = 'password'`
 *    and `setAttribute('type', 'password')` alongside static `<input type="password">` & external credential forms
 * 3. Secret / API key leak scan (adapted from PR #159 isolation): blocks leaked provider/cloud credentials
 *    before public publishing
 */
import type { HtmlModerationPreflight } from './html-community.ts';
import { parse as parseJs } from './vendor/acorn.mjs';

export interface HtmlSafetyFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface HtmlSafetyIssue {
  readonly code: string;
  readonly severity: 'blocker' | 'warning';
  readonly path: string;
  readonly message: string;
}

export interface HtmlSafetyRule {
  readonly id: string;
  check(ctx: HtmlSafetyContext): HtmlSafetyIssue[];
}

export interface HtmlSafetyContext {
  readonly entryPath: string;
  readonly files: readonly HtmlSafetyFile[];
  readonly textFiles: ReadonlyMap<string, string>;
  readonly totalBytes: number;
  readonly duplicateBundleDetected?: boolean;
}

interface AstNode {
  type: string;
  [key: string]: unknown;
}

// Treat retained files as text unless they have a known binary format.
const BINARY_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|ico|woff2?|ttf|otf|eot|mp3|wav|ogg|m4a|mp4|webm|glb|bin|wasm)$/i;
const JS_SCAN_EXT_RE = /\.(?:m?js|cjs)$/i;
const HTML_SCAN_EXT_RE = /\.html?$/i;
const AUTO_REVIEW_FILE_BYTES = 2 * 1024 * 1024;
const AUTO_REVIEW_BUNDLE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_BUNDLE_BYTES = 50 * 1024 * 1024;

function incompleteScan(path: string): HtmlSafetyIssue {
  return {
    code: 'INCOMPLETE_SCAN', severity: 'warning', path,
    message: `${path} needs manual review because automated checks could not finish.`,
  };
}

const PASSWORD_INPUT_HTML_RE = /<input\b[^>]*\btype\s*=\s*(?:["']password["']|password(?:\s|\/|>))/i;
const EXTERNAL_FORM_ACTION_RE = /<form\b[^>]*\baction\s*=\s*["']https?:\/\/[^"']+["']/i;
const META_REFRESH_EXTERNAL_RE = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*url\s*=\s*["']?https?:\/\//i;
const MINER_SIGNATURE_RE = /\b(?:coinhive|cryptonight|webminepool|coinimp|minero\.cc|authedmine)\b/i;
const INLINE_SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;

const SECRET_LEAK_RULES: ReadonlyArray<{ pattern: RegExp; label: string }> = [
  { pattern: /\bsb_secret_[A-Za-z0-9_-]{8,}/, label: 'Supabase secret key (sb_secret_*)' },
  { pattern: /\bsbp_[A-Za-z0-9]{16,}/, label: 'Supabase personal access token (sbp_*)' },
  { pattern: /["']role["']\s*:\s*["']service_role["']|SUPABASE_SERVICE_ROLE_KEY/, label: 'Supabase service_role credential' },
  { pattern: /\b(?:WX_APP_SECRET|WECHAT_APP_SECRET|TT_CLIENT_SECRET|FB_APP_SECRET)\s*[:=]\s*["'][^"']+["']/, label: 'Mini-game platform app secret' },
  { pattern: /\bsk-(?:proj|ant|live)-[A-Za-z0-9_-]{12,}/, label: 'AI provider secret key (sk-*)' },
  { pattern: /\bsk_live_[0-9a-zA-Z]{16,}/, label: 'Stripe live secret key (sk_live_*)' },
  { pattern: /\bom_ai_sk_[A-Za-z0-9_-]{8,}/, label: 'Platform AI secret key (om_ai_sk_*)' },
  { pattern: /\bAIza[0-9A-Za-z_-]{30,}/, label: 'Google/Gemini API key (AIza*)' },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS access key ID (AKIA*)' },
  { pattern: /\b(?:ghp|github_pat)_[A-Za-z0-9_]{20,}/, label: 'GitHub personal access token' },
  { pattern: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/, label: 'PEM private key block' },
  { pattern: /\b(?:OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|OPENMOTION_AI_SECRET)\s*[:=]\s*["'][^"']+["']/, label: 'AI provider secret credential' },
];

function readPropName(node: AstNode | null | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Identifier' && typeof node.name === 'string') return node.name;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  return null;
}

function readStaticString(node: AstNode | null | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (
    node.type === 'TemplateLiteral'
    && Array.isArray(node.expressions)
    && node.expressions.length === 0
    && Array.isArray(node.quasis)
    && node.quasis.length === 1
  ) {
    const q = node.quasis[0] as { value?: { cooked?: string; raw?: string } };
    return q.value?.cooked ?? q.value?.raw ?? '';
  }
  return null;
}

interface ParseBudget {
  tokens: number;
  scripts: number;
}

function parseScriptAst(source: string, budget: ParseBudget, moduleOnly: boolean): AstNode | null {
  if (--budget.scripts < 0 || budget.tokens <= 0) return null;
  for (const sourceType of ['module', 'script'] as const) {
    try {
      return parseJs(source, {
        ecmaVersion: 'latest', sourceType, allowHashBang: true,
        onToken() {
          if (--budget.tokens < 0) throw new RangeError('Script inspection limit reached');
        },
      }) as unknown as AstNode;
    } catch (error) {
      if (moduleOnly || !(error instanceof SyntaxError)) return null;
    }
  }
  return null;
}

function inspectFormScript(ast: AstNode, path: string): HtmlSafetyIssue | null {
  let incomplete = false;
  const stack = [ast];
  while (stack.length) {
    const node = stack.pop()!;
    let attribute: string | null = null;
    let value: AstNode | undefined;
    if (node.type === 'AssignmentExpression') {
      const left = node.left as AstNode | undefined;
      if (left?.type === 'MemberExpression') {
        attribute = readPropName(left.property as AstNode);
        value = node.right as AstNode;
      }
    } else if (node.type === 'CallExpression') {
      const callee = node.callee as AstNode | undefined;
      if (callee?.type === 'MemberExpression' && readPropName(callee.property as AstNode) === 'setAttribute') {
        const args = node.arguments as AstNode[];
        attribute = readStaticString(args[0]);
        value = args[1];
      }
    }
    const name = attribute?.toLowerCase();
    if (name === 'type' && readStaticString(value)?.toLowerCase() === 'password') {
      return {
        code: 'PHISHING_DYNAMIC_PASSWORD_INPUT', severity: 'blocker', path,
        message: `${path} dynamically creates a password input via JavaScript.`,
      };
    }
    if (name === 'action' || name === 'formaction') {
      const destination = readStaticString(value);
      if (destination === null) incomplete = true;
      else if (/^(?:https?:)?\/\//i.test(destination.trim())) {
        return {
          code: 'PHISHING_EXTERNAL_FORM', severity: 'blocker', path,
          message: `${path} sets an external form destination.`,
        };
      }
    }
    for (const [key, val] of Object.entries(node)) {
      if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item && typeof item === 'object' && 'type' in item) stack.push(item as AstNode);
        }
      } else if (val && typeof val === 'object' && 'type' in val) {
        stack.push(val as AstNode);
      }
    }
  }
  return incomplete ? incompleteScan(path) : null;
}

function* extractInlineExecutableScripts(html: string) {
  INLINE_SCRIPT_TAG_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = INLINE_SCRIPT_TAG_RE.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const typeMatch = /\btype\s*=\s*["']([^"']+)["']/i.exec(attrs);
    const scriptType = typeMatch?.[1]?.trim().toLowerCase() ?? '';
    if (scriptType && !['text/javascript', 'application/javascript', 'module'].includes(scriptType)) {
      continue;
    }
    const body = (match[2] ?? '').trim();
    if (body) yield { body, moduleOnly: scriptType === 'module' };
  }
}

const phishingRule: HtmlSafetyRule = {
  id: 'phishing-credentials',
  check(ctx) {
    const issues: HtmlSafetyIssue[] = [];
    const budget: ParseBudget = { tokens: 100_000, scripts: 256 };
    const inspect = (path: string, script: string, moduleOnly: boolean) => {
      const ast = parseScriptAst(script, budget, moduleOnly);
      const issue = ast ? inspectFormScript(ast, path) : incompleteScan(path);
      if (issue) issues.push(issue);
    };
    for (const [filePath, content] of ctx.textFiles.entries()) {
      if (HTML_SCAN_EXT_RE.test(filePath)) {
        if (PASSWORD_INPUT_HTML_RE.test(content)) {
          issues.push({
            code: 'PHISHING_PASSWORD_INPUT',
            severity: 'blocker',
            path: filePath,
            message: `${filePath} contains a password input field; credential collection is blocked in public HTML uploads.`,
          });
        }
        if (EXTERNAL_FORM_ACTION_RE.test(content)) {
          issues.push({
            code: 'PHISHING_EXTERNAL_FORM',
            severity: 'blocker',
            path: filePath,
            message: `${filePath} submits a form directly to an external URL.`,
          });
        }
        if (META_REFRESH_EXTERNAL_RE.test(content)) {
          issues.push({
            code: 'EXTERNAL_META_REDIRECT',
            severity: 'blocker',
            path: filePath,
            message: `${filePath} performs an automatic external meta-refresh redirect.`,
          });
        }
        for (const { body, moduleOnly } of extractInlineExecutableScripts(content)) {
          inspect(filePath, body, moduleOnly);
          if (budget.scripts < 0 || budget.tokens < 0) break;
        }
      } else if (JS_SCAN_EXT_RE.test(filePath)) {
        inspect(filePath, content, /\.mjs$/i.test(filePath));
      }
    }
    return issues;
  },
};

const secretLeakRule: HtmlSafetyRule = {
  id: 'secret-leak-scan',
  check(ctx) {
    const issues: HtmlSafetyIssue[] = [];
    for (const [filePath, content] of ctx.textFiles.entries()) {
      for (const rule of SECRET_LEAK_RULES) {
        if (rule.pattern.test(content)) {
          issues.push({
            code: 'SECRET_KEY_EXPOSED',
            severity: 'blocker',
            path: filePath,
            message: `${filePath} appears to expose a ${rule.label}; remove personal credentials before publishing.`,
          });
          break;
        }
      }
    }
    return issues;
  },
};

const malwareAndQualityRule: HtmlSafetyRule = {
  id: 'malware-and-quality',
  check(ctx) {
    const issues: HtmlSafetyIssue[] = [];
    const entryHtml = ctx.textFiles.get(ctx.entryPath) ?? '';
    const stripped = entryHtml
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const hasInteractiveSurface = /<(?:canvas|svg|iframe|video|audio|script)\b/i.test(entryHtml);
    if (entryHtml.trim().length < 80 || (stripped.length < 12 && !hasInteractiveSurface)) {
      issues.push({
        code: 'THIN_HTML_CONTENT',
        severity: 'warning',
        path: ctx.entryPath,
        message: 'Entry HTML appears very thin; add meaningful content or interactive canvas elements for better discoverability.',
      });
    }

    for (const [filePath, content] of ctx.textFiles.entries()) {
      if (MINER_SIGNATURE_RE.test(content)) {
        issues.push({
          code: 'CRYPTO_MINER_SIGNATURE',
          severity: 'blocker',
          path: filePath,
          message: `${filePath} contains a known browser crypto-miner signature.`,
        });
      }
      if (/\.svg$/i.test(filePath) && /<script\b|\bon[a-z]+\s*=/i.test(content)) {
        issues.push({
          code: 'SVG_SCRIPT_INJECTION',
          severity: 'blocker',
          path: filePath,
          message: `${filePath} embeds executable script handlers inside SVG markup.`,
        });
      }
    }

    if (ctx.duplicateBundleDetected) {
      issues.push({
        code: 'DUPLICATE_BUNDLE',
        severity: 'warning',
        path: ctx.entryPath,
        message: 'Identical bundle content was already published; duplicate public listings may be deduplicated.',
      });
    }
    return issues;
  },
};

const DEFAULT_SAFETY_RULES: readonly HtmlSafetyRule[] = [
  phishingRule,
  secretLeakRule,
  malwareAndQualityRule,
];

export function runHtmlSafetyChecks(input: {
  entryPath: string;
  files: readonly HtmlSafetyFile[];
  duplicateBundleDetected?: boolean;
  extraRules?: readonly HtmlSafetyRule[];
}): { preflight: HtmlModerationPreflight; issues: HtmlSafetyIssue[] } {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const issues: HtmlSafetyIssue[] = [];
  let remainingBytes = MAX_TEXT_BUNDLE_BYTES;
  const textFiles = new Map<string, string>();
  let totalBytes = 0;

  for (const file of input.files) {
    totalBytes += file.bytes.byteLength;
    if (BINARY_EXT_RE.test(file.path)) continue;
    if (file.bytes.byteLength > remainingBytes) {
      issues.push({ code: 'TEXT_LIMIT', severity: 'blocker', path: file.path, message: 'Text exceeds the safety scan budget.' });
      break;
    }
    remainingBytes -= file.bytes.byteLength;
    // Large assets still require editorial review, even after running the full content rules.
    if (file.bytes.byteLength > AUTO_REVIEW_FILE_BYTES || MAX_TEXT_BUNDLE_BYTES - remainingBytes > AUTO_REVIEW_BUNDLE_BYTES) {
      issues.push({ code: 'LARGE_TEXT', severity: 'warning', path: file.path, message: `${file.path} requires manual review due to its size.` });
    }
    try {
      textFiles.set(file.path, decoder.decode(file.bytes));
    } catch {
      issues.push({ code: 'INVALID_TEXT', severity: 'blocker', path: file.path, message: `${file.path} is not valid UTF-8 text.` });
    }
  }

  const ctx: HtmlSafetyContext = {
    entryPath: input.entryPath,
    files: input.files,
    textFiles,
    totalBytes,
    duplicateBundleDetected: input.duplicateBundleDetected,
  };

  const rules = input.extraRules?.length
    ? [...DEFAULT_SAFETY_RULES, ...input.extraRules]
    : DEFAULT_SAFETY_RULES;

  for (const rule of rules) {
    issues.push(...rule.check(ctx));
  }

  const incomplete = new Set(issues.filter(issue => issue.code === 'INCOMPLETE_SCAN').map(issue => issue.path));
  for (const file of input.files) {
    if (file.bytes.byteLength > 1_500_000 && incomplete.has(file.path)) {
      issues.push({ code: 'UNSCANNED_SCRIPT', severity: 'blocker', path: file.path, message: `Cannot fully inspect ${file.path}. Split or simplify the script.` });
    }
  }
  const blockers = issues.filter((i) => i.severity === 'blocker').map((i) => i.message);
  const warnings = issues.filter((i) => i.severity === 'warning').map((i) => i.message);
  const autoScore = blockers.length > 0
    ? 0
    : Math.max(30, Math.min(96, 86 - warnings.length * 14));

  return {
    issues,
    preflight: {
      ok: blockers.length === 0 && !issues.some(issue => issue.code === 'INCOMPLETE_SCAN' || issue.code === 'LARGE_TEXT'),
      warnings,
      ...(blockers.length > 0 ? { blockers } : {}),
      autoScore,
      fileCount: input.files.length,
      totalBytes,
      checkedAt: Date.now(),
    },
  };
}
