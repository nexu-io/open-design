import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { LinkError } from './link.ts';
import { OpenDesignMediaError } from './opendesign.ts';

describe('OPEND-9230: OpenDesignMediaError & LinkError 402 structured requiredUsd', () => {
  it('replaces Required credits (including comma-formatted) with two-decimal USD and attaches structured requiredUsd', () => {
    const err = new OpenDesignMediaError('video', 402, 'Insufficient credits (Required credits: 181660)', 'ws-1');
    assert.equal(err.status, 402);
    assert.equal(err.requiredUsd, 18.166);
    assert.equal(err.billing?.requiredUsd, 18.166);
    assert.match(err.message, /\(Required: \$18\.17\)/);
    assert.doesNotMatch(err.message, /Required credits/i);

    const commaErr = new OpenDesignMediaError('video', 402, 'Insufficient credits (Required credits: 12,345)', 'ws-1');
    assert.equal(commaErr.requiredUsd, 1.2345);
    assert.match(commaErr.message, /\(Required: \$1\.23\)/);

    const tinyErr = new OpenDesignMediaError('image', 402, JSON.stringify({ error: { required_credits: 40 } }), 'ws-1');
    assert.equal(tinyErr.requiredUsd, 0.004);
    assert.equal(tinyErr.billing?.requiredUsd, 0.004);
    assert.match(tinyErr.message, /\(Required: <\$0\.01\)/);

    const directUsdErr = new OpenDesignMediaError('audio', 402, JSON.stringify({ required_usd: 2.5 }), 'ws-1');
    assert.equal(directUsdErr.requiredUsd, 2.5);
    assert.equal(directUsdErr.billing?.requiredUsd, 2.5);
    assert.match(directUsdErr.message, /\(Required: \$2\.50\)/);

    const linkErr = new LinkError(402, {
      error: { code: 'insufficient_balance', message: 'Required credits: 12,345', details: { required_credits: 12345 } },
    });
    assert.equal(linkErr.requiredUsd, 1.2345);
    assert.equal(linkErr.billing?.requiredUsd, 1.2345);
  });
});
