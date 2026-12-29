import { expect, it } from 'vitest';
import type { Model } from '../../../shared/gateway';
import { DRAMA_AD_MODEL_PRESETS } from '../../../shared/workflow-apps';
import {
  analyzeDraft, analyzeDraftsForVideoModel, draftRunItem, estimateDraftBatch, mediaStageLabel, pickPreferredCatalogModel, PREFERRED_VIDEO_MODEL_IDS,
} from './dramaAdHelpers';
import { incompatibleDramaClip } from '../../../shared/drama-ad-video';
import { maxDramaClipSeconds } from '../../../shared/drama-ad-video-options';

const short: Model = {
  id: 'opendesign:magi-2', modelId: 'magi-2', label: 'Magi 2', provider: 'opendesign',
  source: 'live', modality: 'video', mode: 'text-to-video', maxInputImages: 4, nativeOptions: { durations: [4, 5] },
};
const long: Model = {
  ...short, id: 'opendesign:seedance', modelId: 'doubao-seedance-2-6-261215', label: 'Seedance 2.6',
  nativeOptions: { durations: [4, 5, 6, 7, 8, 9, 10] },
};

it('keeps the six original scenes and their timing when a short model cannot render them', () => {
  const seconds = [9, 9, 8, 9, 10, 10];
  const script = seconds.map((sec, i) =>
    '(' + (i + 1) + ') ' + sec + 's\n店主（画外）：拿起这只杯子，看看背面的花纹。\n客人：我看到了。',
  ).join('\n');
  const draft = analyzeDraft({ id: 'draft', title: '杯子', script, selected: true });
  const { shots } = draft.plan;
  const pick = (id: string | null) => pickPreferredCatalogModel([short, long], [], PREFERRED_VIDEO_MODEL_IDS, id, shots);
  expect(pick(null)).toBe(long);
  expect(incompatibleDramaClip(pick(short.id), shots)).toBe(9);
  expect(shots.map(clip => clip.durationSec)).toEqual(seconds);
  expect(shots.every(clip => clip.lines[0].offscreen && !clip.lines[1].offscreen)).toBe(true);
  expect(draft.sec).toBe(55);
  expect(analyzeDraftsForVideoModel([draft], [draft], short)[0]).toBe(draft);
  expect(draftRunItem(draft, draft.title, short.modelId)).not.toHaveProperty('adaptedDurationsSec');
  const preset = DRAMA_AD_MODEL_PRESETS.find(p => p.modelId === long.modelId)!;
  expect(estimateDraftBatch(preset, [shots.length], 'auto').totalUsd).toBeCloseTo(preset.castUsd + 6 * preset.shotUsd);
});

it('respects a switch from original to smart timing and quotes the short-model split', () => {
  const script = '(1) 9s\n李明：我和老周好久没见过面了，你什么时候有时间，我请你们去看电影吧！';
  const input = { id: 'cinema', title: 'Cinema', script, selected: true, timingMode: 'smart' as const };
  const [preview] = analyzeDraftsForVideoModel([input], [analyzeDraft(input)], short);
  expect(preview.plan.shots.map(shot => shot.durationSec)).toEqual([4, 4]);
  expect(draftRunItem(preview, input.title, short.modelId).adaptedDurationsSec).toEqual([4, 4]);
});

it('uses the active catalog across tier changes without carrying short clips into a full-duration account', () => {
  const full = { ...short, nativeOptions: { durations: [5, 4, 6, 7, 8, 9, 10, 11, 12] } };
  const input = { id: 'intake', title: 'Library', selected: true, script: [
    '馆员：您带来的这些旧书保存得真好，我们一起把它们整理起来吧。',
    '读者：这几本都是我小时候最喜欢的故事书，想捐给有需要的小朋友。',
    '馆员：我们会给它们留一个专门的书架，让更多孩子可以看到。',
  ].join('\n') };
  const base = analyzeDraft(input);
  const preview = (model: Model) => analyzeDraftsForVideoModel([input], [base], model)[0];
  expect(base.plan.shots.some(clip => clip.durationSec > 5)).toBe(true);
  expect(preview(short).plan.shots.every(clip => clip.durationSec <= 5)).toBe(true);
  expect(preview(full)).toBe(base);
  const original = analyzeDraft({ ...input, script: '(1) 9s\n馆员：欢迎光临！' });
  expect(incompatibleDramaClip(short, original.plan.shots)).toBe(9);
  expect(incompatibleDramaClip(full, original.plan.shots)).toBeUndefined();
  expect(analyzeDraftsForVideoModel([original], [original], full)[0].plan.shots.map(s => s.durationSec)).toEqual([9]);
});

