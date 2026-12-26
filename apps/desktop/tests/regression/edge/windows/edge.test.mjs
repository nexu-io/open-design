import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { plan, shard, phases, packaging } from './plan.mjs';

test('all phase calls have a replay and shards form a partition', () => {
  const rows = plan('release-5', 8, false);
  const count = readdirSync(packaging).filter(f => f.endsWith('.ps1')).reduce((n,file) =>
    n + (readFileSync(join(packaging,file),'utf8').match(/^\s*Set-Phase\s+/gm)?.length ?? 0), 0);
  assert.equal(phases().length, count);
  assert.equal(rows.filter(r => r.axes.phase).length, count);
  assert.deepEqual(plan('release-5', 8, false), rows);
  assert.ok(rows.length > plan('20261226', 8, false).length);
  assert.deepEqual(new Set([1,2,3].flatMap(i => shard(rows,i+'/3'))),new Set(rows));
  assert.throws(() => plan('1',1,false,[{folder:'../escape'}]));
});
const shell = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
for (const mutation of ['clean','owner','encoding','collision','clean']) {
  test('PowerShell product functions / ' + mutation, t => {
    const dir = mkdtempSync(join(tmpdir(),'od-mutation-'));
    try {
      const r = spawnSync(shell,['-NoProfile','-File',join(import.meta.dirname,'mutations.ps1'),dir,mutation],
        { timeout: 15000, encoding: 'utf8' });
      if (r.error?.code === 'ENOENT') return t.skip('PowerShell unavailable');
      if (mutation === 'clean') assert.equal(r.status,0,r.stderr);
      else {
        assert.equal(r.status,1);
        assert.match(r.stderr,new RegExp('ORACLE-' + mutation));
      }
    } finally { rmSync(dir,{recursive:true,force:true}); }
  });
}
