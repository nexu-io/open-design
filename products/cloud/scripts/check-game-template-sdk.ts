/**
 * Static SDK & Ads contract gate for repository game templates (`templates/games/`).
 *
 * Uses only Node built-ins + vendored Acorn (`shared/vendor/acorn.mjs`) via `shared/game-sdk/lint.ts`
 * so it can execute in CI policy checks without `npm ci`.
 *
 * Enforces:
 * 1. Global hard invariants across all `templates/games/*`:
 *    - Valid `game.json` `ads` manifest (no leaked channel IDs/AppIDs/adUnitIds).
 *    - `playableAd: true` templates never declare or call `OpenDesignGameSDK.ads`.
 *    - Zero `AD001`, `AD002`, `AD003` errors across every in-repo template.
 * 2. Strict Tier-1 (+ Tier-2 ads when declared) SDK baseline on:
 *    - Every template listed in `templates/game-sdk-baseline.json`
 *    - Every template that declares `game.json.ads`
 *    - Every newly added regular source template relative to `--base <sha>` (ratchet)
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, lstat, readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { isMain } from '../shared/entry.ts';
import { isListedGameTemplate } from '../shared/game-contract.ts';
import { GAME_SDK_ALL_GLOBAL_NAMES } from '../shared/game-sdk/config.ts';
import { lintGameAds, type GameAdsLintDiagnostic } from '../shared/game-sdk/lint.ts';
import { readGameAdsManifest, validateGameAdsManifest } from '../shared/game-sdk/schema.ts';
import { extractExecutableScriptTags } from '../packages/opengame-sdk/src/bridges/common.ts';
import { parse as parseJs } from '../shared/vendor/acorn.mjs';

const SDK_GLOBAL_NAMES = new Set<string>(GAME_SDK_ALL_GLOBAL_NAMES);
const LFS_HEADER = 'version https://git-lfs.github.com/spec/v1';

export interface GameSdkBaselineManifest {
  schemaVersion: 1;
  templates: string[];
}

export interface TemplateSdkFinding {
  id: string;
  code: string;
  severity: 'error' | 'warning';
  path: string;
  line: number;
  message: string;
}

export interface TemplateSdkCheckSummary {
  totalTemplates: number;
  sourceTemplates: number;
  topEarningSourceTemplates: number;
  baselineTemplates: number;
  topEarningBaselineTemplates: number;
  strictChecked: string[];
  findings: TemplateSdkFinding[];
}

interface AstNode {
  type: string;
  loc?: { start: { line: number; column: number } };
  [key: string]: unknown;
}

interface StrictHookScan {
  hasInit: boolean;
  hasStorage: boolean;
  hasAudioChange: boolean;
  hasPauseChange: boolean;
  calledPlacements: Set<string>;
}

async function fileExists(target: string): Promise<boolean> {
  return access(target).then(() => true, (err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return false;
    throw err;
  });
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
  if (!node.computed && prop.type === 'Identifier' && typeof prop.name === 'string') return prop.name;
  if (node.computed && prop.type === 'Literal' && typeof prop.value === 'string') return prop.value;
  return null;
}

function extractChain(
  rawNode: AstNode | null | undefined,
  getters?: ReadonlyMap<string, readonly string[]>,
): string[] | null {
  const node = unwrapChain(rawNode);
  if (!node) return null;
  if (node.type === 'Identifier' && typeof node.name === 'string') return [node.name];
  if (node.type === 'CallExpression' && getters && getters.size > 0) {
    const inner = unwrapChain(node.callee as AstNode | undefined);
    const args = (node.arguments as AstNode[] | undefined) ?? [];
    if (inner?.type === 'Identifier' && typeof inner.name === 'string' && args.length === 0) {
      const target = getters.get(inner.name);
      if (target) return [...target];
    }
  }
  if (node.type === 'MemberExpression') {
    const prop = readPropertyName(node);
    if (!prop) return null;
    const prefix = extractChain(node.object as AstNode | undefined, getters);
    return prefix ? [...prefix, prop] : null;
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

function walkAst(node: unknown, visit: (node: AstNode) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkAst(item, visit);
    return;
  }
  const ast = node as AstNode;
  if (typeof ast.type === 'string') visit(ast);
  for (const [key, value] of Object.entries(ast)) {
    if (key === 'loc' || key === 'start' || key === 'end') continue;
    if (value && typeof value === 'object') walkAst(value, visit);
  }
}

function scanStrictSdkHooks(sources: readonly string[]): StrictHookScan {
  const scan: StrictHookScan = {
    hasInit: false,
    hasStorage: false,
    hasAudioChange: false,
    hasPauseChange: false,
    calledPlacements: new Set<string>(),
  };

  for (const source of sources) {
    const ast = parseProgram(source);
    if (!ast) continue;

    // Pass 1: collect simple zero-arg getter functions returning `window.OpenDesignGameSDK` (or sub-property)
    const getters = new Map<string, readonly string[]>();
    walkAst(ast, (node) => {
      if (node.type === 'FunctionDeclaration') {
        const id = node.id as AstNode | undefined;
        const params = (node.params as AstNode[] | undefined) ?? [];
        const body = node.body as AstNode | undefined;
        const stmts = (body?.body as AstNode[] | undefined) ?? [];
        if (id?.type === 'Identifier' && typeof id.name === 'string' && params.length === 0 && stmts.length === 1 && stmts[0].type === 'ReturnStatement') {
          const chain = extractChain(stmts[0].argument as AstNode | undefined);
          if (chain) {
            const stripped = stripGlobalPrefix(chain);
            if (SDK_GLOBAL_NAMES.has(stripped[0])) getters.set(id.name, stripped);
          }
        }
      } else if (node.type === 'VariableDeclarator') {
        const id = node.id as AstNode | undefined;
        const init = node.init as AstNode | undefined;
        if (id?.type === 'Identifier' && typeof id.name === 'string' && init && (init.type === 'ArrowFunctionExpression' || init.type === 'FunctionExpression')) {
          const params = (init.params as AstNode[] | undefined) ?? [];
          if (params.length !== 0) return;
          const body = init.body as AstNode | undefined;
          let expr: AstNode | undefined;
          if (body?.type === 'BlockStatement') {
            const stmts = (body.body as AstNode[] | undefined) ?? [];
            if (stmts.length === 1 && stmts[0].type === 'ReturnStatement') {
              expr = stmts[0].argument as AstNode | undefined;
            }
          } else {
            expr = body;
          }
          const chain = extractChain(expr);
          if (chain) {
            const stripped = stripGlobalPrefix(chain);
            if (SDK_GLOBAL_NAMES.has(stripped[0])) getters.set(id.name, stripped);
          }
        }
      }
    });

    // Pass 2: collect simple variable aliases (e.g. `const sdk = getSdk(); const ads = sdk?.ads;`)
    const aliases = new Map<string, readonly string[]>();
    const resolveChain = (chain: readonly string[]): readonly string[] => {
      const stripped = stripGlobalPrefix(chain);
      if (stripped.length === 0) return stripped;
      const mapped = aliases.get(stripped[0]);
      if (mapped) return [...mapped, ...stripped.slice(1)];
      return stripped;
    };

    for (let pass = 0; pass < 3; pass += 1) {
      walkAst(ast, (node) => {
        if (node.type !== 'VariableDeclarator') return;
        const id = node.id as AstNode | undefined;
        const init = node.init as AstNode | undefined;
        if (!id || !init) return;
        const raw = extractChain(init, getters);
        if (!raw) return;
        const resolved = resolveChain(raw);
        if (!SDK_GLOBAL_NAMES.has(resolved[0])) return;
        if (id.type === 'Identifier' && typeof id.name === 'string') {
          aliases.set(id.name, resolved);
        } else if (id.type === 'ObjectPattern') {
          for (const prop of (id.properties as AstNode[] | undefined) ?? []) {
            if (prop.type !== 'Property') continue;
            const key = prop.key as AstNode | undefined;
            const val = prop.value as AstNode | undefined;
            const keyName = key?.type === 'Identifier' && typeof key.name === 'string' ? key.name : null;
            const localName = val?.type === 'Identifier' && typeof val.name === 'string' ? val.name : null;
            if (keyName && localName) aliases.set(localName, [...resolved, keyName]);
          }
        }
      });
    }

    // Pass 3: check calls against resolved SDK chains
    walkAst(ast, (node) => {
      if (node.type !== 'CallExpression') return;
      const raw = extractChain(node.callee as AstNode | undefined, getters);
      if (!raw) return;
      const chain = resolveChain(raw);
      if (chain.length < 2 || !SDK_GLOBAL_NAMES.has(chain[0])) return;
      if (chain.length === 2 && chain[1] === 'init') {
        scan.hasInit = true;
      } else if (chain[1] === 'storage' && chain.length >= 3) {
        scan.hasStorage = true;
      } else if (chain.length === 3 && chain[1] === 'platform') {
        if (chain[2] === 'onAudioChange') scan.hasAudioChange = true;
        if (chain[2] === 'onPauseChange') scan.hasPauseChange = true;
      } else if (
        chain.length === 3
        && chain[1] === 'ads'
        && (chain[2] === 'showRewarded' || chain[2] === 'showInterstitial' || chain[2] === 'showBanner')
      ) {
        const firstArg = ((node.arguments as AstNode[] | undefined) ?? [])[0];
        if (firstArg?.type === 'Literal' && typeof firstArg.value === 'string' && firstArg.value.trim()) {
          scan.calledPlacements.add(firstArg.value.trim());
        } else if (
          firstArg?.type === 'TemplateLiteral'
          && Array.isArray(firstArg.expressions)
          && firstArg.expressions.length === 0
          && Array.isArray(firstArg.quasis)
          && firstArg.quasis.length === 1
        ) {
          const cooked = ((firstArg.quasis[0] as AstNode).value as { cooked?: string } | undefined)?.cooked;
          if (typeof cooked === 'string' && cooked.trim()) scan.calledPlacements.add(cooked.trim());
        }
      }
    });
  }

  return scan;
}

export async function readGameSdkBaseline(baselinePath: string): Promise<GameSdkBaselineManifest> {
  let raw: string;
  try {
    raw = await readFile(baselinePath, 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { schemaVersion: 1, templates: [] };
    }
    throw err;
  }
  const parsed = JSON.parse(raw) as GameSdkBaselineManifest;
  assert(
    parsed && parsed.schemaVersion === 1 && Array.isArray(parsed.templates),
    `Invalid SDK baseline manifest: ${baselinePath}`,
  );
  const seen = new Set<string>();
  const templates: string[] = [];
  for (const id of parsed.templates) {
    assert(typeof id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(id), `Invalid baseline template id: ${String(id)}`);
    assert(!seen.has(id), `Duplicate template id in ${baselinePath}: ${id}`);
    seen.add(id);
    templates.push(id);
  }
  const sorted = [...templates].sort();
  assert.deepEqual(templates, sorted, `${baselinePath} templates array must be sorted alphabetically`);
  return { schemaVersion: 1, templates };
}

async function collectTemplateJsFiles(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  async function walk(prefix: string): Promise<void> {
    const entries = (await readdir(path.join(dir, prefix))).sort();
    for (const name of entries) {
      if (name.startsWith('.')) continue;
      const relative = prefix + name;
      if (relative === 'vendor' || relative.startsWith('vendor/') || relative === 'node_modules' || relative === 'publish') {
        continue;
      }
      const full = path.join(dir, relative);
      const st = await lstat(full);
      if (st.isDirectory()) {
        await walk(relative + '/');
        continue;
      }
      if (!st.isFile() || !/\.[cm]?js$/i.test(name)) continue;
      const buf = await readFile(full);
      if (buf.subarray(0, 45).toString().startsWith(LFS_HEADER)) continue;
      files.set(relative, buf.toString('utf8'));
    }
  }
  await walk('');
  return files;
}

function detectNewlyAddedTemplates(repoRoot: string, baseSha?: string): Set<string> {
  const added = new Set<string>();
  if (!baseSha || !/^[a-f0-9]{40}$/i.test(baseSha) || /^0+$/.test(baseSha)) return added;
  try {
    execFileSync('git', ['cat-file', '-e', `${baseSha}^{commit}`], { cwd: repoRoot, stdio: 'ignore' });
    const out = execFileSync(
      'git',
      ['diff', '--relative', '--name-only', '--diff-filter=A', '-z', baseSha, 'HEAD', '--', 'templates/games/'],
      { cwd: repoRoot, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 },
    );
    for (const file of out.split('\0').filter(Boolean)) {
      const match = /^templates\/games\/([^/]+)\/index\.html$/.exec(file);
      if (!match) continue;
      const id = match[1];
      // Only treat as a newly added template if it had no game.json in base either
      const existedInBase = (() => {
        try {
          execFileSync('git', ['cat-file', '-e', `${baseSha}:./templates/games/${id}/game.json`], {
            cwd: repoRoot,
            stdio: 'ignore',
          });
          return true;
        } catch {
          return false;
        }
      })();
      if (!existedInBase) added.add(id);
    }
  } catch {
    // Shallow clone or non-git temp dir: fall back to manifest + opt-in strict enforcement.
  }
  return added;
}

function isTopEarningCard(card: Record<string, unknown>): boolean {
  const tags = Array.isArray(card.tags) ? card.tags : [];
  const badges = Array.isArray(card.badges) ? card.badges : [];
  return tags.some((t) => typeof t === 'string' && /TOP赚钱|top-earning/i.test(t))
    || badges.some((b) => typeof b === 'string' && /top-earning/i.test(b));
}

export async function checkGameTemplateSdk(options: {
  repoRoot?: string;
  templatesRoot?: string;
  baselinePath?: string;
  baseSha?: string;
  onlyTemplates?: readonly string[];
  forceStrict?: boolean;
} = {}): Promise<TemplateSdkCheckSummary> {
  const repoRoot = options.repoRoot ?? process.cwd();
  const templatesRoot = options.templatesRoot ?? path.join(repoRoot, 'templates/games');
  const baselinePath = options.baselinePath ?? path.join(repoRoot, 'templates/game-sdk-baseline.json');

  const baseline = await readGameSdkBaseline(baselinePath);
  const baselineSet = new Set(baseline.templates);
  const newlyAdded = detectNewlyAddedTemplates(repoRoot, options.baseSha);

  const allDirs = (await readdir(templatesRoot)).filter((name) => !name.startsWith('.')).sort();
  const dirSet = new Set(allDirs);
  const findings: TemplateSdkFinding[] = [];

  for (const id of baseline.templates) {
    if (!dirSet.has(id)) {
      findings.push({
        id,
        code: 'TPL_SDK_ORPHAN',
        severity: 'error',
        path: path.relative(repoRoot, baselinePath),
        line: 1,
        message: `Baseline template "${id}" does not exist under templates/games/.`,
      });
    } else if (!isListedGameTemplate(id)) {
      findings.push({
        id,
        code: 'TPL_SDK_WITHDRAWN',
        severity: 'error',
        path: path.relative(repoRoot, baselinePath),
        line: 1,
        message: `Withdrawn template "${id}" should not be listed in game-sdk-baseline.json.`,
      });
    }
  }

  const targetIds = options.onlyTemplates?.length
    ? [...new Set(options.onlyTemplates)].sort()
    : allDirs;

  let sourceTemplates = 0;
  let topEarningSourceTemplates = 0;
  let topEarningBaselineTemplates = 0;
  const strictChecked: string[] = [];

  for (const id of targetIds) {
    const dir = path.join(templatesRoot, id);
    const st = await lstat(dir).catch(() => null);
    if (!st?.isDirectory()) {
      if (options.onlyTemplates?.length) {
        findings.push({
          id,
          code: 'TPL_SDK_MISSING',
          severity: 'error',
          path: `templates/games/${id}`,
          line: 1,
          message: `Template directory not found: templates/games/${id}`,
        });
      }
      continue;
    }

    const cardPath = path.join(dir, 'game.json');
    if (!(await fileExists(cardPath))) continue;
    const card = JSON.parse(await readFile(cardPath, 'utf8')) as Record<string, unknown>;
    const isPlayableAd = card.playableAd === true;
    const isTopEarning = isTopEarningCard(card);

    // Validate `game.json` `ads` / `sdk.ads` whenever declared
    const rawSdk = card.sdk && typeof card.sdk === 'object' && !Array.isArray(card.sdk)
      ? (card.sdk as Record<string, unknown>)
      : null;
    const rawAds = rawSdk?.ads ?? card.ads;
    if (rawAds !== undefined && rawAds !== null) {
      if (isPlayableAd) {
        findings.push({
          id,
          code: 'TPL_SDK_PLAYABLE_ADS',
          severity: 'error',
          path: `templates/games/${id}/game.json`,
          line: 1,
          message: 'Buy-side playableAd templates must not declare ads.placements in game.json.',
        });
      } else {
        const validated = validateGameAdsManifest(rawAds);
        if (validated.ok === false) {
          for (const err of validated.errors) {
            findings.push({
              id,
              code: 'TPL_SDK_MANIFEST',
              severity: 'error',
              path: `templates/games/${id}/game.json`,
              line: 1,
              message: err,
            });
          }
        }
      }
    }

    const indexPath = path.join(dir, 'index.html');
    if (!(await fileExists(indexPath))) {
      if (baselineSet.has(id)) {
        findings.push({
          id,
          code: 'TPL_SDK_NO_SOURCE',
          severity: 'error',
          path: `templates/games/${id}`,
          line: 1,
          message: `Baseline template "${id}" has no local index.html source to verify.`,
        });
      }
      continue;
    }

    sourceTemplates += 1;
    if (isTopEarning) topEarningSourceTemplates += 1;
    if (baselineSet.has(id) && isTopEarning) topEarningBaselineTemplates += 1;

    const indexHtml = await readFile(indexPath, 'utf8');
    const moduleSources = await collectTemplateJsFiles(dir);
    const adsManifest = readGameAdsManifest(card);
    const isNewlyAddedRegular = newlyAdded.has(id) && !isPlayableAd && isListedGameTemplate(id);
    const isStrict = Boolean(
      options.forceStrict
      || baselineSet.has(id)
      || (adsManifest !== null && !isPlayableAd)
      || isNewlyAddedRegular,
    );

    if (isNewlyAddedRegular && !baselineSet.has(id)) {
      findings.push({
        id,
        code: 'TPL_SDK_ENROLL',
        severity: 'error',
        path: path.relative(repoRoot, baselinePath),
        line: 1,
        message: `Newly added regular template "${id}" must integrate OpenDesignGameSDK and be enrolled in templates/game-sdk-baseline.json.`,
      });
    }

    if (baselineSet.has(id) && isPlayableAd) {
      findings.push({
        id,
        code: 'TPL_SDK_PLAYABLE_BASELINE',
        severity: 'error',
        path: path.relative(repoRoot, baselinePath),
        line: 1,
        message: `Playable ad template "${id}" must not be listed in game-sdk-baseline.json.`,
      });
    }

    const lint = lintGameAds({
      moduleSources,
      indexHtml,
      manifest: card,
      target: isStrict ? 'portal' : 'default',
    });

    if (isPlayableAd && (lint.stats.rewardedCalls + lint.stats.interstitialCalls + lint.stats.bannerCalls > 0)) {
      findings.push({
        id,
        code: 'TPL_SDK_PLAYABLE_ADS',
        severity: 'error',
        path: `templates/games/${id}/index.html`,
        line: 1,
        message: 'Buy-side playableAd templates must not call OpenDesignGameSDK.ads.*.',
      });
    }

    const pushDiag = (d: GameAdsLintDiagnostic, severity: 'error' | 'warning') => {
      findings.push({
        id,
        code: d.code,
        severity,
        path: `templates/games/${id}/${d.path}`,
        line: d.line,
        message: `${d.message} Fix: ${d.fix}`,
      });
    };

    for (const d of lint.diagnostics) {
      if (isStrict) {
        // Strict templates must have zero errors AND zero warnings (AD001-AD004, SDK001-SDK002).
        pushDiag(d, 'error');
      } else if (d.severity === 'error') {
        // All legacy templates must still pass global hard errors (AD001-AD003).
        pushDiag(d, 'error');
      }
    }

    if (isStrict) {
      strictChecked.push(id);
      const inlineScripts = extractExecutableScriptTags(indexHtml)
        .filter((tag) => !/\bsrc\s*=/i.test(tag.attrs))
        .map((tag) => {
          const raw = indexHtml.slice(tag.openEnd, tag.end);
          const closeIdx = raw.search(/<\/script\s*>/i);
          return closeIdx >= 0 ? raw.slice(0, closeIdx) : raw;
        })
        .filter((code) => code.trim().length > 0);
      const scanSources = [...moduleSources.values(), ...inlineScripts];
      const hooks = scanStrictSdkHooks(scanSources);

      if (!hooks.hasInit) {
        findings.push({
          id,
          code: 'TPL_SDK_INIT',
          severity: 'error',
          path: `templates/games/${id}/index.html`,
          line: 1,
          message: 'Strict SDK template must call window.OpenDesignGameSDK?.init?.() during startup.',
        });
      }
      if (!hooks.hasStorage) {
        findings.push({
          id,
          code: 'TPL_SDK_STORAGE',
          severity: 'error',
          path: `templates/games/${id}/index.html`,
          line: 1,
          message: 'Strict SDK template must route persistence through window.OpenDesignGameSDK?.storage (getJson/setJson or get/set).',
        });
      }
      if (!hooks.hasAudioChange) {
        findings.push({
          id,
          code: 'TPL_SDK_AUDIO_HOOK',
          severity: 'error',
          path: `templates/games/${id}/index.html`,
          line: 1,
          message: 'Strict SDK template must subscribe to window.OpenDesignGameSDK?.platform?.onAudioChange?.(...).',
        });
      }
      if (!hooks.hasPauseChange) {
        findings.push({
          id,
          code: 'TPL_SDK_PAUSE_HOOK',
          severity: 'error',
          path: `templates/games/${id}/index.html`,
          line: 1,
          message: 'Strict SDK template must subscribe to window.OpenDesignGameSDK?.platform?.onPauseChange?.(...).',
        });
      }
      if (adsManifest) {
        for (const placement of adsManifest.placements) {
          if (!hooks.calledPlacements.has(placement.id)) {
            findings.push({
              id,
              code: 'TPL_SDK_UNUSED_PLACEMENT',
              severity: 'error',
              path: `templates/games/${id}/game.json`,
              line: 1,
              message: `Declared ad placement "${placement.id}" (${placement.kind}) in game.json is never invoked in template source.`,
            });
          }
        }
      }
    }
  }

  return {
    totalTemplates: allDirs.length,
    sourceTemplates,
    topEarningSourceTemplates,
    baselineTemplates: baseline.templates.length,
    topEarningBaselineTemplates,
    strictChecked,
    findings,
  };
}

function parseCliArgs(argv: string[]) {
  let baseSha: string | undefined = process.env.BASE_SHA;
  let report = false;
  let forceStrict = false;
  const onlyTemplates: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--base') {
      baseSha = argv[++i];
    } else if (arg === '--report') {
      report = true;
    } else if (arg === '--strict') {
      forceStrict = true;
    } else if (arg === '--template') {
      const id = argv[++i];
      if (!id) throw new Error('Expected template id after --template');
      onlyTemplates.push(id);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { baseSha, report, forceStrict, onlyTemplates };
}

if (isMain(import.meta.url)) {
  const { baseSha, report, forceStrict, onlyTemplates } = parseCliArgs(process.argv.slice(2));
  const summary = await checkGameTemplateSdk({ baseSha, forceStrict, onlyTemplates });
  const errors = summary.findings.filter((f) => f.severity === 'error');
  const pct = summary.sourceTemplates
    ? ((summary.baselineTemplates / summary.sourceTemplates) * 100).toFixed(1)
    : '0.0';
  const topPct = summary.topEarningSourceTemplates
    ? ((summary.topEarningBaselineTemplates / summary.topEarningSourceTemplates) * 100).toFixed(1)
    : '0.0';

  if (report || errors.length === 0) {
    console.log(
      `Game template SDK check: ${summary.strictChecked.length} strict verified, `
      + `${summary.baselineTemplates}/${summary.sourceTemplates} (${pct}%) in-repo templates enrolled, `
      + `${summary.topEarningBaselineTemplates}/${summary.topEarningSourceTemplates} (${topPct}%) TOP赚钱 enrolled.`,
    );
  }
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`[${err.code}] ${err.path}:${err.line} (${err.id}) ${err.message}`);
    }
    process.exitCode = 1;
  }
}
