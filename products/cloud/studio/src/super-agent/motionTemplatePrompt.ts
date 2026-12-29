import type { GalleryTemplate } from '../../../shared/catalog';

export function motionTemplatePrompt(item: GalleryTemplate): string {
  const description = item.description?.trim();
  const style = item.styleDescription?.trim();
  return description && style && description !== style
    ? `${description}\n\n${style}`
    : description || style || '';
}
