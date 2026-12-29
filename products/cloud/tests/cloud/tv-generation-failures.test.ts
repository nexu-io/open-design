import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workflowJob, type JobRow } from '../../packages/opentv-studio/web/src/api/cloudJobs.ts';
import { cloudErrorCode, cloudFailures, failureMessage, latestNodeJobs } from '../../packages/opentv-studio/web/src/store/cloudFailures.ts';

function job(fields: Partial<JobRow> = {}) {
  return workflowJob({
    projectId: 'project', canvasId: 'canvas', nodeId: 'image', id: 'job', runId: 'run',
    status: 'failed', runCreatedAt: new Date().toISOString(), ...fields,
  });
}

const old = new Date(0).toISOString();

for (const path of ['SSE', 'reconnect', 'reload']) {
  test(path + ' reports the failed run once, including replayed snapshots', t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const messages: string[] = [];
    const receive = cloudFailures(path, new AbortController().signal, jobs => {
      messages.push(failureMessage(jobs[0], 'zh-CN'));
      return true;
    });
    const runCreatedAt = path === 'reload' ? new Date().toISOString() : old;
    const running = job({ status: 'running', runCreatedAt });
    if (path === 'reconnect') receive(undefined, running, false);
    const failed = job({ runCreatedAt, errorCode: 'insufficient_balance' });
    assert.ok(receive(path === 'reconnect' ? running : undefined, failed, path === 'SSE'));
    t.mock.timers.tick(300);
    receive(failed, failed, true);
    receive(undefined, failed, false);
    t.mock.timers.tick(300);
    assert.equal(messages.length, 1);
    assert.match(messages[0], /额度不足/);
  });
}

test('reload restores the latest node error without announcing history or overriding a newer take', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const receive = cloudFailures('history', new AbortController().signal, () => assert.fail('stale toast'));
  const failure = job({ runCreatedAt: old });
  const retry = job({ status: 'succeeded', id: 'retry', runId: 'new' });
  assert.ok(receive(undefined, failure, false));
  assert.ok(receive(failure, retry, true));
  assert.equal(receive(retry, failure, false), false);
  assert.equal(receive(retry, job({ id: 'retry', status: 'running' }), true), false);
  t.mock.timers.tick(300);
});

test('a canvas run groups failures, excludes skipped nodes and cancels on unmount', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const controller = new AbortController();
  const sizes: number[] = [];
  const receive = cloudFailures('canvas', controller.signal, jobs => {
    sizes.push(jobs.length);
    return true;
  });
  receive(undefined, job(), true);
  receive(undefined, job({ id: '2', nodeId: 'video' }), true);
  receive(undefined, job({ id: '3', nodeId: 'skip', status: 'skipped_upstream_failed' }), true);
  t.mock.timers.tick(300);
  receive(undefined, job({ id: '4', nodeId: 'late' }), true);
  receive(undefined, job({ id: '5', nodeId: 'other', runId: 'other' }), true);
  controller.abort();
  t.mock.timers.tick(300);
  assert.deepEqual(sizes, [2]);
});

test('localizes codes and messages without showing internal identifiers', () => {
  assert.equal(failureMessage(job(), 'zh-CN'), '生成失败，请重试');
  assert.equal(failureMessage(job({ errorCode: 'UNKNOWN_CODE' }), 'en-US'), 'Generation failed. Please try again.');
  assert.match(failureMessage(job({ errorCode: 'UPSTREAM_HTTP_429' }), 'en-US'), /Too many requests/);
  assert.match(failureMessage(job({ errorCode: 'video_concurrency_limit_exceeded' }), 'zh-CN'), /并发/);
});

test('a second page load restores the strip but only a different workspace can announce the same run again', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const data = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: {
    getItem: (key: string) => data.get(key),
    setItem: (key: string, value: string) => data.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'sessionStorage', original);
    else Reflect.deleteProperty(globalThis, 'sessionStorage');
  });
  const notices: string[] = [];
  for (const workspace of ['first', 'first', 'second']) {
    const receive = cloudFailures(workspace, new AbortController().signal, () => {
      notices.push(workspace);
      return true;
    });
    assert.ok(receive(undefined, job(), false));
    t.mock.timers.tick(300);
  }
  assert.deepEqual(notices, ['first', 'second']);
});

test('newest-first snapshots from older servers keep a successful retry and isolate canvases', () => {
  const retry = job({ id: 'retry', runId: 'new-run', status: 'succeeded', runCreatedAt: undefined });
  const other = job({ canvasId: 'other', runCreatedAt: undefined });
  const snapshot = latestNodeJobs([retry, other, job({ runCreatedAt: undefined })]);
  assert.deepEqual([...snapshot.values()], [retry, other]);
});

test('only recognized cloud codes can select a reason in either language', () => {
  const errorMessage = '内部记录 incident-123 invalid API key FFmpeg';
  for (const errorCode of ['MISSING_UPSTREAM_ASSET', 'QUOTE_INVALID', 'MEMBERSHIP_REVOKED', 'SESSION_EXPIRED']) {
    for (const locale of ['en-US', 'zh-CN'] as const) {
      const message = failureMessage(job({ errorCode, errorMessage }), locale);
      assert.notEqual(message, failureMessage(job(), locale));
      assert.doesNotMatch(message, /内部记录|incident|API key|FFmpeg/);
    }
  }
  for (const locale of ['en-US', 'zh-CN'] as const) {
    assert.equal(failureMessage(job({ errorCode: 'UNRECOGNIZED', errorMessage }), locale), failureMessage(job(), locale));
  }
});

