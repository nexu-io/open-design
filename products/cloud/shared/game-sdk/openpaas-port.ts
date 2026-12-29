/**
 * Shared SUD OpenPaaS Runtime 3 port validator and packager helpers.
 *
 * Uses vendored Acorn (`../vendor/acorn.mjs`) with zero Node-only or DOM dependencies
 * so both Studio browser packaging (`gamePackage.ts`) and Node MCP/HTTP channel exports
 * (`gateway/playable-exporter.ts`) enforce identical AST, require-graph, smoke-report,
 * and VFS-restore semantics even in packaged builds without `node_modules`.
 */
import { parse, type Literal, type Node } from '../vendor/acorn.mjs';
import { extractExecutableScriptTags } from '../../packages/opengame-sdk/src/bridges/common.ts';
import {
  OPENPAAS_ADS_CONFIG_FILE,
  OPENPAAS_BRIDGE_SCRIPT_FILE,
  type OpenPaaSAdsConfigFile,
  type OpenPaaSExportUnits,
} from './openpaas-bridge.ts';

export const OPENPAAS_PORT_PREFIX_RE = /^openpaas-minigame\/(.+)$/;
export const OPENPAAS_IGNORED_ENTRY_RE = /^port-report\.json$|^index\.html?$|(?:^|\/)(?:mock-[^/]*\.js|node_modules(?:\/|$)|\.[^/]+$)/i;
const OPENPAAS_BRIDGE_SPECIFIERS = new Set(['./openpaas-ads-bridge.js', './openpaas-ads-bridge']);
const OPENPAAS_SAFE_NAMESPACE_HOSTS = new Set(['www.w3.org', 'ns.adobe.com']);

export interface OpenPaaSMainJsInspection {
  validSyntax: boolean;
  hasEsmSyntax: boolean;
  loadsBridge: boolean;
  usesSudApi: boolean;
  syntaxError?: string;
}

export type OpenPaaSRuntime3Status =
  | 'ready-port'
  | 'ready-root'
  | 'missing-entry'
  | 'syntax-error'
  | 'esm-syntax'
  | 'missing-bridge-require'
  | 'missing-sud-api'
  | 'smoke-unverified';

type AstNode = Node & Record<string, unknown>;

function unwrapAst(node: Node | null | undefined): AstNode | null {
  let cur = node as AstNode | null | undefined;
  while (cur && (cur.type === 'ParenthesizedExpression' || cur.type === 'ChainExpression')) {
    cur = cur.expression as AstNode | undefined;
  }
  return cur ?? null;
}

function memberPropertyName(member: AstNode): string | undefined {
  const prop = member.property as AstNode | undefined;
  if (!prop) return undefined;
  if (member.computed) {
    return prop.type === 'Literal' && typeof (prop as unknown as Literal).value === 'string'
      ? String((prop as unknown as Literal).value)
      : undefined;
  }
  return prop.type === 'Identifier' && typeof prop.name === 'string' ? prop.name : undefined;
}

function isGlobalRootIdentifier(node: AstNode | null): boolean {
  return Boolean(
    node
    && node.type === 'Identifier'
    && (node.name === 'globalThis' || node.name === 'GameGlobal' || node.name === 'window' || node.name === 'self'),
  );
}

function isSudReference(node: AstNode | null): boolean {
  if (!node) return false;
  if (node.type === 'Identifier' && node.name === 'sud') return true;
  if (node.type === 'MemberExpression') {
    const obj = unwrapAst(node.object as Node | undefined);
    return isGlobalRootIdentifier(obj) && memberPropertyName(node) === 'sud';
  }
  return false;
}

function isSudMember(node: AstNode): boolean {
  if (node.type !== 'MemberExpression') return false;
  const obj = unwrapAst(node.object as Node | undefined);
  if (!obj) return false;
  if (obj.type === 'Identifier' && obj.name === 'sud') return true;
  return isGlobalRootIdentifier(obj) && memberPropertyName(node) === 'sud';
}

function isCreateCanvasCall(call: AstNode): boolean {
  const callee = unwrapAst(call.callee as Node | undefined);
  if (!callee || callee.type !== 'MemberExpression') return false;
  if (memberPropertyName(callee) !== 'createCanvas') return false;
  const obj = unwrapAst(callee.object as Node | undefined);
  if (isSudReference(obj)) return true;
  if (obj?.type === 'Identifier' && obj.name === '__OM_OPENPAAS_PRESENTER__') return true;
  if (obj?.type === 'MemberExpression') {
    return isGlobalRootIdentifier(unwrapAst(obj.object as Node | undefined))
      && memberPropertyName(obj) === '__OM_OPENPAAS_PRESENTER__';
  }
  return false;
}

