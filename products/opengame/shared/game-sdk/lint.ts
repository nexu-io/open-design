/**
 * Deterministic AST static guardrails (`AD001-AD004`, `SDK001-SDK002`) for OpenGame SDK & Ads
 * (`globalThis.OpenDesignGameSDK`). Uses vendored Acorn (`../vendor/acorn.mjs`) so packaged builds
 * without `node_modules` can audit game code and emit structured `fix` instructions for Agent self-healing.
 */
import type { AdKind, GameAdsManifest } from '../../packages/opengame-sdk/src/modules/ads/types.ts';
import { extractExecutableScriptTags } from '../../packages/opengame-sdk/src/bridges/common.ts';
import { parse as parseJs } from '../vendor/acorn.mjs';
import { GAME_SDK_ALL_GLOBAL_NAMES, GAME_SDK_CONFIG } from './config.ts';
import { validateGameAdsManifest } from './schema.ts';

export type GameAdsLintCode = 'AD001' | 'AD002' | 'AD003' | 'AD004' | 'SDK001' | 'SDK002';
export type GameAdsLintSeverity = 'error' | 'warning';

export interface GameAdsLintDiagnostic {
  code: GameAdsLintCode;
  severity: GameAdsLintSeverity;
  path: string;
  line: number;
  message: string;
  fix: string;
}

export interface GameAdsLintStats {
  rewardedCalls: number;
  interstitialCalls: number;
  bannerCalls: number;
  hasReady: boolean;
  hasGameplayStart: boolean;
  hasGameplayStop: boolean;
}

export interface GameAdsLintResult {
  passed: boolean;
  diagnostics: GameAdsLintDiagnostic[];
  stats: GameAdsLintStats;
}

export interface GameAdsLintInput {
  /** Map of relative JS file paths (e.g. `client.js`) to UTF-8 source text. */
  moduleSources: ReadonlyMap<string, string>;
  /** Raw `index.html` content (used for external ad `<script src>` checks and inline script extraction). */
  indexHtml?: string;
  /** Pre-extracted inline JS snippets from `index.html`; extracted from `indexHtml` when omitted. */
  inlineScripts?: readonly string[];
  /** Game metadata (`game.json` object or direct `GameAdsManifest`). */
  manifest?: GameAdsManifest | Record<string, unknown> | null;
  /** Target validation strictness: `'portal'` upgrades `AD004` to `'error'`. Defaults to `'default'`. */
  target?: 'default' | 'portal';
}

