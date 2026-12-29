import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentIntent, SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { currentReturnToPath } from '../motion/authRecoveryStore';
import { openEntitlementModal, type EntitlementHookId } from '../motion/entitlementModalBus';
import { isKnownCloudGuest } from '../utils/cloudRuntime';
import { buildHandoffDraftSeed, type SuperAgentDraftSeed } from './optimisticHandoff';

export function isUnauthorizedError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { status?: unknown; code?: unknown; errorCode?: unknown; authRecovery?: { kind?: unknown } };
  if (candidate.authRecovery?.kind === 'auth_required') return true;
  if (candidate.status === 401) return true;
  const code = typeof candidate.errorCode === 'string' ? candidate.errorCode : typeof candidate.code === 'string' ? candidate.code : '';
  return /^(?:AUTH_REQUIRED|UNAUTHORIZED|UNAUTHENTICATED|SESSION_EXPIRED|REAUTH_REQUIRED)$/i.test(code);
}

function isCloudGuest(cloud: boolean, guest: boolean): boolean {
  return cloud && (guest || isKnownCloudGuest());
}

function openGuestModal(hookId: EntitlementHookId, studioId?: string): void {
  openEntitlementModal({
    mode: 'guest',
    hookId,
    returnTo: currentReturnToPath(),
    preferPopup: true,
    ...(studioId ? { attribution: { studioId } } : {}),
  });
}

export function openSuperAgentGuestSignIn(options: {
  cloud: boolean;
  guest?: boolean;
  hookId: EntitlementHookId;
  studioId?: string;
}): boolean {
  if (!isCloudGuest(options.cloud, Boolean(options.guest))) return false;
  openGuestModal(options.hookId, options.studioId);
  return true;
}

export function applySuperAgentHandoffFallback(options: {
  cloud: boolean;
  guest?: boolean;
  agentReady: boolean;
  id: number;
  payload: SuperAgentHandoffPayload;
  attachments: SuperAgentResourceAttachment[];
  intent?: SuperAgentIntent;
  publishArtifactId?: string;
  onClearPending: () => void;
  setAttachments: (value: SuperAgentResourceAttachment[]) => void;
  setDraftSeed: (value: SuperAgentDraftSeed) => void;
  createChat: (init: { intent?: SuperAgentIntent; title?: string; initialArtifact?: Partial<SuperAgentArtifact> }) => Promise<SuperAgentChat>;
  bindPublishChat: (artifactId: string, chatId: string) => void;
  onLoadedDraft: () => void;
}): boolean {
  const { cloud, guest, agentReady, id, payload, attachments, intent, publishArtifactId } = options;
  const guestBlocked = isCloudGuest(cloud, Boolean(guest));
  if (!guestBlocked && agentReady) return false;
  options.onClearPending();
  options.setAttachments(attachments);
  options.setDraftSeed(buildHandoffDraftSeed(id, payload));
  if (guestBlocked) {
    const mode = payload.mode;
    openGuestModal('studio_generate', mode === 'motion' || mode === 'game' || mode === 'design' ? mode : undefined);
    return true;
  }
  if (payload.initialArtifact) {
    void options.createChat({
      ...(intent ? { intent } : {}),
      ...(payload.title ? { title: payload.title } : {}),
      initialArtifact: payload.initialArtifact,
    })
      .then(conversation => {
        if (publishArtifactId) options.bindPublishChat(publishArtifactId, conversation.id);
      })
      .catch(() => {
        // fail-open: keep draft seed in composer when offline chat creation fails
      });
  }
  if (payload.prompt.trim() || attachments.length > 0 || payload.initialArtifact) {
    options.onLoadedDraft();
  }
  return true;
}
