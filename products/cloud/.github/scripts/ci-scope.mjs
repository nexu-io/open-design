import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { checkDocument } from '../../scripts/check-readme-resources.mjs';
import { validateMediaManifest } from '../../shared/repository-media.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const PROTECTED_PR_BASES = new Set(['main', 'cloud/main', 'pilot/mfe']);

const presentationDocs = new Set([
  'README.md', 'README.zh-CN.md', 'README.REVERSE-ENGINEERING.md',
  'docs/README.md', 'docs/README.zh-CN.md', 'docs/README.ja.md',
]);

const nonProductMetadata = file => (
  file === '.github/CODEOWNERS'
  || file === '.github/PULL_REQUEST_TEMPLATE.md'
  || file.startsWith('.github/ISSUE_TEMPLATE/')
  || file.startsWith('.github/PULL_REQUEST_TEMPLATE/')
  || file === 'CONTRIBUTING.md'
  || file === 'CONTRIBUTING.zh-CN.md'
  || file === 'CHANGELOG.md'
  || file === 'LICENSE'
);

const RESOLVE_EXTS = [
  '', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.json', '.css',
  '/index.ts', '/index.tsx', '/index.js', '/index.jsx', '/index.mjs',
];
const IMPORT_SPEC_RE = /(?:^|[\s;])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g;
const HOST_MAPPING_FROM_RE = /\bfrom\s*:\s*['"]([^'"]+)['"]/g;
const gameClosureCache = new Map();

function resolveGameImport(repoRoot, fromAbs, rawSpec) {
  const spec = rawSpec.split(/[?#]/, 1)[0];
  if (!spec) return null;
  let base = null;
  if (spec.startsWith('.')) {
    base = path.resolve(path.dirname(fromAbs), spec);
  } else if (spec === '@openmotion/observability') {
    base = path.resolve(repoRoot, 'packages/observability/index.ts');
  } else if (spec.startsWith('@openmotion/observability/')) {
    base = path.resolve(repoRoot, 'packages/observability', `${spec.slice('@openmotion/observability/'.length)}.ts`);
  } else if (spec.startsWith('/design-system/')) {
    base = path.resolve(repoRoot, 'packages/design-system', spec.slice('/design-system/'.length));
  } else if (spec === 'canvas') {
    base = path.resolve(repoRoot, 'studio/src/shims/canvasBrowserStub.js');
  } else {
    return null;
  }
  const stripped = base.replace(/\.[cm]?js$/, '');
  for (const candidate of [base, ...RESOLVE_EXTS.map(ext => stripped + ext), ...RESOLVE_EXTS.map(ext => base + ext)]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      const rel = path.relative(repoRoot, candidate).replaceAll('\\', '/');
      if (!rel.startsWith('..')) return rel;
    }
  }
  return null;
}

export function collectGamePackageClosure(repoRoot = REPO_ROOT) {
  if (gameClosureCache.has(repoRoot)) return gameClosureCache.get(repoRoot);
  const gameDir = path.join(repoRoot, 'packages/game');
  const visited = new Set();
  const queue = [];

  if (existsSync(gameDir) && statSync(gameDir).isDirectory()) {
    const walk = dir => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'out' || entry.name === 'build') continue;
        const abs = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(abs);
        } else if (/\.(?:[cm]?[jt]sx?|css)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
          const rel = path.relative(repoRoot, abs).replaceAll('\\', '/');
          if (!visited.has(rel)) {
            visited.add(rel);
            queue.push(rel);
          }
        }
      }
    };
    walk(gameDir);
  }

  while (queue.length > 0) {
    const rel = queue.shift();
    const abs = path.join(repoRoot, rel);
    if (!/\.(?:[cm]?[jt]sx?|css)$/.test(rel)) continue;
    let source = '';
    try {
      source = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }
    if (/^packages\/game\/src\/host\/[^/]+\/mappings\.ts$/.test(rel)) {
      for (const match of source.matchAll(HOST_MAPPING_FROM_RE)) {
        const mapped = match[1].replaceAll('\\', '/');
        if (!visited.has(mapped)) {
          visited.add(mapped);
          if (existsSync(path.join(repoRoot, mapped))) queue.push(mapped);
        }
      }
    }
    // `lazyPages.ts` is the Studio-wide lazy route registry (covered by `gamePackageStaticPath`);
    // do not transitively pull unrelated lazy studio host pages (e.g. TvStudioPage) into the Game closure.
    if (rel === 'studio/src/router/lazyPages.ts') continue;
    for (const match of source.matchAll(IMPORT_SPEC_RE)) {
      const spec = match[1] || match[2] || match[3];
      if (!spec) continue;
      const target = resolveGameImport(repoRoot, abs, spec);
      if (target && !visited.has(target)) {
        visited.add(target);
        queue.push(target);
      }
    }
  }

  gameClosureCache.set(repoRoot, visited);
  return visited;
}

