import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { DesignScenarioId } from '../../../shared/design-project';
import type { ExploreTemplateFilter } from './ExploreTemplates';
import type { GalleryFilters } from './GalleryFilters';
import type { SkillCategory } from './skillCatalog';
import type { Sort } from './templateLibraryTracking';
import type { TemplateCollection } from './workspacePageRouting';

const MAX_SAVED_SCROLL_KEYS = 8;

type ExploreFilterState = {
  templateFilter?: ExploreTemplateFilter;
  skillFilter?: SkillCategory | 'all';
  gameCategory?: string;
  motionCollection?: TemplateCollection | null;
  motionQuery?: string;
  motionFilters?: GalleryFilters;
  motionSort?: Sort;
  designScenario?: DesignScenarioId | 'all';
};

export type ExploreViewState = ExploreFilterState & {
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

export function useExploreViewField<K extends keyof ExploreFilterState>(
  viewStateRef: RefObject<ExploreViewState> | undefined,
  key: K,
  defaultValue: Exclude<ExploreFilterState[K], undefined>,
  override?: Exclude<ExploreFilterState[K], undefined> | null,
) {
  type Value = Exclude<ExploreFilterState[K], undefined>;
  const [value, setValueState] = useState<Value>(() => {
    if (override != null) return override;
    const saved = viewStateRef?.current[key];
    return (saved === undefined ? defaultValue : saved) as Value;
  });

  const setValue = useCallback((next: Value) => {
    if (viewStateRef) viewStateRef.current[key] = next;
    setValueState(next);
  }, [viewStateRef, key]);

  return [value, setValue] as const;
}

export function useExploreTemplateFilter(
  viewStateRef: RefObject<ExploreViewState> | undefined,
  initialTemplateCollection?: TemplateCollection | null,
) {
  return useExploreViewField(viewStateRef, 'templateFilter', 'all', initialTemplateCollection);
}

export function useExploreSkillFilter(viewStateRef: RefObject<ExploreViewState> | undefined) {
  return useExploreViewField(viewStateRef, 'skillFilter', 'all');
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
