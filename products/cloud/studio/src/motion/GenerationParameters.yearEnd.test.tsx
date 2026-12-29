// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { generationOptions } from '../../../shared/generation-options';
import { BLACK_FRIDAY_STARTS_AT } from './campaignAttribution';
import { GenerationParameters, emptyParameters } from './GenerationParameters';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text }) }));
const sentEvents = vi.hoisted(() => [] as Array<[string, Record<string, unknown>]>);
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async (event: string, properties: Record<string, unknown>) => { sentEvents.push([event, properties]); return 'queued'; }) }));
const v2 = vi.hoisted(() => ({ viewed: vi.fn(() => 'queued'), clicked: vi.fn(() => 'queued') }));
vi.mock('./trackingV2', async importOriginal => ({
  ...(await importOriginal<typeof import('./trackingV2')>()),
  trackV2ElementViewed: v2.viewed,
  trackV2ElementClicked: v2.clicked,
}));
// A popover whose content stays mounted after it closes, as it does during the real closing transition.
vi.mock('../components/ui/Popover', () => ({
  Popover: ({ trigger, children, open, onOpenChange }: { trigger: ReactNode; children: ReactNode; open?: boolean; onOpenChange?: (next: boolean) => void }) => (
    <>
      <span data-popover-trigger onClick={() => onOpenChange?.(!open)}>{trigger}</span>
      <div data-popover-open={open ? 'true' : 'false'}>{children}</div>
    </>
  ),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const model: Model = (() => {
  const base: Model = {
    id: 'account:gpt-image-2', provider: 'account', modelId: 'gpt-image-2', label: 'GPT Image 2', modality: 'image', mode: 'text-to-image', source: 'live',
    nativeOptions: { profiles: { generations: {
      profiles: [{ aspect_ratio: '16:9', resolution: '2k' }, { aspect_ratio: '1:1', resolution: '1k' }, { aspect_ratio: '1:1', resolution: '2k' }],
      default: { aspect_ratio: '16:9', resolution: '2k' },
    } } },
  };
  return { ...base, generationOptions: generationOptions(base) };
})();

const views = () => sentEvents.filter(([event, props]) => event === 'surface_view' && props.touchpoint_id === 'ye_08').map(([, props]) => props);

it('reports the resolution hint only while its popover is open, so the closing hint does not report the rotated entry', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(BLACK_FRIDAY_STARTS_AT + 60_000);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const onLocked = vi.fn();
  const flush = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
  try {
    await act(async () => root.render(
      <GenerationParameters model={model} draft={emptyParameters}
        isLockedResolution={value => value === '2k'} onLockedResolutionClick={onLocked} onChange={vi.fn()} />,
    ));
    await flush();
    const hint = container.querySelector<HTMLButtonElement>('.om-resolution-yearend-hint');
    expect(hint).not.toBeNull();
    // Mounted inside a closed popover: not shown, not an exposure.
    expect(views()).toHaveLength(0);

    // Open the generation settings popover holding the resolution control and its hint.
    const trigger = container.querySelector<HTMLElement>('[data-popover-trigger]')!;
    expect(trigger.querySelector('.om-generation-summary')).not.toBeNull();
    await act(async () => trigger.click());
    await flush();
    expect(views()).toHaveLength(1);
    const entry = views()[0]!.entry_id;

    await act(async () => hint!.click());
    await flush();
    expect(onLocked).toHaveBeenCalledExactlyOnceWith('2k', '2K', entry);
    // The popover closed and the entry rotated while the hint stayed mounted: still one exposure, v1 and v2.
    expect(views()).toHaveLength(1);
    expect(v2.viewed.mock.calls.filter(([props]) => (props as { area?: string }).area === 'asset_create')).toHaveLength(1);
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
  }
});
