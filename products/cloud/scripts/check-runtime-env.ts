import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMain } from '../shared/entry.ts';
import { ENV_KEYS, RuntimeEnv } from '../shared/runtime-env.ts';

const root = fileURLToPath(new URL('../', import.meta.url));

/** The one module allowed to name registered variables directly. */
const OWNER = 'shared/runtime-env.ts';

/**
 * Code outside the application processes. These files run on their own, so they cannot import
 * the class; they read the registered names directly.
 */
const EXEMPT_PREFIXES: Record<string, string> = {
  'library/skills/': 'Skill scripts are distributed to Agent hosts and run outside the application.',
  'skills/': 'Skill scripts are distributed to Agent hosts and run outside the application.',
  'desktop/scripts/': 'Desktop build and release scripts are configured by CI, not at run time.',
  '.github/': 'CI workflows and their scripts configure the processes they start.',
  'services/opendesign-api/': 'Independent opendesign-api sub-service runs in its own container and cannot import opengame shared/runtime-env.ts.',
  'services/opentv-api/': 'Independent OpenTV backend service with its own runtime environment contract.',
  'packages/opentv-studio/': 'Independent OpenTV frontend package with its own Vite environment contract.',
  'packages/opentv-shared/': 'Pure shared OpenTV domain package with its own environment definitions.',
  'services/workflow-apps-api/': 'Independent Workflow Apps backend service runs in its own container with its own runtime environment contract.',
  'packages/workflow-apps-web/': 'Independent Workflow Apps frontend package with its own Vite environment contract.',
  'packages/cloud-amr-kit/': 'Shared cloud auth and AMR kit consumed by standalone services outside the host runtime.',
};

/** Files that still access a registered variable directly, with the reason. Only shrink this list. */
const PENDING: Record<string, string> = {};

/**
 * Application process environment names retired by OPEND-6019, with their replacements.
 */
