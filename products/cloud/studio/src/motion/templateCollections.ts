import { matchesTemplateCategory, type GalleryTemplate } from '../../../shared/catalog';
import { isFormatCategory, type TemplateCollection } from './templateCollectionRoutes';
import { facetValues } from './templateDiscovery';
import { aiTechnologyIndustry, discoveryIndustries, discoveryPurposes, orderedPurposes } from './templateDiscoveryTaxonomy';

export { findTemplateCollection, formatCategories, isFormatCategory, type TemplateCollection } from './templateCollectionRoutes';

export function collectionFacet(collection?: TemplateCollection | null): { key: 'uses' | 'industries'; value: string } | null {
  if (collection === 'ai-technology') return { key: 'industries', value: aiTechnologyIndustry };
  if (collection?.startsWith('purpose:')) return { key: 'uses', value: collection.slice(8) };
  if (collection?.startsWith('industry:')) return { key: 'industries', value: collection.slice(9) };
  return null;
}

export function industryCollection(value: string): TemplateCollection {
  return value === aiTechnologyIndustry ? 'ai-technology' : `industry:${value}`;
}

export function templateCollectionFacets(catalog: GalleryTemplate[]) {
  return {
    purposes: orderedPurposes(catalog.flatMap(discoveryPurposes)),
    industries: [...new Set(catalog.flatMap(discoveryIndustries))],
  };
}

export function templatesInCollection(catalog: GalleryTemplate[], collection: TemplateCollection | null) {
  if (isFormatCategory(collection)) return catalog.filter(item => matchesTemplateCategory(item, collection));
  const facet = collectionFacet(collection);
  if (!facet) return catalog;
  const matches = catalog.filter(item => facetValues(item, facet.key).includes(facet.value));
  if (facet.key !== 'industries') return matches;

  // Surface a variety of brands first and retain the remaining works for full-catalog browsing.
  const seenBrands = new Set<string>();
  const firstWorks: GalleryTemplate[] = [];
  const otherWorks: GalleryTemplate[] = [];
  for (const item of matches) {
    const brand = item.brand?.trim();
    if (brand && seenBrands.has(brand)) otherWorks.push(item);
    else firstWorks.push(item);
    if (brand) seenBrands.add(brand);
  }
  return [...firstWorks, ...otherWorks];
}
