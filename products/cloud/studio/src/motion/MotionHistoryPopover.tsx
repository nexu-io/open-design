import { Popover } from '@base-ui/react/popover';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useStudioShellContext } from '../contexts/StudioContext';
import { Button } from 'open-design-ui/button';
import { Tooltip } from '../components/ui';
import { useI18n } from '../i18n/I18n';
import { MotionHistoryPanel } from './MotionHistoryPanel';
import { trackStudioClick } from './editorTracking';
import { RiCloseLine, RiHistoryLine } from 'open-design-ui/icons';

export function MotionHistoryPopover({ actions }: { actions?: ReactNode }) {
  const { t } = useI18n();
  const { projectId } = useStudioShellContext();
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  useEffect(() => setOpen(false), [projectId]);

  return <Popover.Root modal open={open} onOpenChange={next => { if (next && !open) trackStudioClick('version_history', 'open_history', projectId); setOpen(next); }}>
    <Tooltip label={t('Version history')}>
      <Popover.Trigger render={<Button variant="ghost" size="xs" ref={triggerRef} className="text-text-0" aria-label={t('Version history')}
        icon={<RiHistoryLine size={16} />} />} />
    </Tooltip>
    <Popover.Portal>
      <Popover.Backdrop className="fixed inset-0 z-140" />
      <Popover.Positioner side="bottom" align="end" sideOffset={8} collisionPadding={12}
        collisionAvoidance={{ side: 'none', align: 'shift' }} positionMethod="fixed" className="z-150">
        <Popover.Popup data-testid="history-popover" finalFocus={triggerRef} aria-describedby={undefined}
          className="hf-floating-motion flex h-[min(520px,var(--available-height))] w-[min(320px,calc(100vw-24px))] flex-col overflow-hidden rounded-xl border border-border bg-surface text-text-1 shadow-menu outline-none">
          <div className="flex shrink-0 items-center justify-between px-3 py-2">
            <Popover.Title className="text-step-14 font-semibold">{t('Version history')}</Popover.Title>
            {actions}
            <Popover.Close render={<Button variant="ghost" size="xs" aria-label={t('Close')} icon={<RiCloseLine size={16} />} />} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <MotionHistoryPanel compact allowPinning={false} />
          </div>
        </Popover.Popup>
      </Popover.Positioner>
    </Popover.Portal>
  </Popover.Root>;
}
