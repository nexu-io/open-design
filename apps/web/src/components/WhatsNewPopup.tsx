import { createPortal } from 'react-dom';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import { Button, Dialog } from '@open-design/components';
import { useI18n } from '../i18n';
import { fetchWhatsNew, openExternalUrl } from '../providers/registry';
import {
  localizedWhatsNewContent,
  markWhatsNewSeen,
  readLastSeenWhatsNewId,
  resolveWhatsNewPrompt,
  whatsNewNotesFromBody,
} from '../lib/whats-new';
import { useAnalytics, useAppVersion } from '../analytics/provider';
import { isResolvedAppVersion } from '../analytics/app-version';
import { trackWhatsNewPopupClick, trackWhatsNewPopupSurfaceView } from '../analytics/events';
import styles from './WhatsNewPopup.module.css';

// Post-update highlights dialog, shown once per highlight on the home surface
// after the app comes back on a new version (desktop update or web reload).
//
// Every field is real: cover art, release headline, bullets and link come from
// the hand-curated highlights document via /api/whats-new, and the title states
// the RUNNING app version from /api/version (`useAppVersion`) — never a literal.
// The dialog shows only when that document has content, and at most once per its
// `id` (see ../lib/whats-new).
//
// It reports what already happened, so its only actions are "close" and "open
// the highlight link". Applying an update belongs to the real updater indicator
// (see ./UpdaterPopup.tsx) — this surface must never claim to install anything.

// Fallback for the CTA when the highlight document omits an explicit link.
const RELEASES_INDEX_URL = 'https://github.com/nexu-io/open-design/releases';

/**
 * The version this dialog is allowed to state, or null when nothing real can
 * name one yet.
 *
 * `useAppVersion()` resolves one /api/version round-trip after mount, and
 * /api/whats-new can win that race — so reading the hook unconditionally would
 * paint `APP_VERSION_PLACEHOLDER` on first frame, i.e. exactly the invented
 * version this surface exists to stop telling. Until the hook resolves we state
 * the highlights document's own `version`, which the daemon stamps with the
 * running version for display (see contracts/api/whats-new.ts): a second real
 * source, not a second guess. If neither has landed the dialog waits — the
 * highlights are worth nothing if the headline above them is a lie.
 */
function statedAppVersion(hookVersion: string, documentVersion: string): string | null {
  if (isResolvedAppVersion(hookVersion)) return hookVersion.trim();
  if (isResolvedAppVersion(documentVersion)) return documentVersion.trim();
  return null;
}

const COVER_WAIT_MS = 2500;
type ReadyCover = { url: string; width: number; height: number; image: HTMLImageElement };

// Resolve once, including failure/timeout. The caller owns cancellation when
// Home is left or this request is superseded; a late load/decode cannot repaint.
function prepareCover(url: string, done: (cover: ReadyCover | null) => void): () => void {
  const image = new Image();
  let settled = false;
  const detach = () => {
    clearTimeout(timer);
    image.onload = null;
    image.onerror = null;
  };
  const finish = (cover: ReadyCover | null) => {
    if (settled) return;
    settled = true;
    detach();
    done(cover);
  };
  const timer = setTimeout(() => finish(null), COVER_WAIT_MS);
  image.onerror = () => finish(null);
  image.onload = () => {
    if (settled) return;
    // A load event alone does not mean the browser can paint the image yet.
    void (async () => {
      try {
        await image.decode();
        finish(image.naturalWidth > 0 && image.naturalHeight > 0
          ? { url, width: image.naturalWidth, height: image.naturalHeight, image }
          : null);
      } catch {
        finish(null);
      }
    })();
  };
  image.src = url;
  return () => {
    settled = true;
    detach();
  };
}

// Mount the already-decoded HTMLImageElement directly before first paint so a
// second <img> element cannot trigger a re-fetch under DevTools "Disable cache"
// or short cache headers. Falls back to a plain <img> when tests stub Image
// with a non-DOM mock.
function DecodedCover({ cover }: { cover: ReadyCover }) {
  const isDomImage = typeof HTMLImageElement !== 'undefined' && cover.image instanceof HTMLImageElement;
  const slotRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!isDomImage || slotRef.current == null) return;
    const img = cover.image;
    img.alt = '';
    img.className = styles.cover ?? '';
    img.dataset.testid = 'whats-new-cover';
    img.width = cover.width;
    img.height = cover.height;
    slotRef.current.replaceChildren(img);
    return () => {
      img.remove();
    };
  }, [cover, isDomImage]);

  if (isDomImage) {
    return <div ref={slotRef} style={{ display: 'contents' }} />;
  }

  return (
    <img
      alt=""
      className={styles.cover}
      data-testid="whats-new-cover"
      src={cover.url}
      width={cover.width}
      height={cover.height}
    />
  );
}

type CardModel = {
  /** Highlight identity — recorded as "seen" so the dialog shows once per id. */
  id: string;
  /**
   * The running version as stamped on the highlights document. Stands in for
   * `useAppVersion()` until that resolves (see `statedAppVersion`).
   */
  documentVersion: string;
  /** Raw multi-locale highlight content so live language changes re-localize in place. */
  rawContent: NonNullable<Awaited<ReturnType<typeof fetchWhatsNew>>>['content'] & object;
  cover: ReadyCover | null;
};

