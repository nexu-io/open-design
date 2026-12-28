import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { isMain } from '../shared/entry.ts';
import { RuntimeEnv, runtimeEnv } from '../shared/runtime-env.ts';
import { withProcessLock } from '../shared/process-lock.ts';
import {
  applySourceUpdate,
  checkSourceUpdate,
  DEFAULT_IDLE_COOLDOWN_MS,
  DEFAULT_UPDATE_BRANCH,
  DEFAULT_UPDATE_REMOTE,
  maybeAutoUpdateBeforeCreation,
  UPDATE_BG_LOCK_FILENAME,
  waitForWorkspaceIdle,
  writeUpdateState,
} from '../shared/source-update.ts';
import { closeTracking, createAppTracking } from '../shared/tracking.ts';
import { sourceUpdateTriggers, type SourceUpdateTrigger } from '../tracking/events.ts';

const execFileAsync = promisify(execFile);
const repoRoot = fileURLToPath(new URL('../', import.meta.url));

const usage = `Usage:
  node --experimental-strip-types scripts/update.ts [--apply|--check|--auto] [options]

Modes:
  --apply                 Check and update a clean main source checkout immediately (default)
  --check                 Check whether origin/main has a newer commit (respects 24h TTL unless --force)
  --auto                  Run the automatic 24h-throttled silent check-and-apply flow

Options:
  --force                 Bypass the 24-hour check cooldown (for --check or --auto)
  --no-restart            Do not shut down an idle local editor daemon after updating
  --wait-idle             Wait until active workspace tasks finish before applying an automatic update
  --wait-idle-ms MS       Maximum milliseconds to wait for idle (default: 900000)
  --idle-cooldown-ms MS   Minimum idle silence after last MCP/API activity (default: ${DEFAULT_IDLE_COOLDOWN_MS})
  --relaunch-on-restart   Relaunch the local preview service if this update stopped it
  --bypass-busy-backoff   Bypass the short deferred_busy cooldown on idle transitions
  --trigger NAME          Telemetry attribution trigger name
  --data-dir DIR          Workspace data directory for update-check state and lock (default: APP_DATA_DIR or .motion-data)
  --remote NAME           Git remote to fetch from (default: ${DEFAULT_UPDATE_REMOTE})
  --branch NAME           Git branch to track (default: ${DEFAULT_UPDATE_BRANCH})
  -h, --help              Show this help text`;

function resolveTrigger(raw: string | undefined, fallback: SourceUpdateTrigger): SourceUpdateTrigger {
  if (raw && (sourceUpdateTriggers as readonly string[]).includes(raw)) {
    return raw as SourceUpdateTrigger;
  }
  return fallback;
}