it('adapts untimed drafts to a 5s tier/model duration cap and formats concurrency queue stages distinctly', () => {
  expect(maxDramaClipSeconds(short, true)).toBe(5);
  expect(maxDramaClipSeconds(long, true)).toBe(10);
  const script = [
    '短发妹妹说：春晚播完了，咱们看会儿短剧啊，最近仙侠剧特别火！',
    '长发姐姐说：别提了，我入坑了好几部短剧都断更了，等更新太煎熬。',
    '男生说：是啊，看不到大结局可太难受了！',
    '短发妹妹说：那你们用番茄免费小说，好多热门短剧都是从这里改编的，想看大结局直接找原著就行！',
  ].join('\n');
  const draft = analyzeDraft({ id: 'draft5', title: '年夜饭', script, selected: true }, 6, undefined, maxDramaClipSeconds(short, true));
  expect(draft.plan.roles).toEqual(['短发妹妹', '长发姐姐', '男生']);
  expect(draft.plan.shots.length).toBeGreaterThanOrEqual(4);
  expect(draft.plan.shots.every(clip => clip.durationSec <= 5)).toBe(true);
  expect(incompatibleDramaClip(short, draft.plan.shots)).toBeUndefined();

  const identity = (key: string) => key;
  expect(mediaStageLabel('queued_concurrency', 'video', identity)).toBe('Queued · waiting for concurrency slot...');
  expect(mediaStageLabel('queued_busy', 'video', identity)).toBe('Cloud busy · retrying automatically...');
  expect(mediaStageLabel('queued', 'video', identity)).toBe('Queued in cloud...');
});

it('submits the full quote even when an untimed feed script needs no model adaptation', () => {
  const input = {
    id: 'long', title: 'Long', selected: true, script: '旁白：' + '这里有一个随身携带的小物件。'.repeat(30),
  };
  const base = analyzeDraft(input, 6);
  const [preview] = analyzeDraftsForVideoModel([input], [base], long, 6);
  expect(preview).toBe(base);
  expect(preview.plan.shots.length).toBeGreaterThan(6);
  expect(draftRunItem(preview, input.title, long.modelId).adaptedDurationsSec)
    .toEqual(preview.plan.shots.map(s => s.durationSec));
  const [limited] = analyzeDraftsForVideoModel([input], [base], short, 6);
  expect(limited.sec).toBe(preview.sec);
  expect(incompatibleDramaClip(short, limited.plan.shots)).toBeGreaterThan(5);
});

it('quotes the preview for generic scripts even when the tier initially needs no adaptation', () => {
  const script = 'Sam: This is the first reminder to check the details before you place the order.\n'.repeat(5);
  const input = { id: 'english', title: 'Generic', script, selected: true };
  const draft = analyzeDraft(input);
  const [adapted] = analyzeDraftsForVideoModel([input], [draft], short);
  expect(draft.templateId).toBeUndefined();
  expect(draft.plan.shots.some(clip => clip.durationSec > 5)).toBe(true);
  expect(adapted.plan.shots.length).toBeGreaterThan(0);
  expect(adapted.plan.shots.every(clip => clip.durationSec <= 5)).toBe(true);
  for (const preview of [draft, adapted]) {
    expect(draftRunItem(preview, input.title, short.modelId).adaptedDurationsSec)
      .toEqual(preview.plan.shots.map(shot => shot.durationSec));
  }
  expect(analyzeDraftsForVideoModel([input], [draft], undefined)[0]).toBe(draft);
  const skipped = { ...draft, selected: false };
  expect(analyzeDraftsForVideoModel([input], [skipped], short)[0]).toBe(skipped);
});
