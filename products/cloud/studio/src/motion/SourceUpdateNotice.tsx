import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button } from 'open-design-ui/button';
import { Tooltip } from '../components/ui/Tooltip';
import { useI18n } from '../i18n/I18n';
import { isDesktopApp } from '../utils/platformHost';
import { gatewayRequest } from './gatewayClient';
import { RiArrowUpLine, RiCheckLine, RiCloseLine, RiFileCopyLine, RiLoader4Line } from 'open-design-ui/icons';

export const SOURCE_UPDATE_COMMAND = 'npm run update';
const DISMISSED_COMMIT_SESSION_KEY = 'om.source-update.dismissed.v1';

export interface SourceUpdateStatusResponse {
  status:
    | 'disabled'
    | 'unsupported'
    | 'non_target_branch'
    | 'skipped_ttl'
    | 'up_to_date'
    | 'update_available'
    | 'check_failed';
  checked?: boolean;
  updateAvailable: boolean;
  pendingApply?: boolean;
  updating?: boolean;
  restartRequired?: boolean;
  runningCommit?: string;
  reason?: string;
  branch?: string;
  currentCommit?: string;
  remoteCommit?: string;
  lastCheckedAt?: number;
  error?: string;
}

export interface SourceUpdateApplyResponse {
  status:
    | 'disabled'
    | 'unsupported'
    | 'non_target_branch'
    | 'dirty_worktree'
    | 'non_fast_forward'
    | 'deferred_busy'
    | 'up_to_date'
    | 'updated'
    | 'failed_rolled_back'
    | 'failed';
  updated: boolean;
  restartRequired?: boolean;
  previousCommit?: string;
  currentCommit?: string;
  error?: string;
}

function readDismissedToken(): string | null {
  try {
    return typeof sessionStorage !== 'undefined'
      ? sessionStorage.getItem(DISMISSED_COMMIT_SESSION_KEY)
      : null;
  } catch {
    return null;
  }
}

function writeDismissedToken(token: string): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(DISMISSED_COMMIT_SESSION_KEY, token);
    }
  } catch {
    /* ignore storage errors */
  }
}

function shortCommit(hash: string | undefined): string {
  return typeof hash === 'string' && hash.trim() ? hash.trim().slice(0, 7) : '';
}

function hasPendingSourceUpdate(
  result: SourceUpdateStatusResponse | null | undefined,
): result is SourceUpdateStatusResponse {
  if (!result || typeof result !== 'object') return false;
  if (result.restartRequired === true || result.updating === true) return true;
  if (result.updateAvailable === true || result.pendingApply === true) return true;
  if (result.status !== 'skipped_ttl') return false;
  const current = result.currentCommit?.trim();
  const remote = result.remoteCommit?.trim();
  return Boolean(current && remote && current !== remote);
}

function copyTextFallback(text: string): boolean {
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}