export async function runUpdateCli(argv: readonly string[] = process.argv.slice(2), env: NodeJS.ProcessEnv = process.env) {
  const { values } = parseArgs({
    args: [...argv],
    options: {
      apply: { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      auto: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      'no-restart': { type: 'boolean', default: false },
      'wait-idle': { type: 'boolean', default: false },
      'wait-idle-ms': { type: 'string' },
      'idle-cooldown-ms': { type: 'string' },
      'relaunch-on-restart': { type: 'boolean', default: false },
      'bypass-busy-backoff': { type: 'boolean', default: false },
      trigger: { type: 'string' },
      'data-dir': { type: 'string' },
      remote: { type: 'string' },
      branch: { type: 'string' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });

  if (values.help) {
    console.log(usage);
    return { exitCode: 0, output: null };
  }

  const selectedModes = [values.apply, values.check, values.auto].filter(Boolean).length;
  if (selectedModes > 1) {
    throw new Error('Specify at most one of --apply, --check, or --auto');
  }

  const dataDirectory = path.resolve(
    values['data-dir'] || runtimeEnv.with(env).get('dataDir') || path.join(repoRoot, '.motion-data'),
  );
  const defaultTrigger: SourceUpdateTrigger = values.check
    ? 'cli_check'
    : values.auto
      ? 'cli_auto'
      : 'cli_apply';
  const trigger = resolveTrigger(values.trigger, defaultTrigger);
  const tracking = await createAppTracking(dataDirectory, 'worker').catch(() => undefined);

  const idleCooldownParsed = values['idle-cooldown-ms'] !== undefined ? Number(values['idle-cooldown-ms']) : NaN;
  const idleCooldownMs = Number.isFinite(idleCooldownParsed) && idleCooldownParsed >= 0
    ? idleCooldownParsed
    : DEFAULT_IDLE_COOLDOWN_MS;

  const common = {
    repoRoot,
    dataDirectory,
    remote: values.remote,
    branch: values.branch,
    restartBackend: !values['no-restart'],
    bypassBusyBackoff: values['bypass-busy-backoff'],
    idleCooldownMs,
    trigger,
    tracking,
    trackingEntrypoint: 'worker' as const,
    env,
  };

  try {
    let result;
    if (values.check) {
      result = await checkSourceUpdate({ ...common, force: values.force, automatic: false });
    } else if (values.auto && values['wait-idle']) {
      const bgLockPath = path.join(dataDirectory, UPDATE_BG_LOCK_FILENAME);
      const maxWaitParsed = values['wait-idle-ms'] ? Number(values['wait-idle-ms']) : NaN;
      const maxWaitMs = Number.isFinite(maxWaitParsed) && maxWaitParsed >= 0 ? maxWaitParsed : 15 * 60_000;
      try {
        result = await withProcessLock(bgLockPath, async () => {
          const check = await checkSourceUpdate({ ...common, force: values.force, automatic: true });
          if (check.status !== 'update_available' && !check.pendingApply) {
            return check;
          }
          const idleWait = await waitForWorkspaceIdle(dataDirectory, { maxWaitMs, idleCooldownMs });
          if (!idleWait.idle) {
            const now = Date.now();
            await writeUpdateState(dataDirectory, {
              lastCheckedAt: undefined,
              lastAttemptAt: now,
              lastStatus: 'deferred_busy',
              currentCommit: check.currentCommit,
              remoteCommit: check.remoteCommit,
              branch: check.branch,
              lastError: undefined,
            }).catch(() => {});
            const deferred = {
              status: 'deferred_busy' as const,
              updated: false,
              reason: 'wait_idle_timeout',
              branch: check.branch,
              previousCommit: check.currentCommit,
              currentCommit: check.currentCommit,
              restartDeferred: true,
            };
            tracking?.track('source_update_apply_result', {
              trigger,
              status: 'deferred_busy',
              automatic: true,
              updated: false,
              duration_ms: Math.min(86_400_000, Math.round(idleWait.waitedMs)),
              restart_deferred: true,
              failure_stage: 'busy',
              error_kind: 'timeout',
            }, undefined, 'worker');
            return deferred;
          }
          return await applySourceUpdate({ ...common, automatic: true, skipIfBusy: true });
        }, 1_000);
      } catch (lockError) {
        const msg = lockError instanceof Error ? lockError.message : String(lockError);
        if (msg.includes('Timed out waiting for OpenMotion lock')) {
          result = { status: 'deferred_busy' as const, updated: false, reason: 'already_running' };
        } else {
          throw lockError;
        }
      }
    } else if (values.auto) {
      result = await maybeAutoUpdateBeforeCreation({ ...common, force: values.force });
    } else {
      result = await applySourceUpdate({ ...common, automatic: false });
    }

    if (values['relaunch-on-restart'] && 'restarted' in result && result.restarted === true) {
      try {
        // Spawn a fresh child process so preview.ts / editor-runtime.ts load post-update
        // modules and build hashes from disk instead of this process's pre-update ESM cache.
        await execFileAsync(
          process.execPath,
          ['--experimental-strip-types', path.join(repoRoot, 'preview.ts'), '--headless'],
          {
            cwd: repoRoot,
            env: { ...env, ...RuntimeEnv.childEnv({ dataDir: dataDirectory, headless: '1' }) },
            timeout: 30_000,
            windowsHide: true,
          },
        );
      } catch {
        // Best-effort relaunch; next Studio or MCP call will start the updated service cleanly.
      }
    }

    console.log(JSON.stringify(result, null, 2));
    const failed = ['failed', 'failed_rolled_back', 'check_failed'].includes(result.status);
    return { exitCode: failed ? 1 : 0, output: result };
  } finally {
    await closeTracking(tracking).catch(() => {});
  }
}

if (isMain(import.meta.url)) {
  try {
    const { exitCode } = await runUpdateCli();
    process.exitCode = exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
