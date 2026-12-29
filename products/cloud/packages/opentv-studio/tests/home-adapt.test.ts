import assert from 'node:assert/strict';
import { it } from 'node:test';
import { adaptationInput, detectReference } from '../web/src/components/home/homeAdapt.ts';

const video = new File(['source'], 'source.mp4');
const script = new File(['A bright train pulls into the empty station.'], 'Station.txt');
const image = new File(['picture'], 'train.webp');

it('keeps creative instructions separate from the video source', async () => {
  const prompt = 'https://youtu.be/example Change the setting';
  assert.equal(detectReference(prompt, []).auto, true);
  assert.deepEqual(await adaptationInput(prompt, [], 'auto'), {
    input: { videoUrl: 'https://youtu.be/example' }, direction: 'Change the setting',
  });
  assert.equal(detectReference('A science fiction version', [video]).auto, true);
  assert.equal((await adaptationInput('Adapt', [video], 'auto'))?.input.videoFile, video);
});

it('does not discard mixed references or route ordinary prompts to adaptation', async () => {
  assert.equal(detectReference('Create a film', []).auto, false);
  assert.equal(detectReference('https://example.com', []).auto, false);
  assert.equal(detectReference('', [image]).auto, false);
  assert.equal(detectReference('', [script, image]).auto, false);
  assert.equal(await adaptationInput('', [script, image], 'auto'), null);
  assert.equal(await adaptationInput('https://youtu.be/example', [video], 'auto'), null);
});

it('imports a script with its title and ratio and checks story length', async () => {
  assert.deepEqual(await adaptationInput('No dialogue', [script], '9:16'), {
    input: { storyText: await script.text(), title: 'Station', aspectRatio: '9:16' },
    direction: 'No dialogue',
  });
  assert.equal(await adaptationInput('too short', [], 'auto'), null);
  assert.equal(await adaptationInput('a'.repeat(15001), [], 'auto'), null);
});

it('validates manual adaptation and preview links against the host capabilities', async () => {
  const page = 'https://youtu.be/example';
  const mixed = page + ' https://example.org/second.mp4';
  assert.equal(await adaptationInput('https://example.org/article', [], 'auto'), null);
  assert.equal(await adaptationInput(page, [], 'auto', 'direct'), null);
  assert.equal(detectReference(mixed, [], 'local').link, null);
  assert.equal(await adaptationInput(mixed, [], 'auto', 'local'), null);
  const direct = 'https://example.org/clip.mp4';
  assert.equal((await adaptationInput(direct, [], 'auto', 'direct'))?.input.videoUrl, direct);
});
