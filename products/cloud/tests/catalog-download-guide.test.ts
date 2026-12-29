import assert from 'node:assert/strict';
import test from 'node:test';
import { catalogDownloadPrompt, catalogUseInGamePrompt } from '../shared/model-catalog.ts';

const pack = {
  title: 'Game Icons', id: 'kenney:game-icons', provider: 'kenney', author: 'Kenney', license: 'CC0',
  sourceUrl: 'https://kenney.nl/assets/game-icons', thumbnailUrl: 'https://kenney.nl/preview.png', downloadable: false,
};

test('catalog pack prompt keeps the source, author, license and conversation in a short draft', () => {
  const chat = '5dc3519d-505d-447f-9f9a-f4b3a1d3673e';
  const prompt = catalogDownloadPrompt(pack, { dimension: '2d', locale: 'zh-CN', conversationId: chat });
  assert.ok(prompt.includes(pack.title));
  assert.ok(prompt.includes(pack.sourceUrl));
  assert.ok(prompt.includes(pack.id));
  assert.ok(prompt.includes(pack.author));
  assert.ok(prompt.includes(pack.license));
  assert.ok(prompt.includes(chat));
  assert.match(prompt, /PNG/);
  assert.equal(prompt.split('\n').length, 2);
  assert.doesNotMatch(prompt, /present_asset/);
  assert.ok(!prompt.includes(pack.thumbnailUrl));
});

test('standalone model prompt recommends GLB and keeps accompanying files together', () => {
  const prompt = catalogDownloadPrompt({ ...pack, provider: 'blenderkit' }, { dimension: '3d' });
  assert.match(prompt, /GLB/);
  assert.match(prompt, /accompanying files, attribution, and license/);
  assert.ok(prompt.includes(pack.author));
  assert.doesNotMatch(prompt, /conversationId=/);
});

test('acquired catalog prompt works without a workspace file path', () => {
  assert.equal(catalogUseInGamePrompt(pack, { locale: 'zh' }), '请把刚加入工作区的「Game Icons」用到当前游戏里。');
  assert.equal(catalogUseInGamePrompt(pack, {}), 'Use “Game Icons” that was just added to the workspace in this game.');
});
