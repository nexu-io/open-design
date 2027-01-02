import { hostedPopupApi } from '../utils/hostedPopup';
import { isDesktopApp } from '../utils/platformHost';
import { getCachedCloudDisklessMode, isEmbeddedAuthEnabled, useCloudDisklessMode } from '../utils/cloudRuntime';
import { ENTITLEMENT_HOOK_IDS, type EntitlementHookId } from '../../../shared/entitlement-hooks';
import { readAuthPendingDraft, type AuthPendingDraft } from './authRecoveryStore';
import { beginGuestAction } from './guestAction';
import { hasV2LoginInvitation } from './trackingV2';

export { ENTITLEMENT_HOOK_IDS, type EntitlementHookId };

export type EntitlementModalMode = 'guest' | 'upgrade';
export type EntitlementGateReason =
  | 'guest_signin'
  | 'plan_locked'
  | 'insufficient_credits'
  | 'quota_exhausted'
  | 'resolution_locked'
  | 'session_expired'
  | 'other';

export interface EntitlementAttributionContext {
  modelId?: string;
  modelProvider?: string;
  modality?: 'image' | 'video' | 'audio';
  studioId?: string;
  workType?: string;
  signInClickReported?: boolean;
  sceneId?: string;
  gameId?: string;
  templateId?: string;
  hubId?: string;
  skillId?: string;
  subGate?: string;
  placementId?: string;
  gateReason?: EntitlementGateReason;
  userPlan?: string;
}

export interface EntitlementModalRequest {
  mode: EntitlementModalMode;
  hookId: EntitlementHookId;
  triggerLabel?: string;
  returnTo?: string;
  entryId?: string;
  /** True when the direct trigger button already emitted v2 `element_clicked(sign_in)` with this `entryId`. */
  signInClickTracked?: boolean;
  attribution?: EntitlementAttributionContext;
  /** Prefer in-place OIDC popup sign-in so active stages (e.g., a running game) do not reload. */
  preferPopup?: boolean;
  /** A hosted invitation must go through AMR's interactive login page. */
  invitationRedirect?: boolean;
  /** True only when the caller actually saved the user's prompt draft to resume after sign-in. */
  draftPreserved?: boolean;
  /**
   * Optional pending draft saved to `sessionStorage` ONLY if popup sign-in is blocked
   * and falls back to full-page OIDC redirect. Keeps `WorkspaceFrame` auto-resume from
   * double-replaying or racing with an in-flight popup attempt.
   */
  pendingRedirectDraft?: Omit<AuthPendingDraft, 'returnTo' | 'idempotencyKey' | 'savedAt' | 'homeDraftSnapshot'>;
  resumeNotice?: 'message' | 'generation';
  canRedirect?: () => boolean;
  /** Persist caller-owned state only when a full-page sign-in is unavoidable. */
  onBeforeAuthRedirect?: () => void;
  /** Called in place after popup sign-in refreshes the session, before closing the modal. */
  onAuthSuccess?: () => void | Promise<void>;
  /** Offer an opening action for manual confirmation in the originating page. */
  onOfferContinue?: () => void | Promise<void>;
  /** Called when the user dismisses the guest sign-in prompt without signing in. */
  onAuthCancel?: () => void;
}

type ModalListener = (request: EntitlementModalRequest) => void;

const listeners = new Set<ModalListener>();
let pendingCheckout: {
  hookId?: EntitlementHookId;
  entryId?: string;
  attribution?: EntitlementAttributionContext;
  at: number;
} | null = null;

export function usesEmbeddedGuestSignIn(): boolean {
  return Boolean(hostedPopupApi || isEmbeddedAuthEnabled()) && !isDesktopApp();
}

export function hasEntitlementModalListeners(): boolean {
  return listeners.size > 0;
}

/** True when running in Cloud diskless web mode (never enables cloud-only monetization in local/self-hosted Studio). */
export function isCloudWebMode(): boolean {
  return getCachedCloudDisklessMode();
}

/** Reactive React hook returning whether Studio is running in Cloud diskless web mode. */
export function useCloudWebMode(): boolean {
  return useCloudDisklessMode();
}

export const ENTITLEMENT_MODAL_OPEN_EVENT = 'om:entitlement-modal-change';

export function isEntitlementModalOpen(): boolean {
  return typeof document !== 'undefined' && document.documentElement.dataset.entitlementModalOpen === 'true';
}

export function setEntitlementModalOpenSignal(open: boolean): void {
  if (typeof document !== 'undefined') {
    if (open) document.documentElement.dataset.entitlementModalOpen = 'true';
    else delete document.documentElement.dataset.entitlementModalOpen;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(ENTITLEMENT_MODAL_OPEN_EVENT, { detail: { open } }));
  }
}

