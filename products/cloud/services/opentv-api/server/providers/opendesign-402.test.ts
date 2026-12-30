import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { OpenDesignMediaError } from './opendesign.ts';

describe('OPEND-9230: OpenDesignMediaError 402 structured requiredUsd', () => {
  it('replaces Required credits with two-decimal USD and attaches structured requiredUsd', () => {
    const err = new OpenDesignMediaError('video', 402, 'Insufficient credits (Required credits: 181660)', 'ws-1');
    assert.equal(err.status, 402);
    assert.equal(err.requiredUsd, 18.166);
    assert.equal(err.billing?.requiredUsd, 18.166);
    assert.match(err.message, /\(Required: \$18\.17\)/);
    assert.doesNotMatch(err.message, /Required credits/i);

    const tinyErr = new OpenDesignMediaError('image', 402, JSON.stringify({ error: { required_credits: 40 } }), 'ws-1');
    assert.equal(tinyErr.requiredUsd, 0.004);
    assert.equal(tinyErr.billing?.requiredUsd, 0.004);
    assert.match(tinyErr.message, /\(Required: <\$0\.01\)/);

    const directUsdErr = new OpenDesignMediaError('audio', 402, JSON.stringify({ required_usd: 2.5 }), 'ws-1');
    assert.equal(directUsdErr.requiredUsd, 2.5);
    assert.equal(directUsdErr.billing?.requiredUsd, 2.5);
    assert.match(directUsdErr.message, /\(Required: \$2\.50\)/);
  });
});
