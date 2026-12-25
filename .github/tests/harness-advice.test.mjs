import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

// Exercise the exact summary renderer without adding a second implementation.
const workflow = readFileSync(new URL('../workflows/harness-advice.yml', import.meta.url), 'utf8');
const renderer = workflow.match(/<<'JS'[^\n]*\n([\s\S]*?)\n +JS\n/)[1];
const ids = ['lint-scope', 'lint', 'size', 'ratchet', 'clones', 'unused'];
const rules = ['F1-check-4pkg-dag', 'F2-check-chokepoints', 'F3-check-security-and-anticheat',
  'F4-root-hygiene-scaffold', 'F5-check-error-catalog'];

test('only complete, consistent reports can produce a clean summary', t => {
  const dir = mkdtempSync(join(tmpdir(), 'advice-'));
  t.after(() => rmSync(dir, { recursive: true }));
  const report = {
    version: 1, verdict: 'clean', ok: true, rawExit: 0, processExit: 0,
    checks: ids.map(id => ({ id, ok: true, status: 'passed', diagnostics: [] })),
  };
  const guard = {
    ok: true, violations: [],
    rules: rules.map(id => ({ meta: { id }, passed: true, violationCount: 0 })),
  };
  function render(harness, architecture) {
    writeFileSync(join(dir, 'harness.json'), JSON.stringify(harness));
    writeFileSync(join(dir, 'guard.json'), JSON.stringify(architecture));
    return spawnSync(process.execPath, ['--input-type=module', '-e', renderer], {
      encoding: 'utf8', env: { RUNNER_TEMP: dir, GUARD_EXIT: architecture.ok ? '0' : '1' },
    });
  }
  const clean = render(report, guard);
  assert.equal(clean.status, 0, clean.stderr);
  assert.match(clean.stdout, /No new findings/);
  function unavailable(result) {
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Incomplete or inconsistent/);
    assert.equal(result.stdout, '');
  }
  for (const id of ids) {
    unavailable(render({ ...report, checks: report.checks.filter(c => c.id !== id) }, guard));
  }
  unavailable(render({ ...report, checks: report.checks.map(c =>
    c.id === 'unused' ? { ...c, status: 'skipped' } : c) }, guard));
  unavailable(render(report, { ...guard, rules: guard.rules.slice(1) }));
  const violation = structuredClone(guard);
  violation.ok = false;
  violation.violations.push({ file: 'guard-probe.ts', ruleId: rules[0] });
  Object.assign(violation.rules[0], { passed: false, violationCount: 1 });
  const guarded = render(report, violation);
  assert.equal(guarded.status, 0, guarded.stderr);
  assert.match(guarded.stdout, /guard-probe.ts:-  F1-check-4pkg-dag/);
  const failed = structuredClone(report);
  Object.assign(failed.checks[1], { ok: false, status: 'failed',
    diagnostics: [{ file: 'sample.ts', line: 9, rule: 'example' }] });
  unavailable(render(failed, guard));
  Object.assign(failed, { verdict: 'findings', ok: false, rawExit: 1 });
  const finding = render(failed, guard);
  assert.equal(finding.status, 0, finding.stderr);
  assert.match(finding.stdout, /sample.ts:9  example/);
});
