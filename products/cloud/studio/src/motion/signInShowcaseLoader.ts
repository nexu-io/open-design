import { showcaseImages } from './signInShowcaseImages';

export const showcaseTimeout = 15000;
export const showcaseQuery = '(min-width: 960px)';

export function canLoadShowcase() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return !connection?.saveData && window.matchMedia?.(showcaseQuery).matches;
}

// Share the network budget between the entry point, the current slide and lookahead.
const pending: Array<() => void> = [];
let active = 0;
function schedule(task: () => Promise<void>, urgent: boolean) {
  return new Promise<void>((resolve, reject) => {
    const start = () => {
      active++;
      task().then(resolve, reject).finally(() => {
        active--;
        pending.shift()?.();
      });
    };
    if (active < 3) start();
    else if (urgent) pending.unshift(start);
    else pending.push(start);
  });
}

function load(image: HTMLImageElement, url: string, signal: AbortSignal, urgent: boolean, prefetch = false) {
  return schedule(async () => {
    if (signal.aborted || !canLoadShowcase()) throw new Error('Showcase unavailable');
    image.fetchPriority = urgent ? 'high' : 'low';
    image.decoding = 'async';
    const cancel = () => image.removeAttribute('src');
    signal.addEventListener('abort', cancel, { once: true });
    try {
      if (prefetch) {
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve();
          image.onerror = reject;
          signal.addEventListener('abort', reject, { once: true });
          image.src = url;
        });
      } else {
        image.src = url;
        await image.decode();
      }
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }, urgent);
}

let warming: Promise<void> | undefined;
export function prefetchShowcase() {
  if (!canLoadShowcase() || warming) return;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), showcaseTimeout);
  warming = Promise.all(showcaseImages.games.map(({ url }) =>
    load(new Image(), url, controller.signal, false, true),
  )).then(() => undefined).catch(() => {
    controller.abort();
    warming = undefined;
  }).finally(() => clearTimeout(timeout));
}

export async function decodeSlide(element: HTMLElement, signal: AbortSignal, urgent: boolean) {
  const images = Array.from(element.querySelectorAll<HTMLImageElement>('img[data-src]'));
  // Browsers may discard decoded bitmaps between rotations.
  if (images.every(image => image.complete && image.naturalWidth > 0)) {
    await Promise.all(images.map(image => image.decode()));
    return;
  }
  // Repeated artwork in a scrolling column only needs one transfer.
  const groups = Map.groupBy(images, image => image.dataset.src!);
  await Promise.all(Array.from(groups, async ([url, [first, ...copies]]) => {
    await load(first!, url, signal, urgent);
    if (signal.aborted) return;
    await Promise.all(copies.map(image => {
      image.src = url;
      return image.decode();
    }));
  }));
}
