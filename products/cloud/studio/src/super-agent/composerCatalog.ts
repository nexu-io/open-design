import { assetMediaUrl, assetVersion, type LibraryAsset } from '../../../shared/asset-library';
import type { GalleryTemplate, TemplatePage } from '../../../shared/catalog';
import { designRoutes, type DesignSkillSummary, type DesignTemplateSummary } from '../../../shared/design-project';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { designClient } from '../design/designClient';
import { readCachedCoveredTemplates, validTemplatePage } from '../motion/useCoveredTemplates';
import { motionApi } from '../motion/useWorkspace';

export function assetAttachments(assets: LibraryAsset[]): SuperAgentResourceAttachment[] {
  return assets.filter(asset => asset.currentVersionId).map(asset => {
    const current = assetVersion(asset);
    return {
      id: asset.id,
      kind: 'asset',
      title: asset.name,
      subtitle: current?.model || current?.source || asset.modality,
      modality: asset.modality,
      versionId: asset.currentVersionId,
      previewUrl: assetMediaUrl(asset.id, asset.currentVersionId),
    };
  });
}

export function motionTemplateToAttachment(tpl: GalleryTemplate): SuperAgentResourceAttachment {
  return {
    id: tpl.id,
    kind: 'motion-template',
    title: tpl.title,
    subtitle: tpl.subtitle || tpl.collection,
    previewUrl: tpl.posterUrl,
    tags: tpl.tags,
  };
}

export async function loadCloudMotionTemplatesForMention(locale: string, searchQuery: string): Promise<GalleryTemplate[]> {
  if (!searchQuery) {
    const cached = readCachedCoveredTemplates(locale);
    if (cached?.items?.length) return cached.items;
  }
  const query = new URLSearchParams({ category: 'all', covered: 'true', limit: '60', offset: '0', locale });
  if (searchQuery) query.set('query', searchQuery);
  const page = await motionApi<TemplatePage>(`/template-catalog?${query}`);
  return validTemplatePage(page) ? page.items : [];
}

export function designTemplateToAttachment(tpl: DesignTemplateSummary): SuperAgentResourceAttachment {
  return {
    id: tpl.id,
    kind: 'design-template',
    title: tpl.title,
    subtitle: `${tpl.scenario} · ${tpl.category}`,
    scenario: tpl.scenario,
    previewUrl: tpl.previewUrl,
    tags: tpl.tags,
  };
}

export function designSkillToAttachment(skill: DesignSkillSummary): SuperAgentResourceAttachment {
  return {
    id: skill.id,
    kind: 'design-skill',
    title: skill.title,
    subtitle: skill.description,
    previewUrl: designRoutes.catalogSkillCover(skill.id),
    scenario: skill.scenario ?? undefined,
    tags: skill.category ? [skill.category] : undefined,
  };
}

export async function loadDesignTemplateSummaries(): Promise<DesignTemplateSummary[]> {
  const out: DesignTemplateSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 10; page += 1) {
    const res = await designClient.listTemplates({ limit: 200, cursor });
    out.push(...res.items);
    if (!res.nextCursor) break;
    cursor = res.nextCursor;
  }
  return out;
}

export async function loadPublicDesignTemplates(): Promise<SuperAgentResourceAttachment[]> {
  return (await loadDesignTemplateSummaries()).map(designTemplateToAttachment);
}
