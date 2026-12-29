import React, { useEffect } from 'react';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCollapseDiagonalLine from 'open-design-ui/icons/collapse-diagonal-line';
import RiExpandDiagonalLine from 'open-design-ui/icons/expand-diagonal-line';
import RiLayoutLeftLine from 'open-design-ui/icons/layout-left-line';
import RiUnpinLine from 'open-design-ui/icons/unpin-line';
import { Badge } from 'open-design-ui/badge';
import { cn } from 'open-design-ui/cn';
import { Button } from 'open-design-ui/button';
import { useAppStore } from '@/store/useAppStore';
import { LazyStyle } from '../common/LazyStyle';
import floatingDrawersCss from './floating-drawers.css?inline';

export interface FloatingDrawerShellProps {
  ariaLabel: string;
  title: string;
  count?: number;
  headerActions?: React.ReactNode;
  expandable?: boolean;
  children: React.ReactNode;
}

export const FloatingDrawerShell: React.FC<FloatingDrawerShellProps> = ({
  ariaLabel,
  title,
  count,
  headerActions,
  expandable = false,
  children,
}) => {
  const locale = useAppStore((s) => s.locale);
  const drawerPinned = useAppStore((s) => s.drawerPinned);
  const drawerExpanded = useAppStore((s) => s.drawerExpanded);
  const toggleDrawerPinned = useAppStore((s) => s.toggleDrawerPinned);
  const toggleDrawerExpanded = useAppStore((s) => s.toggleDrawerExpanded);
  const setActiveDrawer = useAppStore((s) => s.setActiveDrawer);
  const isZh = locale === 'zh-CN';

  useEffect(() => {
    if (drawerPinned) return;

    const onPointerDown = (e: PointerEvent) => {
      if (useAppStore.getState().modal !== null) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (
        target.closest('.otv-drawer') ||
        target.closest('.otv-rail') ||
        target.closest('.otv-od-positioner') ||
        target.closest('.otv-modal-backdrop') ||
        target.closest('[data-slot="modal-backdrop"]') ||
        target.closest('[data-slot="modal-panel"][data-odui-component="modal"]') ||
        target.closest('.otv-lightbox-backdrop')
      ) {
        return;
      }
      setActiveDrawer(null);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (e.isComposing || e.keyCode === 229) return;
      if (e.defaultPrevented) return;
      if (
        useAppStore.getState().modal !== null ||
        Boolean(document.querySelector('.otv-modal-backdrop, [data-slot="modal-backdrop"], [data-slot="modal-panel"][data-odui-component="modal"], .otv-lightbox-backdrop, .otv-od-positioner'))
      ) {
        return;
      }
      e.preventDefault();
      setActiveDrawer(null);
    };

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, false);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, false);
    };
  }, [drawerPinned, setActiveDrawer]);

  const pinTitle = drawerPinned
    ? isZh
      ? '取消固定（恢复浮窗）'
      : 'Unpin (floating drawer)'
    : isZh
      ? '固定到左侧'
      : 'Pin to left';

  const expandTitle = drawerExpanded
    ? isZh
      ? '收起宽度'
      : 'Collapse width'
    : isZh
      ? '展开宽视图'
      : 'Expand width';

  return (
    <aside
      className={cn(
        'otv-drawer',
        drawerPinned ? 'otv-drawer-pinned' : 'otv-drawer-floating',
        expandable && drawerExpanded && 'otv-drawer-expanded',
      )}
      aria-label={ariaLabel}
      data-drawer-mode={drawerPinned ? 'pinned' : 'floating'}
    >
      <LazyStyle id="floating-drawers" css={floatingDrawersCss} />
      <div className="otv-drawer-header">
        <div className="otv-drawer-title-group">
          <h3 className="otv-drawer-title">{title}</h3>
          {typeof count === 'number' && (
            <Badge count={count} showZero variant="neutral" size="sm" />
          )}
        </div>

        <div className="otv-drawer-header-actions">
          {headerActions}
          {expandable && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={expandTitle}
              title={expandTitle}
              aria-pressed={drawerExpanded}
              className="otv-editor-toggle"
              data-testid="drawer-expand-btn"
              icon={
                drawerExpanded ? (
                  <RiCollapseDiagonalLine size={14} aria-hidden="true" />
                ) : (
                  <RiExpandDiagonalLine size={14} aria-hidden="true" />
                )
              }
              onClick={toggleDrawerExpanded}
            />
          )}
          <Button
            type="button"
            variant="ghost"
            size="xs"
            className="otv-editor-toggle"
            aria-label={pinTitle}
            title={pinTitle}
            aria-pressed={drawerPinned}
            data-testid="drawer-pin-btn"
            icon={
              drawerPinned ? (
                <RiUnpinLine size={14} aria-hidden="true" />
              ) : (
                <RiLayoutLeftLine size={14} aria-hidden="true" />
              )
            }
            onClick={toggleDrawerPinned}
          />
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={isZh ? '关闭抽屉' : 'Close drawer'}
            title={isZh ? '关闭' : 'Close'}
            icon={<RiCloseLine size={15} aria-hidden="true" />}
            onClick={() => setActiveDrawer(null)}
          />
        </div>
      </div>

      <div className="otv-drawer-body">{children}</div>
    </aside>
  );
};
