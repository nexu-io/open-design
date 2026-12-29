import { type ResourceCategoryTab } from './ResourcePickerDialog';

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
