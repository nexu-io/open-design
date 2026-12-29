/**
 * Pure environment, automation, and local-dev-port telemetry guards.
 * Strictly erasable TypeScript with zero Node-only imports so both server and web can share it.
 */

const LOOPBACK_HOSTS = /* @__PURE__ */ new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const AUTOMATED_USER_AGENT_RE =
  /\b(?:HeadlessChrome|Playwright|Puppeteer|PhantomJS|SlimerJS|Selenium|WebDriver|Cypress)\b/i;

export function isTelemetryForceDisabled(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  const rawTelemetry = env.OPENTV_TELEMETRY?.trim().toLowerCase();
  if (rawTelemetry === '0' || rawTelemetry === 'false' || rawTelemetry === 'off') {
    return true;
  }
  const dnt = env.DO_NOT_TRACK?.trim().toLowerCase();
  if (dnt === '1' || dnt === 'true') {
    return true;
  }
  return false;
}

export function isAutomatedTestRuntime(
  env: Readonly<Record<string, string | undefined>>,
  execArgv: readonly string[] = [],
): boolean {
  if (env.NODE_ENV?.trim().toLowerCase() === 'test') return true;
  if (env.OPENTV_TEST_MODE?.trim() === '1') return true;
  if (env.NODE_TEST_CONTEXT) return true;
  if (env.JEST_WORKER_ID) return true;
  if (env.VITEST || env.TEST_WORKER_INDEX) return true;
  if (env.PLAYWRIGHT_TEST || env.PLAYWRIGHT_WORKER_INDEX || env.PW_TEST_SOURCE_TRANSFORM) {
    return true;
  }
  const ci = env.CI?.trim().toLowerCase();
  if (ci === '1' || ci === 'true') return true;
  return execArgv.some((arg) => arg === '--test' || arg.startsWith('--test-'));
}

export function isDevModeTelemetryDisabled(
  env: Readonly<Record<string, string | undefined>>,
  argv: readonly string[] = [],
  environment?: string | null,
  bundled = false,
): boolean {
  const effectiveEnv =
    environment !== undefined
      ? environment
      : (() => {
          const v = env.OPENTV_TRACERT_ENV?.trim().toLowerCase();
          if (!v || v === 'prod' || v === 'production') return 'prod';
          return v === 'test' ? 'test' : null;
        })();
  if (effectiveEnv === 'test') return false;
  if (env.OPENTV_DESKTOP_PACKAGED === '0') return true;
  if (!bundled && (env.NODE_ENV?.trim().toLowerCase() === 'development' || env.OPENTV_DESKTOP_APP === '1')) {
    return true;
  }
  const rawDev = env.OPENTV_DEV_MODE?.trim().toLowerCase();
  return rawDev === '1' || rawDev === 'true' || argv.includes('--dev');
}

export function isAutomatedUserAgent(userAgent?: string | null): boolean {
  if (typeof userAgent !== 'string') return false;
  const trimmed = userAgent.trim();
  if (!trimmed) return false;
  return AUTOMATED_USER_AGENT_RE.test(trimmed);
}

/**
 * Detects loopback Vite dev/preview ports (`5173-5199` and `4173`) from a host or URL.
 * Intentionally excludes OpenTV's default port (`41730`) and arbitrary ephemeral ports.
 */
export function isLocalDevPortHost(hostOrUrl?: string | null): boolean {
  if (typeof hostOrUrl !== 'string') return false;
  const trimmed = hostOrUrl.trim();
  if (!trimmed) return false;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    // fail-open: malformed host or origin header cannot match a loopback dev port.
    return false;
  }
  if (!parsed.port) return false;
  const hostname = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) return false;
  const port = Number(parsed.port);
  if (!Number.isInteger(port)) return false;
  return (port >= 5173 && port <= 5199) || port === 4173;
}
