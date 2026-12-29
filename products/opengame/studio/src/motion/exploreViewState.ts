import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { SkillCategory } from './skillCatalog';
import type { ExploreTemplateFilter } from './ExploreTemplates';
import type { TemplateCollection } from './workspacePageRouting';

const MAX_SAVED_SCROLL_KEYS = 8;

export type ExploreViewState = {
  templateFilter?: ExploreTemplateFilter;
  skillFilter?: SkillCategory | 'all';
  scrollTopByKey?: Map<string, number>;
};

export type ReturnFocusTarget = { selector: string } | { element: HTMLElement };

/**
 * Capture a focus restoration target without retaining detached Explore DOM nodes across route unmounts.
 */
export function captureReturnFocusTarget(trigger?: HTMLElement | null): ReturnFocusTarget | null {
  if (!trigger) return null;
  const focusKey = trigger.getAttribute('data-skills-return-focus');
  if (focusKey && trigger.closest('.om-explore-host')) {
    return { selector: `.om-explore-host:not([hidden]) [data-skills-return-focus="${focusKey}"]` };
  }
  if (trigger.matches('.om-index-skills .om-subtitle button')) {
    return { selector: '.om-explore-host:not([hidden]) .om-index-skills .om-subtitle button' };
  }
  if (trigger.matches('.om-explore-grid-action') && trigger.closest('.om-explore-shelf[aria-label="Skills"]')) {
    return { selector: '.om-explore-host:not([hidden]) .om-explore-shelf[aria-label="Skills"] .om-explore-grid-action' };
  }
  if (trigger.closest('.om-explore-host')) {
    return null;
  }
  return { element: trigger };
}

export function focusReturnTarget(target: ReturnFocusTarget | null): void {
  if (!target) return;
  const element = 'selector' in target
    ? (typeof document !== 'undefined' ? document.querySelector<HTMLElement>(target.selector) : null)
    : (target.element.isConnected ? target.element : null);
  element?.focus({ preventScroll: true });
}

export function useExploreTemplateFilter(
  viewStateRef: RefObject<ExploreViewState> | undefined,
  initialTemplateCollection?: TemplateCollection | null,
) {
  const [templateFilter, setTemplateFilterState] = useState<ExploreTemplateFilter>(
    () => initialTemplateCollection ?? viewStateRef?.current.templateFilter ?? 'all',
  );

  const setTemplateFilter = useCallback((next: ExploreTemplateFilter) => {
    if (viewStateRef) viewStateRef.current.templateFilter = next;
    setTemplateFilterState(next);
  }, [viewStateRef]);

  return [templateFilter, setTemplateFilter] as const;
}

export function useExploreSkillFilter(viewStateRef: RefObject<ExploreViewState> | undefined) {
  const [skillFilter, setSkillFilterState] = useState<SkillCategory | 'all'>(
    () => viewStateRef?.current.skillFilter ?? 'all',
  );

  const setSkillFilter = useCallback((next: SkillCategory | 'all') => {
    if (viewStateRef) viewStateRef.current.skillFilter = next;
    setSkillFilterState(next);
  }, [viewStateRef]);

  return [skillFilter, setSkillFilter] as const;
}

export function useExploreScrollRestore(
  viewStateRef: RefObject<ExploreViewState> | undefined,
  scrollKey: string,
) {
  const elementRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const el = elementRef.current;
    const state = viewStateRef?.current;
    if (!el || !state) return;
    const saved = state.scrollTopByKey?.get(scrollKey);
    if (typeof saved === 'number' && saved > 0) {
      el.scrollTop = saved;
    }
    return () => {
      const store = (state.scrollTopByKey ??= new Map());
      if (el.scrollTop > 0) {
        store.delete(scrollKey);
        store.set(scrollKey, el.scrollTop);
        while (store.size > MAX_SAVED_SCROLL_KEYS) {
          const oldest = store.keys().next().value;
          if (oldest !== undefined) store.delete(oldest);
        }
      } else {
        store.delete(scrollKey);
      }
    };
  }, [viewStateRef, scrollKey]);

  return elementRef;
}
