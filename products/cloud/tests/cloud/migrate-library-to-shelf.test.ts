import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs } from '../../scripts/migrate-library-to-shelf.ts';

describe('library migration CLI arguments (OPEND-6234)', () => {
  const workspace = '11111111-1111-4111-8111-111111111111';

  it('scopes the run to one workspace and passes the flags through', () => {
    assert.deepEqual(parseArgs(['--workspace', workspace, '--reverse', '--dry-run', '--limit', '5']), {
      workspaceId: workspace, reverse: true, dryRun: true, limit: 5,
    });
    assert.deepEqual(parseArgs([]), {});
  });

  it('refuses a missing or malformed workspace instead of moving every workspace', () => {
    assert.throws(() => parseArgs(['--workspace']), /--workspace needs a workspace UUID/);
    assert.throws(() => parseArgs(['--workspace', '--dry-run']), /--workspace needs a workspace UUID/);
    assert.throws(() => parseArgs(['--workspace', 'not-a-uuid']), /--workspace needs a workspace UUID/);
    assert.throws(() => parseArgs(['--limit', '0']), /--limit must be a positive integer/);
    assert.throws(() => parseArgs(['--all']), /Unknown argument: --all/);
  });
});
