import { type ResourceCategoryTab } from './ResourcePickerDialog';

export type ComposerCommandId = 'compact' | 'export-logs' | 'feedback';

export type AttachmentView = 'attachments' | 'workspace' | 'motion-attachments' | 'motion-workspace' | 'brand-kits';
export type ComposerMentionMenuSource = 'at' | 'plus' | 'slash' | 'design-attachments' | AttachmentView;

export function anchorsToAttachmentButton(source: ComposerMentionMenuSource) {
  return source === 'design-attachments' || source === 'motion-attachments'
    || source === 'motion-workspace' || source === 'brand-kits';
}

export type ComposerMentionMenuHandle = {
  move: (delta: -1 | 1) => void;
  confirm: () => boolean;
};

export type MentionMenuCategory =
  | 'all'
  | 'file'
  | 'chat'
  | 'asset'
  | 'brand-kit'
  | 'template'
  | 'skills'
  | 'projects'
  | 'model';

export function mapResourceTabToMentionCategory(tab: ResourceCategoryTab): MentionMenuCategory {
  switch (tab) {
    case 'motion-template':
    case 'design-template':
      return 'template';
    case 'workflow':
    case 'skills':
      return 'skills';
    case 'asset':
      return 'asset';
    case 'brand-kit':
      return 'brand-kit';
    case 'projects':
      return 'projects';
    case 'model':
      return 'model';
    default:
      return 'all';
  }
}
