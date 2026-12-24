import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { isBuiltin } from "node:module";
import { join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { API } from "typescript/sync";
import * as ts from "typescript/ast";

type RuleTier = "PERMANENT_PHYSICS" | "TEMPORARY_SCAFFOLD";

interface GuardRuleMeta {
  readonly id: string;
  readonly tier: RuleTier;
  readonly addedAt: string;
  readonly reviewDueAt: string | null;
  readonly exitOracle: string;
}

interface GuardViolation {
  readonly ruleId: string;
  readonly file: string;
  readonly message: string;
}

interface GuardRuleResult {
  readonly meta: GuardRuleMeta;
  readonly passed: boolean;
  readonly violationCount: number;
}

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

function walkFiles(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === "dist" || entry === ".git") continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push(full);
    }
  }
  return out;
}

function rel(absPath: string): string {
  return relative(REPO_ROOT, absPath).replaceAll("\\", "/");
}

const codeFile = /\.[cm]?[jt]s$/;
const testFile = /\.test\.[cm]?[jt]s$/;
const roots = ["packages/bridge-contract", "packages/desktop-core", "packages/desktop-adapters", "apps/desktop"];
const bands = new Map<string, number>([
  ["os-security", 0], ["redaction", 0], ["storage", 1],
  ["transfer", 2], ["updater", 2], ["legacy", 2], ["telemetry", 2], ["observability", 2],
]);
const slice = /^packages\/desktop-core\/src\/reducer\/(boot|session|quit|outbox|updater)(?:\.|$)/;
const pureBuiltins = new Set(["crypto", "async_hooks"]);
const appNames = new Map([["@open-design/desktop-shell", "apps/desktop"]]);
const failures = new Map<string, GuardViolation[]>();

function flag(rule: string, file: string, message: string) {
  const ruleId = RULES.find(r => r.meta.id.startsWith(rule + "-"))!.meta.id;
  if (!failures.has(rule)) failures.set(rule, []);
  failures.get(rule)!.push({ ruleId, file, message });
}

