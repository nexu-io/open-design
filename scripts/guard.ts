import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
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
  const stat = lstatSync(dir, {throwIfNoEntry:false});
  if (!stat) return out;
  if (stat.isSymbolicLink()) {
    flag("F1", rel(dir), "Symlink in guarded tree");
  } else if (stat.isDirectory()) {
    for (const entry of readdirSync(dir)) {
      if (entry === "node_modules" || entry === ".git") continue;
      if (entry === "dist" && roots.includes(rel(dir))) continue;
      walkFiles(join(dir, entry), out);
    }
  } else {
    out.push(dir);
  }
  return out;
}

function rel(absPath: string): string {
  return relative(REPO_ROOT, absPath).replaceAll("\\", "/");
}

const codeFile = /\.[cm]?[jt]sx?$/;
const testFile = /\.test\.[cm]?[jt]sx?$/;
const roots = ["packages/bridge-contract", "packages/desktop-core", "packages/desktop-adapters", "apps/desktop"];
const bands = new Map<string, number>([
  ["os-security", 0], ["redaction", 0], ["storage", 1],
  ["transfer", 2], ["updater", 2], ["legacy", 2], ["telemetry", 2], ["observability", 2], ["local-agent", 2],
]);
const slice = /^packages\/desktop-core\/src\/reducer\/(boot|session|quit|outbox|updater)(?:\.|$)/;
const pureBuiltins = new Set(["crypto", "async_hooks"]);
const workspaceNames = new Map([["@open-design/desktop-shell", "apps/desktop"]]);
const failures = new Map<string, GuardViolation[]>();

function flag(rule: string, file: string, message: string) {
  const ruleId = RULES.find(r => r.meta.id.startsWith(rule + "-"))!.meta.id;
  if (!failures.has(rule)) failures.set(rule, []);
  failures.get(rule)!.push({ ruleId, file, message });
}

