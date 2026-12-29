import { generateRandomUuid, sanitizeV2Uuid } from '../../../tracking/v2/contract';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import type { MotionScene } from './motionStarterCards';
import type { StudioPromptStarter } from './studioPromptStarters';

export type MotionSelection = { category: MotionScene | 'none'; traceId: string };
export type MotionSource = 'local_upload' | 'asset_library' | 'drop' | 'paste' | 'retry';
const page = { page: 'studio', scene: 'video' } as const;
const context = { studio: 'motion', workType: 'motion' } as const;

export function newMotionSelection(category: MotionSelection['category'] = 'none'): MotionSelection {
  return { category, traceId: generateRandomUuid() };
}

export function restoreMotionSelection(saved?: MotionSelection): MotionSelection | undefined {
  if (!saved || !['none', 'explain', 'launch', 'social', 'logo', 'type'].includes(saved.category)) return;
  const traceId = typeof saved.traceId === 'string' && sanitizeV2Uuid(saved.traceId);
  if (traceId) return { category: saved.category, traceId };
}

export function motionComposerTracking(selection: MotionSelection, enabled: boolean) {
  const { category, traceId } = selection;
  const ctx = { ...context, traceId };
  function click(element: string, option: string, position?: number) {
    if (enabled) trackV2ElementClicked({
      ...page, area: 'composer', element, option_value: option, ...(position ? { position } : {}),
    }, ctx);
  }
  return {
    ctx,
    select(previous: MotionScene | undefined, position: number) {
      if (category === 'none' && previous) click('category_clear', previous, position);
      else click('category_select', category, position);
    },
    landing(cards: StudioPromptStarter[]) {
      if (!enabled) return;
      trackV2ElementViewed({ ...page, area: 'composer', element: 'motion_scene_tabs' }, ctx);
      trackV2ElementViewed({ ...page, area: 'composer', element: 'motion_media_add' },
        { ...ctx, viewKey: 'motion_media_add_' + category });
      cards.forEach((card, index) => {
        if (card.projectTemplate?.kind !== 'motion-template') return;
        trackV2ElementViewed({
          ...page, area: 'onboarding', element: 'prompt', position: index + 1,
          template_id: card.projectTemplate.id,
        }, ctx);
      });
    },
    openMedia() { click('motion_media_add', category); },
    source(value: MotionSource) { click('motion_media_source', value); },
    // The newly attached preview is the observable outcome, including guest-only local previews.
    // Count at most once per selection and source, never per file or render.
    preview(source: MotionSource) {
      if (enabled) trackV2ElementViewed({
        ...page, area: 'motion_media_' + source, element: 'motion_media_preview',
      }, { ...ctx, viewKey: 'media_' + traceId });
    },
    submit(hasMedia: boolean) {
      if (!enabled) return;
      // This UUID also becomes the first turn's request ID. Never overwrite caller-owned retries.
      const clickId = generateRandomUuid();
      trackV2ElementClicked({
        ...page, area: hasMedia ? 'motion_with_media' : 'motion_without_media',
        element: 'motion_submit', option_value: category,
      }, { ...ctx, clickId });
      return clickId;
    },
  };
}