export function requiresInvitationRedirect(): boolean {
  // A credentialed visit before authentication could bind a different AMR session.
  return !isDesktopApp() && hasV2LoginInvitation();
}

export function openEntitlementModal(request: EntitlementModalRequest, options?: {
  signInClickReported?: boolean;
  onSignInStart?: (opensModal: boolean) => void;
}): void {
  if (request.mode === 'guest') {
    const embedded = usesEmbeddedGuestSignIn();
    const redirect = (embedded || request.preferPopup) && requiresInvitationRedirect();
    options?.onSignInStart?.(embedded && !redirect);
    if (redirect) {
      request = {
        ...request, invitationRedirect: true, preferPopup: false,
        signInClickTracked: Boolean(request.signInClickTracked || options?.onSignInStart || options?.signInClickReported),
      };
    }
  }
  const draft = request.pendingRedirectDraft;
  if (request.mode === 'guest' && (draft?.action === 'create_brief' || draft?.action === 'remix_game')) {
    const saved = readAuthPendingDraft();
    if (saved?.autoResume && saved.action === draft.action && saved.instruction === draft.instruction && saved.gameId === draft.gameId) {
      const entryId = request.entryId ?? crypto.randomUUID();
      const confirm = beginGuestAction(saved.idempotencyKey, entryId);
      const resume = request.onAuthSuccess;
      request = {
        ...request, entryId,
        ...(hostedPopupApi && draft.action === 'create_brief' ? { resumeNotice: 'message' } : {}),
        onAuthSuccess: () => { if (confirm()) return resume?.(); },
      };
    }
  }
  const message = hostedPopupApi && request.mode === 'guest' && !request.invitationRedirect && options?.signInClickReported
    ? { ...request, attribution: { ...request.attribution, signInClickReported: true } }
    : request;
  for (const listener of listeners) {
    listener(message);
  }
}

export function subscribeEntitlementModal(listener: ModalListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const SLUG_RE = /^(?=.{1,64}$)[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/;
const CODE_RE = /^[A-Za-z0-9_.-]{1,128}$/;

function cleanSlug(value?: string | null): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return SLUG_RE.test(normalized) ? normalized : undefined;
}

function cleanCode(value?: string | null): string | undefined {
  if (!value) return undefined;
  const normalized = value.trim().replace(/[^A-Za-z0-9_.-]+/g, '_').slice(0, 128);
  return CODE_RE.test(normalized) ? normalized : undefined;
}

/** Convert optional attribution context into schema-safe tracking properties. */
export function entitlementAttributionFields(context?: EntitlementAttributionContext) {
  if (!context) return {};
  const modelId = cleanCode(context.modelId);
  const modelProvider = cleanSlug(context.modelProvider);
  const studioId = context.studioId === 'super_agent' ? context.studioId : cleanSlug(context.studioId);
  const sceneId = cleanSlug(context.sceneId);
  const gameId = cleanCode(context.gameId);
  const templateId = cleanSlug(context.templateId);
  const hubId = cleanSlug(context.hubId);
  const userPlan = cleanCode(context.userPlan?.toLowerCase());
  return {
    ...(context.gateReason ? { gate_reason: context.gateReason } : {}),
    ...(userPlan ? { user_plan: userPlan } : {}),
    ...(context.modality ? { modality: context.modality } : {}),
    ...(studioId ? { studio_id: studioId } : {}),
    ...(sceneId ? { scene_id: sceneId } : {}),
    ...(gameId ? { game_id: gameId } : {}),
    ...(templateId ? { template_id: templateId } : {}),
    ...(hubId ? { hub_id: hubId } : {}),
    ...(modelProvider ? { model_provider: modelProvider } : {}),
    ...(modelId ? { model_id: modelId } : {}),
  };
}

/**
 * Mark that the user opened an external pricing/checkout flow (e.g. header Pricing,
 * Black Friday banner, or Upgrade modal) so returning to this window automatically
 * triggers a fresh billing & provider sync.
 */
export function markExternalCheckoutPending(
  hookId?: EntitlementHookId,
  entryId?: string,
  attribution?: EntitlementAttributionContext,
): void {
  pendingCheckout = { hookId, entryId, attribution, at: Date.now() };
}

export function consumeExternalCheckoutPending(): {
  hookId?: EntitlementHookId;
  entryId?: string;
  attribution?: EntitlementAttributionContext;
} | null {
  if (!pendingCheckout) return null;
  const current = pendingCheckout;
  pendingCheckout = null;
  return { hookId: current.hookId, entryId: current.entryId, attribution: current.attribution };
}
