import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { plan, shard, phases, packaging } from './plan.mjs';

test('all phase calls have a replay and shards form a partition', () => {
  const rows = plan('release-5', 8, false);
  const count = readdirSync(packaging).filter(f => f.endsWith('.ps1')).reduce((n,file) =>
    n + (readFileSync(join(packaging,file),'utf8').match(/^\s*Set-Phase\s+/gm)?.length ?? 0), 0);
  assert.equal(phases().length, count);
  for (const {phase,action} of phases()) {
    if (['target-path','source-open'].includes(phase)) assert.equal(action,'install');
  }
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

import { minimize, defaults } from './plan.mjs';
import { sentinels, within, diagnostics } from './oracle.mjs';
import { symlinkSync, writeFileSync } from 'node:fs';

test('shortest failing axis subset survives replay with a distinct seed', async () => {
  const input = {...defaults,temp:'zh',source:'ar',profile:'nfc',action:'upgrade'};
  const result = await minimize(input, async x => x.temp === 'zh' && x.action === 'upgrade');
  assert.deepEqual(result,{...defaults,temp:'zh',action:'upgrade'});
  assert.deepEqual(plan('other',0,false,[result])[0].axes,result);
});
test('watches actual disk bytes and rejects redirected parents, raw paths and silent errors', () => {
  const root = mkdtempSync(join(tmpdir(),'edge-watch-'));
  try {
    const watch = sentinels(root);
    const file = watch.put(root,'data');
    watch.verify();
    writeFileSync(file,'modified');
    assert.throws(watch.verify,/sentinel-data/);
    assert.throws(() => within(root,dirname(root)),/unsafe-root/);
    symlinkSync(dirname(root),join(root,'outside'),'junction');
    assert.throws(() => within(root,join(root,'outside','x')),/redirected-parent/);
    assert.throws(() => diagnostics({status:1,stderr:'Setup stage preflight'}),/recovery/);
    assert.throws(() => diagnostics({status:17,stderr:'Retry setup.'}),/restoration/);
    assert.throws(() => diagnostics({status:17,stderr:'Previous version restored.'}),/recovery/);
    diagnostics({status:17,stderr:'Previous version restored. Retry setup.'});
    assert.throws(() => diagnostics({status:1,stderr:'retry C:\\example'}),/absolute/);
  } finally { rmSync(root,{recursive:true,force:true}); }
});

import { copyFileSync } from 'node:fs';
import { stageCopy, setup, receipt, uninstall } from './fixtures.mjs';
test('fixture copies bind the script to the test root and keep the packaged inputs unchanged', () => {
  const dir = mkdtempSync(join(tmpdir(),'edge-bind-'));
  try {
    for (const f of ['registration.ps1','setup-files.ps1','transaction.ps1','link.cs'])
      copyFileSync(join(packaging,f),join(dir,f));
    for (const file of [setup,receipt,uninstall]) writeFileSync(join(dir,file),'fixture');
    writeFileSync(join(dir,'identity.json'),JSON.stringify({fixture:true,internalName:'OpenDesign Next Test'}));
    const copy = stageCopy(dir,join(dir,'copy'),'edge-example');
    const registration = readFileSync(join(copy,'registration.ps1'),'utf8');
    assert.doesNotMatch(registration,/GetFolderPath/);
    assert.match(registration,/EDGE_LOCAL/);
    const script = readFileSync(join(copy,'setup-files.ps1'),'utf8');
    assert.match(script,/if \(\$env:OD_FIXTURE_STOP/);
    assert.match(script,/EDGE_TRACE,'setup-entry'/);
    assert.match(script,/EDGE_TRACE,'transaction'\); Invoke-Setup/);
    assert.match(registration,/EDGE_TRACE,'add-type'\); +Add-Type .*EDGE_TRACE,'helper-loaded'/);
    for (const name of ['registration.ps1','setup-files.ps1']) {
      assert.equal(readFileSync(join(copy,name),'utf8').split('\n').length,
        readFileSync(join(dir,name),'utf8').split('\n').length);
    }
    assert.deepEqual(readFileSync(join(dir,'registration.ps1')),readFileSync(join(packaging,'registration.ps1')));
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

import { renameSync, mkdirSync, cpSync } from 'node:fs';
import { split } from './plan.mjs';
test('preservation requires the same directory and original file, even if a copy matches the digest', () => {
  for (const suffix of ['01234567-8901-2345-6789-012345678901','0123456789abcdef0123456789abcdef']) {
    for (const copy of [true,false]) {
      const root = mkdtempSync(join(tmpdir(),'edge-save-'));
      try {
        const install = join(root,'app');
        const saved = join(root,'OpenDesign Next Test - Saved files '+suffix);
        const watch = sentinels(root);
        watch.put(install,'document');
        watch.expectPreservation(install);
        if (copy) {
          cpSync(install,saved,{recursive:true});
          assert.throws(watch.verify,/saved-directory-replaced/);
        } else {
          renameSync(install,saved); mkdirSync(install);
          watch.verify();
          writeFileSync(join(saved,'unowned.txt'),'changed');
          assert.throws(watch.verify,/sentinel-document/);
        }
      } finally { rmSync(root,{recursive:true,force:true}); }
    }
  }
});
test('release plan adds 1000 samples and actual runtimes rebalance shards', () => {
  const r = plan('release',1000,false);
  assert.equal(r.length-plan('20261226',8,false).length,1000);
  const groups = split(r,8,{'script.install':12000});
  assert.equal(new Set(groups.flatMap(x=>x.rows)).size,r.length);
  assert.ok(Math.max(...groups.map(x=>x.ms))-Math.min(...groups.map(x=>x.ms)) < 60000);
});

test('samples-only selects exactly the new draws without launching installers on the planner host', () => {
  const out = mkdtempSync(join(tmpdir(),'edge-draws-'));
  try {
    const seed = 'test-release';
    const commit = 'a'.repeat(40);
    const r = spawnSync(process.execPath,[join(import.meta.dirname,'run.mjs'),'--samples-only',
      '--cases','1000','--seed',seed,'--out',out,'--commit',commit],{
      env:{...process.env,GITHUB_ACTIONS:'false'},encoding:'utf8',timeout:15000,
    });
    assert.equal(r.status,0,r.stderr);
    const expected = JSON.parse(readFileSync(join(out,'expected.json'),'utf8'));
    const history = JSON.parse(readFileSync(join(import.meta.dirname,'regressions.json'),'utf8'));
    const fixed = new Set(plan('20261226',8,false,history).map(x => x.id));
    assert.equal(new Set(expected.map(x => x.id)).size,1000);
    assert.ok(expected.every(x => !fixed.has(x.id)));
    assert.equal(JSON.parse(r.stdout).blocked,1000);
    assert.deepEqual(expected,shard(plan(seed,1000,false,history).slice(-1000),'1/1'));
  } finally { rmSync(out,{recursive:true,force:true}); }
});

import { checkTempAdvice } from './oracle.mjs';
test('a clean long TMP rejection needs the installer stage, code and actionable advice', () => {
  const line = 'Setup stage temporary-directory failed Win32=206. Set TMP and TEMP to a shorter private folder and retry.';
  checkTempAdvice(line);
  checkTempAdvice('Setup stage temporary-directory failed Win32=206. 请将 TMP 和 TEMP 设为较短的个人专用目录后重试。');
  for (const wrong of [line.replace('206','2060'), line.replace('temporary-directory','target-path'),
    line.replace('retry','stop'), line + ' C:\\user']) assert.throws(() => checkTempAdvice(wrong));
});