const gamePackageStaticPath = file => (
  file.startsWith('packages/game/')
  || file.startsWith('packages/design-system/')
  || file.startsWith('studio/src/motion/game/')
  || file.startsWith('studio/src/super-agent/gamePublish/')
  || file.startsWith('studio/src/gameHostBoundary/')
  || file.startsWith('studio/src/router/')
  || file === 'studio/package.json'
  || file === 'studio/vite.config.ts'
  || file === 'studio/tsconfig.json'
  || file === 'package.json'
  || file === 'package-lock.json'
  || file === 'tsconfig.json'
  || file === '.node-version'
  || file === 'scripts/warp-npm-ci.mjs'
  || file === 'scripts/cloud-npm-ci.sh'
  || file === '.github/workflows/ci.yml'
  || file === '.github/scripts/ci-scope.mjs'
);

const gamePackagePath = (file, repoRoot = REPO_ROOT) => {
  if (gamePackageStaticPath(file)) return true;
  if (collectGamePackageClosure(repoRoot).has(file)) return true;
  // Fail closed when a shared/ module was deleted or does not exist in the current tree.
  if (file.startsWith('shared/') && !existsSync(path.join(repoRoot, file))) return true;
  return false;
};

// Strictly isolated OpenTV surfaces (enforced on every PR by tests/opentv-architecture-boundary.test.ts).
// Excludes packages/opentv-contracts/ because OpenGame MCP (gateway/pilot/pilot-tv-kernel.ts) imports it.
const opentvOnlyPath = file => (
  file.startsWith('services/opentv-api/')
  || file.startsWith('packages/opentv-studio/')
  || file.startsWith('packages/opentv-shared/')
);

// Cloud OpenDesign / OpenTV / SuperAgent Studio & cloud-only API backend surfaces that are
// validated by Source checks (typecheck:studio, typecheck:backend, typecheck:cloud,
// typecheck:opentv:cloud, test:opentv:cloud, Studio tests, design:test, plus fast cloud auth/kernel checks)
// and do not impact OpenGame local/CLI/game-engine runtime regressions.
// Protected branches (main, cloud/main, pilot/mfe) and all push runs still enforce full distribution.
const cloudStudioOnlyPath = file => (
  opentvOnlyPath(file)
  || file.startsWith('packages/opentv-contracts/')
  || file.startsWith('services/opendesign-api/')
  || file.startsWith('packages/opendesign-studio/')
  || file.startsWith('packages/opendesign-contracts/')
  || file.startsWith('packages/opendesign-cloud/')
  || file.startsWith('src/auth/')
  || file.startsWith('src/db/')
  || file === 'gateway/pilot/pilot-tv-kernel.ts'
  || file === 'src/services/workspace-service.ts'
  || (file.startsWith('src/services/opendesign-') && file !== 'src/services/opendesign-adapter.ts')
  || file.startsWith('src/services/tv-')
  || file === 'src/routes/workspaces.ts'
  || file.startsWith('src/routes/opendesign')
  || file.startsWith('src/routes/tv')
  || file.startsWith('src/routes/design')
  || file === 'shared/tv-studio-host.ts'
  || file === 'shared/workspace-switch-guard.ts'
  || file.startsWith('studio/src/opendesign/')
  || file.startsWith('studio/src/design/')
  || (
    file.startsWith('studio/src/super-agent/')
    && !file.startsWith('studio/src/super-agent/gamePublish/')
    // Imported directly by tests/account-cache-cross-tab-browser.mjs in distribution (runtime).
    && file !== 'studio/src/super-agent/superAgentClient.ts'
    && file !== 'studio/src/super-agent/useReadTaskResults.ts'
  )
  || file.startsWith('studio/src/i18n/')
  || file === 'studio/src/motion/AssetDesignCover.tsx'
  || file === 'studio/src/motion/StudioProjectsSection.tsx'
  || file === 'studio/src/motion/studioProjects.css'
  || file === 'studio/src/motion/TvStudioPage.tsx'
  || file === 'studio/src/pages/TvStudioPage.tsx'
  || file === 'studio/src/pages/__tests__/tvStudioHost.test.ts'
  || /^tests\/cloud\/[^/]+\.test\.[cm]?[jt]sx?$/.test(file)
  || file === 'docs/design-system.md'
  || file === 'AGENTS.md'
);

