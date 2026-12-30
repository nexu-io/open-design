import { apiUrl } from './api-paths.ts';

/** Demos served by this deployment, so their preview does not depend on the original site. Keyed by the original address. */
const HOSTED_DEMO_IDS: Readonly<Record<string, string>> = {
  'https://canvas-gauges.com/': 'canvas-gauges',
};

/** The published catalog still lists the original address, so replace it when the item is read. */
export function hostedDemoPreviewUrl(previewUrl: string): string {
  const id = Object.hasOwn(HOSTED_DEMO_IDS, previewUrl) ? HOSTED_DEMO_IDS[previewUrl] : undefined;
  return id ? apiUrl(`html-community/preview/demos/${id}`) : previewUrl;
}
