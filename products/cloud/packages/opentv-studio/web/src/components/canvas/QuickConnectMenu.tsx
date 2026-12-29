import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import RiArrowLeftLine from 'open-design-ui/icons/arrow-left-line';
import RiArrowRightLine from 'open-design-ui/icons/arrow-right-line';
import RiArrowRightSLine from 'open-design-ui/icons/arrow-right-s-line';
import { Button } from 'open-design-ui/button';
import { cn } from 'open-design-ui/cn';
import type { UniversalQuickSpawnItem } from '@shared/canvas-ports';
import { getNodeTypeIcon } from '../drawers/NodeListDrawer';
import { computeQuickConnectPosition } from './quickConnectPosition';

export interface QuickConnectMenuProps {
  anchorNodeId: string;
  anchorHandleId: string | null;
  anchorScreenX: number;
  anchorScreenY: number;
  origin: 'port-click' | 'drag-blank';
  stageWidth: number;
  stageHeight: number;
  direction: 'downstream' | 'upstream';
  anchorLabel?: string;
  options: UniversalQuickSpawnItem[];
  isZh: boolean;
  onSelect: (option: UniversalQuickSpawnItem) => void;
  onClose: () => void;
}

export const QuickConnectMenu: React.FC<QuickConnectMenuProps> = ({
  anchorNodeId,
  anchorHandleId,
  anchorScreenX,
  anchorScreenY,
  origin,
  stageWidth,
  stageHeight,
  direction,
  anchorLabel,
  options,
  isZh,
  onSelect,
  onClose,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const firstEnabledIndex = options.findIndex((opt) => !opt.disabled);
  const [activeIndex, setActiveIndex] = useState(firstEnabledIndex);
  const [measuredHeight, setMeasuredHeight] = useState<number | undefined>(undefined);

  useEffect(() => {
    setActiveIndex(options.findIndex((opt) => !opt.disabled));
  }, [options]);

  useEffect(() => {
    const focusFirstItem = () => {
      const idx = options.findIndex((opt) => !opt.disabled);
      if (idx >= 0) {
        itemRefs.current[idx]?.focus({ preventScroll: true });
      } else {
        menuRef.current?.focus({ preventScroll: true });
      }
    };
    focusFirstItem();
    const frame = window.requestAnimationFrame(() => {
      if (menuRef.current && !menuRef.current.contains(document.activeElement)) {
        focusFirstItem();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [anchorNodeId, anchorHandleId, direction, origin, options]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const nextHeight = Math.ceil(el.getBoundingClientRect().height);
    if (nextHeight > 0) {
      setMeasuredHeight((prev) => (prev === nextHeight ? prev : nextHeight));
    }
  }, [options, stageWidth, stageHeight, anchorNodeId, anchorHandleId]);

  useEffect(() => {
    const handleMouseDown = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (menuRef.current && target && menuRef.current.contains(target)) {
        return;
      }
      if (origin === 'port-click') {
        const handleEl = target?.closest<HTMLElement>('.react-flow__handle');
        const expectedHandleId = anchorHandleId ?? (direction === 'downstream' ? 'out' : 'in');
        if (
          handleEl &&
          handleEl.dataset.nodeid === anchorNodeId &&
          (handleEl.dataset.handleid ?? null) === expectedHandleId
        ) {
          return;
        }
      }
      onClose();
    };

    const handleEscape = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || ev.isComposing) return;
      ev.preventDefault();
      ev.stopPropagation();
      onClose();
    };

    window.addEventListener('mousedown', handleMouseDown, true);
    window.addEventListener('keydown', handleEscape, true);
    return () => {
      window.removeEventListener('mousedown', handleMouseDown, true);
      window.removeEventListener('keydown', handleEscape, true);
    };
  }, [anchorHandleId, anchorNodeId, direction, onClose, origin]);

  const findNextEnabledIndex = (start: number, step: 1 | -1): number => {
    if (options.length === 0) return -1;
    for (let offset = 1; offset <= options.length; offset += 1) {
      const idx = (start + step * offset + options.length) % options.length;
      if (!options[idx]?.disabled) return idx;
    }
    return -1;
  };

  const moveFocus = (nextIdx: number) => {
    if (nextIdx < 0 || options[nextIdx]?.disabled) return;
    setActiveIndex(nextIdx);
    itemRefs.current[nextIdx]?.focus({ preventScroll: true });
  };

  const handleMenuKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    if (ev.nativeEvent.isComposing) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      onClose();
      return;
    }
    if (options.length === 0) return;

    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      ev.stopPropagation();
      const base = activeIndex >= 0 ? activeIndex : -1;
      moveFocus(findNextEnabledIndex(base, 1));
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      ev.stopPropagation();
      const base = activeIndex >= 0 ? activeIndex : 0;
      moveFocus(findNextEnabledIndex(base, -1));
    } else if (ev.key === 'Home') {
      ev.preventDefault();
      ev.stopPropagation();
      moveFocus(options.findIndex((o) => !o.disabled));
    } else if (ev.key === 'End') {
      ev.preventDefault();
      ev.stopPropagation();
      for (let idx = options.length - 1; idx >= 0; idx -= 1) {
        if (!options[idx]?.disabled) {
          moveFocus(idx);
          break;
        }
      }
    } else if (ev.key === 'Enter' || ev.key === ' ') {
      const chosen = activeIndex >= 0 ? options[activeIndex] : undefined;
      if (chosen && !chosen.disabled) {
        ev.preventDefault();
        ev.stopPropagation();
        onSelect(chosen);
      }
    }
  };

  const estimatedHeight = 40 + Math.max(1, options.length) * 38 + 12;
  const pos = computeQuickConnectPosition({
    anchorScreenX,
    anchorScreenY,
    stageWidth,
    stageHeight,
    direction,
    origin,
    menuWidth: 228,
    menuHeight: measuredHeight ?? estimatedHeight,
  });

  const headerTitle =
    direction === 'downstream'
      ? isZh
        ? '引用该节点生成'
        : 'Generate with this node'
      : isZh
        ? '添加上游参考节点'
        : 'Add upstream input';

  return (
    <div
      ref={menuRef}
      role="menu"
      tabIndex={-1}
      data-testid="quick-connect-menu"
      data-flipped-x={pos.flippedHorizontal ? 'true' : undefined}
      aria-label={anchorLabel ? `${headerTitle} · ${anchorLabel}` : headerTitle}
      className="otv-quick-connect-menu nowheel"
      style={{
        left: pos.left,
        top: pos.top,
        maxWidth: pos.maxWidth,
        maxHeight: pos.maxHeight,
      }}
      onKeyDown={handleMenuKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="otv-quick-connect-header">
        <span className="otv-quick-connect-title" title={headerTitle}>
          {direction === 'downstream' ? (
            <RiArrowRightLine size={12} aria-hidden="true" />
          ) : (
            <RiArrowLeftLine size={12} aria-hidden="true" />
          )}
          <span className="otv-quick-connect-title-text">{headerTitle}</span>
        </span>
      </div>

      <div className="otv-quick-connect-list">
        {options.length === 0 ? (
          <div className="otv-quick-connect-empty">
            {isZh ? '暂无可连接的推荐节点' : 'No compatible nodes available'}
          </div>
        ) : (
          options.map((opt, idx) => {
            const isDisabled = Boolean(opt.disabled);
            return (
              <Button
                key={opt.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="menuitem"
                variant="plain"
                disabled={isDisabled}
                aria-disabled={isDisabled ? 'true' : undefined}
                data-disabled={isDisabled ? 'true' : undefined}
                title={
                  isDisabled
                    ? isZh
                      ? opt.disabledReasonZh
                      : opt.disabledReasonEn
                    : isZh
                      ? opt.descZh
                      : opt.descEn
                }
                className={cn(
                  'otv-quick-connect-item',
                  !isDisabled && idx === activeIndex && 'active',
                )}
                onMouseEnter={() => {
                  if (!isDisabled) setActiveIndex(idx);
                }}
                onFocus={() => {
                  if (!isDisabled) setActiveIndex(idx);
                }}
                onClick={() => {
                  if (!isDisabled) onSelect(opt);
                }}
              >
                <span className="otv-node-icon" aria-hidden="true">
                  {getNodeTypeIcon(opt.nodeType)}
                </span>
                <span className="otv-quick-connect-label">{isZh ? opt.labelZh : opt.labelEn}</span>
                {opt.badge && (
                  <span className="otv-badge otv-badge-accent otv-quick-connect-badge">
                    {opt.badge}
                  </span>
                )}
                {opt.nodeType === 'script' && (
                  <RiArrowRightSLine size={13} className="otv-quick-connect-chevron" aria-hidden="true" />
                )}
              </Button>
            );
          })
        )}
      </div>
    </div>
  );
};
