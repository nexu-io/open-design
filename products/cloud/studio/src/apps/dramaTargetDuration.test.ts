import { expect, it } from 'vitest';
import type { Model } from '../../../shared/gateway';
import {
  analyzeDraft, analyzeDraftsForVideoModel, draftRunItem, targetDurationWarning, type DraftScriptItem,
} from './dramaAdHelpers';

const short: Model = {
  id: 'opendesign:video', modelId: 'video', label: 'Video', provider: 'opendesign', source: 'live',
  modality: 'video', mode: 'text-to-video', maxInputImages: 2, nativeOptions: { durations: [4, 5] },
};
const full = { ...short, nativeOptions: { durations: [4, 5, 6, 7, 8, 9, 10] } };
const draft: DraftScriptItem = {
  id: 'a', title: 'Tea', script: '(1) 9s\n主人：好久不见，今天来试试新茶。\n(2) 9s\n客人：好香，在哪里买的？',
  timingMode: 'original', selected: true, targetDurationSec: 45,
};
function preview(input: DraftScriptItem, model: Model) {
  return analyzeDraftsForVideoModel([input], [analyzeDraft(input)], model)[0];
}

it('quotes the selected duration using only this model, then restores authored timing when cleared', () => {
  const fitted = preview(draft, short);
  expect(fitted.sec).toBe(45);
  expect(fitted.plan.shots).toHaveLength(9);
  expect(draftRunItem(fitted, draft.title, short.id)).toMatchObject({
    script: draft.script, timingMode: 'smart', targetDurationSec: 45, adaptedDurationsSec: Array(9).fill(5),
  });
  const longer = preview(draft, full);
  expect(longer.plan.shots).toHaveLength(5);
  expect(draftRunItem(longer, draft.title, full.id).adaptedDurationsSec).toEqual(Array(5).fill(9));
  const cleared = preview({ ...draft, targetDurationSec: undefined }, full);
  expect(cleared.timingMode).toBe('original');
  expect(cleared.sec).toBe(18);
  expect(draftRunItem(cleared, draft.title, full.id)).not.toHaveProperty('targetDurationSec');
  expect(draftRunItem(cleared, draft.title, full.id)).not.toHaveProperty('adaptedDurationsSec');
});

it('prices every target slot for unstructured scripts before the director resolves dialogue', () => {
  const prose = { ...draft, script: 'Open with a street scene. Follow a courier on a bicycle.', targetDurationSec: 27 };
  const planned = preview(prose, full);
  expect(planned.plan.shots.map(s => s.durationSec)).toEqual([9, 9, 9]);
  expect(planned.sec).toBe(27);
  expect(planned.templateId).toBeUndefined();
  expect(targetDurationWarning([planned], key => key)).toBeUndefined();
});

it('blocks invalid, unavailable and too-dense durations without silently buying a nearby total', () => {
  const nearest = preview({ ...draft, targetDurationSec: 62 }, short);
  expect(nearest.durationIssue).toEqual({ suggestedSec: 60 });
  expect(nearest.plan.shots).toHaveLength(0);
  expect(targetDurationWarning([nearest], (key, data) => key.replace('{sec}', String(data?.sec)))).toContain('60s');
  expect(preview({ ...draft, targetDurationSec: 3.5 }, full).durationIssue).toBe('range');
  expect(preview(draft, { ...short, nativeOptions: { durations: [-1] } }).durationIssue).toBe('unsupported');
  expect(preview({ ...draft, targetDurationSec: 4, script: '主持人：' + '场景介绍。'.repeat(20) }, full)
    .durationIssue).toBe('dense');
});
