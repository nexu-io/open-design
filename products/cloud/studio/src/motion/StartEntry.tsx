import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import type { AccountSummary } from '../../../shared/provider-directory';
import { useI18n } from '../i18n/I18n';
import { gatewayRequest } from './gatewayClient';
import { startAccountLogin } from './accountLogin';
import { notifyProvidersChanged } from './useProviderDirectory';
import type { CreativePage } from './exploreTracking';
import { newTrackingId } from './reporting';
import { trackMotion } from './tracking';
import { onTrackingV2Activated, trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { isEmbeddedAuthEnabled } from '../utils/cloudRuntime';
import { hostedPopupApi } from '../utils/hostedPopup';
import { isDesktopApp } from '../utils/platformHost';
import { prefetchShowcase } from './signInShowcaseLoader';
import styles from './StartEntry.module.css';
import { RiExternalLinkLine, RiSparklingFill } from 'open-design-ui/icons';

/**
 * Top-right / sidebar call to action for visitors who are not signed in: it takes the avatar's place. One click starts
 * the same OpenDesign sign-in as Settings > Account. The hosted browser returns to this page after login;
 * the local control follows the connector and turns into the avatar once it completes. Only when sign-in cannot start does it
 * open Settings > Account, where the reason is shown. While waiting, a portaled collision-aware popover says to approve
 * on the opened page and offers to reopen it or cancel, without breaking sidebar sizing or clipping in overflow containers.
 * The header and the collapsed sidebar can both hold this entry; only the one on screen shows the popover.
 * The popover belongs to a sign-in the visitor started (or reopened) from this entry in this page. A sign-in already
 * waiting when the page opens, or one started elsewhere (launch screen, agent card, publish, upgrade), keeps only the
 * Continue in browser label: those surfaces show their own guidance, and a visitor who just arrived clicked nothing.
 */

// The sign-in whose waiting popover was already counted, so a rebuilt header does not count it again.
let countedEntryId: string | undefined;
// The sign-in this entry started or reopened in this page; module-level so a rebuilt header or sidebar keeps it.
let ownedEntryId: string | undefined;
/** Test-only: forget which sign-in this page started and counted. */
export function resetStartEntrySession() { countedEntryId = undefined; ownedEntryId = undefined; }

export function StartEntry({ account, trackingPage, openAccount }: { account: AccountSummary; trackingPage: CreativePage; openAccount: () => void }) {
  const { t } = useI18n();
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const [entryId, setEntryId] = useState(newTrackingId);
  const viewedEntryIdRef = useRef<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // Unknown until the observer reports, so a clipped entry never flashes or counts its popover on mount.
  const [onScreen, setOnScreen] = useState(() => typeof IntersectionObserver === 'undefined');
  const authorizing = account.state === 'authorizing';
  const warm = !authorizing && isEmbeddedAuthEnabled() && !isDesktopApp() ? prefetchShowcase : undefined;
  useEffect(() => {
    if (!warm || !onScreen) return;
    if (window.requestIdleCallback) {
      const id = window.requestIdleCallback(warm);
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 2000);
    return () => window.clearTimeout(id);
  }, [warm, onScreen]);
  const syncing = authorizing && account.syncing;
  const activationUrl = authorizing && !syncing ? account.authorizationUrl : undefined;
  const [, setOwned] = useState(ownedEntryId);
  const own = (id: string | undefined) => { ownedEntryId = id; setOwned(id); };
  const ownsSignIn = Boolean(account.signInEntryId) && account.signInEntryId === ownedEntryId;
  const showWaitingHint = onScreen && authorizing && !syncing && ownsSignIn && Boolean(activationUrl || account.browserOpened === false);

  // A collapsed sidebar keeps its entry mounted but clipped to nothing; its popover would float on its own.
  useEffect(() => {
    const trigger = triggerRef.current;
    if (!trigger || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(Boolean(entry && entry.intersectionRatio >= 0.5)), { threshold: [0, 0.5, 1] });
    observer.observe(trigger);
    return () => observer.disconnect();
  }, []);

  const waitingEntryId = account.signInEntryId;
  useEffect(() => {
    if (routeCtx.suppressed || !onScreen || authorizing || busy) return;
    const viewKey = `header_signin:${routeCtx.page}:${routeCtx.scene ?? ''}:${entryId}`;
    if (viewedEntryIdRef.current === viewKey) return;
    const report = () => trackV2ElementViewed(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'header',
        element: 'start_entry',
        hook_id: 'header_signin',
        entry_id: entryId,
      },
      { viewKey },
    );
    if (report() === 'disabled') return onTrackingV2Activated(report);
    viewedEntryIdRef.current = viewKey;
  }, [routeCtx.suppressed, routeCtx.page, routeCtx.scene, onScreen, authorizing, busy, entryId]);

  useEffect(() => {
    if (!showWaitingHint || !waitingEntryId || waitingEntryId === countedEntryId) return;
    countedEntryId = waitingEntryId;
    void trackMotion('surface_view', { page_name: trackingPage, area: 'account', element: 'guide', offer_kind: 'sign_in', hook_id: 'header_signin', entry_id: waitingEntryId });
  }, [showWaitingHint, waitingEntryId, trackingPage]);

  function trackBrowserReopen(interactionMethod: 'keyboard' | 'pointer') {
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'open_browser_signin',
      hook_id: 'header_signin',
      ...(account.signInEntryId ? { entry_id: account.signInEntryId } : {}),
      interaction_method: interactionMethod,
    });
  }

  async function cancelSignIn() {
    setCancelling(true);
    try {
      await gatewayRequest('settings/account/cancel', 'POST');
      notifyProvidersChanged();
      window.dispatchEvent(new Event('motion:account-changed'));
    } catch {
      openAccount();
    } finally {
      setCancelling(false);
    }
  }

  async function start(event: MouseEvent) {
    if (busy) return;
    const interactionMethod = event.detail === 0 ? 'keyboard' : 'pointer';
    if (authorizing) {
      if (activationUrl) {
        own(account.signInEntryId);
        trackBrowserReopen(interactionMethod);
        window.open(activationUrl, '_blank', 'noopener,noreferrer');
      } else {
        void trackMotion('ui_click', {
          page_name: trackingPage,
          area: 'header',
          element: 'start_sign_in',
          hook_id: 'header_signin',
          interaction_method: interactionMethod,
        });
        openAccount();
      }
      return;
    }
    const clickedEntryId = entryId;
    setEntryId(newTrackingId());
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'header',
      element: 'start_sign_in',
      hook_id: 'header_signin',
      entry_id: clickedEntryId,
      interaction_method: interactionMethod,
    });
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'header',
      element: 'start_entry',
      hook_id: 'header_signin',
      entry_id: clickedEntryId,
    });
    own(clickedEntryId);
    setBusy(true);
    try {
      const started = await startAccountLogin({ hookId: 'header_signin', entryId: clickedEntryId });
      if (!started) return;
      notifyProvidersChanged();
      // A sign-in already running elsewhere answers with its own entry id: the visitor asked for it here, so guide it here.
      if (started?.state === 'authorizing' && started.signInEntryId) own(started.signInEntryId);
      window.dispatchEvent(new Event('motion:account-changed'));
      // A sign-in that fails as it starts still answers normally: show its reason and recovery.
      if (started.errorCode && started.state !== 'authorizing' && started.state !== 'signed-in') openAccount();
    } catch {
      // Settings > Account reads the account again and shows why sign-in could not start.
      openAccount();
    } finally {
      setBusy(false);
    }
  }

  // Firefox blurs a disabled trigger before showModal can remember the keyboard opener.
  const openingDialog = busy && Boolean(hostedPopupApi) && !isDesktopApp();
  return (
    <>
      <Popover.Root modal={false} open={showWaitingHint}>
        <Popover.Trigger
          render={
            <Button ref={triggerRef} onPointerEnter={warm} onFocus={warm} onPointerDown={warm}
              variant="plain" type="button" className="om-header-action" aria-disabled={openingDialog || undefined} disabled={(busy && !openingDialog) || syncing} onClick={event => void start(event)}>
              <RiSparklingFill className={styles.icon} size={14} />
              <span>{t(syncing ? 'Finishing sign-in' : activationUrl ? 'Continue in browser' : authorizing ? 'Signing in…' : 'Sign in')}</span>
            </Button>
          }
        />
        <Popover.Portal>
          <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12} className={styles.positioner}>
            <Popover.Popup initialFocus={false} className={styles.popover} role="status" data-testid="start-entry-waiting-hint">
              <p className={styles.popoverTitle}>{t('Approve sign-in in your browser')}</p>
              <p className={styles.popoverText} data-warning={account.browserOpened === false || undefined}>
                {t(account.browserOpened === false ? "Your browser didn't open — use Continue in browser." : 'Click Approve on the page that opened, then come back here.')}
              </p>
              <div className={styles.popoverActions}>
                {activationUrl && (
                  <a
                    className={styles.popoverPrimary}
                    href={activationUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={event => trackBrowserReopen(event.detail === 0 ? 'keyboard' : 'pointer')}
                  >
                    <span>{t('Continue in browser')}</span>
                    <RiExternalLinkLine size={13} />
                  </a>
                )}
                <Button variant="plain" type="button" className={styles.popoverSecondary} disabled={cancelling} onClick={() => void cancelSignIn()}>
                  {t('Cancel')}
                </Button>
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