const cloudApiCheckPath = file => (
  file.startsWith('src/')
  // Modules the cloud API shares with the local runtime.
  || file.startsWith('shared/contracts/')
  || file === 'shared/byte-range.ts'
  || file === 'shared/flow-capabilities.ts'
  || file === 'shared/render-env.ts'
  || file === 'gateway/gateway-metrics.ts'
  || file === 'gateway/pilot/pilot-tv-kernel.ts'
  || file === 'gateway/pilot/pilot-tv-verifiers.ts'
  || file.startsWith('packages/opentv-contracts/')
  || file === 'shared/workspace-switch-guard.ts'
  || /^tests\/cloud\/[^/]+\.test\.[cm]?[jt]sx?$/.test(file)
);

const studioFullTriggerPath = file => (
  file === 'package.json'
  || file === 'package-lock.json'
  || file === '.node-version'
  || file === 'tsconfig.json'
  || file === 'studio/package.json'
  || file === 'studio/tsconfig.json'
  || file === 'studio/index.html'
  || file === 'studio/vite.config.ts'
  || file === 'studio/vitest.config.ts'
  || file === 'studio/vite-i18n-plugin.ts'
  || file === 'studio/vitest-i18n-global-setup.ts'
  || file === 'studio/src/test-setup.ts'
  // Shared modules (except small leaf helpers) and core i18n runtime modules are transitively
  // imported by ~580-618 Studio test files; running `vitest related` unsharded exceeds the 12m
  // Source checks timeout, so promote them to sharded `studio_mode=full`.
  || (file.startsWith('shared/') && file !== 'shared/tv-studio-host.ts' && file !== 'shared/workspace-switch-guard.ts')
  || file === 'studio/src/i18n/I18n.tsx'
  || file === 'studio/src/i18n/messages.ts'
  || file === 'studio/src/i18n/localePreference.ts'
  || file.startsWith('packages/design-system/')
  // packages/observability/browser.ts is transitively imported across the Studio test suite
  // (~600 files); promote to sharded `studio_mode=full` to stay within the 12m Source checks budget.
  || file.startsWith('packages/observability/')
  || file === 'scripts/warp-npm-ci.mjs'
  || file === 'scripts/cloud-npm-ci.sh'
  || file === '.github/workflows/ci.yml'
  || file === '.github/scripts/ci-scope.mjs'
  || file === '.github/scripts/run-changed-studio-tests.mjs'
);

const studioInputPath = file => (
  file.startsWith('studio/')
  || file.startsWith('shared/')
  || file.startsWith('tracking/')
  || file.startsWith('mcp-ui/')
  || file.startsWith('packages/opendesign-')
  || file.startsWith('packages/opentv-contracts/')
  || file.startsWith('packages/edit-core/')
  || file.startsWith('packages/multimodal-models/')
  || file.startsWith('packages/observability/')
  || file.startsWith('packages/design-system/')
  || file.startsWith('packages/game/')
);