function checkEdge(file: string, spec: string) {
  const deny = (reason: string) => flag("F1", file, reason + " (" + spec + ")");
  const owner = file.split("/").slice(0, 2).join("/");
  const local = spec.startsWith(".");
  const packageName = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
  const target = local ? posix.join(posix.dirname(file), spec.split(/[?#]/)[0]!) :
    appNames.get(packageName) ?? spec.replace(/^@open-design\//, "packages/");
  const dest = target.split("/").slice(0, 2).join("/");
  if (local && dest !== owner) return deny("Use declared workspace entrypoints only");
  if (dest.startsWith("apps/") && dest !== owner) return deny("Cannot depend on another app");
  if (owner.startsWith("packages/") && dest.startsWith("packages/") && dest !== owner &&
      (roots.indexOf(dest) < 0 || roots.indexOf(dest) >= roots.indexOf(owner))) return deny("Upward dependency");
  if (owner === roots[0] && !local && !/^zod(\/|$)/.test(spec)) return deny("Only zod is allowed in T0");
  if (owner === roots[1] && (/^electron(\/|$)/.test(spec) || ((isBuiltin(spec) || isBuiltin("node:" + spec)) && !pureBuiltins.has(spec)))) return deny("T1 must be free of IO");
  const fromSlice = slice.exec(file)?.[1];
  if (fromSlice && owner === dest && (!local || /\/src\/index\b/.test(target) ||
      (slice.test(target) && slice.exec(target)?.[1] !== fromSlice))) return deny("Slice dependency");
  if (owner === roots[2] && file.startsWith(owner + "/src/") && file.split("/").length > 4 &&
      !bands.has(file.split("/")[3]!)) return deny("Unknown adapter band");
  if (owner === roots[2] && dest === owner) {
    const from = file.split("/")[3]!;
    const to = target.split("/")[3]!;
    const band = bands.get(from);
    // Only the outer composition root may aggregate bands. A band may never
    // import the package barrel, including through its own workspace alias.
    if (band !== undefined && (!local || !target.startsWith(owner + "/src/") ||
        (from !== to && (bands.get(to) ?? Infinity) >= band))) deny("Adapter band boundary");
  }
}

function literal(node?: ts.Node): string | undefined {
  if (node && ts.isStringLiteralLikeNode(node)) return node.text;
}

function constant(node: ts.Node): string | undefined {
  if (ts.isParenthesizedExpression(node)) return constant(node.expression);
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = constant(node.left), right = constant(node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
  return literal(node);
}

function name(node: ts.Node): string | undefined {
  if (ts.isIdentifier(node)) return node.text;
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return constant(node.argumentExpression);
  if (ts.isComputedPropertyName(node)) return constant(node.expression);
  if (ts.isParenthesizedExpression(node)) return name(node.expression);
}

function inspect(file: string, source: ts.SourceFile) {
  const desktop = /^(packages|apps)\//.test(file);
  const production = !testFile.test(file);
  const realTest = /\.real\.test\.[cm]?[jt]s$/.test(file);
  const f2 = (message: string) => flag("F2", file, message);
  const f3 = (message: string) => flag("F3", file, message);
  const auth = file === "packages/desktop-core/src/auth/authorize.ts";
  const storage = file.startsWith("packages/desktop-adapters/src/storage/");
  const sensitive = new Set(["ipcMain", "safeStorage", "AUTHORIZED_BRAND"]);
  const aliases = new Set(["AuthorizedCall"]);
  const mockObjects = new Set(["mock", "vi", "jest"]);
  function dependency(arg: ts.Node | undefined, exporting = false) {
    const raw = literal(arg);
    if (raw === undefined) {
      if (production) flag("F1", file, "Module specifier must be a literal");
      return;
    }
    const spec = raw.replace(/^node:/, "");
    if (production && desktop) checkEdge(file, spec);
    if (production && spec === "sqlite" && (!storage || exporting)) f2("SQLite is private to storage");
    if (spec === "vm" || spec === "wasi") f3("Forbidden module " + spec);
  }
  function visit(n: ts.Node): void {
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) {
      if (n.moduleSpecifier) dependency(n.moduleSpecifier, ts.isExportDeclaration(n));
      if (production && ts.isExportDeclaration(n) && literal(n.moduleSpecifier) === "electron" &&
          (!n.exportClause || ts.isNamespaceExport(n.exportClause))) f2("Cannot re-export Electron");
    }
    if (ts.isExternalModuleReference(n)) dependency(n.expression);
    if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) dependency(n.argument.literal);
    if (ts.isImportSpecifier(n)) {
      const original = n.propertyName?.text ?? n.name.text;
      if (original === "mock") mockObjects.add(n.name.text);
      if (original === "AuthorizedCall") aliases.add(n.name.text);
      if (sensitive.has(original) || original === "DatabaseSync") sensitive.add(n.name.text);
    }
    if (production && ts.isExportSpecifier(n) && sensitive.has(n.propertyName?.text ?? n.name.text)) {
      f2("Cannot re-export a privileged binding");
    }
    if (production && (ts.isAsExpression(n) || ts.isTypeAssertion(n)) && !auth &&
        ts.isTypeReferenceNode(n.type) && aliases.has(ts.isIdentifier(n.type.typeName)
          ? n.type.typeName.text : n.type.typeName.right.text)) f2("Only authorize.ts may mint AuthorizedCall");

    if (production && (ts.isIdentifier(n) || ts.isElementAccessExpression(n) || ts.isComputedPropertyName(n) ||
        (ts.isStringLiteral(n) && (ts.isBindingElement(n.parent) || ts.isImportSpecifier(n.parent))))) {
      const key = name(n) ?? literal(n);
      if (key === "ipcMain" && file !== "apps/desktop/src/ipc-transport.ts") f2("ipcMain outside transport");
      if (key === "safeStorage" && !file.startsWith("packages/desktop-adapters/src/os-security/")) f2("safeStorage outside os-security");
      if (key === "AUTHORIZED_BRAND" && !auth) f2("Authorization brand outside authorize.ts");
      if (key && ["isEncryptionAvailable", "encryptString", "decryptString"].includes(key)) f2("Use async safeStorage");
    }
    if (desktop && ts.isAccessExpression(n) && name(n) === "env" && name(n.expression) === "process" &&
        !(ts.isAccessExpression(n.parent) && n.parent.expression === n)) f3("Select individual environment keys");
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const method = name(callee);
      const receiver = ts.isAccessExpression(callee) ? name(callee.expression) : undefined;
      const arg = n.arguments[0];
      if (callee.kind === ts.SyntaxKind.ImportKeyword || method === "require" || method === "getBuiltinModule") dependency(arg);
      if (method === "fetch" && (!ts.isAccessExpression(callee) || receiver === "globalThis" || receiver === "window")) f3("Use the network adapter");
      if (receiver === "protocol" && method === "handle" && (!arg || (constant(arg)?.toLowerCase() ?? "https") === "https")) {
        f3("Use a literal non-HTTPS protocol");
      }
      if (realTest && method && ["mock", "mockModule", "module", "method"].includes(method) &&
          receiver && mockObjects.has(receiver)) {
        const target = arg && constant(arg);
        if (method === "method" || !target || /^(?:node:)?(?:fs|sqlite|child_process)(?:\/|$)/.test(target)) f3("L-1: forbidden real-test mock");
      }
    }
    n.forEachChild(visit);
  }
  visit(source);
}

function checkCatalog(file: string, source: ts.SourceFile) {
  const expected = {
    ERROR_FAMILIES: "UNAUTHORIZED FORBIDDEN INVALID_INPUT CONFLICT LIFECYCLE_CANCELLED PRECONDITION_FAILED QUOTA_EXCEEDED TRANSIENT_IO EXEC_FAILED INTERNAL_ERROR",
    WELL_KNOWN_SUBCODES: "user_cancelled network_offline clock_skew shell_upgrade_required account_switching active_cloud_job storage_corrupt",
    BRAKE_EXCLUDED_SUBCODES: "user_cancelled network_offline",
  };
  const declarations = new Map<string, ts.Expression>();
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      const value = decl.initializer;
      if (ts.isIdentifier(decl.name) && value) declarations.set(decl.name.text, ts.isAsExpression(value) ? value.expression : value);
    }
  }
  for (const [id, values] of Object.entries(expected)) {
    const node = declarations.get(id);
    if (!node || !ts.isArrayLiteralExpression(node) ||
        node.elements.map(literal).sort().join(" ") !== values.split(" ").sort().join(" ")) flag("F5", file, "Invalid " + id);
  }
  function get(node: ts.Node | undefined, key: string) {
    if (node && ts.isObjectLiteralExpression(node)) {
      for (const field of node.properties) {
        if (ts.isPropertyAssignment(field) && (name(field.name) ?? literal(field.name)) === key) return field.initializer;
      }
    }
  }
  for (const code of expected.ERROR_FAMILIES.split(" ")) {
    const entry = get(declarations.get("ERROR_CATALOG"), code);
    const messages = get(entry, "messages");
    if (literal(get(entry, "code")) !== code || !literal(get(messages, "zh"))?.trim() ||
        !literal(get(messages, "en"))?.trim()) flag("F5", file, "Incomplete catalog entry " + code);
  }
}

