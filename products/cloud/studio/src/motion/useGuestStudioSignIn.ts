import { resumableJob, type GenerationJob } from '../../../shared/gateway';
import { hostedPopupApi } from '../utils/hostedPopup';
import { confirmedSubmission } from './chatOwner';
import { useAccountSummary } from './AccountSettings';
import { trackV2ElementViewed } from './trackingV2';
import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { isDesktopApp } from '../utils/platformHost';
import { beginGuestAction, claimGuestAction } from './guestAction';
import { onStudioDraftsRetired } from './studioDraftSession';
import { useGuestAction } from './useStudioDraftBoundary';
import { startAccountLogin } from './accountLogin';
import type { EntitlementHookId } from './entitlementModalBus';
import {
  armGuestStudioAutoSubmit,
  clearGuestStudioAutoSubmit,
  currentReturnToPath,
  hasPendingGuestStudioAutoSubmit,
  matchesAuthReturnPath,
} from './authRecoveryStore';

export interface GuestStudioSignInParams {
  active: boolean;
  isGuest: boolean;
  draftKey: string | undefined;
  cloudWeb: boolean;
  mountedRef: MutableRefObject<boolean>;
  setBusy: Dispatch<SetStateAction<boolean>>;
  onError: (message: string) => void;
  errorMessage: string;
}

export interface StartGuestStudioSignInRequest {
  draftKey: string | undefined;
  shouldArm: boolean;
  armModelId?: string;
  hookId: EntitlementHookId;
  entryId: string;
  studioId?: string;
  modality?: 'image' | 'video' | 'audio';
  workType: string;
  onStart?: (opensModal: boolean) => void;
}

