import type { GalleryTemplate } from '../../../shared/catalog';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { motionTemplatePrompt } from './motionTemplatePrompt';

export type ShowcaseResource = SuperAgentResourceAttachment & { prompt?: string; hoverVideoUrl?: string; motionTemplate?: GalleryTemplate };

export function motionTemplatePromptCard(tpl: GalleryTemplate): ShowcaseResource {
  return {
    id: tpl.id,
    kind: 'motion-template',
    title: tpl.title,
    subtitle: tpl.brand || tpl.subtitle || tpl.collection || 'Motion',
    previewUrl: tpl.posterUrl,
    hoverVideoUrl: tpl.previewUrl,
    motionTemplate: tpl,
    tags: tpl.tags,
    prompt: motionTemplatePrompt(tpl) || tpl.title,
  };
}

export function filterByShowcaseQuery(items: SuperAgentResourceAttachment[], query: string) {
  if (!query) return items;
  return items.filter(item =>
    [item.id, item.title, item.subtitle, item.scenario, ...(item.tags ?? [])]
      .some(text => text?.toLocaleLowerCase().includes(query)),
  );
}
