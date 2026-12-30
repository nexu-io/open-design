import { showcaseImages } from './signInShowcaseImages';

export const showcaseTimeout = 15000;
export const showcaseQuery = '(min-width: 960px)';

export function canLoadShowcase() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !connection?.saveData && window.matchMedia?.(showcaseQuery).matches;
}

let warmed = false;
export function prefetchShowcase() {
  if (warmed || !canLoadShowcase()) return;
  warmed = true;
  for (const { url } of Object.values(showcaseImages)) {
    const image = new Image();
    image.fetchPriority = 'low';
    image.src = url;
  }
}
