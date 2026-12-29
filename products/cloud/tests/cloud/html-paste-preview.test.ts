import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pastePreviewOrigin } from '../../shared/html-paste-preview.ts';
import { htmlPastePreview } from '../../src/routes/html-community/paste-preview.ts';

const studio = 'https://studio.example.test';
const preview = 'https://preview.example.test';

test('paste transport requires an exact, secure origin on a separate hostname', () => {
  for (const origin of [undefined, 'null', '*', studio, studio + ':8080', preview + '/path', 'http://preview.example.test']) {
    assert.equal(pastePreviewOrigin(origin, studio), null);
  }
  assert.equal(pastePreviewOrigin(preview, studio), preview);
  assert.equal(htmlPastePreview(studio, [studio], false).status, 404);
});

test('the fixed relay keeps its own sandbox and restricts ancestors to configured Studio origins', () => {
  const merged = 'https://merged.example.test';
  const response = htmlPastePreview(preview, [studio, merged], false);
  const policy = response.headers.get('content-security-policy')!.split('; ');
  assert.ok(policy.includes('sandbox allow-scripts allow-same-origin'));
  assert.ok(policy.includes(`frame-ancestors ${studio} ${merged}`));
  assert.ok(policy.includes("script-src 'unsafe-inline'"));
  assert.equal(htmlPastePreview(preview, [studio, preview], false).status, 404);
});
