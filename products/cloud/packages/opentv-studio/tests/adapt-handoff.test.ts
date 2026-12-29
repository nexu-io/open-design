import { tvRoute } from '../../../shared/tv-route.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { detectReference } from '../web/src/components/home/homeAdapt.ts';
import { prepareAdaptation, type AdaptationIntent } from '../web/src/components/home/adaptHandoff.ts';
import { buildSuperAgentMessage } from '../web/src/components/home/superAgentHandoff.ts';
import { adaptationTarget } from '../web/src/router/paths.ts';

const intent: AdaptationIntent = {
  introduction: 'Help me adapt this story.',
  multipleVideos: 'Only one source video.',
  invalidVideo: 'Invalid source.',
  uploadError: 'Upload failed.',
  scriptLabel: 'Source script',
  invalidSource: 'Select one source.',
};
const noUpload = async () => assert.fail('No video should be uploaded');

describe('embedded drama adaptation', () => {
  it('does not switch into cloud adaptation or hand off a pasted video URL', async () => {
    for (const url of ['https://www.bilibili.com/video/BV1vLtj65EvB', 'https://cdn.example.com/video.mp4']) {
      const prompt = 'Adapt this: ' + url;
      const ref = detectReference(prompt, [], 'upload');
      assert.equal(ref.auto, false);
      assert.equal(ref.link, null);
      assert.equal(detectReference(prompt, [], 'platform').auto, true);
      await assert.rejects(prepareAdaptation(intent, prompt, [], noUpload), /Select one source/);
    }
    assert.equal(detectReference('', [new File(['movie'], 'test.mp4', { type: 'video/mp4' })], 'upload').auto, true);
  });

  it('preserves stories and only marks explicitly selected adaptations', async () => {
    const prompt = 'A stranger returned to town with the missing letter. Change the ending.';
    const prepared = await prepareAdaptation(intent, prompt, [], noUpload);
    const message = buildSuperAgentMessage({ ...prepared, intent: 'adapt_drama', autoSend: true });
    assert.equal(message.prompt, intent.introduction + '\n' + prompt);
    assert.equal(message.intent, 'adapt_drama');
    assert.equal(message.autoSend, true);
    assert.deepEqual(buildSuperAgentMessage({ prompt }), { type: 'opentv:super-agent', prompt });
  });

  it('passes only the bound TV blob reference and regular chat attachments after upload', async () => {
    const source = new File(['movie'], 'reference.mp4', { type: 'video/mp4' });
    Object.defineProperty(source, 'size', { value: 500 * 1024 * 1024 });
    const notes = new File(['story notes'], 'plot.txt', { type: 'text/plain' });
    const blobSha256 = 'a'.repeat(64);
    const prepared = await prepareAdaptation(intent, '', [source, notes], async file => {
      assert.equal(file, source);
      return { blobSha256, putUrl: 'https://upload.invalid/private' };
    });
    assert.deepEqual(prepared, {
      prompt: intent.introduction,
      adaptation: { blobSha256 },
      files: [notes],
    });
  });

  it('does not send ambiguous, oversized or unbound sources', async () => {
    const source = new File(['movie'], 'reference.mov');
    const large = new File(['movie'], 'large.mkv');
    Object.defineProperty(large, 'size', { value: 500 * 1024 * 1024 + 1 });
    await assert.rejects(prepareAdaptation(intent, '', [source, source], noUpload), /Only one/);
    await assert.rejects(prepareAdaptation(intent, '', [large], noUpload), /Invalid source/);
    await assert.rejects(prepareAdaptation(intent, '', [source], async () => ({
      blobSha256: 'https://upload.invalid/private',
    })), /Upload failed/);
    await assert.rejects(prepareAdaptation(intent, '', [source], async () => {
      throw new Error('aborted');
    }), /aborted/);
  });

  it('sends imported script text, user direction and the selected ratio to the host without another upload', async () => {
    const story = 'A mystery unfolds on the final train before the storm.';
    const source = new File([story], 'Story.fountain');
    const image = new File(['photo'], 'Station.webp');
    const prepared = await prepareAdaptation(intent, 'Change the ending.', [source, image], noUpload);
    const message = buildSuperAgentMessage({ ...prepared, aspectRatio: '16:9', intent: 'adapt_drama', autoSend: true });
    assert.equal(message.prompt, [intent.introduction, 'Change the ending.', intent.scriptLabel, story].join('\n'));
    assert.equal(message.aspectRatio, '16:9');
    assert.deepEqual(message.files, [image]);
    assert.equal(message.adaptation, undefined);
    await assert.rejects(prepareAdaptation(intent, '', [new File(['x'], 'story.md')], noUpload), /Select one/);
    await assert.rejects(prepareAdaptation(intent, '', [new File(['x'.repeat(15001)], 'story.txt')], noUpload), /Select one/);
    await assert.rejects(prepareAdaptation(intent, 'https://youtu.be/example', [new File(['x'], 'video.mp4')], noUpload), /Select one/);
  });

  it('round-trips only validated legacy IDs between the host and composer', async () => {
    const search = '?session=adapt-abc&run=run-xyz&workspaceId=private&theme=light';
    assert.equal(tvRoute('/remake' + search).path, '/remake?session=adapt-abc&run=run-xyz');
    assert.equal(tvRoute('/remake?adapt=adapt-old&cloud=1').path, '/remake?adapt=adapt-old');
    assert.deepEqual(adaptationTarget('?adapt=adapt-old'), { analysisId: 'adapt-old' });
    const prepared = await prepareAdaptation({ ...intent, target: adaptationTarget(search) }, '', [], noUpload);
    assert.equal(prepared.prompt, intent.introduction);
    const message = buildSuperAgentMessage({ ...prepared, intent: 'adapt_drama' });
    assert.deepEqual(message.adaptation, { analysisId: 'adapt-abc', runId: 'run-xyz' });
    assert.equal(buildSuperAgentMessage(prepared).adaptation, undefined);
    assert.equal(tvRoute('/' + search).path, '/');
    assert.equal(adaptationTarget('?session=adapt-abc&run=run-xyz%0Agenerate'), undefined);
    assert.equal(adaptationTarget('?session=adapt%20story&run=run-xyz'), undefined);
    assert.equal(adaptationTarget('?run=run-xyz'), undefined);
  });
});