function scan() {
  for (const app of readdirSync(join(REPO_ROOT, "apps"))) {
    const manifest = join(REPO_ROOT, "apps", app, "package.json");
    if (existsSync(manifest)) {
      const { name } = JSON.parse(readFileSync(manifest, "utf8"));
      if (typeof name === "string") appNames.set(name, "apps/" + app);
    }
  }
  const api = new API();
  try {
    for (const dir of ["packages", "apps", "contracts", "plugins/l2a-packs", "scripts", "e2e"]) {
      for (const path of walkFiles(join(REPO_ROOT, dir))) {
        if (!codeFile.test(path)) continue;
        const file = rel(path);
        if (dir === "contracts" || dir === "plugins/l2a-packs") {
          flag("F1", file, "Data-only directory");
          continue;
        }
        const text = readFileSync(path, "utf8");
        if (dir === "scripts" && !testFile.test(file) && /\bCLOUDFLARE_R2_RELEASES_/.test(text)) {
          flag("F3", file, "Legacy release secret reference");
        }
        using parsed = api.createSourceFile(path, text);
        inspect(file, parsed.sourceFile);
        if (file === "packages/bridge-contract/src/errors.ts") checkCatalog(file, parsed.sourceFile);
      }
    }
  } finally {
    api.close();
  }
}

function closed(value: unknown): boolean {
  if (typeof value === "string") return value.startsWith("./") && !value.includes("*");
  return !!value && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0 &&
    Object.entries(value).every(([key, target]) => !key.includes("*") && closed(target));
}

function checkQuarantine() {
  const file = "e2e/quarantine.json";
  try {
    const q = JSON.parse(readFileSync(join(REPO_ROOT, file), "utf8"));
    const now = Date.now();
    if (q.blocksStableRelease === true && q.maxEntries === 3 && Array.isArray(q.entries) &&
        q.entries.length <= 3 && q.entries.every((entry: Record<string, unknown>) =>
          typeof entry.firstQuarantinedAt === "string" && Date.parse(entry.firstQuarantinedAt) <= now &&
          typeof entry.expiresAt === "string" && Date.parse(entry.expiresAt) > now)) return;
  } catch {
    // Missing and malformed files are violations too.
  }
  flag("F3", file, "L-2: missing, invalid, expired or oversized quarantine");
}