export function SourceUpdateNotice({
  anchor,
  hidden,
  onNotify,
}: {
  anchor?: HTMLElement | null;
  hidden?: boolean;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
}) {
  const { t } = useI18n();
  const desktopApp = isDesktopApp();
  const [status, setStatus] = useState<SourceUpdateStatusResponse | null>(null);
  const [dismissedToken, setDismissedToken] = useState<string | null>(() => readDismissedToken());
  const [phase, setPhase] = useState<'idle' | 'applying' | 'applied'>('idle');
  const [observingBackground, setObservingBackground] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const sawApplyingRef = useRef(false);

  useEffect(() => {
    if (desktopApp) return;
    let cancelled = false;
    void gatewayRequest<SourceUpdateStatusResponse>('update/status?automatic=1')
      .then(result => {
        if (!cancelled && hasPendingSourceUpdate(result)) {
          setStatus(result);
          if (result.restartRequired) {
            sawApplyingRef.current = false;
            setPhase('applied');
            setObservingBackground(false);
          } else if (result.updating) {
            sawApplyingRef.current = true;
            setPhase('applying');
            setObservingBackground(true);
          } else {
            // /api/update/status?automatic=1 schedules the detached updater asynchronously,
            // so observe follow-up state transitions (updating -> restartRequired / up-to-date).
            sawApplyingRef.current = false;
            setPhase('idle');
            setObservingBackground(true);
          }
        }
      })
      .catch(() => {
        /* Ignore unreachable or unsupported local update endpoints. */
      });
    return () => {
      cancelled = true;
    };
  }, [desktopApp]);

  useEffect(() => {
    if (desktopApp || !observingBackground) return;
    let cancelled = false;
    let timer: number | null = null;
    const startedAt = Date.now();
    // Cover the full background apply budget (idle cooldown + 90s fetch + 180s npm ci +
    // 180s build:studio + rollback) using 5s polls for the first 3 minutes and 10s polls thereafter.
    const pollBudgetMs = 10 * 60_000;
    const fastPhaseMs = 3 * 60_000;

    const applyPollResult = (result: SourceUpdateStatusResponse | null | undefined, finalAttempt: boolean): boolean => {
      if (cancelled) return true;
      if (result?.restartRequired) {
        sawApplyingRef.current = false;
        setStatus(result);
        setPhase('applied');
        setObservingBackground(false);
        return true;
      }
      if (result?.updating) {
        if (finalAttempt) {
          sawApplyingRef.current = false;
          setStatus({ ...result, updating: false });
          setPhase('idle');
          setObservingBackground(false);
          return true;
        }
        sawApplyingRef.current = true;
        setStatus(result);
        setPhase('applying');
        return false;
      }
      if (result && !result.updating) {
        if (!hasPendingSourceUpdate(result)) {
          sawApplyingRef.current = false;
          setStatus(null);
          setPhase('idle');
          setObservingBackground(false);
          return true;
        }
        setStatus(result);
        if (sawApplyingRef.current || finalAttempt) {
          sawApplyingRef.current = false;
          setPhase('idle');
          setObservingBackground(false);
          return true;
        }
        // Still waiting for the detached background worker to acquire the lock or finish.
        return false;
      }
      if (finalAttempt) {
        sawApplyingRef.current = false;
        setStatus(prev => (prev ? { ...prev, updating: false } : prev));
        setPhase('idle');
        setObservingBackground(false);
        return true;
      }
      return false;
    };

    const scheduleNext = () => {
      if (cancelled) return;
      const elapsed = Date.now() - startedAt;
      const remaining = pollBudgetMs - elapsed;
      const finalAttempt = remaining <= 0;
      const delayMs = finalAttempt
        ? 0
        : Math.min(remaining, elapsed < fastPhaseMs ? 5_000 : 10_000);
      timer = window.setTimeout(() => {
        timer = null;
        void gatewayRequest<SourceUpdateStatusResponse>('update/status?automatic=1&poll=1')
          .then(result => {
            if (!applyPollResult(result, finalAttempt)) {
              scheduleNext();
            }
          })
          .catch(() => {
            if (finalAttempt) {
              if (!cancelled) {
                sawApplyingRef.current = false;
                setStatus(prev => (prev ? { ...prev, updating: false } : prev));
                setPhase('idle');
                setObservingBackground(false);
              }
            } else {
              /* Backend may be briefly restarting on the same port; keep polling. */
              scheduleNext();
            }
          });
      }, delayMs);
    };

    scheduleNext();
    return () => {
      cancelled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
  }, [desktopApp, observingBackground]);

  useEffect(() => () => {
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, []);

  const handleApply = useCallback(async () => {
    if (phase !== 'idle') return;
    sawApplyingRef.current = false;
    setObservingBackground(false);
    setPhase('applying');
    try {
      const outcome = await gatewayRequest<SourceUpdateApplyResponse>('update/apply', 'POST');
      if (outcome?.updated || outcome?.status === 'up_to_date') {
        setPhase('applied');
        return;
      }
      if (outcome?.status === 'deferred_busy') {
        setPhase('idle');
        onNotify?.(
          t('An active task is still running. Wait for it to finish, then try updating again.'),
          'info',
        );
        return;
      }
      setPhase('idle');
      onNotify?.(
        t('Could not apply update automatically. Copy and run "{command}" in your checkout.', {
          command: SOURCE_UPDATE_COMMAND,
        }),
        'error',
      );
    } catch {
      setPhase('idle');
      onNotify?.(
        t('Could not apply update automatically. Copy and run "{command}" in your checkout.', {
          command: SOURCE_UPDATE_COMMAND,
        }),
        'error',
      );
    }
  }, [onNotify, phase, t]);

  const handleCopyCommand = useCallback(async () => {
    let ok = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(SOURCE_UPDATE_COMMAND);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      ok = copyTextFallback(SOURCE_UPDATE_COMMAND);
    }
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, 2000);
    onNotify?.(t('Copied update command: {command}', { command: SOURCE_UPDATE_COMMAND }), 'info');
  }, [onNotify, t]);

  if (hidden || desktopApp || !hasPendingSourceUpdate(status)) return null;

  const updateToken = status.restartRequired
    ? `restart:${status.currentCommit || 'applied'}`
    : status.remoteCommit || 'available';
  if (phase !== 'applied' && dismissedToken === updateToken) return null;

  const fromHash = shortCommit(status.restartRequired ? status.runningCommit : status.currentCommit);
  const toHash = shortCommit(status.restartRequired ? status.currentCommit : status.remoteCommit);
  const versionDetail = fromHash && toHash ? `${fromHash} → ${toHash}` : toHash || undefined;
  const statusText = phase === 'applied' ? t('Restart to apply') : t('Update available');

  const labelNode = (
    <Tooltip label={versionDetail ? `${statusText} (${versionDetail})` : statusText} side="bottom">
      <span className="om-header-update-label">
        {phase === 'applied' ? <RiCheckLine size={14} className="om-header-update-icon" /> : <RiArrowUpLine size={14} className="om-header-update-icon" />}
        <span className="om-header-update-text">{statusText}</span>
      </span>
    </Tooltip>
  );

  const actionButton = phase !== 'applied' ? (
    <Button
      variant="plain"
      type="button"
      className="om-header-update-action"
      data-busy={phase === 'applying' || undefined}
      disabled={phase === 'applying'}
      onClick={() => void handleApply()}
    >
      {phase === 'applying' && <RiLoader4Line size={12} className="om-header-update-spin" />}
      <span>{phase === 'applying' ? t('Updating…') : t('Update')}</span>
    </Button>
  ) : null;

  const copyButton = (
    <Tooltip label={`${t('Copy update command')} (${SOURCE_UPDATE_COMMAND})`} side="bottom">
      <Button
        variant="plain"
        type="button"
        className="om-header-update-icon-btn"
        aria-label={t('Copy update command')}
        onClick={() => void handleCopyCommand()}
      >
        {copied ? <RiCheckLine size={13} /> : <RiFileCopyLine size={13} />}
      </Button>
    </Tooltip>
  );

  const dismissButton = (
    <Button
      variant="plain"
      type="button"
      className="om-header-update-icon-btn"
      aria-label={t('Dismiss')}
      onClick={() => {
        writeDismissedToken(updateToken);
        setDismissedToken(updateToken);
        if (phase === 'applied') setStatus(null);
      }}
    >
      <RiCloseLine size={13} />
    </Button>
  );

  const notice = (
    <div
      className="om-header-update-notice"
      role="status"
      aria-live="polite"
      aria-label={t('Local update notice')}
      data-phase={phase}
    >
      {labelNode}
      {actionButton}
      {copyButton}
      {dismissButton}
    </div>
  );
  return anchor ? createPortal(notice, anchor) : notice;
}