interface AstNode {
  type: string;
  start?: number;
  end?: number;
  loc?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

const SDK_GLOBAL_NAME = GAME_SDK_CONFIG.globalName;
const SDK_GLOBAL_NAMES = new Set<string>(GAME_SDK_ALL_GLOBAL_NAMES);

const FORBIDDEN_AD_SCRIPT_DOMAINS: readonly string[] = [
  'bridge.playgama.com',
  'adsgram.ai',
  'libtl.com',
  'poki.com',
  'crazygames.com',
  'googlesyndication.com',
  'applixir.com',
  'gamemonetize.com',
  'gamedistribution.com',
  'games.s3.yandex.net',
  'yandex.ru',
];

function isForbiddenAdScriptHost(host: string): boolean {
  return FORBIDDEN_AD_SCRIPT_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

const TRACKED_ALIAS_ROOTS = new Set<string>([
  ...GAME_SDK_ALL_GLOBAL_NAMES,
  'bridge',
  'playgamaBridge',
  'wx',
  'tt',
  'sud',
  'my',
  'qq',
  'ks',
  'bl',
  'xhs',
  'swan',
  'qg',
  'hbs',
  'Adsgram',
  'PokiSDK',
  'CrazyGames',
  'YaGames',
  'ysdk',
  'ytgame',
  'adBreak',
  'invokeApplixirVideoUnit',
  'localStorage',
]);

const LOCAL_STORAGE_METHODS = new Set<string>(['getItem', 'setItem', 'removeItem', 'clear']);

const DIRECT_PLATFORM_CALLS: ReadonlyArray<{ chain: readonly string[]; label: string }> = [
  { chain: ['bridge', 'advertisement', 'showRewarded'], label: 'bridge.advertisement.showRewarded' },
  { chain: ['bridge', 'advertisement', 'showInterstitial'], label: 'bridge.advertisement.showInterstitial' },
  { chain: ['bridge', 'advertisement', 'showBanner'], label: 'bridge.advertisement.showBanner' },
  { chain: ['playgamaBridge', 'advertisement', 'showRewarded'], label: 'playgamaBridge.advertisement.showRewarded' },
  { chain: ['playgamaBridge', 'advertisement', 'showInterstitial'], label: 'playgamaBridge.advertisement.showInterstitial' },
  { chain: ['playgamaBridge', 'advertisement', 'showBanner'], label: 'playgamaBridge.advertisement.showBanner' },
  { chain: ['wx', 'createRewardedVideoAd'], label: 'wx.createRewardedVideoAd' },
  { chain: ['wx', 'createInterstitialAd'], label: 'wx.createInterstitialAd' },
  { chain: ['wx', 'createBannerAd'], label: 'wx.createBannerAd' },
  { chain: ['tt', 'createRewardedVideoAd'], label: 'tt.createRewardedVideoAd' },
  { chain: ['tt', 'createInterstitialAd'], label: 'tt.createInterstitialAd' },
  { chain: ['tt', 'createBannerAd'], label: 'tt.createBannerAd' },
  { chain: ['sud', 'createRewardedVideoAd'], label: 'sud.createRewardedVideoAd' },
  { chain: ['sud', 'createInterstitialAd'], label: 'sud.createInterstitialAd' },
  { chain: ['sud', 'createBannerAd'], label: 'sud.createBannerAd' },
  { chain: ['my', 'createRewardedAd'], label: 'my.createRewardedAd' },
  { chain: ['qq', 'createRewardedVideoAd'], label: 'qq.createRewardedVideoAd' },
  { chain: ['ks', 'createRewardedVideoAd'], label: 'ks.createRewardedVideoAd' },
  { chain: ['bl', 'createRewardedVideoAd'], label: 'bl.createRewardedVideoAd' },
  { chain: ['xhs', 'createRewardedVideoAd'], label: 'xhs.createRewardedVideoAd' },
  { chain: ['swan', 'createRewardedVideoAd'], label: 'swan.createRewardedVideoAd' },
  { chain: ['qg', 'createRewardedVideoAd'], label: 'qg.createRewardedVideoAd' },
  { chain: ['hbs', 'createRewardedVideoAd'], label: 'hbs.createRewardedVideoAd' },
  { chain: ['Adsgram', 'init'], label: 'Adsgram.init' },
  { chain: ['PokiSDK', 'rewardedBreak'], label: 'PokiSDK.rewardedBreak' },
  { chain: ['PokiSDK', 'commercialBreak'], label: 'PokiSDK.commercialBreak' },
  { chain: ['CrazyGames', 'SDK', 'ad', 'requestAd'], label: 'CrazyGames.SDK.ad.requestAd' },
  { chain: ['YaGames', 'init'], label: 'YaGames.init' },
  { chain: ['ysdk', 'adv', 'showRewardedVideo'], label: 'ysdk.adv.showRewardedVideo' },
  { chain: ['ysdk', 'adv', 'showFullscreenAdv'], label: 'ysdk.adv.showFullscreenAdv' },
  { chain: ['ytgame', 'ads', 'requestRewardedAd'], label: 'ytgame.ads.requestRewardedAd' },
  { chain: ['ytgame', 'ads', 'requestInterstitialAd'], label: 'ytgame.ads.requestInterstitialAd' },
  { chain: ['adBreak'], label: 'adBreak' },
  { chain: ['invokeApplixirVideoUnit'], label: 'invokeApplixirVideoUnit' },
];

const MONETAG_ZONE_FN_RE = /^show_\d+$/;

const AD_METHOD_TO_KIND: Readonly<Record<string, AdKind>> = {
  showRewarded: 'rewarded',
  showInterstitial: 'interstitial',
  showBanner: 'banner',
};

function lineAtOffset(source: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < source.length; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function parseProgram(source: string): AstNode | null {
  try {
    return parseJs(source, { ecmaVersion: 'latest', sourceType: 'module', locations: true }) as unknown as AstNode;
  } catch {
    try {
      return parseJs(source, { ecmaVersion: 'latest', sourceType: 'script', locations: true }) as unknown as AstNode;
    } catch {
      return null;
    }
  }
}

function unwrapChain(node: AstNode | null | undefined): AstNode | null {
  if (!node) return null;
  return node.type === 'ChainExpression' ? (node.expression as AstNode) : node;
}

function readPropertyName(node: AstNode): string | null {
  if (node.type !== 'MemberExpression') return null;
  const prop = node.property as AstNode | undefined;
  if (!prop) return null;
  if (!node.computed && prop.type === 'Identifier' && typeof prop.name === 'string') {
    return prop.name;
  }
  if (node.computed && prop.type === 'Literal' && typeof prop.value === 'string') {
    return prop.value;
  }
  return null;
}

const SDK_PACKAGE_SPECIFIERS = ['@opendesignai/game-sdk', '@opengame/sdk'] as const;

const SDK_IMPORTED_FACTORY_NAMES = new Set<string>([
  'getOrCreateGameBridge',
  'findInstalledGameBridge',
  'installStandardGameBridge',
  'createStandardGameBridge',
  'installMiniGameBridge',
  'createGameBridge',
]);

const SDK_IMPORTED_SINGLETON_NAMES = new Set<string>(['sdk']);

function isSdkPackageSpecifier(specifier: string): boolean {
  return SDK_PACKAGE_SPECIFIERS.some((pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`));
}

function extractCalleeChain(
  rawCallee: AstNode | undefined,
  getters?: ReadonlyMap<string, readonly string[]>,
  factoryGetters?: ReadonlySet<string>,
): string[] | null {
  const callee = unwrapChain(rawCallee);
  if (!callee) return null;
  if (callee.type === 'Identifier' && typeof callee.name === 'string') {
    return [callee.name];
  }
  if (callee.type === 'CallExpression' && getters && getters.size > 0) {
    const args = callee.arguments as AstNode[] | undefined;
    const inner = unwrapChain(callee.callee as AstNode | undefined);
    if (inner?.type === 'Identifier' && typeof inner.name === 'string') {
      const target = getters.get(inner.name);
      if (target && ((!args || args.length === 0) || factoryGetters?.has(inner.name))) {
        return [...target];
      }
    }
  }
  if (callee.type === 'MemberExpression') {
    const prop = readPropertyName(callee);
    if (!prop) return null;
    const prefix = extractCalleeChain(callee.object as AstNode | undefined, getters, factoryGetters);
    if (!prefix) return null;
    return [...prefix, prop];
  }
  return null;
}

function stripGlobalPrefix(chain: readonly string[]): readonly string[] {
  if (
    chain.length > 1
    && (chain[0] === 'window' || chain[0] === 'globalThis' || chain[0] === 'self' || chain[0] === 'GameGlobal')
  ) {
    return chain.slice(1);
  }
  return chain;
}

function extractAliasSourceChain(
  rawNode: AstNode | undefined,
  getters?: ReadonlyMap<string, readonly string[]>,
  factoryGetters?: ReadonlySet<string>,
): readonly string[] | null {
  let node = unwrapChain(rawNode);
  while (node && node.type === 'LogicalExpression' && (node.operator === '??' || node.operator === '||')) {
    node = unwrapChain(node.left as AstNode | undefined);
  }
  if (!node) return null;
  const chain = extractCalleeChain(node, getters, factoryGetters);
  return chain ? stripGlobalPrefix(chain) : null;
}

function extractZeroArgSdkGetterChain(fnNode: AstNode | undefined): readonly string[] | null {
  if (!fnNode) return null;
  if (
    fnNode.type !== 'ArrowFunctionExpression'
    && fnNode.type !== 'FunctionExpression'
    && fnNode.type !== 'FunctionDeclaration'
  ) {
    return null;
  }
  const params = fnNode.params as AstNode[] | undefined;
  if (params && params.length > 0) return null;
  const body = fnNode.body as AstNode | undefined;
  if (!body) return null;
  let returned: AstNode | undefined;
  if (body.type === 'BlockStatement') {
    const stmts = (body.body as AstNode[] | undefined) ?? [];
    if (stmts.length === 1 && stmts[0]?.type === 'ReturnStatement') {
      returned = stmts[0].argument as AstNode | undefined;
    }
  } else {
    returned = body;
  }
  const chain = extractAliasSourceChain(returned);
  if (!chain || chain.length === 0 || !SDK_GLOBAL_NAMES.has(chain[0])) return null;
  return chain;
}

function collectSdkGetters(ast: AstNode): {
  getters: Map<string, readonly string[]>;
  factoryGetters: Set<string>;
} {
  const getters = new Map<string, readonly string[]>();
  const factoryGetters = new Set<string>();
  walkAst(ast, [], (node) => {
    if (node.type === 'ImportDeclaration') {
      const source = node.source as AstNode | undefined;
      if (source?.type === 'Literal' && typeof source.value === 'string' && isSdkPackageSpecifier(source.value)) {
        const specifiers = (node.specifiers as AstNode[] | undefined) ?? [];
        for (const spec of specifiers) {
          if (spec.type !== 'ImportSpecifier') continue;
          const imported = spec.imported as AstNode | undefined;
          const local = spec.local as AstNode | undefined;
          const importedName = imported?.type === 'Identifier' && typeof imported.name === 'string' ? imported.name : null;
          const localName = local?.type === 'Identifier' && typeof local.name === 'string' ? local.name : null;
          if (importedName && localName && SDK_IMPORTED_FACTORY_NAMES.has(importedName)) {
            getters.set(localName, [SDK_GLOBAL_NAME]);
            factoryGetters.add(localName);
          }
        }
      }
    } else if (node.type === 'FunctionDeclaration') {
      const id = node.id as AstNode | undefined;
      if (id?.type === 'Identifier' && typeof id.name === 'string') {
        const chain = extractZeroArgSdkGetterChain(node);
        if (chain) getters.set(id.name, chain);
      }
    } else if (node.type === 'VariableDeclarator') {
      const id = node.id as AstNode | undefined;
      if (id?.type === 'Identifier' && typeof id.name === 'string') {
        const chain = extractZeroArgSdkGetterChain(node.init as AstNode | undefined);
        if (chain) getters.set(id.name, chain);
      }
    }
  });
  return { getters, factoryGetters };
}

function resolveAliasedChain(
  rawChain: readonly string[],
  aliases: ReadonlyMap<string, readonly string[]>,
): readonly string[] {
  let chain = stripGlobalPrefix(rawChain);
  const seen = new Set<string>();
  for (let depth = 0; depth < 8 && chain.length > 0; depth += 1) {
    const head = chain[0];
    if (seen.has(head)) break;
    const replacement = aliases.get(head);
    if (!replacement) break;
    seen.add(head);
    chain = stripGlobalPrefix([...replacement, ...chain.slice(1)]);
  }
  return chain;
}

function isTrackedAliasRoot(chain: readonly string[]): boolean {
  if (chain.length === 0) return false;
  return TRACKED_ALIAS_ROOTS.has(chain[0]) || MONETAG_ZONE_FN_RE.test(chain[0]);
}

function bindPatternAliases(
  pattern: AstNode | undefined,
  sourceChain: readonly string[],
  rawAliases: Map<string, readonly string[]>,
): void {
  if (!pattern) return;
  if (pattern.type === 'Identifier' && typeof pattern.name === 'string') {
    rawAliases.set(pattern.name, sourceChain);
    return;
  }
  if (pattern.type === 'AssignmentPattern') {
    bindPatternAliases(pattern.left as AstNode | undefined, sourceChain, rawAliases);
    return;
  }
  if (pattern.type === 'ObjectPattern') {
    const props = (pattern.properties as AstNode[] | undefined) ?? [];
    for (const prop of props) {
      if (prop.type !== 'Property') continue;
      const key = prop.key as AstNode | undefined;
      const keyName = key?.type === 'Identifier' && typeof key.name === 'string'
        ? key.name
        : key?.type === 'Literal' && typeof key.value === 'string'
          ? key.value
          : null;
      if (!keyName) continue;
      bindPatternAliases(prop.value as AstNode | undefined, [...sourceChain, keyName], rawAliases);
    }
  }
}

function collectTrackedAliases(
  ast: AstNode,
  getters?: ReadonlyMap<string, readonly string[]>,
  factoryGetters?: ReadonlySet<string>,
): Map<string, readonly string[]> {
  const rawAliases = new Map<string, readonly string[]>();
  walkAst(ast, [], (node) => {
    if (node.type === 'ImportDeclaration') {
      const source = node.source as AstNode | undefined;
      if (source?.type === 'Literal' && typeof source.value === 'string' && isSdkPackageSpecifier(source.value)) {
        const specifiers = (node.specifiers as AstNode[] | undefined) ?? [];
        for (const spec of specifiers) {
          const local = spec.local as AstNode | undefined;
          const localName = local?.type === 'Identifier' && typeof local.name === 'string' ? local.name : null;
          if (!localName) continue;
          if (spec.type === 'ImportDefaultSpecifier') {
            rawAliases.set(localName, [SDK_GLOBAL_NAME]);
          } else if (spec.type === 'ImportSpecifier') {
            const imported = spec.imported as AstNode | undefined;
            const importedName = imported?.type === 'Identifier' && typeof imported.name === 'string' ? imported.name : null;
            if (importedName && SDK_IMPORTED_SINGLETON_NAMES.has(importedName)) {
              rawAliases.set(localName, [SDK_GLOBAL_NAME]);
            }
          }
        }
      }
    } else if (node.type === 'VariableDeclarator') {
      const sourceChain = extractAliasSourceChain(node.init as AstNode | undefined, getters, factoryGetters);
      if (sourceChain) {
        bindPatternAliases(node.id as AstNode | undefined, sourceChain, rawAliases);
      }
    } else if (node.type === 'AssignmentExpression' && node.operator === '=') {
      const sourceChain = extractAliasSourceChain(node.right as AstNode | undefined, getters, factoryGetters);
      if (sourceChain) {
        bindPatternAliases(node.left as AstNode | undefined, sourceChain, rawAliases);
      }
    }
  });

  const resolved = new Map<string, readonly string[]>();
  for (const [name, target] of rawAliases.entries()) {
    const canonical = resolveAliasedChain(target, rawAliases);
    if (isTrackedAliasRoot(canonical)) {
      resolved.set(name, canonical);
    }
  }
  return resolved;
}

function chainsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function readStaticString(node: AstNode | undefined): string | null {
  if (!node) return null;
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral') {
    const expressions = node.expressions as AstNode[] | undefined;
    const quasis = node.quasis as Array<{ value?: { cooked?: string | null } }> | undefined;
    if ((!expressions || expressions.length === 0) && quasis && quasis.length === 1) {
      return typeof quasis[0]?.value?.cooked === 'string' ? quasis[0].value.cooked : null;
    }
  }
  return null;
}

function walkAst(
  node: AstNode,
  parents: AstNode[],
  visit: (current: AstNode, ancestors: readonly AstNode[]) => void,
): void {
  visit(node, parents);
  parents.push(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'type') continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === 'object' && typeof (item as AstNode).type === 'string') {
          walkAst(item as AstNode, parents, visit);
        }
      }
    } else if (value && typeof value === 'object' && typeof (value as AstNode).type === 'string') {
      walkAst(value as AstNode, parents, visit);
    }
  }
  parents.pop();
}

function findEnclosingScope(ancestors: readonly AstNode[]): AstNode {
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const candidate = ancestors[i];
    if (
      candidate.type === 'BlockStatement'
      || candidate.type === 'FunctionDeclaration'
      || candidate.type === 'FunctionExpression'
      || candidate.type === 'ArrowFunctionExpression'
      || candidate.type === 'Program'
    ) {
      return candidate;
    }
  }
  return ancestors[0];
}

function findEnclosingFunctionOrProgram(ancestors: readonly AstNode[]): AstNode {
  for (let i = ancestors.length - 1; i >= 0; i -= 1) {
    const candidate = ancestors[i];
    if (
      candidate.type === 'FunctionDeclaration'
      || candidate.type === 'FunctionExpression'
      || candidate.type === 'ArrowFunctionExpression'
      || candidate.type === 'Program'
    ) {
      return candidate;
    }
  }
  return ancestors[0];
}

function isLiteralValue(node: AstNode | undefined, expected: unknown): boolean {
  return Boolean(node && node.type === 'Literal' && node.value === expected);
}

/**
 * Recognizes a transparent 1-arg `Boolean(expr)` wrapper (`if (Boolean(res.rewarded)) ...`).
 * The wrapper only normalizes truthiness, so it never changes whether `expr` guards a branch.
 */
function isBooleanCallWrapper(parent: AstNode, child: AstNode): boolean {
  if (parent.type !== 'CallExpression') return false;
  const callee = parent.callee as AstNode | undefined;
  const args = parent.arguments as AstNode[] | undefined;
  return callee?.type === 'Identifier'
    && callee.name === 'Boolean'
    && Array.isArray(args)
    && args.length === 1
    && args[0] === child;
}

interface ExitFlow {
  alwaysExits: boolean;
  breaksTo: Set<string>;
}

function unionSets(a: ReadonlySet<string>, b?: ReadonlySet<string>, c?: ReadonlySet<string>): Set<string> {
  const out = new Set<string>(a);
  if (b) for (const item of b) out.add(item);
  if (c) for (const item of c) out.add(item);
  return out;
}

function analyzeExit(node: AstNode | undefined): ExitFlow {
  if (!node) return { alwaysExits: false, breaksTo: new Set() };
  if (
    node.type === 'ReturnStatement'
    || node.type === 'ThrowStatement'
    || node.type === 'ContinueStatement'
  ) {
    return { alwaysExits: true, breaksTo: new Set() };
  }
  if (node.type === 'BreakStatement') {
    const labelName = typeof (node.label as AstNode | undefined)?.name === 'string'
      ? String((node.label as AstNode).name)
      : '';
    return { alwaysExits: true, breaksTo: new Set([labelName]) };
  }
  if (node.type === 'BlockStatement') {
    const breaksTo = new Set<string>();
    const stmts = Array.isArray(node.body) ? (node.body as AstNode[]) : [];
    for (const stmt of stmts) {
      const flow = analyzeExit(stmt);
      for (const lbl of flow.breaksTo) breaksTo.add(lbl);
      if (flow.alwaysExits) {
        return { alwaysExits: true, breaksTo };
      }
    }
    return { alwaysExits: false, breaksTo };
  }
  if (node.type === 'IfStatement') {
    const cons = analyzeExit(node.consequent as AstNode | undefined);
    if (!node.alternate) {
      return { alwaysExits: false, breaksTo: cons.breaksTo };
    }
    const alt = analyzeExit(node.alternate as AstNode | undefined);
    return {
      alwaysExits: cons.alwaysExits && alt.alwaysExits,
      breaksTo: unionSets(cons.breaksTo, alt.breaksTo),
    };
  }
  if (node.type === 'TryStatement') {
    const blk = analyzeExit(node.block as AstNode | undefined);
    const hdl = node.handler ? analyzeExit((node.handler as AstNode).body as AstNode | undefined) : null;
    const fin = node.finalizer ? analyzeExit(node.finalizer as AstNode | undefined) : null;
    if (fin?.alwaysExits) {
      // An always-exiting `finally` (e.g. `finally { return; }`) overrides abrupt `break` targets inside `try`/`catch`.
      return { alwaysExits: true, breaksTo: fin.breaksTo };
    }
    return {
      alwaysExits: blk.alwaysExits && (!hdl || hdl.alwaysExits),
      breaksTo: unionSets(blk.breaksTo, hdl?.breaksTo, fin?.breaksTo),
    };
  }
  if (
    node.type === 'WhileStatement'
    || node.type === 'DoWhileStatement'
    || node.type === 'ForStatement'
    || node.type === 'ForInStatement'
    || node.type === 'ForOfStatement'
  ) {
    const body = analyzeExit(node.body as AstNode | undefined);
    const breaksTo = new Set<string>();
    for (const lbl of body.breaksTo) {
      if (lbl !== '') breaksTo.add(lbl);
    }
    return { alwaysExits: false, breaksTo };
  }
  if (node.type === 'SwitchStatement') {
    const breaksTo = new Set<string>();
    const cases = Array.isArray(node.cases) ? (node.cases as AstNode[]) : [];
    for (const c of cases) {
      const stmts = Array.isArray(c.consequent) ? (c.consequent as AstNode[]) : [];
      for (const stmt of stmts) {
        const flow = analyzeExit(stmt);
        for (const lbl of flow.breaksTo) {
          if (lbl !== '') breaksTo.add(lbl);
        }
        if (flow.alwaysExits) break;
      }
    }
    return { alwaysExits: false, breaksTo };
  }
  if (node.type === 'LabeledStatement') {
    const labelName = typeof (node.label as AstNode | undefined)?.name === 'string'
      ? String((node.label as AstNode).name)
      : '';
    const body = analyzeExit(node.body as AstNode | undefined);
    if (labelName && body.breaksTo.has(labelName)) {
      const remaining = new Set(body.breaksTo);
      remaining.delete(labelName);
      return { alwaysExits: false, breaksTo: remaining };
    }
    return body;
  }
  return { alwaysExits: false, breaksTo: new Set() };
}

function statementAlwaysExits(node: AstNode | undefined): boolean {
  return analyzeExit(node).alwaysExits;
}

/**
 * Determines whether `exprNode` (at the end of `parents`) controls a branch or guard rather than
 * merely being read for side effects such as `console.log(res.rewarded)`.
 */
function isControllingGuardPosition(exprNode: AstNode, parents: readonly AstNode[]): boolean {
  let child: AstNode = exprNode;
  let negated = false;
  for (let i = parents.length - 1; i >= 0; i -= 1) {
    const parent = parents[i];
    if (parent.type === 'ChainExpression' && parent.expression === child) {
      child = parent;
      continue;
    }
    if (isBooleanCallWrapper(parent, child)) {
      child = parent;
      continue;
    }
    if (parent.type === 'UnaryExpression' && parent.argument === child) {
      if (parent.operator === '!') negated = !negated;
      child = parent;
      continue;
    }
    if (parent.type === 'BinaryExpression' && (parent.left === child || parent.right === child)) {
      const other = (parent.left === child ? parent.right : parent.left) as AstNode | undefined;
      if (
        (parent.operator === '===' || parent.operator === '==')
        && (isLiteralValue(other, false) || isLiteralValue(other, 0) || isLiteralValue(other, null))
      ) {
        negated = !negated;
      } else if (
        (parent.operator === '!==' || parent.operator === '!=')
        && (isLiteralValue(other, true) || isLiteralValue(other, 1))
      ) {
        negated = !negated;
      }
      child = parent;
      continue;
    }
    if (parent.type === 'LogicalExpression') {
      const outer = i > 0 ? parents[i - 1] : null;
      if (parent.left === child && parent.operator === '&&') {
        if (!negated) return true;
        if (outer?.type === 'ExpressionStatement') return false;
      }
      if (parent.left === child && parent.operator === '||') {
        if (negated) return true;
        if (outer?.type === 'ExpressionStatement') return false;
      }
      negated = false;
      child = parent;
      continue;
    }
    if (parent.type === 'IfStatement' && parent.test === child) {
      if (!negated || Boolean(parent.alternate)) return true;
      return statementAlwaysExits(parent.consequent as AstNode | undefined);
    }
    if (
      (
        parent.type === 'ConditionalExpression'
        || parent.type === 'WhileStatement'
        || parent.type === 'DoWhileStatement'
      )
      && parent.test === child
    ) {
      return true;
    }
    if (parent.type === 'SwitchStatement' && parent.discriminant === child) {
      return true;
    }
    if (parent.type === 'ReturnStatement' && parent.argument === child) {
      return true;
    }
    if (parent.type === 'ArrowFunctionExpression' && parent.body === child) {
      return true;
    }
    return false;
  }
  return false;
}

function scopeReadsPropertyOnIdentifier(
  scope: AstNode,
  varName: string,
  propName: string,
  afterPos: number,
  depth = 0,
): boolean {
  if (depth > MAX_AD002_ALIAS_DEPTH) return false;
  let found = false;
  const aliasFlags: Array<{ name: string; pos: number }> = [];
  walkAst(scope, [], (node, parents) => {
    if (found) return;
    if (typeof node.start === 'number' && node.start < afterPos) return;
    if (node.type === 'MemberExpression') {
      const obj = unwrapChain(node.object as AstNode | undefined);
      if (obj?.type === 'Identifier' && obj.name === varName && readPropertyName(node) === propName) {
        if (isControllingGuardPosition(node, parents)) {
          found = true;
          return;
        }
        // Track 1-hop boolean alias (`const earned = res.rewarded === true;` or
        // `const earned = Boolean(res.rewarded);` then `if (earned) ...`).
        let cursor: AstNode = node;
        for (let i = parents.length - 1; i >= 0; i -= 1) {
          const p = parents[i];
          if (p.type === 'VariableDeclarator' && (p.id as AstNode | undefined)?.type === 'Identifier') {
            aliasFlags.push({ name: String((p.id as AstNode).name), pos: p.end ?? node.end ?? 0 });
            break;
          }
          if (p.type === 'AssignmentExpression' && (p.left as AstNode | undefined)?.type === 'Identifier') {
            aliasFlags.push({ name: String((p.left as AstNode).name), pos: p.end ?? node.end ?? 0 });
            break;
          }
          if (
            p.type !== 'ChainExpression'
            && p.type !== 'UnaryExpression'
            && p.type !== 'BinaryExpression'
            && p.type !== 'LogicalExpression'
            && !isBooleanCallWrapper(p, cursor)
          ) {
            break;
          }
          cursor = p;
        }
      }
      // Promise alias `.then(...)` chain (`p.then((r) => { if (r.rewarded) ... })`).
      if (
        propName === 'rewarded'
        && obj?.type === 'Identifier'
        && obj.name === varName
        && readPropertyName(node) === 'then'
      ) {
        const thenCall = parents[parents.length - 1];
        if (
          thenCall?.type === 'CallExpression'
          && thenCall.callee === node
          && thenCallbackChecksRewarded(thenCall, depth)
        ) {
          found = true;
          return;
        }
      }
    } else if (node.type === 'AwaitExpression' && propName === 'rewarded') {
      // Promise alias `await p` chain (`const res = await p; if (res.rewarded) ...`).
      const arg = unwrapChain(node.argument as AstNode | undefined);
      if (
        arg?.type === 'Identifier'
        && arg.name === varName
        && verifyRewardedResultChecked(node, parents, depth + 1)
      ) {
        found = true;
      }
    } else if (node.type === 'VariableDeclarator') {
      const init = unwrapChain(node.init as AstNode | undefined);
      if (init?.type === 'Identifier' && init.name === varName && (node.id as AstNode | undefined)?.type === 'ObjectPattern') {
        const binding = extractDestructuredRewardedBinding(node.id as AstNode);
        if (binding && propName === 'rewarded') {
          aliasFlags.push({ name: binding.localName, pos: binding.endPos });
        }
      }
    }
  });
  if (found) return true;
  for (const flag of aliasFlags) {
    if (scopeReferencesIdentifier(scope, flag.name, flag.pos)) return true;
  }
  return false;
}

function scopeReferencesIdentifier(scope: AstNode, varName: string, afterPos: number): boolean {
  let found = false;
  walkAst(scope, [], (node, parents) => {
    if (found) return;
    if (typeof node.start === 'number' && node.start <= afterPos) return;
    if (node.type === 'Identifier' && node.name === varName) {
      const parent = parents[parents.length - 1];
      if (parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) return;
      if (parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand) return;
      if (isControllingGuardPosition(node, parents)) {
        found = true;
      }
    }
  });
  return found;
}

function extractDestructuredRewardedBinding(pattern: AstNode): { localName: string; endPos: number } | null {
  if (pattern.type !== 'ObjectPattern') return null;
  const props = (pattern.properties as AstNode[]) ?? [];
  for (const prop of props) {
    if (prop.type !== 'Property') continue;
    const key = prop.key as AstNode | undefined;
    const keyName = key?.type === 'Identifier'
      ? key.name
      : key?.type === 'Literal' && typeof key.value === 'string'
        ? key.value
        : null;
    if (keyName !== 'rewarded') continue;
    const val = prop.value as AstNode | undefined;
    if (val?.type === 'Identifier' && typeof val.name === 'string') {
      return { localName: val.name, endPos: val.end ?? pattern.end ?? 0 };
    }
    if (val?.type === 'AssignmentPattern') {
      const left = val.left as AstNode | undefined;
      if (left?.type === 'Identifier' && typeof left.name === 'string') {
        return { localName: left.name, endPos: val.end ?? pattern.end ?? 0 };
      }
    }
  }
  return null;
}

/**
 * Bounded recursion depth for promise alias chains (`const p = ads.showRewarded(); const res = await p;`).
 */
const MAX_AD002_ALIAS_DEPTH = 4;

/**
 * Checks whether a `.then(...)` callback on a rewarded result verifies `.rewarded` before granting.
 */
function thenCallbackChecksRewarded(thenCall: AstNode, depth: number): boolean {
  if (depth > MAX_AD002_ALIAS_DEPTH) return false;
  const cb = (thenCall.arguments as AstNode[] | undefined)?.[0];
  if (!cb || (cb.type !== 'ArrowFunctionExpression' && cb.type !== 'FunctionExpression')) {
    return false;
  }
  const firstParam = (cb.params as AstNode[] | undefined)?.[0];
  if (!firstParam) return false;
  const body = cb.body as AstNode;
  if (firstParam.type === 'Identifier' && typeof firstParam.name === 'string') {
    return scopeReadsPropertyOnIdentifier(body, firstParam.name, 'rewarded', firstParam.end ?? 0, depth + 1);
  }
  const binding = extractDestructuredRewardedBinding(firstParam);
  if (binding) {
    return scopeReferencesIdentifier(body, binding.localName, binding.endPos);
  }
  return false;
}

/**
 * Checks whether an SDK `ads.showRewarded(...)` call verifies `res.rewarded`
 * before granting a reward (or delegates the returned Promise/result directly).
 */
function verifyRewardedResultChecked(
  callNode: AstNode,
  ancestors: readonly AstNode[],
  depth = 0,
): boolean {
  if (depth > MAX_AD002_ALIAS_DEPTH) return false;
  let idx = ancestors.length - 1;
  let current: AstNode = callNode;

  while (
    idx >= 0
    && (
      ancestors[idx].type === 'ChainExpression'
      || ancestors[idx].type === 'AwaitExpression'
      || (
        ancestors[idx].type === 'LogicalExpression'
        && (ancestors[idx].operator === '??' || ancestors[idx].operator === '||')
        && ancestors[idx].left === current
      )
    )
  ) {
    current = ancestors[idx];
    idx -= 1;
  }

  const parent = idx >= 0 ? ancestors[idx] : null;
  if (!parent) return false;

  if (parent.type === 'ReturnStatement') return true;
  if (parent.type === 'ArrowFunctionExpression' && parent.body === current) return true;

  if (parent.type === 'MemberExpression' && parent.object === current) {
    const prop = readPropertyName(parent);
    if (prop === 'rewarded') return isControllingGuardPosition(parent, ancestors.slice(0, idx));
    if (prop === 'then') {
      const thenCall = idx > 0 ? ancestors[idx - 1] : null;
      if (thenCall?.type !== 'CallExpression' || thenCall.callee !== parent) return false;
      return thenCallbackChecksRewarded(thenCall, depth);
    }
    return false;
  }

  if (parent.type === 'VariableDeclarator' && parent.init === current) {
    const varDecl = idx > 0 ? ancestors[idx - 1] : null;
    const scope = varDecl?.type === 'VariableDeclaration' && varDecl.kind === 'var'
      ? findEnclosingFunctionOrProgram(ancestors.slice(0, idx))
      : findEnclosingScope(ancestors.slice(0, idx));
    const id = parent.id as AstNode;
    if (id.type === 'Identifier' && typeof id.name === 'string') {
      return scopeReadsPropertyOnIdentifier(scope, id.name, 'rewarded', parent.end ?? 0, depth + 1);
    }
    const binding = extractDestructuredRewardedBinding(id);
    if (binding) {
      return scopeReferencesIdentifier(scope, binding.localName, binding.endPos);
    }
    return false;
  }

  if (parent.type === 'AssignmentExpression' && parent.right === current) {
    const scope = findEnclosingFunctionOrProgram(ancestors.slice(0, idx));
    const left = parent.left as AstNode;
    if (left.type === 'Identifier' && typeof left.name === 'string') {
      return scopeReadsPropertyOnIdentifier(scope, left.name, 'rewarded', parent.end ?? 0, depth + 1);
    }
    const binding = extractDestructuredRewardedBinding(left);
    if (binding) {
      return scopeReferencesIdentifier(scope, binding.localName, binding.endPos);
    }
    return false;
  }

  return false;
}

function extractInlineHtmlScripts(html: string): Array<{ code: string; startLine: number }> {
  const results: Array<{ code: string; startLine: number }> = [];
  for (const tag of extractExecutableScriptTags(html)) {
    if (/(?:^|[\s/])src\s*=/i.test(tag.attrs)) continue;
    const typeMatch = /(?:^|[\s/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag.attrs);
    const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
    if (type && type !== 'module' && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/.test(type)) {
      continue;
    }
    if (tag.openEnd >= tag.end) continue;
    const body = html.slice(tag.openEnd, tag.end).replace(/<\/script\s*>$/i, '');
    if (!body.trim()) continue;
    results.push({ code: body, startLine: lineAtOffset(html, tag.openEnd) });
  }
  return results;
}

function resolveAndValidateManifest(
  raw: GameAdsLintInput['manifest'],
): { manifest: GameAdsManifest | null; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { manifest: null, errors: [] };
  }
  const record = raw as Record<string, unknown>;
  const sdk = record.sdk && typeof record.sdk === 'object' && !Array.isArray(record.sdk)
    ? (record.sdk as Record<string, unknown>)
    : null;
  const candidate = 'placements' in record
    ? record
    : (sdk?.ads !== undefined ? sdk.ads : record.ads);
  if (candidate === undefined || candidate === null) {
    return { manifest: null, errors: [] };
  }
  const validated = validateGameAdsManifest(candidate);
  if (validated.ok === false) {
    return { manifest: null, errors: validated.errors };
  }
  return { manifest: validated.value, errors: [] };
}

export function lintGameAds(input: GameAdsLintInput): GameAdsLintResult {
  const diagnostics: GameAdsLintDiagnostic[] = [];
  const { manifest, errors: manifestErrors } = resolveAndValidateManifest(input.manifest);
  for (const err of manifestErrors) {
    diagnostics.push({
      code: 'AD003',
      severity: 'error',
      path: 'game.json',
      line: 1,
      message: `Invalid game.json ads manifest: ${err}`,
      fix: 'Fix game.json ads.placements via openmotion_game_update_meta (or opendesign_project_write(action="update_meta", studio="game", params={ ads })) and keep channel credentials in publish/ads-config.json.',
    });
  }
  const declaredById = new Map<string, AdKind>();
  for (const placement of manifest?.placements ?? []) {
    declaredById.set(placement.id, placement.kind);
  }

  const stats: GameAdsLintStats = {
    rewardedCalls: 0,
    interstitialCalls: 0,
    bannerCalls: 0,
    hasReady: false,
    hasGameplayStart: false,
    hasGameplayStop: false,
  };

  // 1. Scan `index.html` for direct third-party ad SDK `<script src>` tags (`AD001`).
  if (typeof input.indexHtml === 'string' && input.indexHtml.length > 0) {
    for (const tag of extractExecutableScriptTags(input.indexHtml)) {
      const attrs = tag.attrs;
      const typeMatch = /(?:^|[\s/])type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const type = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? '').trim().toLowerCase();
      if (type && type !== 'module' && !/^(?:text|application)\/(?:x-)?(?:java|ecma)script(?:\s*;|$)/.test(type)) {
        continue;
      }
      const srcMatch = /(?:^|[\s/])src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/i.exec(attrs);
      const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim();
      if (!src || !/^(?:https?:)?\/\//i.test(src)) continue;
      let host = '';
      let pathname = '';
      try {
        const parsedUrl = new URL(src.startsWith('//') ? `https:${src}` : src);
        host = parsedUrl.hostname.toLowerCase();
        pathname = parsedUrl.pathname.toLowerCase();
      } catch {
        continue;
      }
      const isYoutubePlayablesSdk = (host === 'youtube.com' || host.endsWith('.youtube.com')) && pathname.startsWith('/game_api');
      if (isForbiddenAdScriptHost(host) || isYoutubePlayablesSdk) {
        diagnostics.push({
          code: 'AD001',
          severity: 'error',
          path: 'index.html',
          line: lineAtOffset(input.indexHtml, tag.start),
          message: `Direct platform ad SDK script (${host}) is forbidden in game source.`,
          fix: `Remove the external ad SDK <script> tag from index.html and call globalThis.${SDK_GLOBAL_NAME}.ads.*; OpenGame injects the target channel adapter during publish.`,
        });
      }
    }
  }

  const isPlayableAd = Boolean(
    input.manifest
    && typeof input.manifest === 'object'
    && !Array.isArray(input.manifest)
    && (input.manifest as Record<string, unknown>).playableAd === true,
  );
  const sdkStorageFiles = new Set<string>();
  const localStorageHitsByFile = new Map<string, { line: number; method: string }>();
  let hasAudioChange = false;
  let hasPauseChange = false;
  let firstAdCallSite: { path: string; line: number } | null = null;

  const scanSource = (filePath: string, source: string, lineOffset = 0): void => {
    const ast = parseProgram(source);
    if (!ast) return;
    const { getters, factoryGetters } = collectSdkGetters(ast);
    const aliases = collectTrackedAliases(ast, getters, factoryGetters);

    const engineBinders = new Set<string>();
    walkAst(ast, [], (node) => {
      if (node.type !== 'ImportDeclaration') return;
      const source = node.source as AstNode | undefined;
      if (source?.type !== 'Literal' || typeof source.value !== 'string' || !isSdkPackageSpecifier(source.value)) {
        return;
      }
      for (const spec of (node.specifiers as AstNode[] | undefined) ?? []) {
        if (spec.type !== 'ImportSpecifier') continue;
        const imported = spec.imported as AstNode | undefined;
        const local = spec.local as AstNode | undefined;
        const importedName = imported?.type === 'Identifier' && typeof imported.name === 'string' ? imported.name : null;
        const localName = local?.type === 'Identifier' && typeof local.name === 'string' ? local.name : null;
        if (localName && (importedName === 'bindCocosEngine' || importedName === 'bindLayaEngine')) {
          engineBinders.add(localName);
        }
      }
    });

    walkAst(ast, [], (node, ancestors) => {
      if (node.type === 'MemberExpression') {
        const rawMember = extractCalleeChain(node, getters, factoryGetters);
        if (rawMember) {
          const memberChain = resolveAliasedChain(rawMember, aliases);
          if (memberChain.length >= 2 && SDK_GLOBAL_NAMES.has(memberChain[0]) && memberChain[1] === 'storage') {
            sdkStorageFiles.add(filePath);
          }
        }
        return;
      }
      if (node.type !== 'CallExpression') return;
      const rawChain = extractCalleeChain(node.callee as AstNode | undefined, getters, factoryGetters);
      if (!rawChain) return;
      if (rawChain.length === 1 && engineBinders.has(rawChain[0])) {
        hasAudioChange = true;
        hasPauseChange = true;
        return;
      }
      const chain = resolveAliasedChain(rawChain, aliases);
      const line = (node.loc?.start.line ?? 1) + lineOffset;

      // Direct localStorage usage tracking for SDK001 (regular games only)
      if (chain.length === 2 && chain[0] === 'localStorage' && LOCAL_STORAGE_METHODS.has(chain[1])) {
        if (!localStorageHitsByFile.has(filePath)) {
          localStorageHitsByFile.set(filePath, { line, method: chain[1] });
        }
        return;
      }

      // AD001: Direct platform SDK API calls
      if (chain.length === 1 && MONETAG_ZONE_FN_RE.test(chain[0])) {
        diagnostics.push({
          code: 'AD001',
          severity: 'error',
          path: filePath,
          line,
          message: `Direct Monetag TMA call "${chain[0]}()" is forbidden in game source.`,
          fix: `Replace direct show_<zoneId>() calls with await globalThis.${SDK_GLOBAL_NAME}.ads.showRewarded("<placement>", { onPause, onResume }) and configure zoneId in publish/ads-config.json.`,
        });
        return;
      }
      for (const forbidden of DIRECT_PLATFORM_CALLS) {
        if (chainsEqual(chain, forbidden.chain)) {
          diagnostics.push({
            code: 'AD001',
            severity: 'error',
            path: filePath,
            line,
            message: `Direct platform ad SDK call "${forbidden.label}()" is forbidden in game source.`,
            fix: `Remove direct platform SDK calls and use globalThis.${SDK_GLOBAL_NAME}.ads.showRewarded / showInterstitial / showBanner instead so the game stays 100% channel-agnostic.`,
          });
          return;
        }
      }

      // SDK lifecycle.* tracking for AD004
      if (chain.length === 3 && SDK_GLOBAL_NAMES.has(chain[0]) && chain[1] === 'lifecycle') {
        if (chain[2] === 'ready') stats.hasReady = true;
        if (chain[2] === 'gameplayStart') stats.hasGameplayStart = true;
        if (chain[2] === 'gameplayStop') stats.hasGameplayStop = true;
        return;
      }

      // SDK platform.* audio/pause tracking for SDK002
      if (chain.length === 3 && SDK_GLOBAL_NAMES.has(chain[0]) && chain[1] === 'platform') {
        if (chain[2] === 'onAudioChange') hasAudioChange = true;
        if (chain[2] === 'onPauseChange') hasPauseChange = true;
        return;
      }

      // SDK storage.* tracking for SDK001 (also covers destructured storage method aliases)
      if (chain.length >= 2 && SDK_GLOBAL_NAMES.has(chain[0]) && chain[1] === 'storage') {
        sdkStorageFiles.add(filePath);
        return;
      }

      // SDK ads.showRewarded / showInterstitial / showBanner
      if (chain.length === 3 && SDK_GLOBAL_NAMES.has(chain[0]) && chain[1] === 'ads') {
        const method = chain[2];
        const expectedKind = AD_METHOD_TO_KIND[method];
        if (!expectedKind) return;

        if (!firstAdCallSite) firstAdCallSite = { path: filePath, line };
        if (expectedKind === 'rewarded') stats.rewardedCalls += 1;
        else if (expectedKind === 'interstitial') stats.interstitialCalls += 1;
        else stats.bannerCalls += 1;

        // AD002: Rewarded calls must verify `res.rewarded === true` (or `.rewarded`).
        if (expectedKind === 'rewarded' && !verifyRewardedResultChecked(node, ancestors)) {
          diagnostics.push({
            code: 'AD002',
            severity: 'error',
            path: filePath,
            line,
            message: `${SDK_GLOBAL_NAME}.ads.showRewarded() must inspect res.rewarded === true before granting any reward.`,
            fix: `Await the result (\`const res = await globalThis.${SDK_GLOBAL_NAME}.ads.showRewarded("<placement>", { onPause, onResume });\`) and grant rewards strictly inside \`if (res.rewarded === true)\`.`,
          });
        }

        // AD003: Placement ID must be declared in `game.json` `ads.placements` with matching `kind`.
        const args = (node.arguments as AstNode[] | undefined) ?? [];
        const firstArg = args[0];
        const staticPlacement = readStaticString(firstArg);
        if (!firstArg || (staticPlacement !== null && !staticPlacement.trim())) {
          diagnostics.push({
            code: 'AD003',
            severity: 'error',
            path: filePath,
            line,
            message: `${SDK_GLOBAL_NAME}.ads.${method}() requires a non-empty placement ID declared in game.json.`,
            fix: 'Pass a semantic placement ID (e.g. "revive") and declare it in game.json ads.placements via update_meta.',
          });
        } else if (staticPlacement !== null) {
          const cleanId = staticPlacement.trim();
          const declaredKind = declaredById.get(cleanId);
          if (!declaredKind) {
            diagnostics.push({
              code: 'AD003',
              severity: 'error',
              path: filePath,
              line,
              message: `Ad placement "${cleanId}" used by ${SDK_GLOBAL_NAME}.ads.${method}() is not declared in game.json ads.placements.`,
              fix: `Register { "id": "${cleanId}", "kind": "${expectedKind}", "label": "..." } in game.json ads.placements via openmotion_game_update_meta (ads) or opendesign_project_write(action="update_meta", studio="game", params={ ads }).`,
            });
          } else if (declaredKind !== expectedKind) {
            diagnostics.push({
              code: 'AD003',
              severity: 'error',
              path: filePath,
              line,
              message: `Ad placement "${cleanId}" is declared with kind "${declaredKind}" in game.json, but called via ${SDK_GLOBAL_NAME}.ads.${method}() (expects "${expectedKind}").`,
              fix: `Update placement "${cleanId}" kind to "${expectedKind}" in game.json or call the matching ${SDK_GLOBAL_NAME}.ads method.`,
            });
          }
        } else if (declaredById.size === 0) {
          diagnostics.push({
            code: 'AD003',
            severity: 'error',
            path: filePath,
            line,
            message: `${SDK_GLOBAL_NAME}.ads.${method}() is called dynamically, but game.json declares no ads.placements.`,
            fix: 'Declare all ad placements in game.json ads.placements via update_meta so publish panels can bind channel ad unit IDs.',
          });
        }
      }
    });
  };

  for (const [relative, source] of input.moduleSources.entries()) {
    if (relative === 'logic.js' || relative.startsWith('vendor/')) continue;
    scanSource(relative, source, 0);
  }

  if (input.inlineScripts) {
    for (const script of input.inlineScripts) {
      scanSource('index.html', script, 0);
    }
  } else if (typeof input.indexHtml === 'string' && input.indexHtml.length > 0) {
    for (const block of extractInlineHtmlScripts(input.indexHtml)) {
      scanSource('index.html', block.code, block.startLine - 1);
    }
  }

  // AD004: Paired `OpenDesignGameSDK.lifecycle.gameplayStart()` / `gameplayStop()` (strict for portals, advisory when ads are used).
  const target = input.target ?? 'default';
  const usesAds = stats.rewardedCalls + stats.interstitialCalls + stats.bannerCalls > 0 || declaredById.size > 0;
  if (target === 'portal' || usesAds) {
    const missing: string[] = [];
    if (target === 'portal' && !stats.hasReady) missing.push(`${SDK_GLOBAL_NAME}.lifecycle.ready()`);
    if (!stats.hasGameplayStart) missing.push(`${SDK_GLOBAL_NAME}.lifecycle.gameplayStart()`);
    if (!stats.hasGameplayStop) missing.push(`${SDK_GLOBAL_NAME}.lifecycle.gameplayStop()`);

    if (missing.length > 0) {
      diagnostics.push({
        code: 'AD004',
        severity: target === 'portal' ? 'error' : 'warning',
        path: 'index.html',
        line: 1,
        message: `Missing paired lifecycle hook(s) required for portal distribution: ${missing.join(', ')}.`,
        fix: `Call ${SDK_GLOBAL_NAME}.lifecycle.ready() once after initial boot and pair ${SDK_GLOBAL_NAME}.lifecycle.gameplayStart() / ${SDK_GLOBAL_NAME}.lifecycle.gameplayStop() around active gameplay rounds.`,
      });
    }
  }

  // SDK001: Direct localStorage usage without OpenDesignGameSDK.storage as primary in regular games.
  if (!isPlayableAd) {
    for (const [filePath, hit] of localStorageHitsByFile.entries()) {
      if (sdkStorageFiles.has(filePath)) continue;
      diagnostics.push({
        code: 'SDK001',
        severity: 'warning',
        path: filePath,
        line: hit.line,
        message: `Direct localStorage.${hit.method}() usage without ${SDK_GLOBAL_NAME}.storage may fail in sandboxed or portal cloud-save hosts.`,
        fix: `Prefer async globalThis.${SDK_GLOBAL_NAME}?.storage?.getJson / setJson (keeping try/catch localStorage only as a fallback when SDK storage is absent).`,
      });
    }
  }

  // SDK002: Ad calls present without subscribing to platform audio or pause state hooks.
  const totalAdCalls = stats.rewardedCalls + stats.interstitialCalls + stats.bannerCalls;
  if (totalAdCalls > 0 && !hasAudioChange && !hasPauseChange) {
    diagnostics.push({
      code: 'SDK002',
      severity: 'warning',
      path: firstAdCallSite?.path ?? 'index.html',
      line: firstAdCallSite?.line ?? 1,
      message: `Game calls ${SDK_GLOBAL_NAME}.ads without subscribing to platform.onAudioChange or platform.onPauseChange.`,
      fix: `Subscribe to both globalThis.${SDK_GLOBAL_NAME}?.platform?.onAudioChange?.(...) and onPauseChange?.(...) so host mute/pause events silence game loops and audio (including detached new Audio() instances).`,
    });
  }

  return {
    passed: diagnostics.every((item) => item.severity !== 'error'),
    diagnostics,
    stats,
  };
}
