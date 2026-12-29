import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractApiErrorCode, extractApiErrorMessage } from '../web/src/api/apiError.ts';

describe('OPEND-8533: extractApiErrorMessage & extractApiErrorCode', () => {
  it('prefers backend readable message over bare error code on 400 quote errors', () => {
    const body = {
      error: 'INVALID_REQUEST',
      message:
        'Node "sfx-1" (audio, model="sound-effects") cannot be priced in cloud: unknown or unavailable model. Switch to an available cloud model and retry.',
    };
    assert.equal(extractApiErrorMessage(body, 400), body.message);
    assert.equal(extractApiErrorCode(body), 'INVALID_REQUEST');
  });

  it('prefers nested error.message over error.code while preserving code extraction', () => {
    const body = {
      error: {
        code: 'MEDIA_FORBIDDEN',
        message: 'Workspace does not have access to this model.',
      },
    };
    assert.equal(extractApiErrorMessage(body, 403), 'Workspace does not have access to this model.');
    assert.equal(extractApiErrorCode(body), 'MEDIA_FORBIDDEN');
  });

  it('falls back to detail, error string, code, plain text, or HTTP status cleanly', () => {
    assert.equal(extractApiErrorMessage({ error: 'INVALID_BATCH', detail: 'Select at least one priced node.' }, 400), 'Select at least one priced node.');
    assert.equal(extractApiErrorMessage({ error: 'REVIEW_PENDING' }, 409), 'REVIEW_PENDING');
    assert.equal(extractApiErrorCode({ error: 'REVIEW_PENDING' }), 'REVIEW_PENDING');
    assert.equal(extractApiErrorMessage({ code: 'QUOTA_EXCEEDED' }, 429), 'QUOTA_EXCEEDED');
    assert.equal(extractApiErrorMessage('Service temporarily overloaded', 503), 'Service temporarily overloaded');
    assert.equal(extractApiErrorMessage('<!doctype html><html>502</html>', 502), 'HTTP 502');
    assert.equal(extractApiErrorMessage(undefined, 500), 'HTTP 500');
  });
});