export const RETIRED_NAMES: Readonly<Record<string, string>> = {
  MOTION_ACCOUNT_DIR: 'APP_ACCOUNT_DIR',
  MOTION_ALLOWED_HOSTS: 'APP_ALLOWED_HOSTS',
  MOTION_BACKEND_PORT: 'APP_DEV_BACKEND_PORT',
  MOTION_BIND_HOST: 'APP_BIND_HOST',
  MOTION_BROWSER_PATH: 'APP_BROWSER_PATH',
  MOTION_CONTAINER_NAME: 'APP_CONTAINER_NAME',
  MOTION_DATA_DIR: 'APP_DATA_DIR',
  MOTION_DEPLOYMENT_MODE: 'APP_DEPLOYMENT_MODE',
  MOTION_DESKTOP_API_URL: 'APP_DESKTOP_API_URL',
  MOTION_DESKTOP_APP: 'APP_DESKTOP_APP',
  MOTION_DESKTOP_CHANNEL: 'APP_DESKTOP_CHANNEL',
  MOTION_DESKTOP_DEV_URL: 'APP_DESKTOP_DEV_URL',
  MOTION_DESKTOP_FORCE_SIGNIN: 'APP_DESKTOP_FORCE_SIGNIN',
  MOTION_DESKTOP_LOG_DIR: 'APP_DESKTOP_LOG_DIR',
  MOTION_DESKTOP_STUDIO_URL: 'APP_DESKTOP_STUDIO_URL',
  MOTION_DESKTOP_UPDATE_URL: 'APP_DESKTOP_UPDATE_URL',
  MOTION_DEV_BACKEND_PROXY: 'APP_DEV_BACKEND_PROXY',
  MOTION_DISABLE_LOCAL_DIRECT: 'APP_DISABLE_LOCAL_DIRECT',
  MOTION_HEADLESS: 'APP_HEADLESS',
  MOTION_LINUX_NATIVE_FRAME: 'APP_LINUX_NATIVE_FRAME',
  MOTION_MCP_REQUIRE_AUTH: 'APP_MCP_REQUIRE_AUTH',
  MOTION_NODE_BINARY: 'APP_NODE_BINARY',
  MOTION_OPEN_BROWSER: 'APP_OPEN_BROWSER',
  MOTION_PARENT_PID: 'APP_PARENT_PID',
  MOTION_PUBLIC_ORIGIN: 'APP_PUBLIC_ORIGIN',
  MOTION_SHARED_EDITOR: 'APP_SHARED_EDITOR',
  MOTION_TEMPLATE_ENV: 'APP_TEMPLATE_ENV',
  MOTION_TEMPLATE_LOCALE: 'APP_TEMPLATE_LOCALE',
  MOTION_TEMPLATE_RESOURCE_ID: 'APP_TEMPLATE_RESOURCE_ID',
  MOTION_TEMPLATE_SOURCE: 'APP_TEMPLATE_SOURCE',
  MOTION_VITE_PORT: 'APP_DEV_VITE_PORT',
  OM_BRIDGE_RUN_ID: 'APP_BRIDGE_RUN_ID',
  OM_BRIDGE_SERVER: 'APP_BRIDGE_SERVER',
  OM_BRIDGE_TOKEN: 'APP_BRIDGE_TOKEN',
  OM_BRIDGE_TOOLS_B64: 'APP_BRIDGE_TOOLS_B64',
  OM_CLOUD_SHARE_VIEWER_ORIGIN: 'APP_CLOUD_SHARE_VIEWER_ORIGIN',
  OM_MCP_TOKEN: 'APP_MCP_TOKEN',
  OM_MCP_URL: 'APP_MCP_URL',
  OPENGAME_PRISM_BUNDLE_INDEX: 'APP_PRISM_BUNDLE_INDEX',
  OPENGAME_PRISM_CACHE_DIR: 'APP_PRISM_CACHE_DIR',
  OPENGAME_PRISM_ENV: 'APP_PRISM_ENV',
  OPENGAME_PRISM_INTERNAL_ORIGIN: 'APP_PRISM_INTERNAL_ORIGIN',
  OPENGAME_PRISM_TEMPLATE_DIR: 'APP_PRISM_TEMPLATE_DIR',
  OPENMOTION_ACCOUNT_CLI: 'APP_ACCOUNT_CLI',
  OPENMOTION_AUTO_UPDATE: 'APP_AUTO_UPDATE',
  OPENMOTION_CAPABILITY_CONFIG_URL: 'APP_CAPABILITY_CONFIG_URL',
  OPENMOTION_CLOUD_TRACKING_FULL: 'APP_CLOUD_TRACKING_FULL',
  OPENMOTION_CODEX_SOCKET: 'APP_CODEX_SOCKET',
  OPENMOTION_CONNECT_DATA_DIR: 'APP_CONNECT_DATA_DIR',
  OPENMOTION_DEPLOYMENT_MODE: 'APP_DEPLOYMENT_MODE',
  OPENMOTION_DESKTOP_ALLOWED_ENV_DOMAINS: 'APP_DESKTOP_ALLOWED_ENV_DOMAINS',
  OPENMOTION_DESKTOP_DEVTOOLS: 'APP_DESKTOP_DEVTOOLS',
  OPENMOTION_DESKTOP_SENTRY_DSN: 'APP_DESKTOP_SENTRY_DSN',
  OPENMOTION_DSH_HOME: 'APP_DSH_HOME',
  OPENMOTION_DSH_PORT: 'APP_DSH_PORT',
  OPENMOTION_EDITOR_LOCK_FD: 'APP_EDITOR_LOCK_FD',
  OPENMOTION_FONTS_DIR: 'APP_FONTS_DIR',
  OPENMOTION_GEOIP: 'APP_GEOIP',
  OPENMOTION_HOST_AGENT: 'APP_HOST_AGENT',
  OPENMOTION_LLM_TRACE_SAMPLE_RATE: 'APP_LLM_TRACE_SAMPLE_RATE',
  OPENMOTION_ONBOARDING_LANGUAGE: 'APP_ONBOARDING_LANGUAGE',
  OPENMOTION_POSTHOG_HOST: 'APP_POSTHOG_HOST',
  OPENMOTION_POSTHOG_KEY: 'APP_POSTHOG_KEY',
  OPENMOTION_POSTHOG_TOKEN: 'APP_POSTHOG_TOKEN',
  OPENMOTION_PRODUCT: 'APP_PRODUCT',
  OPENMOTION_SKIP_PUBLIC_SKILL: 'APP_SKIP_PUBLIC_SKILL',
  OPENMOTION_STUDIO_BACKEND: 'APP_DEV_STUDIO_BACKEND',
  OPENMOTION_TELEMETRY: 'APP_TELEMETRY',
  OPENMOTION_TEMPLATE_CARDS: 'APP_TEMPLATE_CARDS',
  OPENMOTION_TRACERT_ENDPOINT: 'APP_TRACERT_ENDPOINT',
  OPENMOTION_TRACERT_SPM_A: 'APP_TRACERT_SPM_A',
  OPENMOTION_TRACKING_ENABLED: 'APP_TRACKING_ENABLED',
  OPENMOTION_TRACKING_ENV: 'APP_TRACKING_ENV',
  OPENMOTION_TRACKING_INSTALLATION_ID: 'APP_TRACKING_INSTALLATION_ID',
  OPENMOTION_TRACKING_TEST_RUN_ID: 'APP_TRACKING_TEST_RUN_ID',
  OPENMOTION_TRIPO_API_KEY: 'APP_TRIPO_API_KEY',
  OPENMOTION_TRIPO_BASE_URL: 'APP_TRIPO_BASE_URL',
  OPENMOTION_TRIPO_ENABLED: 'APP_TRIPO_ENABLED',
  OPENMOTION_TRIPO_KEY_FILE: 'APP_TRIPO_KEY_FILE',
  OPENMOTION_TRIPO_TIMEOUT_MS: 'APP_TRIPO_TIMEOUT_MS',
  OPENMOTION_UPDATE_BRANCH: 'APP_UPDATE_BRANCH',
  OPENMOTION_UPDATE_CHECK_INTERVAL_MS: 'APP_UPDATE_CHECK_INTERVAL_MS',
  OPENMOTION_UPDATE_REMOTE: 'APP_UPDATE_REMOTE',
  OPENMOTION_WORLD_API_KEY: 'APP_WORLD_API_KEY',
  OPENMOTION_WORLD_BASE_URL: 'APP_WORLD_BASE_URL',
  OPENMOTION_WORLD_ENABLED: 'APP_WORLD_ENABLED',
  OPENMOTION_WORLD_KEY_FILE: 'APP_WORLD_KEY_FILE',
};