const RULES: readonly {
  readonly meta: GuardRuleMeta;
  readonly run: () => GuardViolation[];
}[] = [
  {
    meta: {
      id: "F1-check-4pkg-dag",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent architectural DAG: 4-package tiers + 3-band desktop-adapters + pure contracts/.",
    },
    run() {
      for (const root of roots) {
        const file = root + "/package.json";
        const pkg = JSON.parse(readFileSync(join(REPO_ROOT, file), "utf8"));
        if (!closed(pkg.exports) || !pkg.exports?.["."]) flag("F1", file, "Expected a closed exports map");
      }
      if (/products\//.test(readFileSync(join(REPO_ROOT, "pnpm-workspace.yaml"), "utf8"))) {
        flag("F1", "pnpm-workspace.yaml", "Exclude products");
      }
      return failures.get("F1") ?? [];
    },
  },
  {
    meta: {
      id: "F2-check-chokepoints",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent single-chokepoint security boundaries (ipcMain, node:sqlite, async safeStorage, AUTHORIZED_BRAND).",
    },
    run() {
      return failures.get("F2") ?? [];
    },
  },
  {
    meta: {
      id: "F3-check-security-and-anticheat",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent OS attack-surface bans + L-1 real-test no-mock + L-2 quarantine cap.",
    },
    run() {
      checkQuarantine();
      for (const wf of walkFiles(join(REPO_ROOT, ".github/workflows"))) {
        if (/\.ya?ml$/.test(wf) && /\bCLOUDFLARE_R2_RELEASES_/.test(readFileSync(wf, "utf8"))) {
          flag("F3", rel(wf), "Legacy release secret reference");
        }
      }
      return failures.get("F3") ?? [];
    },
  },
  {
    meta: {
      id: "F5-check-error-catalog",
      tier: "PERMANENT_PHYSICS",
      addedAt: "2026-12-23",
      reviewDueAt: null,
      exitOracle: "Permanent parity check for 10 algebraic error families (en/zh) and brake denominator exclusions.",
    },
    run() {
      const file = "packages/bridge-contract/src/errors.ts";
      if (!existsSync(join(REPO_ROOT, file))) flag("F5", file, "Missing catalog");
      return failures.get("F5") ?? [];
    },
  },
  {
    meta: {
      id: "F4-root-hygiene-scaffold",
      tier: "TEMPORARY_SCAFFOLD",
      addedAt: "2026-12-23",
      reviewDueAt: "2027-04-01",
      exitOracle: "Replace AGENTS.md line cap with automated dead-link/path verification on Quarterly Scaffolding Deletion Day (2027-04-01).",
    },
    run() {
      const violations: GuardViolation[] = [];
      const nodeVer = readFileSync(join(REPO_ROOT, ".node-version"), "utf8").trim();
      const mise = readFileSync(join(REPO_ROOT, "mise.toml"), "utf8");
      if (!mise.includes(`node = "${nodeVer}"`)) {
        violations.push({
          ruleId: "F4-root-hygiene-scaffold",
          file: "mise.toml",
          message: `.node-version (${nodeVer}) does not match mise.toml`,
        });
      }
      const agentsLines = readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8").trimEnd().split("\n").length;
      if (agentsLines > 150) {
        violations.push({
          ruleId: "F4-root-hygiene-scaffold",
          file: "AGENTS.md",
          message: `AGENTS.md has ${String(agentsLines)} lines (temporary cap <= 150)`,
        });
      }
      return violations;
    },
  },
];

scan();
const jsonMode = process.argv.includes("--json");
const allViolations: GuardViolation[] = [];
const ruleResults: GuardRuleResult[] = [];

for (const rule of RULES) {
  const violations = rule.run();
  allViolations.push(...violations);
  ruleResults.push({
    meta: rule.meta,
    passed: violations.length === 0,
    violationCount: violations.length,
  });
}

const ok = allViolations.length === 0;
if (jsonMode) {
  process.stdout.write(
    `${JSON.stringify({ ok, rules: ruleResults, violations: allViolations }, null, 2)}\n`,
  );
} else {
  for (const r of ruleResults) {
    const status = r.passed ? "PASS" : "FAIL";
    process.stdout.write(`[${status}] ${r.meta.id} (${r.meta.tier})\n`);
  }
  for (const v of allViolations) {
    process.stderr.write(`  - ${v.ruleId} @ ${v.file}: ${v.message}\n`);
  }
}

process.exit(ok ? 0 : 1);
