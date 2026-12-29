import assert from 'node:assert/strict';
import { it } from 'node:test';
import { classifyVideoLink } from '../../packages/opentv-studio/web/src/components/remake/adapt-input.ts';
import { encodeWindow } from '../../services/opentv-api/server/cloud/workers/media/ffmpeg.ts';
import type { Sandbox } from '../../services/opentv-api/server/cloud/workers/media/runtime.ts';

it('distinguishes direct-only deployments, supported pages, malformed text and local resolvers', () => {
  const bili = 'https://www.bilibili.com/video/BV1xx411c7mD?part=1&from=share';
  assert.equal(classifyVideoLink(bili, 'direct').issue, 'bilibili');
  assert.equal(classifyVideoLink('not a URL', 'platform').issue, 'invalid');
  assert.equal(classifyVideoLink('https://user@example.org/video.mp4', 'platform').issue, 'invalid');
  for (const page of [bili, 'https://b23.tv/video', 'https://www.youtube.com/watch?v=xyz',
    'https://youtu.be/xyz', 'https://x.com/user/status/123', 'https://twitter.com/i/web/status/123',
    'https://www.douyin.com/video/123', 'https://www.xiaohongshu.com/explore/example']) {
    assert.deepEqual(classifyVideoLink('Watch ' + page + ' now', 'platform'), { link: page, issue: null });
    assert.equal(classifyVideoLink(page, 'direct').link, null);
    assert.equal(classifyVideoLink(page, 'local').link, page);
  }
  for (const url of ['https://bilibili.com.invalid/video/page', 'https://x.com/user', 'https://x.com.example.org/a/status/1',
    'https://youtube.com:8888/watch?v=x', 'https://example.org/page?end=.mp4']) {
    assert.equal(classifyVideoLink(url, 'platform').issue, 'unsupported');
  }
  const video = 'https://example.org/movie.MP4?sig=xyz';
  assert.equal(classifyVideoLink(video, 'platform').link, video);
  assert.equal(classifyVideoLink(video, 'direct').link, video);
});

it('bounds the reader clock for fractional source durations without trimming the final window', async () => {
  let args: string[] = [];
  const sandbox = { config: { threads: '2', filterThreads: '2' }, dir: '/tmp',
    run: async (_bin: string, command: string[]) => { args = command; return ''; } } as unknown as Sandbox;
  for (const duration of [24, 196.933312, 196.933333, 300.001]) {
    await encodeWindow(sandbox, 'input.mp4', 0, duration);
    const rate = args[args.indexOf('-vf') + 1].match(/^fps=(\d+)\/100:/);
    assert.ok(rate && +rate[1] >= 100 && +rate[1] <= 300);
    assert.equal(+args[args.indexOf('-t') + 1], duration);
  }
});
