import { prepareSearchDocument } from '../../../shared/fuzzy-search';
import { creativeStudios, type CreativeStudio } from '../../../shared/studio-catalog';

export type StudioSearchCatalogOptions = {
  openAdsEnabled?: boolean;
  studios?: readonly CreativeStudio[];
};

// Deprecated low-traffic studios stay in `creativeStudios` as internal descriptors but are excluded from search.
// Legacy `marketing` merges into `ads` ("Marketing Studio") as a searchable alias when OpenAds is enabled.
const DEPRECATED_SEARCH_STUDIO_IDS = new Set<string>(['3d', 'shorts', 'explainer', 'cinema']);

const studioCollisionPriority: Readonly<Record<string, number>> = {
  ads: 2,
  marketing: 1,
};

export function prepareStudioSearchCatalog(
  translate: (text: string) => string,
  options: StudioSearchCatalogOptions = {},
) {
  const { openAdsEnabled = true, studios = creativeStudios } = options;
  const eligible = studios.filter(
    studio => !DEPRECATED_SEARCH_STUDIO_IDS.has(studio.id)
      && (openAdsEnabled || (studio.id !== 'ads' && studio.id !== 'marketing')),
  );
  const byLabel = new Map<string, { winner: CreativeStudio; index: number; aliases: Set<string> }>();
  const items: CreativeStudio[] = [];

  for (const studio of eligible) {
    const label = translate(studio.title);
    const existing = byLabel.get(label);
    if (!existing) {
      byLabel.set(label, {
        winner: studio,
        index: items.length,
        aliases: new Set<string>([studio.title, studio.id]),
      });
      items.push(studio);
      continue;
    }
    existing.aliases.add(studio.title);
    existing.aliases.add(studio.id);
    if ((studioCollisionPriority[studio.id] ?? 0) > (studioCollisionPriority[existing.winner.id] ?? 0)) {
      existing.winner = studio;
      items[existing.index] = studio;
    }
  }

  const entries = items.map(studio => {
    const label = translate(studio.title);
    const aliases = [...(byLabel.get(label)?.aliases ?? [studio.title, studio.id])];
    return {
      studio,
      label,
      aliases,
    };
  });

  return {
    items,
    entries,
    indexed: entries.map(({ studio, label, aliases }) => ({
      item: studio,
      doc: prepareSearchDocument({
        id: studio.id,
        title: label,
        aliases,
      }),
    })),
  };
}
