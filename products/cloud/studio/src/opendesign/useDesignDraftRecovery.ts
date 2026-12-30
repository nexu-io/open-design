import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReadRevokedDraft } from '../../../packages/opendesign-studio/src/components/cloud/draftRecovery';
import { registerDraftSource } from '../utils/desktopDrafts';
import { reportEditorSaveFailed } from '../motion/editorStability';
import { superAgentCacheOwner } from '../super-agent/superAgentClient';

const MAX_AUTO_RECOVERY_RETRIES = 3;
const RECOVERY_RETRY_BASE_MS = 2_000;

// Cross-tab scope and account notifications advance the cache epoch separately.
// Keep the verification request scoped to one account and workspace, but never
// accept its result across epochs without checking the session again.
function cloudScope(owner: string) {
  const end = owner.lastIndexOf('|');
  return owner.startsWith('cloud:') && end > 'cloud:'.length ? owner.slice(0, end) : null;
}

export function useDesignDraftRecovery(owner: string) {
  const [pending, setPending] = useState<{ scope: string; read: ReadRevokedDraft } | null>(null);
  const [draft, setDraft] = useState<{ owner: string; text: string } | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [needsRetry, setNeedsRetry] = useState(false);
  const autoRetriesRef = useRef(0);
  const failureReportedRef = useRef(false);
  const dismiss = useCallback(() => {
    setPending(null);
    setDraft(null);
    setNeedsRetry(false);
    autoRetriesRef.current = 0;
    failureReportedRef.current = false;
  }, []);
  const register = useCallback((read: ReadRevokedDraft) => {
    const original = superAgentCacheOwner();
    return () => {
      const next = superAgentCacheOwner();
      const scope = cloudScope(next);
      if (next === original || !cloudScope(original) || !scope) return;
      autoRetriesRef.current = 0;
      failureReportedRef.current = false;
      setNeedsRetry(false);
      setPending({ scope, read });
    };
  }, []);
  useEffect(() => {
    if (!pending) return;
    if (pending.scope !== cloudScope(owner)) {
      dismiss();
      return;
    }
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    void pending.read().then(
      text => {
        if (cancelled || superAgentCacheOwner() !== owner) return;
        setNeedsRetry(false);
        autoRetriesRef.current = 0;
        failureReportedRef.current = false;
        if (text) setDraft({ owner, text });
        else dismiss();
      },
      error => {
        if (cancelled || superAgentCacheOwner() !== owner) return;
        // Retain `pending` when session verification fails (offline/5xx) so beforeunload
        // protection and bounded retry / focus-or-online recovery stay intact; emit Lens only.
        if (!failureReportedRef.current) {
          failureReportedRef.current = true;
          reportEditorSaveFailed({
            studio: 'design',
            saveMode: 'manual',
            error,
            errorCode: 'REVOKED_DRAFT_RECOVERY_FAILED',
            unsavedChangesLost: false,
          });
        }
        setNeedsRetry(true);
        const attempt = autoRetriesRef.current;
        if (attempt < MAX_AUTO_RECOVERY_RETRIES) {
          autoRetriesRef.current = attempt + 1;
          retryTimer = setTimeout(() => {
            if (!cancelled) setRetryNonce((n) => n + 1);
          }, RECOVERY_RETRY_BASE_MS * 2 ** attempt);
        }
      },
    );
    return () => {
      cancelled = true;
      if (retryTimer !== undefined) clearTimeout(retryTimer);
    };
  }, [owner, pending, retryNonce, dismiss]);

  const text = draft?.owner === owner ? draft.text : null;

  // Retry retained verification on window focus, online transition, or tab becoming visible
  // even when `superAgentCacheOwner` and its cache epoch stay unchanged.
  useEffect(() => {
    if (!pending || text !== null || !needsRetry) return;
    const triggerRetry = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setNeedsRetry(false);
      setRetryNonce((n) => n + 1);
    };
    window.addEventListener('focus', triggerRetry);
    window.addEventListener('online', triggerRetry);
    document.addEventListener('visibilitychange', triggerRetry);
    return () => {
      window.removeEventListener('focus', triggerRetry);
      window.removeEventListener('online', triggerRetry);
      document.removeEventListener('visibilitychange', triggerRetry);
    };
  }, [pending, text, needsRetry]);

  useEffect(() => {
    if (!pending) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    const unregister = registerDraftSource({ status: () => 'unsaved' });
    return () => {
      window.removeEventListener('beforeunload', warn);
      unregister();
    };
  }, [pending]);
  return { register, text, dismiss };
}
