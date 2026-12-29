import type { HubShowcaseCase } from '../modelHubs';
import type { StudioDestination } from '../creativeStudios';
import templates from './seedance-2-6/catalog.json';

declare const __MODEL_HUB_PREVIEW_URLS__: Record<string, string>;

export function buildSeedance26ShowcaseCases(destination: StudioDestination): HubShowcaseCase[] {
  return templates.map(template => ({
    ...template,
    poster: __MODEL_HUB_PREVIEW_URLS__[`hub-${template.id}.webp`],
    video: __MODEL_HUB_PREVIEW_URLS__[`hub-${template.id}.mp4`],
    destination,
  }));
}