/** Historical records that describe the old names on purpose. */
const RETIRED_NAME_EXEMPT = new Set(['docs/product/changes.md', 'docs/templates/legacy-npm-install.md', 'scripts/check-runtime-env.ts']);

/**
 * Retired names a file may still name on purpose. Local installations keep reading the legacy data
 * directory (see `adoptLegacyDataDir`), and the shipped MCP configuration forwards it from the host.
 */
const RETIRED_NAME_ALLOWED: Readonly<Record<string, readonly string[]>> = {
  'shared/runtime-env.ts': ['MOTION_DATA_DIR'],
  '.mcp.json': ['MOTION_DATA_DIR'],
  'tests/legacy-data-dir.test.ts': ['MOTION_DATA_DIR'],
};

const SKIP_DIRECTORIES = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', '.git']);
const TEST_DIRECTORY = /(?:^|\/)(?:tests?|fixtures)\//;
const DOCS = /^docs\/|\.md$/;
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js|json|ya?ml|pl|py|sh|md)$|^Dockerfile|^\.env/;
const CODE_FILE = /\.(?:ts|tsx|mts|cts|mjs|cjs|js)$/;
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * `envOnly` matches reads and writes through an `env` object. The full pattern also matches object
 * keys and quoted names, which is how child process environments and name lists are written.
 */
function accessPattern(names: readonly string[], envOnly: boolean): RegExp {
  const alternatives = names.map(escape).join('|');
  const patterns = [
    `\\benv(?:\\?\\.|\\.)(${alternatives})\\b`,
    `\\benv\\[\\s*['"\`](${alternatives})['"\`]\\s*\\]`,
  ];
  // Member access on any object (`envVars.NAME`, `options.environment?.NAME`) outside the cloud stack.
  if (!envOnly) patterns.push(`(?:\\?\\.|\\.)(${alternatives})\\b`);
  if (!envOnly) patterns.push(`(?:^|[^\\w.$])(${alternatives})\\s*:(?!:)`, `['"\`](${alternatives})['"\`]`);
  return new RegExp(patterns.join('|'), 'g');
}

/**
 * The cloud stack reads its settings once through `src/infra/config.ts`; elsewhere under `src/`
 * these names are fields of that configuration object, not environment variables.
 */