export function useGuestStudioSignIn({
  active,
  isGuest,
  draftKey,
  cloudWeb,
  mountedRef,
  setBusy,
  onError,
  errorMessage,
}: GuestStudioSignInParams) {
  const signInInFlightRef = useRef(false);
  const signInUnlockTimerRef = useRef<number | null>(null);
  const armedSignInRef = useRef<{ draftKey: string; returnTo: string } | null>(null);
  const isGuestRef = useRef(isGuest);
  isGuestRef.current = isGuest;

  const clearSignInUnlockTimer = useCallback(() => {
    if (signInUnlockTimerRef.current !== null) {
      window.clearTimeout(signInUnlockTimerRef.current);
      signInUnlockTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => {
    clearSignInUnlockTimer();
    const armed = armedSignInRef.current;
    if (armed && isGuestRef.current && !matchesAuthReturnPath(armed.returnTo)) {
      clearGuestStudioAutoSubmit(armed.draftKey);
    }
  }, [clearSignInUnlockTimer]);

  useEffect(() => {
    const armed = armedSignInRef.current;
    if (!isGuest && signInInFlightRef.current) {
      clearSignInUnlockTimer();
      signInInFlightRef.current = false;
      armedSignInRef.current = null;
      setBusy(false);
      return;
    }
    if (armed && isGuest && (!active || armed.draftKey !== draftKey)) {
      clearSignInUnlockTimer();
      clearGuestStudioAutoSubmit(armed.draftKey);
      armedSignInRef.current = null;
      signInInFlightRef.current = false;
      setBusy(false);
      return;
    }
    if (!isGuest || !draftKey || signInInFlightRef.current) return;
    clearGuestStudioAutoSubmit(draftKey);
  }, [active, isGuest, draftKey, clearSignInUnlockTimer, setBusy]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPageHide = () => {
      clearSignInUnlockTimer();
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      clearSignInUnlockTimer();
      signInInFlightRef.current = false;
      if (mountedRef.current) setBusy(false);
      if (isGuestRef.current) {
        const keyToClear = armedSignInRef.current?.draftKey ?? draftKey;
        if (keyToClear) clearGuestStudioAutoSubmit(keyToClear);
        armedSignInRef.current = null;
      }
    };
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [draftKey, clearSignInUnlockTimer, mountedRef, setBusy]);

  const runGuestSignIn = async (request: StartGuestStudioSignInRequest) => {
    if (signInInFlightRef.current) return;
    let onAuthSuccess: (() => void) | undefined;
    if (request.draftKey) {
      if (request.shouldArm) {
        armGuestStudioAutoSubmit(request.draftKey, request.armModelId);
        onAuthSuccess = beginGuestAction(request.draftKey, request.entryId);
        armedSignInRef.current = { draftKey: request.draftKey, returnTo: currentReturnToPath() };
      } else {
        clearGuestStudioAutoSubmit(request.draftKey);
        armedSignInRef.current = null;
      }
    }
    let keepLocked = false;
    signInInFlightRef.current = true;
    setBusy(true);
    try {
      const login = {
        hookId: request.hookId,
        entryId: request.entryId,
        studioId: request.studioId,
        modality: request.modality,
        workType: request.workType,
        onAuthSuccess,
        onAuthCancel: () => {
          clearSignInUnlockTimer();
          armedSignInRef.current = null;
          signInInFlightRef.current = false;
          if (request.draftKey) clearGuestStudioAutoSubmit(request.draftKey);
          if (mountedRef.current) setBusy(false);
        },
      };
      if (request.onStart) await startAccountLogin(login, request.onStart);
      else await startAccountLogin(login);
      keepLocked = cloudWeb && !isDesktopApp();
      if (keepLocked && typeof window !== 'undefined') {
        clearSignInUnlockTimer();
        // Unlock the CTA if the user aborts a slow navigation (e.g. Esc) while keeping
        // auto-submit armed for legitimate redirects that simply take >8s.
        signInUnlockTimerRef.current = window.setTimeout(() => {
          signInUnlockTimerRef.current = null;
          signInInFlightRef.current = false;
          if (mountedRef.current) setBusy(false);
        }, 8000);
      }
    } catch {
      clearSignInUnlockTimer();
      armedSignInRef.current = null;
      if (request.draftKey) clearGuestStudioAutoSubmit(request.draftKey);
      if (mountedRef.current) onError(errorMessage);
    } finally {
      if (!keepLocked) {
        clearSignInUnlockTimer();
        signInInFlightRef.current = false;
        if (mountedRef.current) setBusy(false);
      }
    }
  };

  return { signInInFlightRef, runGuestSignIn };
}

export function useGuestStudioAutoSubmit(params: {
  draftKey: string | undefined;
  snapshot: string;
  ready: boolean;
  modelId: string | undefined;
  onTrack: (draftKey: string, modelId: string) => void;
  onSubmit: () => void | Promise<unknown>;
}) {
  const approved = useGuestAction();
  const previous = useRef({ key: params.draftKey, snapshot: params.snapshot });
  const onTrackRef = useRef(params.onTrack);
  onTrackRef.current = params.onTrack;
  const onSubmitRef = useRef(params.onSubmit);
  onSubmitRef.current = params.onSubmit;

  useEffect(() => {
    const last = previous.current;
    previous.current = { key: params.draftKey, snapshot: params.snapshot };
    if (last.key && (last.key !== params.draftKey || last.snapshot !== params.snapshot)) {
      clearGuestStudioAutoSubmit(last.key);
      return;
    }
    if (!params.draftKey || approved !== params.draftKey || !params.ready || !params.modelId) return;
    if (!hasPendingGuestStudioAutoSubmit(params.draftKey, Date.now(), params.modelId)) return;
    if (!claimGuestAction(params.draftKey)) return;
    clearGuestStudioAutoSubmit(params.draftKey);
    onTrackRef.current(params.draftKey, params.modelId);
    void onSubmitRef.current();
  }, [approved, params.draftKey, params.ready, params.modelId, params.snapshot]);
}

type BatchResult = PromiseSettledResult<{ job: GenerationJob }>;

function batchFailed(result: BatchResult) {
  return result.status === 'rejected' || result.value.job.savePending || result.value.job.state === 'failed' || result.value.job.state === 'cancelled';
}

// Stop a resumed batch before the next billable request, even on an HTTP 200 failure.
export async function submitGenerationBatch(ids: string[], create: (id: string) => Promise<{ job: GenerationJob }>, resumed: boolean, progress?: InterruptedBatch) {
  if (!resumed) return Promise.allSettled(ids.map(create));
  const results: BatchResult[] = [];
  for (const id of ids) {
    const [result] = await Promise.allSettled([create(id)]);
    results.push(result);
    if (batchFailed(result)) break;
    // Keep the outstanding ID until its response arrives. The last item stays
    // replayable until the mounted composer can deliver the completed batch.
    if (progress && progress.ids.length > 1 && result.status === 'fulfilled') {
      progress.ids = progress.ids.slice(1);
      progress.accepted = [...progress.accepted, result.value.job];
    }
  }
  return results;
}

export function trackStudioResume(
  source: 'studio' | 'sound',
  view: Pick<Parameters<typeof trackV2ElementViewed>[0], 'page' | 'scene'> | undefined,
  context: Parameters<typeof trackV2ElementViewed>[1],
) {
  return (key: string, model: string) => {
    if (view) trackV2ElementViewed({
      ...view, area: 'onboarding', element: 'handoff', hook_id: 'onboarding_signin',
    }, { ...context, viewKey: `guest_${source}_autosubmit:${key}:${model}` });
  };
}

export type InterruptedBatch = {
  ids: string[];
  recoveryJobId?: string;
  accepted: GenerationJob[];
  deliveredIds?: string[];
  rejected?: boolean;
  snapshot: string;
  canDispatch: () => boolean;
};

// Keep request IDs in this page only, including while the editor is unmounted.
export const resumedBatches = new Map<string, InterruptedBatch>();
onStudioDraftsRetired(() => resumedBatches.clear());

export type BatchDelivery = { previousIds?: string[]; pending?: InterruptedBatch };

export function needsJobRecovery(job: GenerationJob) {
  return Boolean(job.savePending || (job.remoteId && resumableJob(job)));
}

export function useStudioGeneration(cloudWeb: boolean, modality: string) {
  const { account, error, refresh } = useAccountSummary({ eager: cloudWeb });
  const hosted = cloudWeb && hostedPopupApi && !isDesktopApp() && (modality === 'image' || modality === 'audio');
  // A cold editor can accept input before the first account read succeeds.
  useEffect(() => {
    if (!hosted || !error || account) return;
    const onReturn = () => { if (document.visibilityState === 'visible') void refresh(false, true); };
    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [hosted, error, account, refresh]);
  const submission = hosted && account?.state === 'signed-in' ? confirmedSubmission() : undefined;
  return {
    account, refresh,
    // Include billing so the header can reuse this read when the owner is confirmed.
    retryAccount: hosted && error && !submission ? () => refresh(true, true) : undefined,
    blocked: Boolean(hosted && !submission),
    submission,
    async batch(ids: string[], create: (id: string) => Promise<{ job: GenerationJob }>, batch?: InterruptedBatch) {
      const results = await submitGenerationBatch(ids, create, Boolean(batch), batch);
      const createdJobs = results.flatMap(item => item.status === 'fulfilled' ? [item.value.job] : []);
      const rejectedReasons = results.flatMap(item => item.status === 'rejected' ? [item.reason] : []);
      const last = results.at(-1);
      const pending = batch && last && batchFailed(last) ? batch : undefined;
      if (pending && last?.status === 'rejected') pending.rejected = last.reason?.name !== 'AbortError';
      if (pending && last?.status === 'fulfilled') {
        // Keep the original request while its output can still be checked or saved.
        if (needsJobRecovery(last.value.job)) pending.recoveryJobId = last.value.job.id;
        else pending.ids = [crypto.randomUUID(), ...pending.ids.slice(1)];
      }
      return { createdJobs, rejectedReasons, pending };
    },
    resume(lowBalance: boolean, showBalance: () => void, submit: (resumed: boolean) => Promise<void>) {
      if (!hosted) return submit(false);
      if (!submission) return;
      if (account?.hasBalance === false || lowBalance) return showBalance();
      return submit(true);
    },
  };
}
