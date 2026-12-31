import { expect, it } from 'vitest';
import type { SuperAgentResourceAttachment } from '../../../shared/super-agent';
import { pendingDesignScreenshots, trackDesignScreenshotUpload } from './designScreenshotUpload';

function screenshot(id: string): SuperAgentResourceAttachment {
  const url = 'data:image/png;base64,' + id;
  return {
    id, kind: 'browser-annotation', title: 'Preview', previewUrl: url,
    annotation: { mode: 'screenshot', pageUrl: '/projects/demo', screenshotUrl: url },
  };
}

it('keeps the local preview available immediately and resolves a send in attachment order', async () => {
  const first = screenshot('1');
  const second = screenshot('2');
  let finish!: (value: { screenshotUrl: string; screenshotPath: string }) => void;
  trackDesignScreenshotUpload(first, new Promise(resolve => { finish = resolve; }));
  trackDesignScreenshotUpload(second, Promise.resolve({ screenshotUrl: '/2', screenshotPath: '2.png' }));
  const send = pendingDesignScreenshots([first, second]);
  expect(first.previewUrl).toBe('data:image/png;base64,1');
  expect(pendingDesignScreenshots([{ ...first }])).toBeUndefined();
  finish({ screenshotUrl: '/1', screenshotPath: '1.png' });
  expect(await send).toMatchObject([
    { previewUrl: '/1', annotation: { screenshotUrl: '/1', screenshotPath: '1.png', pageUrl: '/projects/demo' } },
    { previewUrl: '/2', annotation: { screenshotUrl: '/2', screenshotPath: '2.png' } },
  ]);
  expect(first.annotation?.screenshotUrl).toBe(first.previewUrl);
  expect((await pendingDesignScreenshots([second]))?.map(item => item.id)).toEqual(['2']);
});

it('keeps the original image if the upload is unavailable or fails', async () => {
  const first = screenshot('1');
  const second = screenshot('2');
  trackDesignScreenshotUpload(first, Promise.resolve(null));
  trackDesignScreenshotUpload(second, Promise.reject(new Error('offline')));
  expect(await pendingDesignScreenshots([first, second])).toEqual([first, second]);
});