test('the newest node run keeps any failed take regardless of list order or later sibling events', () => {
  const fail = job({ id: 'z' });
  const success = job({ id: 'a', status: 'succeeded', runCreatedAt: fail.runCreatedAt });
  const retry = job({ id: 'retry', runId: 'retry', status: 'succeeded', runCreatedAt: '2099-01-01T00:00:00Z' });
  for (const siblings of [[success, fail], [fail, success]]) {
    assert.deepEqual([...latestNodeJobs(siblings).values()], [fail]);
    assert.deepEqual([...latestNodeJobs([retry, ...siblings]).values()], [retry]);
  }
  const receive = cloudFailures('batch', new AbortController().signal, () => true);
  assert.equal(receive(fail, success, true), false);
  assert.equal(receive(fail, retry, true), true);
});

test('synthetic export failures stay with the export UI across reconnect and refresh', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const receive = cloudFailures('export', new AbortController().signal, () => assert.fail('duplicate export toast'));
  const stitch = job({ nodeId: '__stitch__' });
  for (const live of [false, true]) assert.equal(receive(undefined, stitch, live), false);
  t.mock.timers.tick(300);
});

test('a confirmed run survives clock skew without announcing other old runs', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const runs: string[] = [];
  const receive = cloudFailures('clock', new AbortController().signal, jobs => {
    runs.push(jobs[0].runId!);
    return true;
  });
  receive.confirmed('run');
  receive(undefined, job({ runCreatedAt: old }), false);
  receive(undefined, job({ runId: 'old', runCreatedAt: old }), false);
  t.mock.timers.tick(300);
  assert.deepEqual(runs, ['run']);
});

for (const [errorCode, expected] of [
  ['OutputTextSensitiveContentDetected', 'output_policy_rejected'],
  ['OutputImageSensitiveContentDetected.PrivacyInformation', 'output_policy_rejected'],
  ['InputAudioSensitiveContentDetected', 'input_policy_rejected'],
  ['rate_limit_exceeded', 'rate_limited'],
  ['too_many_requests', 'rate_limited'],
  ['UPSTREAM_HTTP_429', 'rate_limited'],
  ['output_moderation_blocked', 'output_policy_rejected'],
  ['output_nsfw', 'output_policy_rejected'],
  ['output_safety_violation', 'output_policy_rejected'],
  ['output_content_filter', 'output_policy_rejected'],
  ['output_sensitive_content', 'output_policy_rejected'],
  ['output_content_rejected', 'output_policy_rejected'],
  ['OutputImageDataInspectionFailed', 'output_policy_rejected'],
  ['input_content_rejected', 'input_policy_rejected'],
  ['input_moderation_blocked', 'input_policy_rejected'],
  ['DataInspectionFailed', 'content_policy'],
  ['policy_violation', 'content_policy'],
  ['policy_rejected', 'content_policy'],
  ['policy_blocked', 'content_policy'],
  ['unsafe_content', 'content_policy'],
  ['prohibited_content', 'content_policy'],
  ['cyber_policy', 'content_policy'],
  ['moderation_rate_limit_exceeded', 'rate_limited'],
  ['image_concurrency_limit_exceeded', 'rate_limited'],
  ['audio_concurrency_limit_exceeded', 'rate_limited'],
  ['concurrency_limit_exceeded', 'rate_limited'],
  ['quota_concurrency_limit', 'rate_limited'],
  ['http_429', 'rate_limited'],
  ['throttling', 'rate_limited'],
  ['throttled', 'rate_limited'],
  ['rate_limit', 'rate_limited'],
  ['insufficient_credits', 'insufficient_balance'],
] as const) {
  test('classifies ' + errorCode + ' from the code alone and only renders translated copy', () => {
    const failed = job({ errorCode, errorMessage: 'Private vendor detail InputImageSensitiveContentDetected' });
    assert.equal(cloudErrorCode(failed), expected);
    for (const locale of ['en-US', 'zh-CN'] as const) {
      const message = failureMessage(failed, locale);
      assert.equal(message, failureMessage(job({ errorCode: expected }), locale));
      assert.notEqual(message, failureMessage(job(), locale));
      assert.doesNotMatch(message, /private|vendor|sensitivecontentdetected|rate_limit|too_many_requests/i);
    }
  });
}

for (const errorCode of [
  'moderation_service_unavailable', 'moderation_timeout', 'safety_check_timeout', 'safety_system_unavailable',
  'content_moderation_error', 'output_moderation_internal_error', 'input_policy_service_error',
  'moderation_network_error', 'safety_filter_timed_out', 'moderation_overloaded', 'invalid_safety_config',
  'moderation_service_down', 'moderation_service_failure', 'safety_system_offline', 'output_moderation_service_failed',
]) {
  test(errorCode + ' is a service or configuration fault, never an input rejection', () => {
    const failed = job({ errorCode, errorMessage: 'Private vendor text InputImageSensitiveContentDetected' });
    for (const locale of ['en-US', 'zh-CN'] as const) {
      assert.equal(failureMessage(failed, locale), failureMessage(job(), locale));
    }
  });
}

for (const [errorCode, english, chinese] of [
  ['invalid_resolution', /resolution/i, /分辨率/],
  ['model_unpriced', /pricing/i, /价格/],
] as const) {
  test(errorCode + ' uses safe localized guidance on asynchronous failure', () => {
    const failed = job({ errorCode, errorMessage: 'Private vendor text' });
    assert.match(failureMessage(failed, 'en-US'), english);
    assert.match(failureMessage(failed, 'zh-CN'), chinese);
    assert.doesNotMatch(failureMessage(failed, 'en-US'), /private|vendor/i);
  });
}
