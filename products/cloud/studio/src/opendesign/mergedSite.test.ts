// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { resetPublicBaseCache } from '../../../shared/public-base';
import { resolveCloudCommentPreviewUrl } from '../../../packages/opendesign-studio/src/comments/cloud-comment-handoff';
import { createDesignCloudClient, selectDesignWorkspace } from '../../../packages/opendesign-studio/src/providers/design-cloud-client';
import { fetchTvQuoteConfirmationStatus, resetTvQuoteConfirmationCacheForTest } from '../super-agent/tvStageQuote';

afterEach(() => {
  resetTvQuoteConfirmationCacheForTest();
  document.querySelector('meta[name="od-public-base"]')?.remove();
  resetPublicBaseCache();
  vi.unstubAllGlobals();
});

it.each(['', '/studio'])('projects Design bootstrap, preview links and TV quotes once under "%s"', async prefix => {
  if (prefix) document.head.insertAdjacentHTML('beforeend', `<meta name="od-public-base" content="${prefix}"
    data-origin="${location.origin}" data-api="${prefix}" data-auth="${prefix}" data-assets="${prefix}">`);
  resetPublicBaseCache();
  const send = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => Response.json({}));
  vi.stubGlobal('fetch', send);
  await selectDesignWorkspace('ws');
  expect(send.mock.calls[0][0]).toBe(prefix + '/api/design/workspaces/select');
  const client = createDesignCloudClient('ws');
  expect(client.buildTemplatePreviewUrl('tpl')).toBe(prefix + '/api/design/templates/tpl/preview');
  const path = '/api/design/projects/p/comments/c/preview?workspaceId=ws';
  for (const previewUrl of [path, prefix + path]) {
    expect(resolveCloudCommentPreviewUrl({ projectId: 'p', commentId: 'c', previewUrl })).toBe(prefix + path);
  }
  const quoteId = 'a'.repeat(128);
  expect(await fetchTvQuoteConfirmationStatus(quoteId, 'ws')).toBe('confirmed');
  expect(send.mock.calls.at(-1)?.[0]).toBe(prefix + '/api/opentv/quotes/' + quoteId);
});
