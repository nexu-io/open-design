import assert from 'node:assert/strict';
import { test } from 'node:test';
import { platformFailure, platformFailureDetail, platformFormats } from './platform-import.ts';
import { platformTunnel } from './url-ingest.ts';

test('the platform tunnel offers only a bounded, pinned DNS answer for TCP failover', async () => {
  const addresses = [1, 2, 3, 4, 5].map(n => ({ address: '8.8.8.' + n, family: 4 }));
  let lookups = 0;
  const options = await platformTunnel('www.bilibili.com:443', async host => {
    assert.equal(host, 'www.bilibili.com');
    lookups++;
    return addresses;
  });
  assert.equal(options.host, 'www.bilibili.com');
  assert.equal(options.port, 443);
  assert.equal(options.autoSelectFamily, true);
  assert.ok(options.lookup);
  options.lookup(options.host, { all: true }, (err, records) => {
    assert.ifError(err);
    assert.deepEqual(records, addresses.slice(0, 4));
  });
  options.lookup(options.host, {}, (err, address, family) => {
    assert.ifError(err);
    assert.equal(address, '8.8.8.1');
    assert.equal(family, 4);
  });
  assert.equal(lookups, 1);
  // Validate all replies before capping the list, including an unsafe answer at the tail.
  for (const address of ['127.0.0.1', '169.254.169.254', '::1', '3fff::1']) {
    await assert.rejects(platformTunnel('cdn.bilibili.com:443', async () =>
      [...addresses, { address, family: address.includes(':') ? 6 : 4 }]), { code: 'UNSAFE_URL' });
  }
  await assert.rejects(platformTunnel('127.0.0.1:443'), { code: 'UNSAFE_URL' });
});

test('format fallback covers portrait DASH and non-M4A audio under the same native protocol allowlist', () => {
  assert.ok(platformFormats.includes('[width<=1080][height<=1920]+bestaudio[ext=m4a]'));
  assert.ok(platformFormats.includes('[height<=1080]+bestaudio/'));
  assert.ok(platformFormats.endsWith(')[protocol~="^(https?|m3u8_native|http_dash_segments)$"]'));
});

test('platform errors distinguish restrictions, transport and formats without forwarding provider details', () => {
  for (const [message, expected] of [
    ['[BiliBili] Unable to download webpage: HTTP Error 412: Precondition Failed', 'VIDEO_RESTRICTED'],
    ['[BiliBili] Bilibili said: -352', 'VIDEO_RESTRICTED'],
    ['[BiliBili] code: -412', 'VIDEO_RESTRICTED'],
    ['[BiliBili] Requested format is not available.', 'VIDEO_FORMAT_UNAVAILABLE'],
    ['[BiliBili] Unable to download webpage: HTTP Error 404', 'VIDEO_GONE'],
    ['[BiliBili] HTTP Error 503', 'VIDEO_NETWORK_ERROR'],
    ['[BiliBili] Connection reset by peer', 'VIDEO_NETWORK_ERROR'],
    ['[BiliBili] The read operation timed out', 'DOWNLOAD_TIMEOUT'],
    ['[Twitter] protected tweets', 'VIDEO_RESTRICTED'],
    ['[Twitter] HTTP Error 429', 'VIDEO_RATE_LIMITED'],
    ['Postprocessing: ffmpeg failed', 'MEDIA_PROCESSING_FAILED'],
    ['Unknown response', 'DOWNLOAD_FAILED'],
  ]) assert.equal(platformFailure('WARNING: log in for HD\nERROR: ' + message + ' https://cdn.invalid/?token=private'), expected);
});

test('uses the terminal error for both the status and the actionable category, never a cookie suggestion', () => {
  for (const [reason, code] of [
    ['HTTP Error 503: Service Unavailable', 'VIDEO_NETWORK_ERROR'],
    ['Requested format is not available', 'VIDEO_FORMAT_UNAVAILABLE'],
    ['HTTP Error 504: Gateway Timeout', 'DOWNLOAD_TIMEOUT'],
    ['HTTP Error 404: Not Found', 'VIDEO_GONE'],
    ['HTTP Error 429: Too Many Requests', 'VIDEO_RATE_LIMITED'],
    ['HTTP Error 403: OpenTV URL blocked', 'UNSAFE_URL'],
    ['HTTP Error 403: Forbidden', 'VIDEO_RESTRICTED'],
    ['You must log in first', 'VIDEO_LOGIN_REQUIRED'],
    ['HTTP Error 401: Unauthorized', 'VIDEO_LOGIN_REQUIRED'],
    ['Unknown failure', 'DOWNLOAD_FAILED'],
  ]) {
    assert.equal(platformFailure('ERROR: ' + reason + '. Try --cookies https://cdn.invalid/timeout?token=secret'), code);
  }
  const detail = platformFailureDetail('WARNING: HTTP Error 429\nERROR: HTTP Error 503\n' +
    'ERROR: [BiliBili] Unable to download API page: HTTP Error 412: Precondition Failed (code: -352)');
  assert.deepEqual(detail, { code: 'VIDEO_RESTRICTED', step: 'api', upstreamStatus: 412, platformCode: -352 });
  assert.equal(platformFailureDetail('ERROR: HTTP Error 403: OpenTV URL blocked').upstreamStatus, undefined);
  assert.equal(platformFailureDetail('ERROR: Unable to download video data: HTTP Error 403').step, 'stream');
});
