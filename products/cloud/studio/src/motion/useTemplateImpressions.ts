import { useEffect, useRef, type RefObject } from 'react';
import { onTrackingV2Activated } from './trackingV2';

function isScrollableElement(element: HTMLElement): boolean {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  if (!style) return false;
  return /(auto|scroll|overlay)/.test(style.overflowY) || /(auto|scroll|overlay)/.test(style.overflowX);
}

/**
 * Resolves the effective IntersectionObserver root for a gallery container.
 * Non-scrolling grid/section containers would otherwise report 100% intersection for every
 * child card on mount; walking up to the nearest scrollable ancestor (or `null` for the
 * browser viewport) ensures only genuinely visible cards qualify for impressions.
 */
function resolveImpressionObserverRoot(container: HTMLElement, scope: Element): HTMLElement | null {
  let current: HTMLElement | null = container;
  while (current && current !== scope) {
    if (isScrollableElement(current)) return current;
    current = current.parentElement;
  }
  return null;
}

type ScopeModalWatcher = {
  readonly listeners: Set<() => void>;
  readonly observer: MutationObserver;
  scheduled: boolean;
};
const scopeModalWatchers = new WeakMap<Element, ScopeModalWatcher>();

function subscribeScopeModalChanges(scope: Element, listener: () => void): () => void {
  if (typeof MutationObserver === 'undefined') return () => {};
  let watcher = scopeModalWatchers.get(scope);
  if (!watcher) {
    const listeners = new Set<() => void>();
    const entry: ScopeModalWatcher = {
      listeners,
      scheduled: false,
      observer: new MutationObserver(() => {
        if (entry.scheduled) return;
        entry.scheduled = true;
        queueMicrotask(() => {
          entry.scheduled = false;
          for (const cb of entry.listeners) cb();
        });
      }),
    };
    entry.observer.observe(scope, { subtree: true, childList: true, attributes: true, attributeFilter: ['open', 'role', 'aria-modal'] });
    watcher = entry;
    scopeModalWatchers.set(scope, watcher);
  }
  watcher.listeners.add(listener);
  return () => {
    watcher.listeners.delete(listener);
    if (watcher.listeners.size === 0) {
      watcher.observer.disconnect();
      scopeModalWatchers.delete(scope);
    }
  };
}

/**
 * Calls `onSeen(id)` once a gallery card has stayed at least half visible, in a visible tab, for one unbroken second.
 * One observer per card kind serves the gallery. `resultKey` names the current search, filter and sort combination: when it
 * changes, cards still on screen are timed again. `onSeen` returns false to be asked again after another second.
 */
export function useCardImpressions(root: RefObject<HTMLElement | null>, catalogKey: string, enabled: boolean, resultKey: string, onSeen: (id: string) => boolean, attribute: 'data-template-id' | 'data-series-id' | 'data-reference-entry' | 'data-generation-offer' | 'data-leaderboard-id' | 'data-collection-banner' | 'data-hub' = 'data-template-id') {
  const seen = useRef(onSeen); seen.current = onSeen;
  const restart = useRef<() => void>(() => {});
  useEffect(() => {
    const container = root.current;
    if (!container || !enabled || typeof IntersectionObserver === 'undefined') return;
    const doc = container.ownerDocument;
    const scope = container.closest('[data-game-root]') ?? doc.documentElement;
    // Standalone cards are clipped by their scrolling ancestors and by the viewport.
    const standalone = container.hasAttribute(attribute);
    const observerRoot = standalone ? null : resolveImpressionObserverRoot(container, scope);
    const covered = () => [...scope.querySelectorAll('dialog[open]:not([role="region"]), [role="dialog"][aria-modal="true"]')].some(modal => !modal.contains(container));
    let obscured = covered();
    const inView = new Set<string>(), timers = new Map<string, ReturnType<typeof setTimeout>>(), done = new Set<string>();
    const stop = (id: string) => { clearTimeout(timers.get(id)); timers.delete(id); };
    const start = (id: string) => {
      if (done.has(id) || !inView.has(id) || doc.hidden || obscured || timers.has(id)) return;
      timers.set(id, setTimeout(() => { timers.delete(id); if (!doc.hidden && !covered() && seen.current(id)) done.add(id); else start(id); }, 1000));
    };
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        const id = entry.target.getAttribute(attribute)!;
        if (entry.isIntersecting && entry.intersectionRatio >= 0.5) { inView.add(id); start(id); } else { inView.delete(id); stop(id); }
      }
    }, { root: observerRoot, threshold: 0.5 });
    if (standalone) observer.observe(container);
    else container.querySelectorAll(`[${attribute}]`).forEach(element => observer.observe(element));
    const visibility = () => { for (const id of inView) { if (doc.hidden) stop(id); else start(id); } };
    const unsubscribeModal = subscribeScopeModalChanges(scope, () => {
      const next = covered();
      if (next === obscured) return;
      obscured = next;
      for (const id of inView) { stop(id); start(id); }
    });
    doc.addEventListener('visibilitychange', visibility);
    restart.current = () => { done.clear(); for (const id of inView) { stop(id); start(id); } };
    const unsubscribeTracking = onTrackingV2Activated(() => { restart.current(); });
    return () => {
      restart.current = () => {};
      unsubscribeTracking();
      unsubscribeModal();
      for (const id of [...timers.keys()]) stop(id);
      observer.disconnect(); doc.removeEventListener('visibilitychange', visibility);
    };
  }, [root, catalogKey, enabled, attribute]);
  useEffect(() => { restart.current(); }, [resultKey]);
}

export { useCardImpressions as useTemplateImpressions };
