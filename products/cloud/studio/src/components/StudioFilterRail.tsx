import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Button } from 'open-design-ui/button';
import { Tabs, TabsList, TabsTrigger } from 'open-design-ui/tabs';
import { RiArrowDownSLine } from 'open-design-ui/icons';
import { useI18n } from '../i18n/I18n';
import { Popover } from './ui/Popover';
import { useShowcaseTabGlide } from './useShowcaseTabGlide';
import './studioFilterRail.css';
import './studioTemplateReveal.css';

export type StudioFilterRailItem = {
  id: string;
  label: string;
  /** Optional legacy `data-tab-id` preserved for automation/accessibility selectors. */
  tabId?: string;
  count?: number;
  featured?: boolean;
  icon?: ReactNode;
  badge?: ReactNode;
  className?: string;
};

export function studioFilterTabId(prefix: string, itemId: string): string {
  return `${prefix}-tab-${itemId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

export function StudioFilterRail({
  items,
  activeId,
  scopeKey,
  onSelect,
  ariaLabel,
  idPrefix,
  getPanelId,
  primaryIds,
  maxPrimary = 5,
  selectionMode = 'tab',
  barClassName,
  tabsClassName,
  tabClassName,
  barDataAttrs,
  scrollRoot,
  sticky = true,
  trailing,
}: {
  items: readonly StudioFilterRailItem[];
  activeId: string;
  scopeKey: string;
  onSelect: (id: string) => void;
  ariaLabel: string;
  /** Optional prefix for deterministic tab DOM ids (for tabpanel aria-labelledby association). */
  idPrefix?: string;
  /** Optional resolver returning the controlled tabpanel id for a given item id. */
  getPanelId?: (id: string) => string | undefined;
  /** Explicit set of item IDs to keep visible on the main rail; remaining items move into "More". */
  primaryIds?: ReadonlySet<string>;
  /** Maximum number of primary tabs before collapsing overflow into "More" (skipped if only 1 item would overflow). */
  maxPrimary?: number;
  /** 'tab' uses role="tablist"/role="tab"/aria-selected (SuperAgent studios); 'nav' uses <nav>/aria-current (Marketing Studio). */
  selectionMode?: 'tab' | 'nav';
  barClassName?: string;
  tabsClassName?: string;
  tabClassName?: string;
  barDataAttrs?: Record<string, string | undefined>;
  scrollRoot?: RefObject<HTMLElement | null>;
  sticky?: boolean;
  trailing?: ReactNode;
}) {
  const { t, locale } = useI18n();
  const generatedId = useId();
  const resolvedIdPrefix = idPrefix ?? generatedId;
  const [moreOpen, setMoreOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const [hidden, setHidden] = useState(false);
  const moreOpenRef = useRef(false);
  moreOpenRef.current = moreOpen;
  const barRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const { primaryItems, overflowItems } = useMemo(() => {
    if (primaryIds) {
      return {
        primaryItems: items.filter(item => primaryIds.has(item.id)),
        overflowItems: items.filter(item => !primaryIds.has(item.id)),
      };
    }
    if (items.length > maxPrimary + 1) {
      return {
        primaryItems: items.slice(0, maxPrimary),
        overflowItems: items.slice(maxPrimary),
      };
    }
    return { primaryItems: items, overflowItems: [] as StudioFilterRailItem[] };
  }, [items, primaryIds, maxPrimary]);

  const activeOverflow = useMemo(
    () => overflowItems.find(item => item.id === activeId) ?? null,
    [overflowItems, activeId],
  );

  // Close the overflow popover & reveal bar on studio/scope change.
  useEffect(() => {
    setMoreOpen(false);
    setHidden(false);
  }, [scopeKey]);

  // Headroom sticky behavior across all 4 studios:
  // - Borderless & visible at rest below the composer
  // - Elevates into a solid floating capsule when stuck
  // - Smoothly hides while scrolling down into the feed (avoiding a double-pill sandwich with the bottom dock)
  // - Reappears immediately on a light upward scroll so switching categories stays effortless
  useEffect(() => {
    if (!sticky) {
      setStuck(false);
      setHidden(false);
      return;
    }
    const sentinel = sentinelRef.current;
    const scroller = scrollRoot?.current
      ?? sentinel?.closest<HTMLElement>('.om-sa-messages, .om-ads-framer-hub, .om-explore, .om-game-scroll')
      ?? null;
    if (!sentinel || !scroller) return;

    let lastTop = scroller.scrollTop;
    let directionalDelta = 0;

    const isInteracting = () => {
      if (moreOpenRef.current) return true;
      const bar = barRef.current;
      if (!bar) return false;
      const activeEl = document.activeElement;
      if (activeEl && bar.contains(activeEl)) return true;
      if (bar.querySelector('[aria-expanded="true"], [data-popup-open]')) return true;
      return false;
    };

    const syncScroll = () => {
      const barTop = barRef.current ? parseFloat(getComputedStyle(barRef.current).top) || 12 : 12;
      const nextStuck = sentinel.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + barTop + 32;
      setStuck(prev => (prev === nextStuck ? prev : nextStuck));

      const currentTop = scroller.scrollTop;
      const step = currentTop - lastTop;
      lastTop = currentTop;

      if (!nextStuck || currentTop <= 4) {
        directionalDelta = 0;
        setHidden(false);
        return;
      }

      if (isInteracting()) {
        directionalDelta = 0;
        setHidden(false);
        return;
      }

      if (step > 0) {
        directionalDelta = directionalDelta > 0 ? directionalDelta + step : step;
        if (directionalDelta >= 28) setHidden(true);
      } else if (step < 0) {
        directionalDelta = directionalDelta < 0 ? directionalDelta + step : step;
        if (directionalDelta <= -14) setHidden(false);
      }
    };

    syncScroll();
    scroller.addEventListener('scroll', syncScroll, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(syncScroll) : null;
    observer?.observe(scroller);
    return () => {
      scroller.removeEventListener('scroll', syncScroll);
      observer?.disconnect();
    };
  }, [sticky, scrollRoot, scopeKey]);

  const layoutSig = `${locale}:${items.map(item => `${item.id}:${item.label}:${item.count ?? ''}`).join(',')}`;
  const { trackRef, pill } = useShowcaseTabGlide(activeId, scopeKey, layoutSig);

  const handleSelect = (id: string) => {
    setMoreOpen(false);
    setHidden(false);
    onSelect(id);
  };

  const hasActivePrimary = primaryItems.some(item => item.id === activeId);

  const handleTablistKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (selectionMode !== 'tab' || primaryItems.length === 0) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target as HTMLElement | null;
    if (!target || target.closest('.om-sfr-more-popover')) return;
    const currentTab = target.closest<HTMLElement>('[role="tab"]:not(.om-sfr-more-item)');
    if (!currentTab) return;
    const isMoreTriggerTab = currentTab.classList.contains('om-sfr-more-trigger');
    const currentIndex = isMoreTriggerTab
      ? primaryItems.length
      : primaryItems.findIndex(item => studioFilterTabId(resolvedIdPrefix, item.id) === currentTab.id);
    if (currentIndex < 0) return;

    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = isMoreTriggerTab ? 0 : (currentIndex + 1) % primaryItems.length;
    else if (event.key === 'ArrowLeft') nextIndex = isMoreTriggerTab ? primaryItems.length - 1 : (currentIndex - 1 + primaryItems.length) % primaryItems.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = primaryItems.length - 1;
    else return;

    event.preventDefault();
    (event as unknown as { preventBaseUIHandler?: () => void }).preventBaseUIHandler?.();
    const nextItem = primaryItems[nextIndex];
    if (!nextItem) return;
    handleSelect(nextItem.id);
    const nextId = studioFilterTabId(resolvedIdPrefix, nextItem.id);
    const nextButton = document.getElementById(nextId);
    nextButton?.focus();
  };

  const renderItemButton = (item: StudioFilterRailItem, isOverflow: boolean, index: number) => {
    const selected = activeId === item.id;
    const classes = [
      'om-sfr-tab',
      selectionMode === 'tab' ? 'om-sa-showcase-tab' : undefined,
      tabClassName,
      item.className,
      isOverflow ? 'om-sfr-more-item' : undefined,
    ].filter(Boolean).join(' ');
    const baseTabDomId = selectionMode === 'tab' ? studioFilterTabId(resolvedIdPrefix, item.id) : undefined;
    // When an overflow item is active and the popover is closed, the visible More trigger owns the
    // canonical tab id, role="tab", aria-selected, and aria-controls so the tabpanel's aria-labelledby
    // resolves to a single visible tab. When the popover opens, the More trigger releases tab ownership
    // so only the active overflow option inside the menu is exposed as a selected tab.
    const delegatedToTrigger = isOverflow && selected && !moreOpen;
    const tabDomId = baseTabDomId
      ? (delegatedToTrigger ? `${baseTabDomId}-option` : baseTabDomId)
      : undefined;
    const tabIndex = selectionMode === 'tab' && !isOverflow
      ? (selected || (!hasActivePrimary && !activeOverflow && index === 0) ? 0 : -1)
      : undefined;
    const controlsId = selectionMode === 'tab' && !delegatedToTrigger ? getPanelId?.(item.id) : undefined;

    if (selectionMode === 'tab' && !isOverflow) {
      return (
        <TabsTrigger
          key={item.id}
          value={item.id}
          id={tabDomId}
          tabIndex={tabIndex}
          aria-controls={controlsId}
          data-tab-id={item.tabId}
          data-active={selected || undefined}
          data-featured={item.featured || undefined}
          className={classes}
          onClick={selected ? () => handleSelect(item.id) : undefined}
        >
          {item.icon}
          <span>{item.label}</span>
          {item.badge}
          {typeof item.count === 'number' && <span className="om-sa-tab-count">{item.count}</span>}
        </TabsTrigger>
      );
    }

    return (
      <Button
        key={item.id}
        id={tabDomId}
        variant="plain"
        type="button"
        role={selectionMode === 'tab' ? 'tab' : undefined}
        tabIndex={tabIndex}
        aria-selected={selectionMode === 'tab' ? selected : undefined}
        aria-controls={controlsId}
        aria-current={selectionMode === 'nav' && selected ? 'page' : undefined}
        data-tab-id={item.tabId}
        data-active={selected || undefined}
        data-featured={item.featured || undefined}
        className={classes}
        onClick={() => handleSelect(item.id)}
      >
        {item.icon}
        <span>{item.label}</span>
        {item.badge}
        {typeof item.count === 'number' && <span className="om-sa-tab-count">{item.count}</span>}
      </Button>
    );
  };

  const trackContent = (
    <>
      {pill && (
        <span
          className="om-sa-showcase-tab-glide"
          data-featured={pill.featured || undefined}
          data-instant={pill.instant || undefined}
          aria-hidden="true"
          style={{
            transform: `translate3d(${pill.x}px, ${pill.y}px, 0)`,
            width: `${pill.width}px`,
            height: `${pill.height}px`,
          }}
        />
      )}
      {primaryItems.map((item, index) => renderItemButton(item, false, index))}
      {overflowItems.length > 0 && (
        <div className="om-sfr-more-wrap">
          <Popover
            open={moreOpen}
            onOpenChange={setMoreOpen}
            side="bottom"
            align="center"
            sideOffset={10}
            container={null}
            keepMounted
            initialFocus={false}
            aria-label={t('More')}
            className="om-sfr-more-popover"
            trigger={
              <Button
                id={selectionMode === 'tab' && activeOverflow && !moreOpen ? studioFilterTabId(resolvedIdPrefix, activeOverflow.id) : undefined}
                variant="plain"
                type="button"
                role={selectionMode === 'tab' && activeOverflow && !moreOpen ? 'tab' : undefined}
                tabIndex={selectionMode === 'tab' && activeOverflow && !moreOpen ? 0 : undefined}
                aria-selected={selectionMode === 'tab' && activeOverflow && !moreOpen ? true : undefined}
                aria-controls={selectionMode === 'tab' && activeOverflow && !moreOpen ? getPanelId?.(activeOverflow.id) : undefined}
                aria-current={selectionMode === 'nav' && activeOverflow ? 'page' : undefined}
                className="om-sfr-more-trigger"
                aria-expanded={moreOpen}
                data-active={activeOverflow ? 'true' : undefined}
              >
                <span>{activeOverflow ? activeOverflow.label : t('More')}</span>
                <RiArrowDownSLine size={14} />
              </Button>
            }
          >
            <div className="om-sfr-more-menu">
              {overflowItems.map((item, index) => renderItemButton(item, true, index))}
            </div>
          </Popover>
        </div>
      )}
    </>
  );

  const tabsClasses = ['om-sfr-tabs', tabsClassName].filter(Boolean).join(' ');
  const barClasses = [barClassName].filter(Boolean).join(' ');

  return (
    <>
      {sticky && <div ref={sentinelRef} className="om-sfr-sentinel om-sa-showcase-bar-sentinel" aria-hidden="true" />}
      <div
        ref={barRef}
        className={barClasses || undefined}
        data-studio-filter-rail="true"
        data-stuck={sticky && stuck ? 'true' : undefined}
        data-headroom-hidden={sticky && stuck && hidden ? 'true' : undefined}
        onFocusCapture={() => setHidden(false)}
        {...barDataAttrs}
      >
        {selectionMode === 'nav' ? (
          <nav
            ref={trackRef as RefObject<HTMLElement>}
            className={tabsClasses}
            aria-label={ariaLabel}
            data-glide-ready={pill ? 'true' : undefined}
          >
            {trackContent}
          </nav>
        ) : (
          <Tabs
            variant="text"
            size="mini"
            className="contents"
            value={activeId}
            onValueChange={next => handleSelect(String(next))}
          >
            <TabsList
              ref={trackRef}
              className={tabsClasses}
              aria-label={ariaLabel}
              activateOnFocus
              data-glide-ready={pill ? 'true' : undefined}
              onKeyDown={handleTablistKeyDown}
            >
              {trackContent}
            </TabsList>
          </Tabs>
        )}
        {trailing}
      </div>
    </>
  );
}
