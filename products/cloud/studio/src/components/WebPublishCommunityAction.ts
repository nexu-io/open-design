import { createContext, type ComponentType } from 'react';
import type { WebPublishPopoverProps } from './WebPublishPopover';

type CommunityActionProps = Pick<WebPublishPopoverProps, 'targetKind' | 'targetId' | 'filePath' | 'title' | 'onNotify'> & {
  slug?: string;
  shareUrl?: string;
};

export const WebPublishCommunityAction = createContext<ComponentType<CommunityActionProps> | null>(null);
