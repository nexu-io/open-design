import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import type { WorkflowAppShotState } from '../../shared/workflow-apps.ts';
import {
  compileDramaAdVideoPrompt,
  dialogueFromBeatLines,
  loadDramaAdDirectorSkill,
  verifyDramaSourceTimeline,
} from '../../src/services/workflow-app-drama-director.ts';
import { expandRetryShots } from '../../src/services/workflow-app-retry-split.ts';

function shot(index: number, patch: Partial<WorkflowAppShotState> = {}): WorkflowAppShotState {
  return {
    index, label: 'Clip ' + index, slot: 'shot_' + index, version: 2, status: 'pending',
    durationSec: 9, camera: 'Tracking shot', visualPrompt: 'The guest opens the bag.', dialogue: '',
    ...patch,
  };
}

const cut = { index: 1, firstSec: 4 };

describe('Retrying failed clips on a short-duration model', () => {
  it('keeps the 46s source timeline, including the completed third clip and its original billing slot', () => {
    const script = [9, 9, 9, 9, 10].map((sec, i) =>
      '(' + (i + 1) + ') ' + sec + 's\nHost: Here is number ' + (i + 1) + '.\nGuest: Looks great!'
    ).join('\n');
    const shots = planDramaScript(script, 6, 'original').shots.map(({ durationSec, lines }, i) => shot(i + 1, {
      durationSec, lines, dialogue: dialogueFromBeatLines(lines),
      ...(i === 2 ? {
        version: 1, status: 'succeeded', progress: 100, mediaJobId: 'original', assetId: 'asset',
        versionId: 'version', url: '/asset.mp4',
      } : {}),
    }));
    const snapshot = structuredClone(shots);
    const expanded = expandRetryShots(shots, [
      { index: 5, firstSec: 5 }, cut, { index: 2, firstSec: 5 }, { index: 4, firstSec: 4 },
    ]);
    assert.deepEqual(shots, snapshot);
    assert.deepEqual(expanded.map(s => s.index), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.deepEqual(expanded.map(s => s.durationSec), [4, 5, 5, 4, 9, 4, 5, 5, 5]);
    assert.equal(expanded.reduce((total, s) => total + s.durationSec, 0), 46);
    assert.deepEqual(expanded[4], { ...snapshot[2], index: 5 });
    const reset = expanded.filter(s => s.status === 'pending' && !s.mediaJobId);
    assert.deepEqual(reset.map(s => s.slot + '_v' + s.version), [
      'shot_1_a_v2', 'shot_1_b_v2', 'shot_2_a_v2', 'shot_2_b_v2',
      'shot_4_a_v2', 'shot_4_b_v2', 'shot_5_a_v2', 'shot_5_b_v2',
    ]);
    assert.deepEqual(reset.map(s => s.label), [1, 2, 4, 5].flatMap(i => ['Clip ' + i + 'A', 'Clip ' + i + 'B']));
    assert.deepEqual(reset.map(s => s.retryPart?.sourceIndex), [1, 1, 2, 2, 4, 4, 5, 5]);
    const verify = (clips: WorkflowAppShotState[]) => verifyDramaSourceTimeline(script, 6, clips, 'original');
    verify(expanded);
    assert.throws(() => verify([{ ...expanded[0], dialogue: 'altered' }, ...expanded.slice(1)]), /mismatch/);
    assert.throws(() => verify([expanded[1], expanded[0], ...expanded.slice(2)]), /Invalid retry/);
  });

  it('rebases Chinese camera cues and keeps the product identity in each compiled video prompt', () => {
    const parts = expandRetryShots([shot(1, {
      camera: '0–2秒 揭开。2.5秒至6秒 横移，打开绿袋；6-9秒 停止。',
      visualPrompt: '产品：绿色山药片 39.9元。0–4秒 女孩站起。4秒至9秒 低头吃掉。',
    })], [cut]);
    assert.deepEqual(parts.map(s => s.camera), ['0–2秒 揭开。 2.5–4秒 横移，打开绿袋；', '0–2秒 横移，打开绿袋； 2–5秒 停止。']);
    const meta = loadDramaAdDirectorSkill().meta.zh;
    for (const [i, part] of parts.entries()) {
      const prompt = compileDramaAdVideoPrompt({
        plan: { title: '零食', visualStyle: '', characters: [], beats: [], srt: '' },
        shot: part, hasProductReference: true,
      });
      assert.ok(prompt.includes(meta.productReference));
      assert.ok(prompt.includes(meta.retryParts[i]));
      assert.ok(prompt.includes('绿色山药片 39.9元'));
      assert.ok(prompt.includes(i ? '0–5秒 低头吃掉' : '0–4秒 女孩站起'));
      assert.ok(!prompt.includes(i ? '女孩站起' : '低头吃掉'));
      assert.deepEqual(part.lines, []);
      assert.equal(part.dialogue, '');
    }
  });

  it('splits untimed actions and clips fractional English camera ranges to each local interval', () => {
    const [a, b] = expandRetryShots([shot(1, {
      durationSec: 10, camera: '[0–3.5s] Follow. (3.5s–7s) Zoom. [7–10s] Hold.',
      visualPrompt: 'Keep red foil packaging. The host lifts the bag. Then the guest takes a bite.',
    })], [{ index: 1, firstSec: 5 }]);
    assert.equal(a.camera, '0–3.5s Follow. 3.5–5s Zoom.');
    assert.equal(b.camera, '0–2s Zoom. 2–5s Hold.');
    for (const s of [a, b]) assert.match(s.visualPrompt, /Keep red foil packaging/);
    assert.match(a.visualPrompt, /lifts the bag/);
    assert.doesNotMatch(a.visualPrompt, /takes a bite/);
    assert.match(b.visualPrompt, /takes a bite/);
    assert.doesNotMatch(b.visualPrompt, /lifts the bag/);
  });

  it('preserves source indices over consecutive retries without recursively splitting a pair', () => {
    const once = expandRetryShots([shot(1, { durationSec: 8 }), shot(2)], [cut]);
    const twice = expandRetryShots(once, [{ index: 3, firstSec: 5 }]);
    assert.deepEqual(twice.map(s => s.retryPart?.sourceIndex), [1, 1, 2, 2]);
    assert.deepEqual(twice.map(s => s.durationSec), [4, 4, 5, 4]);
    assert.throws(() => expandRetryShots([{ ...once[0], durationSec: 8 }], [cut]), /unsplit/);
  });

  it('rejects stale work, unsafe dialogue, invalid splits and collisions before any submissions', () => {
    const blocked: Partial<WorkflowAppShotState>[] = [
      { status: 'running' }, { status: 'failed' }, { status: 'succeeded' }, { stage: 'recovery_only' },
      { mediaJobId: 'paid' }, { assetId: 'asset' }, { versionId: 'v' }, { url: '/clip.mp4' },
      { dialogue: 'untimed' }, { durationSec: 7 }, { durationSec: 11 }, { durationSec: 8.5 },
    ];
    for (const patch of blocked) assert.throws(() => expandRetryShots([shot(1, patch)], [cut]));
    for (const firstSec of [3, 4.5, 6, NaN]) {
      assert.throws(() => expandRetryShots([shot(1)], [{ index: 1, firstSec }]), /Invalid retry clip durations/);
    }
    assert.throws(() => expandRetryShots([shot(1)], [cut, cut]), /Invalid retry/);
    assert.throws(() => expandRetryShots([shot(2)], [cut]), /Invalid retry/);
    assert.throws(() => expandRetryShots([shot(1), shot(2, { slot: 'shot_1_a' })], [cut]), /unsplit/);
    assert.throws(() => expandRetryShots(Array.from({ length: 12 }, (_, i) => shot(i + 1)), [cut]), /limit/);
  });
});