// `active` reports whether Home is the active entry view. EntryShell keeps
// every entry view mounted, so the dialog gates its fetch/show decision and its
// `page_name: 'home'` analytics on this flag instead of on mount alone.
export function WhatsNewPopup({ active }: { active: boolean }) {
  const { t, locale } = useI18n();
  const analytics = useAnalytics();
  const hookAppVersion = useAppVersion();
  const [card, setCard] = useState<CardModel | null>(null);
  const surfaceTrackedRef = useRef(false);
  // Flips only once a decision is actually REACHED, never merely when a fetch
  // starts. A fetch torn down before it resolves — React StrictMode's
  // double-invoke, or the user leaving Home mid-flight — therefore leaves the
  // guard down so the next Home activation retries, instead of the teardown
  // re-arming a start-time guard and permanently swallowing the dialog.
  const decisionMadeRef = useRef(false);
  const appVersion = card == null ? null : statedAppVersion(hookAppVersion, card.documentVersion);

  useEffect(() => {
    if (!active || decisionMadeRef.current) return;
    let cancelled = false;
    let cancelCover: (() => void) | undefined;
    void fetchWhatsNew().then((info) => {
      // `cancelled` guards state updates after this effect invocation is torn
      // down; it does NOT re-arm the fetch, so a superseded fetch simply drops
      // and the surviving one records the decision.
      if (cancelled || info == null) return;
      const decision = resolveWhatsNewPrompt(info, readLastSeenWhatsNewId());
      if (decision !== 'show' || info.id == null || info.content == null) {
        decisionMadeRef.current = true;
        return;
      }
      const content = info.content;
      const nextCard: CardModel = {
        id: info.id,
        documentVersion: info.version,
        rawContent: content,
        cover: null,
      };
      const present = (cover: ReadyCover | null) => {
        if (cancelled) return;
        decisionMadeRef.current = true;
        setCard({ ...nextCard, cover });
      };
      if (content.imageUrl) {
        cancelCover = prepareCover(content.imageUrl, present);
      } else {
        present(null);
      }
    });
    return () => {
      cancelled = true;
      cancelCover?.();
    };
    // The dialog resolves once per Home activation; live locale switches keep
    // the copy it resolved with rather than refetching mid-display.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => {
    if (!active || card == null || appVersion == null || surfaceTrackedRef.current) return;
    surfaceTrackedRef.current = true;
    trackWhatsNewPopupSurfaceView(analytics.track, {
      page_name: 'home',
      area: 'whats_new_popup',
      app_version: appVersion,
      has_release_notes: true,
    });
  }, [active, analytics.track, appVersion, card]);

  // Every close path — the Close button, the backdrop, Escape — spends the
  // once-per-highlight dialog. Unlike the non-modal toast this replaced, a
  // focus-trapping modal cannot receive a stray Escape aimed at other UI, so
  // dismissal is always deliberate here.
  const dismiss = useCallback(() => {
    if (card == null || appVersion == null) return;
    markWhatsNewSeen(card.id);
    trackWhatsNewPopupClick(analytics.track, {
      page_name: 'home',
      area: 'whats_new_popup',
      element: 'dismiss',
      action: 'dismiss',
      app_version: appVersion,
    });
    setCard(null);
  }, [analytics.track, appVersion, card]);

  const localized = card == null ? null : localizedWhatsNewContent(card.rawContent, locale);
  const linkUrl = localized == null ? RELEASES_INDEX_URL : (localized.linkUrl ?? RELEASES_INDEX_URL);

  const openLink = useCallback(() => {
    if (card == null || appVersion == null) return;
    markWhatsNewSeen(card.id);
    trackWhatsNewPopupClick(analytics.track, {
      page_name: 'home',
      area: 'whats_new_popup',
      element: 'see_whats_new',
      action: 'open_link',
      app_version: appVersion,
    });
    void openExternalUrl(linkUrl);
    setCard(null);
  }, [analytics.track, appVersion, card, linkUrl]);

  // `appVersion == null` means neither the hook nor the document can name a
  // version yet; the dialog waits rather than titling itself with a guess.
  if (!active || card == null || localized == null || appVersion == null) return null;

  const headline = localized.title;
  const notes = whatsNewNotesFromBody(localized.body);
  const ctaLabel = localized.ctaLabel;

  const dialog = (
    <Dialog
      ariaLabelledBy="whats-new-popup-title"
      backdropClassName={styles.backdrop}
      className={styles.panel}
      closeOnEscape
      data-testid="whats-new-popup"
      onClose={dismiss}
    >
      {card.cover != null ? <DecodedCover cover={card.cover} /> : null}
      <div className={styles.content}>
        <h2 className={styles.title} id="whats-new-popup-title">
          {t('whatsNew.updatedTitle', { version: appVersion })}
        </h2>
        <p className={styles.headline}>{headline}</p>
        <ul className={styles.notes}>
          {notes.map((note) => (
            <li className={styles.note} data-testid="whats-new-note" key={note}>
              <span aria-hidden className={styles.noteDot} />
              {note}
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.footer}>
        <Button className={styles.close} data-testid="whats-new-dismiss" onClick={dismiss}>
          {t('common.close')}
        </Button>
        <Button
          className={styles.cta}
          data-testid="whats-new-cta"
          variant="primary"
          onClick={openLink}
        >
          {ctaLabel ?? t('whatsNew.cta')}
        </Button>
      </div>
    </Dialog>
  );
  if (typeof document === 'undefined') return dialog;
  return createPortal(dialog, document.body);
}
