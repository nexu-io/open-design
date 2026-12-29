import type { McpSession } from './session.ts';
import { observeConnection } from '../connection-tracking.ts';
import type { OpenTvTracker } from '../tracking.ts';
import { installManagedCliShim, shouldSyncCliShimOnStartup } from './cli-shim.ts';
import { bootstrapDetectedMcpHosts, shouldAutoConnectMcpOnStartup, syncInstalledMcpHosts } from './hosts.ts';

export async function syncStartupIntegrations(options: {
  repoRoot: string;
  projectsDir: string;
  appVersion: string;
  endpoint: string;
  session?: McpSession;
  desktopAppPath?: string;
  tracker: OpenTvTracker;
  autoDetect: () => boolean;
  signal: AbortSignal;
}) {
  const { repoRoot, projectsDir, appVersion, endpoint, desktopAppPath, tracker, autoDetect, signal } = options;
  const hosts = { repoRoot, projectsDir, appVersion, session: options.session };
  const connected: string[] = [];
  const failed: string[] = [];
  // Join the bounded initial fetch without blocking sidecar readiness. Offline
  // clients still use the verified cache or the pre-switch defaults.

  if (signal.aborted) return { connected, failed };
  if (autoDetect() && shouldAutoConnectMcpOnStartup()) {
    try {
      const result = await observeConnection(tracker, undefined, 'auto_connect',
        () => bootstrapDetectedMcpHosts({ ...hosts, endpoint }),
        value => value.failedHosts?.length ? false : value.connectedHosts.length ? true : undefined);
      connected.push(...result.connectedHosts);
      failed.push(...result.failedHosts ?? []);
    } catch {
      console.warn('[opentv-mcp] Startup auto-connect skipped');
    }
  }
  if (!signal.aborted && autoDetect()) {
    try {
      const result = await syncInstalledMcpHosts(hosts);
      failed.push(...result.failedHosts ?? []);
    } catch {
      console.warn('[opentv-mcp] Startup host sync skipped');
    }
  }
  if (!signal.aborted && shouldSyncCliShimOnStartup({ repoRoot })) {
    try {
      await installManagedCliShim({ repoRoot, projectsDir, desktopAppPath, startup: true });
    } catch {
      console.warn('[opentv-cli] Startup CLI shim sync skipped');
    }
  }
  return { connected, failed };
}

export async function waitForStartupMcpReady(startupMcpReady: Promise<void>, timeoutMs = 2_000): Promise<void> {
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    startupMcpReady,
    new Promise<void>((resolve) => {
      waitTimer = setTimeout(resolve, timeoutMs);
      waitTimer.unref?.();
    }),
  ]).finally(() => {
    if (waitTimer) clearTimeout(waitTimer);
  });
}

// A policy transition can rotate managed sessions but must never discover
// new clients. Queue behind startup and recheck policy when the work begins.
export function managedSessionRecovery(enabled: boolean, signal: AbortSignal, autoDetect: () => boolean,
  options: () => Parameters<typeof syncInstalledMcpHosts>[0], report: (failed: string[]) => void) {
  let paused = false;
  return (ready: Promise<void>, disabled: boolean) => {
    const recover = enabled && paused && !disabled;
    paused = disabled;
    if (!recover) return ready;
    return ready.then(async () => {
      if (signal.aborted || !autoDetect()) return;
      const result = await syncInstalledMcpHosts(options());
      report(result.failedHosts ?? []);
    }).catch(() => console.warn('[opentv-mcp] Could not refresh managed sessions'));
  };
}
