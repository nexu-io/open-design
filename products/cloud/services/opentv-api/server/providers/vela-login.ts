import { execFileSync, type ChildProcess } from 'node:child_process';
import { AUTH_STAGES, type AuthStage, type LoginError } from '../../../../packages/opentv-shared/account-login.ts';
import { createLinkCatalog } from './link.ts';

// Vela 0.1.14 emits these frames alongside human-readable output. Never retain
// the original line, user code, or any unknown field in the result.
export class VelaLoginProgress {
  stage?: AuthStage;
  browserFailed = false;
  failure?: LoginError;
  private legacyFailure?: LoginError;

  read(line: string, attemptId: string): void {
    const prefix = 'OPEN_DESIGN_AMR_AUTH_STAGE\t';
    if (line.startsWith(prefix)) {
      if (line.length > 4096) return;
      try {
        const frame = JSON.parse(line.slice(prefix.length));
        if (frame?.schema_version !== 1 || frame.auth_attempt_id !== attemptId ||
            !AUTH_STAGES.includes(frame.stage) || !['started', 'success', 'failed'].includes(frame.result)) return;
        this.stage = frame.stage;
        if (frame.result !== 'failed') return;
        switch (frame.error_kind) {
          case 'browser_open_error': this.browserFailed = true; break; // Polling continues.
          case 'oauth_denied': this.failure = 'cancelled'; break;
          case 'oauth_timeout': this.failure = 'timeout'; break;
          case 'network_error':
          case 'credential_persist_error':
          case 'invalid_state': this.failure = frame.error_kind; break;
          default: this.failure = 'runtime';
        }
      } catch { /* Ignore malformed frames. */ }
      return;
    }
    // Older CLIs and the npm launcher share exit 1. Match only known diagnostics.
    if (/Vela CLI (?:binary package .* is not installed or is incomplete|is not packaged for)|spawnSync .*\b(?:ENOENT|EACCES|ENOEXEC)\b/i.test(line)) {
      this.legacyFailure = 'vela_binary_missing';
    } else if (/device authorization (?:was )?cancelled|oauth_denied/i.test(line)) {
      this.legacyFailure = 'cancelled';
    } else if (/device authorization (?:expired|timed out)|oauth_timeout/i.test(line)) {
      this.legacyFailure = 'timeout';
    } else if (/credentials were issued but could not be saved/i.test(line)) {
      this.legacyFailure = 'credential_persist_error';
    } else if (/could not open browser automatically/i.test(line)) {
      this.browserFailed = true;
    } else if (/start device authorization:|poll device authorization token:|connection refused|no such host|network is unreachable/i.test(line)) {
      this.legacyFailure = 'network_error';
    }
  }

  exitError(code: number | null, signal: NodeJS.Signals | null): LoginError {
    if (this.failure || this.legacyFailure) return this.failure ?? this.legacyFailure!;
    if (code === 126 || code === 127) return 'vela_binary_missing';
    if (code === 130 || signal === 'SIGINT') return 'cancelled';
    if (code === 124) return 'timeout';
    return this.browserFailed ? 'browser_open_error' : 'runtime';
  }
}

export interface PendingLoginState {
  id: string;
  cleanup: Promise<void>;
  readonly exited: boolean;
  settled: Promise<void>;
  onVerified?: (tokenHash: string | undefined) => void;
  progress: VelaLoginProgress;
  authUrl?: string;
  error?: LoginError;
  stop: (reason: LoginError) => void;
}

export function loginFields(login: PendingLoginState) {
  return {
    loginPending: true, loginId: login.id,
    ...(!login.exited && login.authUrl ? { authUrl: login.authUrl } : {}),
    ...(login.progress.browserFailed ? { browserOpenFailed: true } : {}),
  };
}

// What sign in again after a 401 must replace, captured when it starts. Only a
// verified replacement or an explicit sign-out ends it; reads stay blocked until then.
export interface Reauthorization { tokenHash: string; runtimeHash?: string; controlRejected: boolean; runtimeVerified?: string }

export function reauthSatisfied(
  reauth: Reauthorization, tokenHash: string | undefined, runtimeHash: string | undefined, verified: boolean,
): boolean {
  // Without a runtime key, the rejected credential can only be the control key.
  const control = reauth.controlRejected || !reauth.runtimeHash;
  return verified && Boolean(tokenHash) && (!control || tokenHash !== reauth.tokenHash) &&
    (!reauth.runtimeHash || (Boolean(runtimeHash) && (runtimeHash !== reauth.runtimeHash || runtimeHash === reauth.runtimeVerified)));
}

// A successful login may keep the runtime key. Only the read-only Link catalog,
// which never bills, may vouch for that unchanged key.
export async function verifyKeptRuntime(
  reauth: Reauthorization, profile: { runtimeKey?: string; linkBaseUrl?: string; linkUrl?: string },
  runtimeHash: string | undefined, linkUrl: string,
): Promise<void> {
  if (!profile.runtimeKey || !runtimeHash || runtimeHash !== reauth.runtimeHash) return;
  const base = profile.linkBaseUrl?.trim() || profile.linkUrl?.trim() || linkUrl;
  // Any failure, including a network error, leaves the key unverified.
  const failure = await createLinkCatalog()(base, profile.runtimeKey, { refresh: true }).then(() => undefined, (error: unknown) => error ?? 'failed');
  if (failure === undefined) reauth.runtimeVerified = runtimeHash;
}

// The npm launcher spawns a native vela process. Stop both before the parent exits.
export function terminateLoginTree(child: ChildProcess): void {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true, stdio: 'ignore', timeout: 3000,
      });
    } else {
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    child.kill('SIGKILL');
  }
}

// Parse complete lines, including frames after the URL. Never publish a
// partially received URL or mix interleaved stdout and stderr chunks.
export function readLoginOutput(
  stream: NodeJS.ReadableStream, state: PendingLoginState, attemptId: string,
  authorizationUrl: (line: string) => string | undefined, ready: () => void,
) {
  let tail = '';
  let labeled = false;
  function readLine(line: string) {
    if (state.error) return;
    state.progress.read(line, attemptId);
    if (state.authUrl || line.startsWith('OPEN_DESIGN_AMR_AUTH_STAGE')) return;
    const label = /^Open this URL to continue:\s*/i;
    if (label.test(line)) {
      labeled = true;
      line = line.replace(label, '');
    }
    if (!line) return;
    const url = /^https:\/\/[^\s"'<>]+$/i.test(line) && authorizationUrl(line);
    if (url) {
      state.authUrl = url;
      ready();
    } else if (labeled) state.stop('invalid_authorization_url');
  }
  stream.setEncoding('utf8');
  stream.on('data', chunk => {
    const lines = (tail + chunk).split('\n');
    tail = lines.pop()!.slice(-16_384);
    for (const line of lines) readLine(line.trim());
  });
  stream.on('end', () => readLine(tail.trim()));
}