function checkEdge(file: string, spec: string, production: boolean) {
  const deny = (reason: string) => flag("F1", file, reason + " (" + spec + ")");
  const owner = file.split("/").slice(0, 2).join("/");
  const local = spec.startsWith(".");
  const packageName = spec.split("/").slice(0, spec.startsWith("@") ? 2 : 1).join("/");
  const target = local ? posix.join(posix.dirname(file), spec.split(/[?#]/)[0]!) :
    workspaceNames.get(packageName) ?? spec.replace(/^@open-design\//, "packages/");
  const dest = target.split("/").slice(0, 2).join("/");
  if (local && dest !== owner) return deny("Use declared workspace entrypoints only");
  if (dest.startsWith("apps/") && dest !== owner) return deny("Cannot depend on another app");
  if (owner.startsWith("packages/") && dest.startsWith("packages/") && dest !== owner &&
      (roots.indexOf(dest) < 0 || roots.indexOf(dest) >= roots.indexOf(owner))) return deny("Upward dependency");
  if (!production) return;
  if (local && target.startsWith(owner + "/tests/")) return deny("Production dependency on test code");
  if (owner === roots[0] && !local && !/^zod(\/|$)/.test(spec)) return deny("Only zod is allowed in T0");
  if (owner === roots[1] && (/^electron(\/|$)/.test(spec) || ((isBuiltin(spec) || isBuiltin("node:" + spec)) && !pureBuiltins.has(spec)))) return deny("T1 must be free of IO");
  const fromSlice = slice.exec(file)?.[1];
  if (fromSlice && owner === dest && (!local || /\/src\/(?:index|reducer\/(?:coordinate-kernel|index))\b/.test(target) ||
      (slice.test(target) && slice.exec(target)?.[1] !== fromSlice))) return deny("Slice dependency");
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

// File-local bindings only. Resolve declarations before uses so that a later
// function declaration or a nested parameter can shadow a global.
function bindings(source: ts.SourceFile) {
  const scopes = new Map<ts.Node, Map<string, ts.Node>>();
  function collect(n: ts.Node, scope: ts.Node) {
    if (ts.isVariableDeclaration(n) || ts.isParameterDeclaration(n) || ts.isBindingElement(n) ||
        ts.isFunctionDeclaration(n) || ts.isImportSpecifier(n) || ts.isImportClause(n) ||
        ts.isNamespaceImport(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) {
      if (n.name && ts.isIdentifier(n.name)) {
        if (!scopes.has(scope)) scopes.set(scope, new Map());
        scopes.get(scope)!.set(n.name.text, n);
      }
    }
    const inner = ts.isBlock(n) || ts.isFunctionLikeDeclaration(n) ? n : scope;
    n.forEachChild(child => collect(child, inner));
  }
  collect(source, source);
  function lookup(n: ts.Identifier) {
    for (let p: ts.Node | undefined = n.parent; p; p = p.parent) {
      const found = scopes.get(p)?.get(n.text);
      if (found) return found;
    }
  }
  function key(n?: ts.Node): string | undefined {
    if (!n) return;
    if (ts.isElementAccessExpression(n) || ts.isComputedPropertyName(n)) {
      const expr = ts.isElementAccessExpression(n) ? n.argumentExpression : n.expression;
      const d = ts.isIdentifier(expr) && lookup(expr);
      if (d && ts.isVariableDeclaration(d) && d.initializer) return constant(d.initializer);
    }
    return name(n) ?? literal(n);
  }
  function localField(n: ts.Node, member?: string) {
    const d = ts.isIdentifier(n) && lookup(n);
    const obj = d && ts.isVariableDeclaration(d) ? d.initializer : n;
    if (!obj || !ts.isObjectLiteralExpression(obj)) return;
    return obj.properties.find(p => member && "name" in p && key(p.name) === member);
  }
  function memberOrigin(base: string, member?: string): string {
    if (base === "process" && member === "env") return "process.env";
    if (io.test(base)) return base;
    if (member === "createRequire" && base !== "module") return "";
    if (member === "getBuiltinModule" && base !== "process") return "";
    return member ?? "";
  }
  function origin(n: ts.Node, depth = 0): string {
    if (depth > 12) return ""; // Bound cyclic and deeply indirect initializers.
    const next = (child: ts.Node) => origin(child, depth + 1);
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) ||
        ts.isAwaitExpression(n)) return next(n.expression);
    if (ts.isCallExpression(n)) {
      const loader = next(n.expression);
      if (loader === "createRequire") return "require";
      if (n.expression.kind === ts.SyntaxKind.ImportKeyword || loader === "require" || loader === "getBuiltinModule") {
        return literal(n.arguments[0])?.replace(/^node:/, "") ?? "";
      }
    }
    if (ts.isAccessExpression(n)) {
      const base = next(n.expression), member = key(n);
      const field = localField(n.expression, member);
      if (field && ts.isMethodDeclaration(field)) return "";
      if (field && ts.isPropertyAssignment(field)) return next(field.initializer);
      if (["globalThis", "global", "window", "self"].includes(base)) return member ?? "";
      if (member === "fetch" || member === "process" || (member === "require" && base !== "module")) return "";
      return memberOrigin(base, member);
    }
    if (!ts.isIdentifier(n)) return "";
    const d = lookup(n);
    if (!d) return n.text;
    if (ts.isImportSpecifier(d) || ts.isImportClause(d) || ts.isNamespaceImport(d)) {
      let p: ts.Node = d;
      while (!ts.isImportDeclaration(p)) p = p.parent;
      const mod = literal(p.moduleSpecifier)?.replace(/^node:/, "") ?? "";
      if (!ts.isImportSpecifier(d)) return mod;
      const member = d.propertyName?.text ?? d.name.text;
      return member === "fetch" ? "" : memberOrigin(mod, member);
    }
    if (ts.isVariableDeclaration(d) && d.initializer) return next(d.initializer);
    if (ts.isBindingElement(d) && ts.isParameterDeclaration(d.parent.parent) &&
        key(d.propertyName ?? d.name) === "mock") return "mock";
    if (ts.isBindingElement(d) && ts.isVariableDeclaration(d.parent.parent) && d.parent.parent.initializer) {
      const base = next(d.parent.parent.initializer), member = key(d.propertyName ?? d.name);
      if (member && mockReceivers.has(base)) return "mock." + member;
      if (member === "fetch" && !["globalThis", "global", "window", "self"].includes(base)) return "";
      return memberOrigin(base, member);
    }
    return "";
  }
  return {lookup, key, origin};
}

const mockReceivers = new Set(["mock", "vi", "jest", "vitest"]);
const io = /^(?:node:)?(?:fs|sqlite|child_process)(?:\/|$)/;

function isReference(n: ts.Identifier) {
  const p = n.parent;
  if (ts.isShorthandPropertyAssignment(p)) return true;
  return !("name" in p && p.name === n) && !ts.isImportSpecifier(p) && !ts.isBindingElement(p);
}

function selectedKey(n: ts.Node): boolean {
  while (ts.isParenthesizedExpression(n.parent)) n = n.parent;
  const p = n.parent;
  return (ts.isAccessExpression(p) && p.expression === n) ||
    (ts.isBinaryExpression(p) && p.right === n && p.operatorToken.kind === ts.SyntaxKind.InKeyword) ||
    (ts.isVariableDeclaration(p) && ts.isObjectBindingPattern(p.name) && p.name.elements.every(e => !e.dotDotDotToken));
}

function inspect(file: string, source: ts.SourceFile, compiled: boolean, resolver: ReturnType<API["createModuleResolver"]>) {
  const desktop = /^(packages|apps)\//.test(file);
  const harness = /^(packages|apps)\/[^/]+\/tests\//.test(file) && !compiled;
  const production = desktop ? !harness : !testFile.test(file);
  const band = /^packages\/desktop-adapters\/src\/([^/]+)\//.exec(file)?.[1];
  if (band && !bands.has(band)) flag("F1", file, "Unknown adapter band");
  const realTest = /\.real\.test\.[cm]?[jt]sx?$/.test(file);
  const f2 = (message: string) => flag("F2", file, message);
  const f3 = (message: string) => flag("F3", file, message);
  const auth = file === "packages/desktop-core/src/auth/authorize.ts";
  const storage = file.startsWith("packages/desktop-adapters/src/storage/");
  const stagingCaller = /^(?:apps\/desktop\/src\/download(?:s|-worker)|packages\/desktop-adapters\/src\/(?:updater\/feed|legacy\/offline|storage\/(?:sqlite-store|safe-json-file)))\.ts$/.test(file);
  const {lookup, key, origin} = bindings(source);
  const sensitive = new Set(["ipcMain", "safeStorage", "AUTHORIZED_BRAND", "sqlite", "electron"]);
  function privilegedType(n: ts.Node, seen = new Set<ts.Node>()): boolean {
    if (seen.has(n)) return false;
    seen.add(n);
    if (ts.isExpressionWithTypeArguments(n) && origin(n.expression) === "AuthorizedCall") return true;
    if (ts.isTypeReferenceNode(n)) {
      const id = ts.isIdentifier(n.typeName) ? n.typeName : n.typeName.right;
      if (id.text === "AuthorizedCall" || origin(id) === "AuthorizedCall") return true;
      const d = ts.isIdentifier(id) && lookup(id);
      if (d && ts.isTypeAliasDeclaration(d) && privilegedType(d.type, seen)) return true;
      if (d && ts.isInterfaceDeclaration(d) && d.heritageClauses?.some(clause =>
        clause.types.some(base => privilegedType(base, seen)))) return true;
      if (id.text === "Parameters" && n.typeArguments?.some(t => ts.isTypeQueryNode(t) &&
          (ts.isQualifiedName(t.exprName) ? t.exprName.right.text === "handle" :
            !!lookup(t.exprName) && origin(t.exprName) === "handle"))) return true;
    }
    return !!n.forEachChild(child => privilegedType(child, seen) || undefined);
  }
  // Rebinding a parameter already typed with the same generic container
  // preserves its existing authorization argument (e.g. handler registration).
  function rebindsContainer(expr: ts.Node, type: ts.TypeNode): boolean {
    if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName) || !type.typeArguments) return false;
    while (ts.isAsExpression(expr) || ts.isParenthesizedExpression(expr)) expr = expr.expression;
    const d = ts.isIdentifier(expr) && lookup(expr);
    const before = d && ts.isParameterDeclaration(d) && d.type;
    if (!before || !ts.isTypeReferenceNode(before) || !ts.isIdentifier(before.typeName) ||
        before.typeName.text !== type.typeName.text || !before.typeArguments) return false;
    return type.typeArguments.some((arg, i) => privilegedType(arg) &&
      !!before.typeArguments?.[i] && privilegedType(before.typeArguments[i]));
  }
  function typedContext(n: ts.Node): boolean {
    for (let p = n.parent; p; p = p.parent) {
      if (ts.isVariableDeclaration(p) || ts.isFunctionLikeDeclaration(p)) {
        if (p.type && privilegedType(p.type)) return true;
        if (!ts.isArrowFunction(p) && !ts.isFunctionExpression(p)) break;
      }
    }
    return false;
  }
  function leaks(n: ts.Node): boolean {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isTypeAssertion(n) ||
        ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n) || ts.isSpreadElement(n)) return leaks(n.expression);
    if (sensitive.has(origin(n))) return true;
    if (ts.isArrayLiteralExpression(n)) return n.elements.some(leaks);
    if (ts.isClassDeclaration(n) || ts.isClassExpression(n)) return !!n.heritageClauses?.some(clause =>
      clause.token === ts.SyntaxKind.ExtendsKeyword && clause.types.some(base =>
        ts.isExpressionWithTypeArguments(base) && leaks(base.expression)));
    if (ts.isArrowFunction(n) && !ts.isBlock(n.body)) return leaks(n.body);
    if (ts.isObjectLiteralExpression(n)) return n.properties.some(p =>
      ts.isPropertyAssignment(p) ? leaks(p.initializer) :
        ts.isSpreadAssignment(p) ? leaks(p.expression) : ts.isShorthandPropertyAssignment(p) && leaks(p.name));
    return false;
  }
  function dependency(arg: ts.Node | undefined, exporting = false) {
    let raw = arg && constant(arg);
    if (desktop && production && literal(arg) === undefined) flag("F1", file, "Module specifier must be a literal");
    if (raw === undefined) return;
    if (raw.startsWith("#") && desktop) {
      const dir = posix.dirname(file);
      const resolved = resolver.resolveModuleName(raw, join(REPO_ROOT, dir)).resolvedModule;
      if (!resolved) return flag("F1", file, "Unresolved internal alias " + raw);
      const target = rel(resolved.resolvedFileName).replace(/^((?:packages|apps)\/[^/]+)\/dist\//, "$1/src/");
      raw = "./" + posix.relative(dir, target);
    }
    const spec = raw.replace(/^node:/, "");
    if (desktop) checkEdge(file, spec, production);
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
    if (production && !auth && (ts.isAsExpression(n) || ts.isTypeAssertion(n)) &&
        ((privilegedType(n.type) && !rebindsContainer(n.expression, n.type)) ||
         ((n.type.kind === ts.SyntaxKind.AnyKeyword || n.type.kind === ts.SyntaxKind.NeverKeyword) && typedContext(n)))) {
      f2("Only authorize.ts may mint AuthorizedCall");
    }
    if (production && (
        (ts.isExportSpecifier(n) && leaks(n.propertyName ?? n.name)) ||
        (ts.isExportAssignment(n) && leaks(n.expression)) ||
        (ts.isClassDeclaration(n) && n.getModifiers()?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) && leaks(n)) ||
        (ts.isVariableDeclaration(n) && n.initializer && n.parent.parent.getModifiers()?.some(m => m.kind === ts.SyntaxKind.ExportKeyword) && leaks(n.initializer)) ||
        (ts.isReturnStatement(n) && n.expression && leaks(n.expression)))) {
      f2("Cannot re-export a privileged binding");
    }
    const access = ts.isAccessExpression(n);
    const reference = ts.isIdentifier(n) && isReference(n);
    const member = access ? origin(n) :
      ts.isImportSpecifier(n) || ts.isBindingElement(n) || ts.isExportSpecifier(n) ? key(n.propertyName ?? n.name) :
      ts.isIdentifier(n) && (reference || n.text === "AUTHORIZED_BRAND") ? n.text : undefined;
    if (stagingCaller && (access || ts.isImportSpecifier(n) || ts.isBindingElement(n))) {
      const operation = access ? key(n) : key(n.propertyName ?? n.name);
      if (operation && /^(?:rm|rmdir|unlink)(?:Sync)?$/.test(operation)) f2("Dispose through the owning stage");
    }
    if (production && member) {
      if (member === "ipcMain" && file !== "apps/desktop/src/ipc-transport.ts") f2("ipcMain outside transport");
      if (member === "safeStorage" && !file.startsWith("packages/desktop-adapters/src/os-security/")) f2("safeStorage outside os-security");
      if (member === "AUTHORIZED_BRAND" && !auth) f2("Authorization brand outside authorize.ts");
    }
    if (member && ["isEncryptionAvailable", "encryptString", "decryptString"].includes(member)) f2("Use async safeStorage");
    if ((desktop || file.startsWith("packaging/")) && production && (access || reference)) {
      const value = origin(n);
      if (value === "process.env" && !selectedKey(n)) f3("Select individual environment keys");
      if (value === "fetch") f3("Use the network adapter");
    }
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      const method = key(callee);
      const receiver = ts.isAccessExpression(callee) ? origin(callee.expression) : "";
      const arg = n.arguments[0];
      const target = origin(callee);
      if (callee.kind === ts.SyntaxKind.ImportKeyword || target === "require" ||
          target === "getBuiltinModule" || method === "getBuiltinModule") dependency(arg);
      if (receiver === "protocol" && method === "handle" && (!arg || (constant(arg)?.toLowerCase() ?? "https") === "https")) {
        f3("Use a literal non-HTTPS protocol");
      }
      const mockMethod = mockReceivers.has(receiver) ? method :
        target.startsWith("mock.") ? target.slice(5) : undefined;
      if (realTest && mockMethod) {
        const spec = arg && constant(arg);
        if ((["method", "spyOn"].includes(mockMethod) && arg && io.test(origin(arg))) ||
            (["mock", "mockModule", "module", "doMock"].includes(mockMethod) && (!spec || io.test(spec)))) {
          f3("L-1: forbidden real-test mock");
        }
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
      let value = decl.initializer;
      while (value && (ts.isParenthesizedExpression(value) || ts.isAsExpression(value))) value = value.expression;
      if (ts.isIdentifier(decl.name) && value) declarations.set(decl.name.text, value);
    }
  }
  for (const [id, values] of Object.entries(expected)) {
    const node = declarations.get(id);
    if (!node || !ts.isArrayLiteralExpression(node) ||
        JSON.stringify(node.elements.map(literal).sort()) !== JSON.stringify(values.split(" ").sort())) flag("F5", file, "Invalid " + id);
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

// Follow the same project graph as tsc -b. Unreferenced test configs must
// not turn harness-only files into production sources.
function compiledFiles(api: API) {
  const compiled = new Set<string>();
  const visited = new Set<string>();
  function visit(path: string) {
    const config = lstatSync(path, {throwIfNoEntry:false})?.isDirectory() ? join(path, "tsconfig.json") : path;
    if (visited.has(config)) return;
    visited.add(config);
    if (!existsSync(config)) return flag("F1", rel(config), "Missing referenced build configuration");
    const project = api.parseConfigFile(config);
    for (const file of project.fileNames) compiled.add(rel(file));
    for (const ref of project.projectReferences ?? []) visit(ref.path);
  }
  const root = join(REPO_ROOT, "tsconfig.json");
  if (existsSync(root)) visit(root);
  else for (const dir of roots) {
    const config = join(REPO_ROOT, dir, "tsconfig.json");
    if (existsSync(config)) visit(config);
  }
  return compiled;
}

function scan() {
  for (const app of readdirSync(join(REPO_ROOT, "apps"))) {
    const manifest = join(REPO_ROOT, "apps", app, "package.json");
    if (existsSync(manifest)) {
      const { name } = JSON.parse(readFileSync(manifest, "utf8"));
      if (typeof name === "string") workspaceNames.set(name, "apps/" + app);
    }
  }
  for (const entry of readdirSync(join(REPO_ROOT, "packages"), {withFileTypes:true})) {
    const dir = "packages/" + entry.name;
    if (entry.isDirectory() && entry.name !== "node_modules" && !roots.includes(dir)) flag("F1", dir, "Unexpected package");
  }
  for (const root of roots) {
    const file = root + "/package.json";
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, file), "utf8"));
    const expected = root === "apps/desktop" ? "@open-design/desktop-shell" : root.replace("packages/", "@open-design/");
    if (pkg.name !== expected) flag("F1", file, "Expected package name " + expected);
    if (typeof pkg.name === "string") workspaceNames.set(pkg.name, root);
    if (!closed(pkg.exports) || !pkg.exports?.["."]) flag("F1", file, "Expected a closed exports map");
  }
  const api = new API();
  try {
    const compiled = compiledFiles(api);
    using resolver = api.createModuleResolver(api.parseCommandLine(["--module", "nodenext"]).options);
    for (const dir of ["packages", "apps", "contracts", "plugins/l2a-packs", "scripts", "packaging", ".github/workflows", "e2e"]) {
      for (const path of walkFiles(join(REPO_ROOT, dir))) {
        const file = rel(path);
        if (codeFile.test(path) && (dir === "contracts" || dir === "plugins/l2a-packs")) {
          flag("F1", file, "Data-only directory");
          continue;
        }
        const release = dir === "packaging" || dir === ".github/workflows" || /^(?:apps\/[^/]+\/)?scripts\//.test(file);
        if (!release && !codeFile.test(path)) continue;
        const text = readFileSync(path, "utf8");
        if (release && !testFile.test(file) && /\bCLOUDFLARE_R2_RELEASES_/.test(text)) {
          flag("F3", file, "Legacy release secret reference");
        }
        if (!codeFile.test(path)) continue;
        try {
          // createSourceFile recovers without diagnostics. Use an emittable
          // filename for the syntax pass because TS cannot emit a .d.ts.
          const fileName = path.replace(/\.d(\.[cm]?ts)$/, "$1");
          const result = api.transpileModule(text, {fileName, reportDiagnostics:true});
          for (const error of result.diagnostics ?? []) flag("F1", file, "Syntax: " + error.text);
          using parsed = api.createSourceFile(path, text);
          inspect(file, parsed.sourceFile, compiled.has(file), resolver);
          if (file === "packages/bridge-contract/src/errors.ts") checkCatalog(file, parsed.sourceFile);
        } catch (error) {
          const reason = error instanceof Error ? error.message.split("\n")[0] : "unknown error";
          flag("F1", file, "Source inspection failed: " + reason);
        }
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
          typeof entry.expiresAt === "string" && Date.parse(entry.expiresAt) > now &&
          Date.parse(entry.expiresAt) - Date.parse(entry.firstQuarantinedAt) <= 14 * 86400_000)) return;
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
      const workspace = readFileSync(join(REPO_ROOT, "pnpm-workspace.yaml"), "utf8").replace(/#.*$/gm, "");
      if (/(?:^|[\s[,])["']?(?:\.\/)?products(?:\/|\*|["'\s,\]]|$)/m.test(workspace)) {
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
      exitOracle: "Permanent single-chokepoint security boundaries (ipcMain, node:sqlite, async safeStorage, AUTHORIZED_BRAND, staging disposal).",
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

process.exitCode = ok ? 0 : 1;
