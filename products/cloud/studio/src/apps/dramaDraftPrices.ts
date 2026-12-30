import type { Model } from '../../../shared/gateway';
import { MAX_BATCH_ITEMS } from '../../../shared/workflow-apps';
import { fmtUsd, type PlannedDraft } from './dramaAdHelpers';
import { draftImageSpecs, draftVideoSpecs } from './dramaQuoteSpecs';
import { useDramaQuotes, type DramaQuoteSpec } from './useDramaQuotes';

type Specs = (DramaQuoteSpec | undefined)[];
type Quotes = ReturnType<typeof useDramaQuotes>;

export function draftSpecs(drafts: readonly PlannedDraft[], image?: Model, video?: Model) {
  const images = drafts.flatMap(draft => draftImageSpecs(draft, image));
  const clips = drafts.flatMap(draft => draftVideoSpecs(draft, video));
  return { images, clips, all: [...images, ...clips] };
}

// A variable-duration order has no single unit price. Show its actual range, not an average.
export function clipPrices(clips: Specs, quotes: Quotes) {
  const prices = clips.map(quotes.price).filter((usd): usd is number => usd !== undefined);
  if (!prices.length || prices.length !== clips.length) return;
  const min = fmtUsd(Math.min(...prices));
  const max = fmtUsd(Math.max(...prices));
  return min === max ? min : min + '–' + max;
}

export function useDraftPrices(drafts: readonly PlannedDraft[], blocked: boolean, image?: Model, video?: Model) {
  const selected = drafts.filter(draft => draft.selected && draft.script.trim());
  const ready = !blocked && selected.length <= MAX_BATCH_ITEMS;
  const specs = draftSpecs(ready ? selected : [], image, video);
  const quotes = useDramaQuotes(specs.all);
  return {
    loading: quotes.loading,
    current: quotes.current,
    images: ready ? quotes.total(specs.images) : undefined,
    video: ready ? quotes.total(specs.clips) : undefined,
    total: ready ? quotes.total(specs.all) : undefined,
    perClip: clipPrices(specs.clips, quotes),
  };
}
