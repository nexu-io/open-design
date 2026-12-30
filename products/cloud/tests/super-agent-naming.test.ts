import assert from 'node:assert/strict';
import test from 'node:test';
import { agentNamingGuidance, mediaDisplayName, mediaFallback, safeInterfaceLocale } from '../gateway/agent-naming.ts';
import { chatOutputsFileUrl, namedOutputFiles, reconcilePilotOutputArtifacts } from '../gateway/cloud/shelf/outputs.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';

function chat(): SuperAgentChat {
  return {
    id: 'demo', title: 'Demo', initialInterfaceLocale: 'en', state: 'idle', engine: 'pilot',
    permissionMode: 'auto', createdAt: 1, updatedAt: 2, approvals: [], artifacts: [],
    messages: [
      { role: 'user', id: 'first', text: '帮我生成一只小狗', createdAt: 1 },
      { role: 'user', id: 'second', text: 'Animate the puppy', createdAt: 2 },
    ],
  };
}

test('initial brief takes priority over the UI and follow-ups, with localized Motion fallback labels', () => {
  const c = chat();
  assert.match(agentNamingGuidance(c), /explicit user naming instructions.*saved project namingLanguage.*initial creative brief.*zh-CN.*interface language \(en\)/);
  assert.equal(mediaFallback(c, 'asset-image', 1), '图片 1');
  assert.equal(mediaFallback(c, 'asset-video', 2), '视频 2');
  c.messages = [];
  c.initialInterfaceLocale = 'ja';
  assert.equal(mediaFallback(c, 'asset-image', 1), '画像 1');
  assert.equal(safeInterfaceLocale('zh-cn'), 'zh-CN');
  assert.equal(safeInterfaceLocale('en</output_naming>'), undefined);
  assert.equal(mediaDisplayName('OpenDesign 2.0 · 品牌片'), 'OpenDesign 2.0 · 品牌片');
  assert.equal(mediaDisplayName('logo-title.png', 'assets/logo-title.png'), undefined);
  const prompt = 'Detailed music prompt '.repeat(5);
  assert.equal(mediaDisplayName(prompt.slice(0, 72), 'music.mp3', prompt), undefined);
  assert.equal(mediaDisplayName('晨光', 'music.mp3', prompt), '晨光');
  assert.equal(mediaDisplayName('invalid\nname'), undefined);
});

test('indexes the exact generated name, preserving paths and using the same fallback on the resulting card', () => {
  const c = chat();
  const path = 'assets/puppy.png';
  c.artifacts.push({
    id: 'pilot-asset:demo:' + path, kind: 'asset-image', title: '金毛幼犬', filePath: path,
    url: chatOutputsFileUrl(c.id, path), createdAt: 2, updatedAt: 2,
  });
  const files = [path, 'assets/cut/puppy.png', 'assets/clip.mp4'].map(path => ({ path, etag: 'v1', size: 70 }));
  const listedFiles = namedOutputFiles(c, files);
  assert.deepEqual(listedFiles, files.map((f, i) => ({ ...f, displayName: ['金毛幼犬', '图片 2', '视频 1'][i] })));
  reconcilePilotOutputArtifacts({ chat: c, listedFiles, outputsBeforeTurn: new Map() });
  assert.equal(c.artifacts.find(a => a.filePath === 'assets/clip.mp4')?.title, '视频 1');
  assert.equal(c.artifacts.find(a => a.filePath === path)?.title, '金毛幼犬');
  assert.deepEqual(namedOutputFiles(c, files), listedFiles);
});
