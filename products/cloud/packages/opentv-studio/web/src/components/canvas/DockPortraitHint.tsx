import { use } from 'react';
import { Button } from 'open-design-ui/button';
import RiInformationLine from 'open-design-ui/icons/information-line';
import { Popover, PopoverContent, PopoverTrigger } from 'open-design-ui/popover';
import { isPortraitRestricted } from '@shared/portrait-policy';
import type { ModelDescriptor } from '@shared/types';
import { PortalContainer } from '../../productRoot';
import { useAppStore } from '@/store/useAppStore';
import { useI18n } from '@/store/useI18n';

interface Props {
  canvasId: string;
  nodeId: string;
  model: ModelDescriptor;
  mode: string;
}

// This describes a model limitation. Image provenance alone says nothing about
// whether the subject is a person, so we never mark the selected image as invalid.
export function DockPortraitHint({ canvasId, nodeId, model, mode }: Props) {
  const hint = useI18n().workspace.portraitHint;
  const container = use(PortalContainer);
  const pending = useAppStore(s => s.getActiveProject()?.videoOrders?.some(order =>
    order.canvasId === canvasId && order.nodeId === nodeId && (order.status === 'pending' || order.status === 'succeeded')));
  if (pending || !isPortraitRestricted(model) ||
      !['image-to-video', 'first-last-frame', 'reference-to-video'].includes(mode)) return null;

  return (
    <Popover triggerMode="hover">
      <PopoverTrigger
        delay={200}
        render={<Button type="button" variant="ghost" size="xs" className="otv-subtle"
          aria-label={hint} data-testid="dock-portrait-hint" icon={<RiInformationLine size={14} aria-hidden="true" />} />}
      />
      <PopoverContent variant="hint" size="mini" placement="top" container={container}
        initialFocus={false} aria-label={hint} data-testid="dock-portrait-hint-text">
        {hint}
      </PopoverContent>
    </Popover>
  );
}
