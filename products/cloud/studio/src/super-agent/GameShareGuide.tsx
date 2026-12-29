// "Share your game" tip: right after a player's own game finishes building, the game boards' pointing
// hand taps the Share button once, with a short bubble saying why. Each game shows it at most once.
import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { gamePortalRoot } from '../gameHostBoundary/chrome';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import type { GameCard } from '../../../shared/game-contract';
import { sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { useI18n } from '../i18n/I18n';
import { getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateStorageInvalidation } from '../motion/swrCache';
import guideHandUrl from '../motion/game/art/guide-hand.webp';
import { reportGameClick } from '../motion/game/gameTracking';
import { isTrackingV2Protocol, trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import './gameShareGuide.css';
import { RiCloseLine } from 'open-design-ui/icons';

/** The tip leaves by itself after this long, so it never lingers over the toolbar. */
export const SHARE_GUIDE_DURATION_MS = 8000;
/** Only games finished this recently count as "just built"; older games never show the tip. */
export const SHARE_GUIDE_RECENT_MS = 24 * 60 * 60 * 1000;
const STORAGE_KEY = 'opengame.share-guide.seen.v1';
const MAX_REMEMBERED = 200;

/** The bubble alternates between two reasons to share: playing with friends, then playing anytime online. */
export const SHARE_GUIDE_ROTATE_MS = 4000;

let memorySeen: string[] | null = null;
subscribePrivateStorageInvalidation(() => { memorySeen = null; });
const forwardedShareClicks = new WeakSet<HTMLButtonElement>();

/** Opens the share control from a remix action that already reported its click. */
export function openGameShareFromRemix(trigger: HTMLButtonElement | null | undefined) {
  if (!trigger) return;
  forwardedShareClicks.add(trigger);
  try {
    trigger.click();
  } finally {
    forwardedShareClicks.delete(trigger);
  }
}

function readSeen(): string[] {
  if (memorySeen) return memorySeen;
  try {
    const value: unknown = JSON.parse(readStorage('local', STORAGE_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function hasSeenShareGuide(gameId: string): boolean {
  if (typeof window === 'undefined') return true;
  return readSeen().includes(gameId);
}

export function markShareGuideSeen(gameId: string): void {
  if (typeof window === 'undefined') return;
  const next = [...readSeen().filter(id => id !== gameId), gameId].slice(-MAX_REMEMBERED);
  try {
    writeStorage('local', STORAGE_KEY, JSON.stringify(next));
    memorySeen = null;
  } catch {
    // Storage can be unavailable (private mode); remember for this tab only.
    memorySeen = next;
  }
}

/** Resets the in-memory fallback between tests. */
export function resetShareGuideMemoryForTests(): void {
  memorySeen = null;
}

export interface ShareGuideCandidate {
  gameId: string | null | undefined;
  source: GameCard['source'] | null | undefined;
  status: GameCard['status'] | null | undefined;
  createdAt: string | null | undefined;
  /**
   * When the game last changed. A 1-click remix copy arrives playable with updatedAt equal to createdAt, and a
   * chat turn that only answers a question leaves it there, so the tip waits until the game was actually made.
   */
  updatedAt: string | null | undefined;
  /** The chat is still working on the game (building or optimizing). */
  chatRunning: boolean;
  /** The game already has a live share link. */
  alreadyShared: boolean;
  /** Share is offered for this game (cloud sharing available, preview on screen, nothing covering it). */
  shareAvailable: boolean;
  now?: number;
}

/** Whether a game qualifies for the tip: the player's own game, changed since it was created, never shared. */
export function shouldOfferShareGuide(input: ShareGuideCandidate): boolean {
  if (!input.gameId || input.source !== 'mine' || input.status !== 'ready') return false;
  if (input.chatRunning || input.alreadyShared || !input.shareAvailable) return false;
  const created = input.createdAt ? Date.parse(input.createdAt) : Number.NaN;
  if (!Number.isFinite(created) || (input.now ?? Date.now()) - created > SHARE_GUIDE_RECENT_MS) return false;
  const updated = input.updatedAt ? Date.parse(input.updatedAt) : Number.NaN;
  if (!Number.isFinite(updated) || updated <= created) return false;
  return !hasSeenShareGuide(input.gameId);
}

/**
 * Wraps the Share button. Once `eligible` turns true for the game on screen, the hand taps the button and
 * the bubble explains it; a click on Share, the close button or the timeout ends the tip. Showing it marks
 * the game as seen, so `eligible` may turn false right away without hiding the tip.
 */
export function GameShareGuide({ gameId, eligible, children }: {
  /** The game whose Share button this wraps, if any. */
  gameId: string | null;
  eligible: boolean;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [activeId, setActiveId] = useState<string | null>(null);
  const shownRef = useRef<string | null>(null);

  const targetRef = useRef<HTMLSpanElement>(null);
  // Show (and spend the one-time tip) only once Share is actually on screen: a kept-alive workspace can
  // finish a build while hidden behind another page or a background tab.
  useEffect(() => {
    if (!eligible || !gameId || shownRef.current === gameId) return;
    const target = targetRef.current;
    const storageEpoch = getPrivateStorageEpoch();
    const tryShow = () => {
      if (!isCurrentPrivateStorageEpoch(storageEpoch)) return false;
      const rect = target?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0 || document.visibilityState === 'hidden') return false;
      shownRef.current = gameId;
      markShareGuideSeen(gameId);
      setActiveId(gameId);
      const workId = sanitizeV2EntityId(gameId);
      trackV2ElementViewed(
        {
          page: 'studio',
          area: 'game_share_guide',
          element: 'guide',
          ...(workId ? { work_id: workId } : {}),
        },
        { studio: 'game', workType: 'game' },
      );
      return true;
    };
    if (tryShow()) return;
    const observer = typeof ResizeObserver === 'undefined' || !target ? null : new ResizeObserver(() => {
      if (tryShow()) cleanup();
    });
    const onVisibility = () => {
      if (tryShow()) cleanup();
    };
    function cleanup() {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    }
    if (target) observer?.observe(target);
    document.addEventListener('visibilitychange', onVisibility);
    return cleanup;
  }, [eligible, gameId]);

  // The timeout runs from when the tip appeared, even while another tab is on screen.
  useEffect(() => {
    if (!activeId) return;
    const timer = window.setTimeout(() => setActiveId(null), SHARE_GUIDE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [activeId]);

  const active = Boolean(activeId && activeId === gameId);

  const handleShareClick = useCallback((event: ReactMouseEvent<HTMLSpanElement>) => {
    // The share panel renders through a portal, so its clicks also reach this handler; count only the button.
    if (!active || !(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
    if (!(event.target instanceof HTMLButtonElement && forwardedShareClicks.has(event.target))) {
      if (isTrackingV2Protocol()) {
        const workId = sanitizeV2EntityId(gameId);
        trackV2ElementClicked(
          {
            page: 'studio',
            area: 'game_share_guide',
            element: 'share_from_guide',
            ...(workId ? { work_id: workId } : {}),
          },
          { studio: 'game', workType: 'game' },
        );
      } else {
        reportGameClick('game_share_guide', 'share_from_guide');
      }
    }
    setActiveId(null);
  }, [active, gameId]);

  // Both lines share one grid cell, so the bubble keeps the longer line's width and never jumps between them.
  // The emoji stay out of the translations so every locale shows the same one; screen readers skip them.
  const messages = [
    { emoji: '👫', text: t('Send it to friends to play') },
    { emoji: '🚀', text: t('Deploy it and play anytime') },
  ];
  const [messageIndex, setMessageIndex] = useState(0);
  useEffect(() => {
    if (!active) return;
    setMessageIndex(0);
    const timer = window.setInterval(() => setMessageIndex(index => (index + 1) % messages.length), SHARE_GUIDE_ROTATE_MS);
    return () => window.clearInterval(timer);
  }, [active, messages.length]);

  // The toolbar clips its overflow, so the hand and bubble float in a page-level layer anchored to Share.
  const [anchor, setAnchor] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    if (!active) {
      setAnchor(null);
      return;
    }
    const measure = () => {
      const rect = targetRef.current?.getBoundingClientRect();
      setAnchor(rect && rect.width > 0 ? { x: rect.left + rect.width * 0.72, y: rect.bottom - 6 } : null);
    };
    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (targetRef.current) observer?.observe(targetRef.current);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      observer?.disconnect();
    };
  }, [active]);

  return (
    <span className="om-sa-share-guide" data-active={active || undefined}>
      <span ref={targetRef} className="om-sa-share-guide-target" onClickCapture={handleShareClick}>
        {children}
      </span>
      {active && anchor && createPortal(
        <span className="om-sa-share-guide-layer" style={{ left: anchor.x, top: anchor.y }}>
          <span className="om-sa-share-guide-hand" aria-hidden="true">
            <img src={guideHandUrl} alt="" width={46} height={60} decoding="async" />
          </span>
          <span className="om-sa-share-guide-bubble" role="status">
            <span className="om-sa-share-guide-text">
              {messages.map((message, index) => (
                <span key={message.emoji} className="om-sa-share-guide-line" data-current={index === messageIndex || undefined} aria-hidden={index !== messageIndex}>
                  <span>{message.text}</span>
                  <span className="om-sa-share-guide-emoji" aria-hidden="true">{message.emoji}</span>
                </span>
              ))}
            </span>
            <Button
              variant="ghost"
              size="xs"
              className="om-sa-share-guide-close size-ctl-sm"
              aria-label={t('Dismiss share tip')}
              onClick={() => {
                if (isTrackingV2Protocol()) {
                  const workId = sanitizeV2EntityId(gameId);
                  trackV2ElementClicked(
                    {
                      page: 'studio',
                      area: 'game_share_guide',
                      element: 'dismiss_share_guide',
                      ...(workId ? { work_id: workId } : {}),
                    },
                    { studio: 'game', workType: 'game' },
                  );
                } else {
                  reportGameClick('game_share_guide', 'dismiss_share_guide');
                }
                setActiveId(null);
              }}
              icon={<RiCloseLine size={12} />}
            />
          </span>
        </span>,
        gamePortalRoot(),
      )}
    </span>
  );
}
