import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AUTO_RENEW_MAX_ATTEMPTS,
  AUTO_RENEW_WINDOW_MS,
  MAX_IMAGE_DIM_ENTRIES,
  MAX_READY_PREVIEW_KEYS,
  buildReadyPreviewCacheKey,
  clearImageDimensionsCache,
  clearMediaPreviewReadyCache,
  consumeAutoRenewAttempt,
  forgetMediaPreviewReady,
  getCachedImageDimensions,
  isMediaPreviewReady,
  markMediaPreviewReady,
  setCachedImageDimensions,
  type AutoRenewTracker,
} from '../web/src/components/canvas/nodes/mediaReadyCache.ts';

test('ready preview cache scopes to image assets with resolved URLs, forgets on error, and bounds LRU size', () => {
  clearMediaPreviewReadyCache();
  try {
    // Video/audio or empty signed URL never gets cached as ready.
    assert.equal(buildReadyPreviewCacheKey('pk1', 'https://s3.test/blobs/a', 'video'), null);
    assert.equal(buildReadyPreviewCacheKey('pk1', 'https://s3.test/blobs/a', 'audio'), null);
    assert.equal(buildReadyPreviewCacheKey('pk1', '', 'image'), null);
    assert.equal(buildReadyPreviewCacheKey('', 'https://s3.test/blobs/a', 'image'), null);

    const k1 = buildReadyPreviewCacheKey('pk1', 'https://s3.test/blobs/a?sig=1', 'image');
    const k1Renewed = buildReadyPreviewCacheKey('pk1', 'https://s3.test/blobs/a?sig=2', 'image');
    assert.ok(k1);
    assert.ok(k1Renewed);
    assert.notEqual(k1, k1Renewed);

    assert.equal(isMediaPreviewReady(k1), false);
    markMediaPreviewReady(k1);
    assert.equal(isMediaPreviewReady(k1), true);
    assert.equal(isMediaPreviewReady(k1Renewed), false);

    // Error / retry eviction immediately clears readiness.
    forgetMediaPreviewReady(k1);
    assert.equal(isMediaPreviewReady(k1), false);

    // LRU cap bounds memory growth.
    for (let i = 0; i < MAX_READY_PREVIEW_KEYS + 10; i++) {
      markMediaPreviewReady(buildReadyPreviewCacheKey(`pk-${i}`, `https://s3.test/blobs/${i}`, 'image'));
    }
    assert.equal(isMediaPreviewReady(buildReadyPreviewCacheKey('pk-0', 'https://s3.test/blobs/0', 'image')), false);
    assert.equal(
      isMediaPreviewReady(
        buildReadyPreviewCacheKey(
          `pk-${MAX_READY_PREVIEW_KEYS + 9}`,
          `https://s3.test/blobs/${MAX_READY_PREVIEW_KEYS + 9}`,
          'image',
        ),
      ),
      true,
    );
  } finally {
    clearMediaPreviewReadyCache();
  }
});

test('image dimensions cache preserves measured dimensions across remounts and bounds LRU size', () => {
  clearImageDimensionsCache();
  try {
    assert.equal(getCachedImageDimensions(''), null);
    setCachedImageDimensions('https://s3.test/blobs/bad', { width: 0, height: 100, scaled: false });
    assert.equal(getCachedImageDimensions('https://s3.test/blobs/bad'), null);

    const url = 'https://s3.test/blobs/hero?sig=1';
    setCachedImageDimensions(url, { width: 1024, height: 1792, scaled: false });
    assert.deepEqual(getCachedImageDimensions(url), { width: 1024, height: 1792, scaled: false });

    for (let i = 0; i < MAX_IMAGE_DIM_ENTRIES + 5; i++) {
      setCachedImageDimensions(`https://s3.test/blobs/${i}`, { width: 512, height: 512, scaled: false });
    }
    assert.equal(getCachedImageDimensions(url), null);
    assert.deepEqual(
      getCachedImageDimensions(`https://s3.test/blobs/${MAX_IMAGE_DIM_ENTRIES + 4}`),
      { width: 512, height: 512, scaled: false },
    );
  } finally {
    clearImageDimensionsCache();
  }
});

test('auto-renew tracker allows bounded retries within cooldown window and resets after window expires (OPEND-8694)', () => {
  let tracker: AutoRenewTracker | null = null;
  const t0 = 1_000_000;
  for (let i = 0; i < AUTO_RENEW_MAX_ATTEMPTS; i++) {
    const res = consumeAutoRenewAttempt(tracker, 'asset-1', t0 + i * 1000);
    assert.equal(res.allowed, true);
    tracker = res.next;
  }
  const blocked = consumeAutoRenewAttempt(tracker, 'asset-1', t0 + 5_000);
  assert.equal(blocked.allowed, false);

  // After cooldown window elapses, automatic renewal is allowed again.
  const reopened = consumeAutoRenewAttempt(tracker, 'asset-1', t0 + AUTO_RENEW_WINDOW_MS + 1);
  assert.equal(reopened.allowed, true);
  assert.equal(reopened.next.attempts, 1);

  // Switching to a different asset resets immediately.
  const other = consumeAutoRenewAttempt(blocked.next, 'asset-2', t0 + 6_000);
  assert.equal(other.allowed, true);
  assert.equal(other.next.attempts, 1);
});
