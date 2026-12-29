import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { useUnsentContent } from '../gameHostBoundary/availability';
import { useI18n } from '../i18n/I18n';
import { isKnownCloudGuest, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import {
  clearAuthPendingDraft,
  currentReturnToPath,
  matchesAuthReturnPath,
  readAuthPendingDraft,
  saveAuthPendingDraft,
} from './authRecoveryStore';
import { readInitialPendingBrief, usePendingBriefAutoResume } from './usePendingBriefAutoResume';
import { hasEntitlementModalListeners, openEntitlementModal } from './entitlementModalBus';
import { send, slugField } from './reporting';
import { queueSuperAgentHandoff } from './superAgentHandoff';
import { trackV2ElementClicked } from './trackingV2';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch } from './swrCache';
import { useOptionalWorkspaceChrome } from './WorkspaceChromeContext';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import './homeLanding.css';
import { RiArrowRightLine } from 'open-design-ui/icons';

/** Cycles through `length` hint words, like a search box's placeholder; holds still under reduced motion. */
export function useRotatingIndex(length: number, ms = 2800) {
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex(value => (value + 1) % length), ms);
    return () => window.clearInterval(timer);
  }, [length, ms]);
  return index;
}

/**
 * A studio's prompt box: type a brief and send it straight into a new Agent chat of that studio's mode.
 * Sending an empty box prefills the hint shown instead (never sends it).
 */
export function StudioPromptBox({ active = true, hints, mode, onOpenAgent, label }: {
  active?: boolean;
  hints: readonly string[];
  mode: NonNullable<SuperAgentHandoffPayload['mode']>;
  onOpenAgent: () => void;
  label: string;
}) {
  const { t } = useI18n();
  const chrome = useOptionalWorkspaceChrome();
  const cloudGuest = useIsKnownCloudGuest();
  const [draft, setDraft] = useState(() => readInitialPendingBrief(true, false));
  useUnsentContent(() => Boolean(draft.trim()));
  const clearBackupRef = useRef(() => {});
  const dispatchBrief = useCallback((prompt: string) => {
    const allowCreativeAlign =
      mode === 'game'
      || mode === 'design'
      || mode === 'website'
      || mode === 'deck'
      || mode === 'motion';
    queueSuperAgentHandoff({
      prompt,
      mode,
      newChat: true,
      autoSend: true,
      interactionTrack: allowCreativeAlign ? 'creative-align' : 'direct',
      supportsChoiceCard: allowCreativeAlign,
    });
    clearBackupRef.current();
    setDraft('');
    onOpenAgent();
  }, [mode, onOpenAgent]);
  const dispatchBriefRef = useRef(dispatchBrief);
  dispatchBriefRef.current = dispatchBrief;
  clearBackupRef.current = usePendingBriefAutoResume({
    enabled: true, draft,
    backup: { active, composer: `studio:${mode}`, setDraft },
    chrome,
    requireCloudMode: false,
    page: 'studio',
    studio: mode === 'motion' || mode === 'game' || mode === 'design' ? mode : 'super_agent',
    viewKeyPrefix: 'studio_brief_autosend',
    onResume: prompt => dispatchBriefRef.current(prompt),
  });
  const hint = hints[useRotatingIndex(hints.length)];
  const draftEpoch = getPrivateStorageEpoch();
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!isCurrentPrivateStorageEpoch(draftEpoch)) return;
    const prompt = draft.trim();
    send('ui_click', { page_name: 'creative_studio', area: 'studio_bar', element: 'open_studio', ...slugField('studio_id', mode), nav_target: 'super-agent' });
    trackV2ElementClicked(
      {
        page: 'studio',
        area: 'composer',
        element: 'try_prompt',
        nav_target: 'chat',
        option_value: sanitizeSnakeEnum(mode),
      },
      { studio: 'super_agent', workType: 'none' },
    );
    if (prompt && (cloudGuest || chrome?.guestMode || isKnownCloudGuest())) {
      const returnTo = currentReturnToPath();
      const pendingRedirectDraft = { action: 'create_brief' as const, instruction: prompt };
      const persistDraft = () => isCurrentPrivateStorageEpoch(draftEpoch) && saveAuthPendingDraft({
        ...pendingRedirectDraft,
        returnTo,
        autoResume: true,
      });
      if (hasEntitlementModalListeners()) {
        persistDraft();
        openEntitlementModal({
          mode: 'guest',
          hookId: 'studio_generate',
          returnTo,
          preferPopup: true,
          pendingRedirectDraft,
          ...(mode === 'motion' || mode === 'game' || mode === 'design' ? { attribution: { studioId: mode } } : {}),
          onBeforeAuthRedirect: persistDraft,
        });
        return;
      }
      if (chrome?.startGuestSignIn) {
        chrome.startGuestSignIn({
          action: 'create_brief',
          instruction: prompt,
          hookId: 'studio_generate',
        });
        return;
      }
      persistDraft();
      openEntitlementModal({
        mode: 'guest',
        hookId: 'studio_generate',
        returnTo,
        preferPopup: true,
        pendingRedirectDraft,
        ...(mode === 'motion' || mode === 'game' || mode === 'design' ? { attribution: { studioId: mode } } : {}),
        onBeforeAuthRedirect: persistDraft,
      });
      return;
    }
    const pendingBrief = readAuthPendingDraft();
    if (pendingBrief?.action === 'create_brief' && matchesAuthReturnPath(pendingBrief.returnTo)) {
      clearAuthPendingDraft();
    }
    if (prompt) {
      dispatchBrief(prompt);
    } else {
      queueSuperAgentHandoff({ prompt: t(hint), mode, newChat: true, autoSend: false, interactionTrack: 'direct', supportsChoiceCard: false });
      setDraft('');
      onOpenAgent();
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  };
  return (
    <form className="om-studio-prompt" onSubmit={submit}>
      <textarea className="om-home-agent-input" aria-label={t(label)} placeholder={t(hint)} rows={3}
        value={draft} onChange={event => setDraft(event.target.value)} onKeyDown={onKeyDown} />
      <Button variant="plain" type="submit" className="om-home-agent-go" aria-label={t('Send')}><RiArrowRightLine size={16} /></Button>
    </form>
  );
}