// Exact transitive runtime dependency closure of tests/agent-cmd-shim.test.ts on Windows
// (cmd.exe / .cmd / PATHEXT), verified against Node stripTypeScriptTypes by tests/ci-scope.test.mjs.
// Unrelated gateway/cloud/*, shared/*, and tracking/* files are excluded on PRs;
// non-PR runs (push / workflow_dispatch) unconditionally enable windowsShim below.
const windowsShimFiles = new Set([
  'tests/agent-cmd-shim.test.ts',
  'gateway/agent-bridge-script.ts',
  'gateway/agent-discovery.ts',
  'gateway/agents.ts',
  'gateway/codex-path-tokens.ts',
  'gateway/network.ts',
  'gateway/public-address-error.ts',
  'gateway/super-agent-codex.ts',
  'gateway/super-agent-usage.ts',
  'shared/agent-quota.ts',
  'shared/agent-runtimes.ts',
  'shared/api-paths.ts',
  'shared/asset-library.ts',
  'shared/html-community.ts',
  'shared/lifecycle.ts',
  'shared/local-agents.ts',
  'shared/localized-html-community-copy.json',
  'shared/localized-html-community.ts',
  'shared/localized-model-hub.ts',
  'shared/monetization-gate.ts',
  'shared/pilot-errors.ts',
  'shared/registries/types.ts',
  'shared/runtime-env.ts',
  'shared/spa-routes.ts',
  'shared/studio-catalog.ts',
  'shared/template-attribution.ts',
  'shared/workspace-page-name.ts',
  'shared/workspace-url.ts',
  'tracking/core.ts',
  'tracking/design-tool-fields.ts',
  'tracking/host.ts',
  'tracking/media-tool-params.ts',
  'tracking/tool-field-enums.ts',
  'tracking/tool-fields.ts',
  'tracking/v2/attribution.ts',
  'tracking/v2/auth-journey-enums.ts',
  'tracking/v2/auth-journey.ts',
  'tracking/v2/client-enums.ts',
  'tracking/v2/contract.ts',
  'tracking/v2/enums.ts',
  'tracking/v2/legacyHooks.ts',
  'tracking/v2/page-event.ts',
  'tracking/v2/sha256.ts',
  'tracking/v2/turn-failure.ts',
  'package.json',
  'package-lock.json',
  '.node-version',
  '.github/workflows/ci.yml',
  '.github/scripts/ci-scope.mjs',
]);

const windowsShimPath = file => windowsShimFiles.has(file);

const dockerSmokePath = file => (
  file.startsWith('deploy/')
  || file === 'package.json'
  || file === 'package-lock.json'
  || file === 'server.ts'
  || file === 'preview.ts'
  || file === 'game-projects.ts'
  || file === 'scripts/warp-npm-ci.mjs'
  || file === 'scripts/cloud-npm-ci.sh'
  || file === 'scripts/runtime-lock.json'
  || file === '.github/workflows/ci.yml'
  || file === '.github/scripts/ci-scope.mjs'
  || file.startsWith('tests/compose-chromium-sandbox.')
  || /(?:^|\/)(?:[^/]*(?:chromium|sandbox|browser|playtest)[^/]*)\.[cm]?[jt]sx?$/i.test(file)
);

export function classifyChanges(files, { protectedTarget = false, repoRoot = REPO_ROOT } = {}) {
  const productFiles = files.filter(file => !file.startsWith('templates/games/') && file !== 'templates/game-sdk-baseline.json');
  const activeProductFiles = productFiles.filter(file => !presentationDocs.has(file) && !nonProductMetadata(file));
  const opentvOnly = !protectedTarget && activeProductFiles.length > 0 && activeProductFiles.every(opentvOnlyPath);
  const full = files.length === 0 || (activeProductFiles.length > 0 && !opentvOnly);
  const studioInputCount = files.filter(studioInputPath).length;
  const studioMode = !full
    ? 'none'
    : (protectedTarget || files.length === 0 || studioInputCount > 80 || files.some(studioFullTriggerPath))
      ? 'full'
      : studioInputCount > 0
        ? 'changed'
        : 'none';
  // Full Studio suite (~618 files) exceeds the 12m Source checks cap if left unsharded (studio_shards=1);
  // keep opengameRuntime enabled whenever studioMode === 'full' so Studio shards 1/2 + 2/2 across checks and runtime-core.
  const opengameRuntime = full && (
    protectedTarget
    || files.length === 0
    || studioMode === 'full'
    || !activeProductFiles.every(cloudStudioOnlyPath)
  );
  const cloudApiChecks = full && !opengameRuntime && activeProductFiles.some(cloudApiCheckPath);
  return {
    full,
    opentvOnly,
    opengameRuntime,
    cloudApiChecks,
    studioMode,
    maintainability: files.length === 0 || productFiles.some(file =>
      /\.[cm]?[jt]sx?$/.test(file) || /(?:^|\/)tsconfig(?:\.[^/]+)?\.json$/.test(file)
      || ['package.json', 'package-lock.json', 'knip.json'].includes(file) || file.startsWith('.github/maintainability/')
      || file === '.github/workflows/ci.yml'),
    documents: files.filter(file => presentationDocs.has(file)),
    gameRules: files.some(file => /^templates\/games\/.*\.(?:html?|[cm]?js|ts)$/.test(file)),
    dockerSmoke: full && (files.length === 0 || files.some(dockerSmokePath)),
    gamePackage: full && (files.length === 0 || files.some(file => gamePackagePath(file, repoRoot))),
    windowsShim: full && (files.length === 0 || files.some(windowsShimPath)),
  };
}

