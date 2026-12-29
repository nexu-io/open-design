import { standaloneApiPrefix } from '../../../../packages/opentv-shared/api-prefix.ts';
import { loopbackFetch } from '../loopback-fetch.ts';
import { desktopEnvironment } from '../../../../packages/opentv-shared/api-environment.ts';
import type { OpenTvRuntimeState } from './runtime-state.ts';

export interface McpSession {
  profile?: 'stable' | 'candidate-prod' | 'candidate-test' | 'development';
  endpoint: string;
  token: string;
}

// Candidate and stable share the host installer but never the live HTTP bearer.
export function sessionProfile(session: McpSession | undefined, env: NodeJS.ProcessEnv): NonNullable<McpSession['profile']> {
  if (session?.profile) return session.profile;
  if (desktopEnvironment?.candidate || desktopEnvironment?.testChannel) {
    return desktopEnvironment.environment === 'test' ? 'candidate-test' : 'candidate-prod';
  }
  return env.OPENTV_DESKTOP_PACKAGED === '0' || env.OPENTV_DEV_MODE === '1' ? 'development' : 'stable';
}

export function runtimeSession(runtime: OpenTvRuntimeState | null): McpSession | undefined {
  if (runtime?.mcpToken && runtime.origin === 'http://127.0.0.1:' + runtime.port &&
      runtime.mcpUrl === runtime.origin + '/mcp') {
    return { endpoint: runtime.mcpUrl, token: runtime.mcpToken, profile: runtime.mcpProfile };
  }
}

export function isStudioEndpoint(raw: string | undefined) {
  const url = raw && URL.parse(raw);
  return !!url && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    url.pathname === '/mcp' && !url.username && !url.password && !url.search && !url.hash;
}

export function authorization(endpoint: string, session?: McpSession): Record<string, string> {
  return session && session.endpoint === endpoint && isStudioEndpoint(endpoint)
    ? { Authorization: 'Bearer ' + session.token } : {};
}

// runtime.json may survive a crash. Probe without credentials and confirm that
// the same desktop process still owns the published address, even after discovery.
export async function liveRuntimeSession(runtime: OpenTvRuntimeState | null) {
  const session = runtimeSession(runtime);
  const instance = runtime?.desktop?.instance ?? runtime?.instance;
  if (!runtime || !session || !instance || runtime.managedBy !== 'desktop-sidecar' ||
      runtime.host !== '127.0.0.1' || !Number.isSafeInteger(runtime.pid) || runtime.pid <= 0) return;
  try {
    process.kill(runtime.pid, 0);
    const response = await loopbackFetch(runtime.origin + standaloneApiPrefix + '/health', {
      method: 'HEAD', signal: AbortSignal.timeout(1500),
    });
    if (response.status === 200 && response.headers.get('X-OpenTV-Instance') === instance) return session;
  } catch {
    // fail-open: Offline CLI mode remains available without authorizing this connection.
    return undefined;
  }
}