function staticRequireSpecifier(call: AstNode): string | null {
  const callee = unwrapAst(call.callee as Node | undefined);
  const args = call.arguments as AstNode[] | undefined;
  if (
    callee?.type === 'Identifier'
    && callee.name === 'require'
    && Array.isArray(args)
    && args.length >= 1
  ) {
    const first = unwrapAst(args[0]);
    if (first?.type === 'Literal' && typeof (first as unknown as Literal).value === 'string') {
      return String((first as unknown as Literal).value);
    }
  }
  return null;
}

function isIifeCallee(node: Node): AstNode | null {
  const unwrapped = unwrapAst(node);
  if (!unwrapped) return null;
  if (unwrapped.type === 'FunctionExpression' || unwrapped.type === 'ArrowFunctionExpression') return unwrapped;
  if (unwrapped.type === 'MemberExpression') {
    const propName = memberPropertyName(unwrapped);
    const obj = unwrapAst(unwrapped.object as Node | undefined);
    if ((propName === 'call' || propName === 'apply')
      && obj
      && (obj.type === 'FunctionExpression' || obj.type === 'ArrowFunctionExpression')) {
      return obj;
    }
  }
  return null;
}

interface ParsedOpenPaaSScript {
  inspection: OpenPaaSMainJsInspection;
  relativeRequires: string[];
  eagerRequiresBeforeBridge: string[];
  hasCreateCanvas: boolean;
  callsCreateCanvasEagerly: boolean;
  externalHosts: string[];
}

