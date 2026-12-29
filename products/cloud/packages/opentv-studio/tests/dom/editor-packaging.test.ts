import { act, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createStore } from 'zustand';
import type { EditorTimelineState } from '../../../opentv-shared/types.ts';
import { EditorInspector } from '../../web/src/components/workbenches/videoeditor/EditorInspector';
import { timelineStitchOptions } from '../../web/src/components/workbenches/videoeditor/timelinePreflight';
import { cloudStitchBody } from '../../web/src/api/stitch-options';

vi.mock('@/api/cloud', () => ({ isCloud: () => true }));
vi.mock('@/api/client', () => ({ api: {} }));
vi.mock('@/store/useAppStore', () => ({
  useAppStore: (select: Function) => select({ locale: 'en-US', activeProjectId: 'p' }),
}));

it.each([8, 4])('sends both presets from the cloud inspector for a %is timeline', durationSec => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const onSeek = vi.fn();
  const playhead = createStore<number>(() => 0);
  let latest: EditorTimelineState;
  function Inspector() {
    const [timeline, setTimeline] = useState<EditorTimelineState>({
      fps: 24, resolution: '720p', aspectRatio: '16:9', subtitles: [],
      clips: [{ id: 'c', track: 'video', startSec: 0, durationSec, assetPath: 'clip.mp4' } as EditorTimelineState['clips'][number]],
    });
    latest = timeline;
    return createElement(EditorInspector, { timeline, onChangeTimeline: setTimeline, selection: null,
      playhead, title: 'Tide', onSeek, isZh: false, onSelect: vi.fn(), onApplyStyleToAll: vi.fn() });
  }
  try {
    act(() => root.render(createElement(Inspector)));
    const groups = host.querySelectorAll('section [role="group"]');
    const choose = (group: number, index: number) =>
      act(() => groups[group].querySelectorAll('button')[index].click());
    choose(0, 2);
    choose(1, 1);
    const body = () => cloudStitchBody(timelineStitchOptions('ed', latest)).timeline;
    expect(body()?.packaging?.titleCard).toMatchObject({ title: 'Tide', style: 'guofeng' });
    expect(body()?.packaging?.endingCard).toMatchObject({ style: 'modern' });
    expect(onSeek).toHaveBeenLastCalledWith(durationSec === 8 ? 6.6 : 3);
    if (durationSec === 4) {
      expect(body()?.packaging?.titleCard?.durationSec).toBe(2);
      expect(body()?.packaging?.endingCard?.durationSec).toBe(2);
    }
    choose(0, 0);
    expect(body()?.packaging?.titleCard).toBeNull();
    expect(body()?.packaging?.endingCard).toBeTruthy();
    choose(0, 1);
    if (durationSec === 4) {
      expect(body()?.packaging?.titleCard?.durationSec).toBe(2);
      expect(onSeek).toHaveBeenLastCalledWith(1);
      choose(1, 0);
      choose(1, 2);
      expect(body()?.packaging?.endingCard?.durationSec).toBe(2);
      expect(onSeek).toHaveBeenLastCalledWith(3);
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