export function documentationContract(text) {
  const protectedLines = [];
  let fence = '';
  let section = 0;
  for (const line of text.split('\n')) {
    const heading = !fence && line.match(/^(#{1,6})\s+(.*)/);
    if (heading && heading[1].length <= section) section = 0;
    if (heading && /install|setup|quick.?start|安装|快速开始|インストール|セットアップ/i.test(heading[2])) section = heading[1].length;
    const marker = line.match(/^\s*(`{3,}|~{3,})/);
    if (fence || marker || section || /install|setup|\b(?:npm|npx|curl|powershell)\b/i.test(line)) protectedLines.push(line);
    if (marker) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = '';
    }
  }
  return protectedLines.join('\n');
}

export async function checkDocs(files) {
  const media = validateMediaManifest(JSON.parse(await readFile('repository-media.json', 'utf8')));
  for (const file of files) {
    if (!presentationDocs.has(file)) throw new Error(`Not a presentation document: ${file}`);
    await checkDocument(file, new Set(media.files.map(entry => entry.url)),
      new Map(media.files.map(entry => [entry.url, entry.bytes])));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === '--check-docs') {
    await checkDocs(JSON.parse(process.env.CHANGED_DOCS));
  } else {
    const baseRef = process.env.PR_BASE_REF || process.env.GITHUB_BASE_REF || '';
    const protectedTarget = process.env.GITHUB_EVENT_NAME !== 'pull_request' || PROTECTED_PR_BASES.has(baseRef);
    let scope = classifyChanges([], { protectedTarget });
    const base = process.env.GITHUB_EVENT_NAME === 'pull_request'
      ? execFileSync('git', ['rev-parse', 'HEAD^1'], { encoding: 'utf8' }).trim()
      : process.env.BASE_SHA;
    if (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' && /^[a-f0-9]{40}$/.test(base ?? '') && !/^0+$/.test(base)) {
      const available = spawnSync('git', ['cat-file', '-e', `${base}^{commit}`]).status === 0;
      const files = available ? execFileSync('git', ['diff', '--relative', '--name-only', '--no-renames', '-z', base, 'HEAD'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
        .split('\0').filter(Boolean) : [];
      scope = classifyChanges(files, { protectedTarget });
      const initialFull = scope.full;
      if (!scope.full) {
        for (const file of scope.documents) {
          const previous = spawnSync('git', ['show', `${base}:./${file}`], { encoding: 'utf8' });
          const current = await readFile(file, 'utf8').catch(error => {
            if (error.code === 'ENOENT') return '';
            throw error;
          });
          if (previous.status !== 0 || documentationContract(previous.stdout) !== documentationContract(current)) scope.full = true;
        }
      }
      if (scope.full && !initialFull) {
        scope.opentvOnly = false;
        scope.opengameRuntime = true;
        scope.cloudApiChecks = false;
        scope.studioMode = 'full';
        scope.dockerSmoke = true;
        scope.gamePackage = true;
        scope.windowsShim = true;
      }
      if (!scope.full && scope.documents.length) execFileSync('git', ['diff', '--check', base, 'HEAD', '--', ...scope.documents], { stdio: 'inherit' });
    }
    if (process.env.GITHUB_EVENT_NAME !== 'pull_request' && (scope.full || scope.opentvOnly)) {
      scope.full = true;
      scope.opentvOnly = false;
      scope.opengameRuntime = true;
      scope.cloudApiChecks = false;
      scope.studioMode = 'full';
      scope.dockerSmoke = true;
      scope.gamePackage = true;
      scope.windowsShim = true;
    }
    for (const [key, value] of Object.entries(scope)) {
      const encoded = typeof value === 'string' ? value : JSON.stringify(value);
      appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${encoded}\n`);
    }
    console.log(JSON.stringify(scope));
  }
}