const CONFIG_OBJECT_PREFIX = 'src/';

// The deployed prism-dev secret belongs to GitHub. Only its workflow binding and documented
// secret reference may name it. All process environment keys still use the runtime contract.
const prismOriginSecret = 'secrets.OPENGAME_PRISM_INTERNAL_ORIGIN';
const prismOriginBinding = `${RuntimeEnv.nameOf('prismInternalOrigin')}: \${{ ${prismOriginSecret} }}`;

function runtimeNamesInLine(file: string, line: string): string {
  if (file === '.github/workflows/deploy-game-templates-dev.yml' && line.trim() === prismOriginBinding) return '';
  if (file === 'docs/repository-storage.md') return line.replaceAll(`\`${prismOriginSecret}\``, '');
  return line;
}

/** Drops comments so documentation can name a variable. */
function codeOf(line: string): string {
  const trimmed = line.trimStart();
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return '';
  return line.replace(/\s\/\/\s.*$/, '');
}

async function* sourceFiles(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && !['.github', '.env.development', '.env.example', '.mcp.json'].includes(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRECTORIES.has(entry.name)) yield* sourceFiles(full);
    } else if (entry.isFile() && SOURCE_FILE.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      yield full;
    }
  }
}

export type RuntimeEnvViolation = { file: string; line: number; name: string; retired?: boolean };

/** Direct accesses to registered variables outside the class, excluding exempt and pending files. */
export async function findRuntimeEnvViolations(directory = root): Promise<RuntimeEnvViolation[]> {
  const names = ENV_KEYS.map(key => RuntimeEnv.nameOf(key));
  const fullPattern = accessPattern(names, false);
  const envPattern = accessPattern(names, true);
  const retiredPattern = new RegExp(`\\b(${Object.keys(RETIRED_NAMES).map(escape).join('|')})\\b`, 'g');
  const violations: RuntimeEnvViolation[] = [];
  for await (const full of sourceFiles(directory)) {
    const file = path.relative(directory, full).split(path.sep).join('/');
    const lines = (await readFile(full, 'utf8')).split('\n');
    if (!RETIRED_NAME_EXEMPT.has(file)) {
      lines.forEach((line, index) => {
        for (const match of runtimeNamesInLine(file, line).matchAll(retiredPattern)) {
          if (RETIRED_NAME_ALLOWED[file]?.includes(match[1])) continue;
          violations.push({ file, line: index + 1, name: match[1], retired: true });
        }
      });
    }
    // Direct access to current names: application code only (not tests, docs or configuration files).
    if (!CODE_FILE.test(file) || TEST_FILE.test(file) || TEST_DIRECTORY.test(file) || DOCS.test(file)) continue;
    if (file === OWNER || file === 'scripts/check-runtime-env.ts' || file in PENDING) continue;
    if (Object.keys(EXEMPT_PREFIXES).some(prefix => file.startsWith(prefix))) continue;
    const pattern = file.startsWith(CONFIG_OBJECT_PREFIX) ? envPattern : fullPattern;
    lines.forEach((line, index) => {
      for (const match of codeOf(line).matchAll(pattern)) {
        const name = match.slice(1).find(Boolean);
        if (name) violations.push({ file, line: index + 1, name });
      }
    });
  }
  return violations;
}

export async function checkRuntimeEnv(): Promise<void> {
  const current = new Set<string>();
  for (const key of ENV_KEYS) {
    const name = RuntimeEnv.nameOf(key);
    assert.ok(!current.has(name), `${name} is registered twice in ${OWNER}.`);
    current.add(name);
    assert.match(name, /^(?:APP_[A-Z0-9_]+|PORT|HOST)$/, `${key} must use the APP_ prefix or a standard name.`);
  }
  const violations = await findRuntimeEnvViolations();
  assert.equal(
    violations.length,
    0,
    `Read and write these environment variables through shared/runtime-env.ts, using their current names:\n${violations
      .map(item => `  ${item.file}:${item.line} ${item.name}${item.retired ? ` (retired; use ${RETIRED_NAMES[item.name]})` : ''}`)
      .join('\n')}`,
  );
}

if (isMain(import.meta.url)) {
  await checkRuntimeEnv();
  console.log('Runtime environment variables are only accessed through shared/runtime-env.ts.');
}