function collectHttpHostsFromText(text: string, out: Set<string>): void {
  for (const match of text.matchAll(/https?:\/\/[^\s"'`<>\\)\]]+/gi)) {
    try {
      const host = new URL(match[0]).host;
      if (host && !OPENPAAS_SAFE_NAMESPACE_HOSTS.has(host.toLowerCase())) out.add(host);
    } catch {
      // Ignore malformed URL-like template fragments.
    }
  }
}

function parseOpenPaaSScript(source: string): ParsedOpenPaaSScript {
  let program: Node;
  let isStaticEsm = false;
  try {
    program = parse(source, { ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });
  } catch (scriptError) {
    try {
      program = parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
      isStaticEsm = true;
    } catch {
      const syntaxError = scriptError instanceof Error ? scriptError.message : String(scriptError);
      return {
        inspection: { validSyntax: false, hasEsmSyntax: false, loadsBridge: false, usesSudApi: false, syntaxError },
        relativeRequires: [],
        eagerRequiresBeforeBridge: [],
        hasCreateCanvas: false,
        callsCreateCanvasEagerly: false,
        externalHosts: [],
      };
    }
  }

  let hasDynamicImport = false;
  let usesSudApi = false;
  let hasCreateCanvas = false;
  const relativeRequires = new Set<string>();
  const hosts = new Set<string>();

  // Full AST pass: detect dynamic `import()`, `sud.*` usage, `createCanvas()`, static relative `require()`,
  // and external URL literals without bailing early so external hosts are still reported on ESM files.
  const fullStack: AstNode[] = [program as AstNode];
  while (fullStack.length) {
    const node = fullStack.pop()!;
    if (node.type === 'ImportExpression') {
      hasDynamicImport = true;
    }
    if (!usesSudApi && isSudMember(node)) usesSudApi = true;
    if (node.type === 'CallExpression') {
      if (!hasCreateCanvas && isCreateCanvasCall(node)) hasCreateCanvas = true;
      const spec = staticRequireSpecifier(node);
      if (spec && (spec.startsWith('./') || spec.startsWith('../'))) {
        relativeRequires.add(spec);
      }
    } else if (node.type === 'Literal' && typeof (node as unknown as Literal).value === 'string') {
      const val = String((node as unknown as Literal).value);
      if (/https?:\/\//i.test(val)) collectHttpHostsFromText(val, hosts);
    } else if (node.type === 'TemplateElement') {
      const cooked = (node.value as { cooked?: string | null; raw?: string } | undefined)?.cooked ?? '';
      if (/https?:\/\//i.test(cooked)) collectHttpHostsFromText(cooked, hosts);
    }
    for (const value of Object.values(node)) {
      const children = Array.isArray(value) ? value : [value];
      for (const child of children) {
        if (child && typeof child === 'object' && typeof (child as Node).type === 'string') {
          fullStack.push(child as AstNode);
        }
      }
    }
  }

  if (isStaticEsm || hasDynamicImport) {
    return {
      inspection: { validSyntax: true, hasEsmSyntax: true, loadsBridge: false, usesSudApi: false },
      relativeRequires: [...relativeRequires],
      eagerRequiresBeforeBridge: [],
      hasCreateCanvas,
      callsCreateCanvasEagerly: false,
      externalHosts: [...hosts],
    };
  }

  // Forward-order unconditional execution pass: require('./openpaas-ads-bridge(.js)') must execute
  // unconditionally before any eager createCanvas() call (skips branches, optional-chain RHS,
  // loops, catch blocks, post-return dead code, and uncalled functions).
  let loadsBridge = false;
  let sawCanvasCreate = false;
  const eagerRequiresBeforeBridge: string[] = [];

  // Scans conditionally executed subtrees for possible pre-bridge `createCanvas()` calls or
  // relative `require()` calls without treating a conditional bridge require as guaranteed.
  // Skips uncalled function/class bodies while descending into IIFEs.
  const scanConditionalPreBridge = (root: unknown): boolean => {
    const stack: unknown[] = [root];
    while (stack.length) {
      const item = stack.pop();
      if (!item || typeof item !== 'object' || typeof (item as Node).type !== 'string') continue;
      const n = item as AstNode;
      if (n.type === 'CallExpression') {
        if (isCreateCanvasCall(n)) {
          sawCanvasCreate = true;
          return true;
        }
        const spec = staticRequireSpecifier(n);
        if (spec && !OPENPAAS_BRIDGE_SPECIFIERS.has(spec) && (spec.startsWith('./') || spec.startsWith('../'))) {
          eagerRequiresBeforeBridge.push(spec);
        }
        const iife = n.callee ? isIifeCallee(n.callee as Node) : null;
        if (iife) {
          stack.push(iife.body);
          const args = Array.isArray(n.arguments) ? n.arguments : [];
          for (let i = args.length - 1; i >= 0; i--) stack.push(args[i]);
          continue;
        }
      }
      if (
        n.type === 'FunctionDeclaration'
        || n.type === 'FunctionExpression'
        || n.type === 'ArrowFunctionExpression'
        || n.type === 'ClassDeclaration'
        || n.type === 'ClassExpression'
      ) {
        continue;
      }
      for (const value of Object.values(n)) {
        if (Array.isArray(value)) {
          for (let i = value.length - 1; i >= 0; i--) stack.push(value[i]);
        } else {
          stack.push(value);
        }
      }
    }
    return false;
  };

  const walkChainExpression = (exprRaw: unknown): 'continue' | 'halt' => {
    const steps: AstNode[] = [];
    let cur = exprRaw as AstNode | null | undefined;
    while (cur && typeof cur === 'object') {
      if (cur.type === 'ParenthesizedExpression') {
        cur = cur.expression as AstNode | undefined;
        continue;
      }
      if (cur.type === 'MemberExpression') {
        steps.push(cur);
        cur = cur.object as AstNode | undefined;
        continue;
      }
      if (cur.type === 'CallExpression') {
        steps.push(cur);
        cur = cur.callee as AstNode | undefined;
        continue;
      }
      break;
    }
    steps.reverse();
    const firstOptional = steps.findIndex(step => step.optional === true);
    if (firstOptional === -1) return walkUnconditional(exprRaw);
    if (walkUnconditional(cur) === 'halt') return 'halt';
    for (let i = 0; i < firstOptional; i++) {
      const step = steps[i]!;
      if (step.type === 'MemberExpression') {
        if (step.computed && walkUnconditional(step.property) === 'halt') return 'halt';
      } else if (step.type === 'CallExpression') {
        const spec = staticRequireSpecifier(step);
        if (spec && OPENPAAS_BRIDGE_SPECIFIERS.has(spec)) {
          loadsBridge = true;
          return 'halt';
        }
        if (isCreateCanvasCall(step)) {
          sawCanvasCreate = true;
          return 'halt';
        }
        if (spec && (spec.startsWith('./') || spec.startsWith('../'))) {
          eagerRequiresBeforeBridge.push(spec);
        }
        const args = Array.isArray(step.arguments) ? step.arguments : [];
        for (const arg of args) {
          if (walkUnconditional(arg) === 'halt') return 'halt';
        }
      }
    }
    // Optional steps do not execute unconditionally, so never treat a require() inside them
    // as guaranteed; conservatively halt if an optional step or its arguments can invoke createCanvas().
    for (let i = firstOptional; i < steps.length; i++) {
      const step = steps[i]!;
      if (step.type === 'CallExpression') {
        if (isCreateCanvasCall(step)) {
          sawCanvasCreate = true;
          return 'halt';
        }
        const spec = staticRequireSpecifier(step);
        if (spec && !OPENPAAS_BRIDGE_SPECIFIERS.has(spec) && (spec.startsWith('./') || spec.startsWith('../'))) {
          eagerRequiresBeforeBridge.push(spec);
        }
        const args = Array.isArray(step.arguments) ? step.arguments : [];
        for (const arg of args) {
          if (scanConditionalPreBridge(arg)) return 'halt';
        }
      } else if (step.type === 'MemberExpression' && step.computed) {
        if (scanConditionalPreBridge(step.property)) return 'halt';
      }
    }
    return 'continue';
  };

  const walkUnconditional = (raw: unknown): 'continue' | 'halt' => {
    if (loadsBridge || sawCanvasCreate) return 'halt';
    if (!raw || typeof raw !== 'object' || typeof (raw as Node).type !== 'string') return 'continue';
    const node = raw as AstNode;
    switch (node.type) {
      case 'Program':
      case 'BlockStatement':
      case 'StaticBlock': {
        const list = Array.isArray(node.body) ? node.body : [];
        for (const stmt of list) {
          if (walkUnconditional(stmt) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'ExpressionStatement':
      case 'ParenthesizedExpression':
        return walkUnconditional(node.expression);
      case 'ChainExpression':
        return walkChainExpression(node.expression);
      case 'VariableDeclaration': {
        const decls = Array.isArray(node.declarations) ? node.declarations : [];
        for (const decl of decls) {
          if (walkUnconditional((decl as AstNode).init) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'SequenceExpression': {
        const exprs = Array.isArray(node.expressions) ? node.expressions : [];
        for (const expr of exprs) {
          if (walkUnconditional(expr) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'CallExpression': {
        if (node.optional === true) {
          if (walkUnconditional(node.callee) === 'halt') return 'halt';
          if (isCreateCanvasCall(node)) {
            sawCanvasCreate = true;
            return 'halt';
          }
          return 'continue';
        }
        const spec = staticRequireSpecifier(node);
        if (spec && OPENPAAS_BRIDGE_SPECIFIERS.has(spec)) {
          loadsBridge = true;
          return 'halt';
        }
        if (isCreateCanvasCall(node)) {
          sawCanvasCreate = true;
          return 'halt';
        }
        if (spec && (spec.startsWith('./') || spec.startsWith('../'))) {
          eagerRequiresBeforeBridge.push(spec);
        }
        const iife = node.callee ? isIifeCallee(node.callee as Node) : null;
        if (iife) {
          const args = Array.isArray(node.arguments) ? node.arguments : [];
          for (const arg of args) {
            if (walkUnconditional(arg) === 'halt') return 'halt';
          }
          // Returning inside an IIFE exits only the IIFE, unless bridge or createCanvas already settled.
          walkUnconditional(iife.body);
          return loadsBridge || sawCanvasCreate ? 'halt' : 'continue';
        }
        if (walkUnconditional(node.callee) === 'halt') return 'halt';
        const args = Array.isArray(node.arguments) ? node.arguments : [];
        for (const arg of args) {
          if (walkUnconditional(arg) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'NewExpression': {
        if (walkUnconditional(node.callee) === 'halt') return 'halt';
        const args = Array.isArray(node.arguments) ? node.arguments : [];
        for (const arg of args) {
          if (walkUnconditional(arg) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'AssignmentExpression':
      case 'BinaryExpression':
        return walkUnconditional(node.left) === 'halt' ? 'halt' : walkUnconditional(node.right);
      case 'LogicalExpression':
        // Right side is conditionally short-circuited: only left can guarantee bridge loading,
        // while a conditional createCanvas() on the right can still run before the bridge.
        if (walkUnconditional(node.left) === 'halt') return 'halt';
        return scanConditionalPreBridge(node.right) ? 'halt' : 'continue';
      case 'ConditionalExpression':
      case 'IfStatement':
        if (walkUnconditional(node.test) === 'halt') return 'halt';
        if (scanConditionalPreBridge(node.consequent)) return 'halt';
        return scanConditionalPreBridge(node.alternate) ? 'halt' : 'continue';
      case 'SwitchStatement': {
        if (walkUnconditional(node.discriminant) === 'halt') return 'halt';
        const cases = Array.isArray(node.cases) ? node.cases : [];
        for (const switchCase of cases) {
          if (scanConditionalPreBridge(switchCase)) return 'halt';
        }
        return 'continue';
      }
      case 'WhileStatement':
        if (walkUnconditional(node.test) === 'halt') return 'halt';
        return scanConditionalPreBridge(node.body) ? 'halt' : 'continue';
      case 'DoWhileStatement':
        if (scanConditionalPreBridge(node.body)) return 'halt';
        return scanConditionalPreBridge(node.test) ? 'halt' : 'continue';
      case 'ForStatement':
        if (walkUnconditional(node.init) === 'halt') return 'halt';
        if (walkUnconditional(node.test) === 'halt') return 'halt';
        if (scanConditionalPreBridge(node.body)) return 'halt';
        return scanConditionalPreBridge(node.update) ? 'halt' : 'continue';
      case 'ForInStatement':
      case 'ForOfStatement':
        if (walkUnconditional(node.right) === 'halt') return 'halt';
        return scanConditionalPreBridge(node.body) ? 'halt' : 'continue';
      case 'TryStatement': {
        const blockResult = walkUnconditional(node.block);
        if (loadsBridge || sawCanvasCreate) return 'halt';
        const handler = node.handler as AstNode | null | undefined;
        if (handler && scanConditionalPreBridge(handler.body)) return 'halt';
        const finalResult = walkUnconditional(node.finalizer);
        return blockResult === 'halt' || finalResult === 'halt' ? 'halt' : 'continue';
      }
      case 'ReturnStatement':
      case 'ThrowStatement':
        walkUnconditional(node.argument);
        return 'halt';
      case 'UnaryExpression':
      case 'AwaitExpression':
      case 'SpreadElement':
        return walkUnconditional(node.argument);
      case 'MemberExpression':
        if (walkUnconditional(node.object) === 'halt') return 'halt';
        return node.computed ? walkUnconditional(node.property) : 'continue';
      case 'ArrayExpression': {
        const els = Array.isArray(node.elements) ? node.elements : [];
        for (const el of els) {
          if (walkUnconditional(el) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'ObjectExpression': {
        const props = Array.isArray(node.properties) ? node.properties : [];
        for (const prop of props) {
          const p = prop as AstNode;
          if (p.type === 'SpreadElement') {
            if (walkUnconditional(p.argument) === 'halt') return 'halt';
          } else {
            if (p.computed && walkUnconditional(p.key) === 'halt') return 'halt';
            if (walkUnconditional(p.value) === 'halt') return 'halt';
          }
        }
        return 'continue';
      }
      case 'TemplateLiteral': {
        const exprs = Array.isArray(node.expressions) ? node.expressions : [];
        for (const expr of exprs) {
          if (walkUnconditional(expr) === 'halt') return 'halt';
        }
        return 'continue';
      }
      case 'TaggedTemplateExpression':
        return walkUnconditional(node.tag) === 'halt' ? 'halt' : walkUnconditional(node.quasi);
      case 'LabeledStatement':
        return walkUnconditional(node.body);
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
      case 'ClassDeclaration':
      case 'ClassExpression':
      default:
        return 'continue';
    }
  };

  walkUnconditional(program);

  return {
    inspection: { validSyntax: true, hasEsmSyntax: false, loadsBridge, usesSudApi },
    relativeRequires: [...relativeRequires],
    eagerRequiresBeforeBridge,
    hasCreateCanvas,
    callsCreateCanvasEagerly: sawCanvasCreate,
    externalHosts: [...hosts],
  };
}

/**
 * Inspects a candidate SUD OpenPaaS Runtime 3 entry script with Acorn AST parsing:
 * validates CommonJS syntax, rejects ES module `import`/`export` and dynamic `import()`,
 * requires an unconditional eager `require('./openpaas-ads-bridge.js')` before any eager
 * `createCanvas()` call, and checks for `sud.*` API bindings.
 */
export function inspectOpenPaaSMainJs(source: string): OpenPaaSMainJsInspection {
  return parseOpenPaaSScript(source).inspection;
}

function decodeHtmlAttrEntities(raw: string): string {
  return raw.replace(/&(?:#(\d+)|#x([0-9a-f]+)|amp|quot|apos|lt|gt);?/gi, (match, dec, hex) => {
    if (dec) {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (hex) {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    switch (match.toLowerCase().replace(/;$/, '')) {
      case '&amp': return '&';
      case '&quot': return '"';
      case '&apos': return "'";
      case '&lt': return '<';
      case '&gt': return '>';
      default: return match;
    }
  });
}

export function isModuleScriptForPath(html: string, scriptPath: string): boolean {
  const base = 'https://game.local/';
  let targetPathname: string;
  try {
    targetPathname = decodeURIComponent(new URL(scriptPath, base).pathname);
  } catch {
    targetPathname = `/${scriptPath.replace(/^\/+|^\.\//, '')}`;
  }
  for (const tag of extractExecutableScriptTags(html)) {
    const attrs = tag.attrs;
    if (!/(?:^|[\s/])type\s*=\s*(?:"module"|'module'|module(?=[\s/>]|$))/i.test(attrs)) continue;
    const srcMatch = /(?:^|[\s/])src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i.exec(attrs);
    const rawSrc = decodeHtmlAttrEntities((srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim());
    if (!rawSrc) continue;
    try {
      const resolved = new URL(rawSrc, base);
      if (resolved.origin !== 'https://game.local') continue;
      let decodedPathname = resolved.pathname;
      try { decodedPathname = decodeURIComponent(resolved.pathname); } catch { /* keep raw */ }
      if (decodedPathname === targetPathname) return true;
    } catch {
      // Ignore malformed script src attributes.
    }
  }
  return false;
}

export function resolvePortRequire(fromRel: string, specifier: string, files: ReadonlyMap<string, Uint8Array>): string | null {
  const baseParts = fromRel.split('/');
  baseParts.pop();
  for (const seg of specifier.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (baseParts.length === 0) return null;
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  const normalized = baseParts.join('/');
  if (!normalized) return null;
  if (normalized === OPENPAAS_BRIDGE_SCRIPT_FILE || normalized === 'openpaas-ads-bridge') {
    return OPENPAAS_BRIDGE_SCRIPT_FILE;
  }
  const candidates = [
    normalized,
    `${normalized}.js`,
    `${normalized}.cjs`,
    `${normalized}.json`,
    `${normalized}/index.js`,
    `${normalized}/index.cjs`,
    `${normalized}/index.json`,
  ];
  for (const candidate of candidates) {
    if (files.has(candidate)) return candidate;
  }
  return null;
}

export interface OpenPaaSPortGraphResult {
  mainCheck: OpenPaaSMainJsInspection;
  loadsBridgeBeforeCanvas: boolean;
  hasModuleSyntaxError: boolean;
  hasModuleEsmSyntax: boolean;
  usesSudApi: boolean;
  missingRequires: string[];
  missingRequirePairs: Array<{ fromRel: string; specifier: string }>;
  externalHosts: string[];
}

export function inspectOpenPaaSPortGraph(files: Map<string, Uint8Array>): OpenPaaSPortGraphResult | null {
  const mainBytes = files.get('main.js');
  if (!mainBytes) return null;
  const decoder = new TextDecoder('utf-8');
  const mainParsed = parseOpenPaaSScript(decoder.decode(mainBytes));
  const parsedByRel = new Map<string, ParsedOpenPaaSScript>([['main.js', mainParsed]]);
  let hasModuleSyntaxError = false;
  let hasModuleEsmSyntax = false;
  let usesSudApi = mainParsed.inspection.usesSudApi;
  const missingRequires = new Set<string>();
  const missingRequirePairs: Array<{ fromRel: string; specifier: string }> = [];
  const externalHostsSet = new Set<string>(mainParsed.externalHosts);

  const visited = new Set<string>(['main.js']);
  const queue: Array<{ rel: string; reqs: string[] }> = [{ rel: 'main.js', reqs: mainParsed.relativeRequires }];
  while (queue.length) {
    const current = queue.shift()!;
    for (const spec of current.reqs) {
      const resolved = resolvePortRequire(current.rel, spec, files);
      if (!resolved) {
        const label = `${current.rel} -> ${spec}`;
        if (!missingRequires.has(label)) {
          missingRequires.add(label);
          missingRequirePairs.push({ fromRel: current.rel, specifier: spec });
        }
        continue;
      }
      if (resolved === OPENPAAS_BRIDGE_SCRIPT_FILE || visited.has(resolved)) continue;
      visited.add(resolved);
      // In CommonJS, only `.json` is data-parsed; `.js`, `.cjs`, `.mjs`, and extensionless module files execute as JS.
      if (/\.json$/i.test(resolved)) continue;
      const bytes = files.get(resolved);
      if (!bytes) continue;
      const parsed = parseOpenPaaSScript(decoder.decode(bytes));
      parsedByRel.set(resolved, parsed);
      if (!parsed.inspection.validSyntax) hasModuleSyntaxError = true;
      else if (parsed.inspection.hasEsmSyntax) hasModuleEsmSyntax = true;
      if (parsed.inspection.usesSudApi) usesSudApi = true;
      for (const host of parsed.externalHosts) externalHostsSet.add(host);
      queue.push({ rel: resolved, reqs: parsed.relativeRequires });
    }
  }

  for (const [rel, bytes] of files) {
    if (visited.has(rel) || !/\.[cm]?js$/i.test(rel)) continue;
    if (rel.toLowerCase() === OPENPAAS_BRIDGE_SCRIPT_FILE) continue;
    const parsed = parseOpenPaaSScript(decoder.decode(bytes));
    if (!usesSudApi && parsed.inspection.usesSudApi) usesSudApi = true;
    for (const host of parsed.externalHosts) externalHostsSet.add(host);
  }

  // Verify no module eagerly required before `openpaas-ads-bridge.js` creates a canvas first.
  let loadsBridgeBeforeCanvas = mainParsed.inspection.loadsBridge;
  if (loadsBridgeBeforeCanvas && mainParsed.eagerRequiresBeforeBridge.length > 0) {
    const checked = new Set<string>(['main.js']);
    const checkPreBridge = (fromRel: string, specs: readonly string[]): 'safe' | 'bridge-loaded' | 'canvas-first' => {
      for (const spec of specs) {
        const resolved = resolvePortRequire(fromRel, spec, files);
        if (!resolved || resolved === OPENPAAS_BRIDGE_SCRIPT_FILE) {
          if (resolved === OPENPAAS_BRIDGE_SCRIPT_FILE) return 'bridge-loaded';
          continue;
        }
        if (/\.json$/i.test(resolved) || checked.has(resolved)) continue;
        checked.add(resolved);
        const mod = parsedByRel.get(resolved);
        if (!mod || !mod.inspection.validSyntax || mod.inspection.hasEsmSyntax) return 'canvas-first';
        const nested = checkPreBridge(resolved, mod.eagerRequiresBeforeBridge);
        if (nested !== 'safe') return nested;
        if (mod.inspection.loadsBridge) return 'bridge-loaded';
        if (mod.callsCreateCanvasEagerly) return 'canvas-first';
      }
      return 'safe';
    };
    if (checkPreBridge('main.js', mainParsed.eagerRequiresBeforeBridge) === 'canvas-first') {
      loadsBridgeBeforeCanvas = false;
    }
  }

  return {
    mainCheck: mainParsed.inspection,
    loadsBridgeBeforeCanvas,
    hasModuleSyntaxError,
    hasModuleEsmSyntax,
    usesSudApi,
    missingRequires: [...missingRequires],
    missingRequirePairs,
    externalHosts: [...externalHostsSet],
  };
}

export function parseOpenPaaSSmokePassed(raw: Uint8Array | undefined, files: Map<string, Uint8Array>, decoder: TextDecoder): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(decoder.decode(raw)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const report = parsed as { smokeTest?: unknown; files?: unknown };
    if (report.smokeTest !== 'passed') return false;
    if (report.files !== undefined) {
      if (!Array.isArray(report.files)) return false;
      for (const item of report.files) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
        const entry = item as { path?: unknown; bytes?: unknown };
        if (typeof entry.path !== 'string' || !entry.path.trim()) return false;
        const norm = entry.path.trim().replace(/^openpaas-minigame\//, '').replace(/^\.\//, '').replace(/^\/+/, '');
        const lower = norm.toLowerCase();
        if (OPENPAAS_IGNORED_ENTRY_RE.test(norm) || lower === OPENPAAS_BRIDGE_SCRIPT_FILE || lower === OPENPAAS_ADS_CONFIG_FILE) {
          continue;
        }
        const actual = files.get(norm);
        if (!actual) return false;
        if (typeof entry.bytes !== 'number' || !Number.isFinite(entry.bytes) || actual.byteLength !== entry.bytes) {
          return false;
        }
      }
    }
    return true;
  } catch {
    return false;
  }
}

/** Classifies a flattened `openpaas-minigame/` file map for SUD OpenPaaS Runtime 3 readiness. */
export function classifyOpenPaaSRuntime3Port(
  files: Map<string, Uint8Array>,
  smokePassed: boolean,
): { status: OpenPaaSRuntime3Status; loadsBridge: boolean; missingRequires: string[]; externalHosts: string[] } {
  const graph = inspectOpenPaaSPortGraph(files);
  if (!graph) return { status: 'missing-entry', loadsBridge: false, missingRequires: [], externalHosts: [] };
  if (!graph.mainCheck.validSyntax || graph.hasModuleSyntaxError) {
    return { status: 'syntax-error', loadsBridge: false, missingRequires: graph.missingRequires, externalHosts: graph.externalHosts };
  }
  if (graph.mainCheck.hasEsmSyntax || graph.hasModuleEsmSyntax) {
    return { status: 'esm-syntax', loadsBridge: false, missingRequires: graph.missingRequires, externalHosts: graph.externalHosts };
  }
  if (!graph.loadsBridgeBeforeCanvas) {
    return { status: 'missing-bridge-require', loadsBridge: false, missingRequires: graph.missingRequires, externalHosts: graph.externalHosts };
  }
  if (!graph.usesSudApi) {
    return { status: 'missing-sud-api', loadsBridge: true, missingRequires: graph.missingRequires, externalHosts: graph.externalHosts };
  }
  if (!smokePassed || graph.missingRequires.length > 0) {
    return { status: 'smoke-unverified', loadsBridge: true, missingRequires: graph.missingRequires, externalHosts: graph.externalHosts };
  }
  return { status: 'ready-port', loadsBridge: true, missingRequires: [], externalHosts: graph.externalHosts };
}

export interface OpenPaaSRuntime3CheckDescriptor {
  label: string;
  value: string;
  fix?: string;
  tone: 'ok' | 'warn' | 'fail';
  notice?: boolean;
}

export function openPaaSRuntime3Check(status: OpenPaaSRuntime3Status): OpenPaaSRuntime3CheckDescriptor {
  switch (status) {
    case 'ready-port':
      return {
        label: 'Runtime 3 entry',
        value: 'Verified openpaas-minigame/main.js passed smoke test (ready for PinK import)',
        tone: 'ok',
        notice: true,
      };
    case 'ready-root':
      return {
        label: 'Runtime 3 entry',
        value: 'Dual-runtime main.js detected at zip root (ready for PinK import)',
        tone: 'ok',
        notice: true,
      };
    case 'syntax-error':
      return {
        label: 'Runtime 3 entry',
        value: 'openpaas-minigame/main.js has a JavaScript syntax error',
        fix: 'Fix the syntax error in openpaas-minigame/main.js, re-run node openpaas-minigame/mock-sud-test.js, and update openpaas-minigame/port-report.json.',
        tone: 'fail',
      };
    case 'esm-syntax':
      return {
        label: 'Runtime 3 entry',
        value: 'openpaas-minigame/main.js uses ES module import/export syntax unsupported by Runtime 3',
        fix: 'Convert openpaas-minigame/main.js to CommonJS require() syntax, re-run node openpaas-minigame/mock-sud-test.js, and update openpaas-minigame/port-report.json.',
        tone: 'fail',
      };
    case 'missing-bridge-require':
      return {
        label: 'Runtime 3 entry',
        value: 'openpaas-minigame/main.js does not require openpaas-ads-bridge.js',
        fix: 'Call require("./openpaas-ads-bridge.js") as the first statement of openpaas-minigame/main.js, then re-run node openpaas-minigame/mock-sud-test.js.',
        tone: 'fail',
      };
    case 'missing-sud-api':
      return {
        label: 'Runtime 3 entry',
        value: 'openpaas-minigame/ does not bind SUD Runtime 3 APIs (sud.*)',
        fix: 'Render with sud.createCanvas() and handle input via sud.onTouchStart() inside openpaas-minigame/ without browser DOM APIs, then re-run mock-sud-test.js.',
        tone: 'fail',
      };
    case 'smoke-unverified':
      return {
        label: 'Runtime 3 entry',
        value: 'Runtime 3 smoke test has not passed yet',
        fix: 'Run node openpaas-minigame/mock-sud-test.js until it exits 0, then write openpaas-minigame/port-report.json with {"smokeTest":"passed"}.',
        tone: 'fail',
      };
    case 'missing-entry':
    default:
      return {
        label: 'Runtime 3 entry',
        value: 'Missing openpaas-minigame/main.js (Runtime 3 entry)',
        fix: 'Port the web game into openpaas-minigame/main.js using sud.createCanvas() and require("./openpaas-ads-bridge.js"), pass mock-sud-test.js, and write port-report.json.',
        tone: 'fail',
      };
  }
}
/** Counts unique non-empty adUnitIds bound across placement overrides and kind defaults. */
export function countConfiguredOpenPaaSUnits(config: OpenPaaSAdsConfigFile): number {
  const unique = new Set<string>(Object.values(config.units));
  if (config.defaultRewardedUnitId) unique.add(config.defaultRewardedUnitId);
  if (config.defaultInterstitialUnitId) unique.add(config.defaultInterstitialUnitId);
  if (config.defaultBannerUnitId) unique.add(config.defaultBannerUnitId);
  return unique.size;
}

/** Validates optional OpenPaaS adUnitIds (blank allowed; non-empty values cannot contain spaces). */
export function openPaaSAdUnitsValidationError(units?: OpenPaaSExportUnits): string | undefined {
  if (!units) return undefined;
  for (const raw of [units.defaultRewardedUnitId, units.defaultInterstitialUnitId, units.defaultBannerUnitId]) {
    const value = typeof raw === 'string' ? raw.trim() : '';
    if (value && /\s/.test(value)) return 'Ad unit IDs cannot contain spaces.';
  }
  return undefined;
}

/**
 * Iteratively restores loose CommonJS dependencies that the browser VFS pack optimizer moved
 * into `_om_packs/` so a dual-runtime root `main.js` can `require()` them on Runtime 3.
 */
export function restoreOpenPaaSVfsRequires<T extends Uint8Array>(
  stagedFiles: Map<string, T>,
  rawFiles: ReadonlyMap<string, T>,
  initialGraph?: OpenPaaSPortGraphResult | null,
): void {
  let currentGraph: OpenPaaSPortGraphResult | null = initialGraph ?? inspectOpenPaaSPortGraph(stagedFiles);
  for (let pass = 0; pass <= rawFiles.size && currentGraph && currentGraph.missingRequirePairs.length > 0; pass++) {
    let restored = false;
    for (const pair of currentGraph.missingRequirePairs) {
      const candidate = resolvePortRequire(pair.fromRel, pair.specifier, rawFiles);
      if (candidate && candidate !== OPENPAAS_BRIDGE_SCRIPT_FILE && !stagedFiles.has(candidate)) {
        const rawBytes = rawFiles.get(candidate);
        if (rawBytes) {
          stagedFiles.set(candidate, rawBytes);
          restored = true;
        }
      }
    }
    if (!restored) break;
    currentGraph = inspectOpenPaaSPortGraph(stagedFiles);
  }
}
