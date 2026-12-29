import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DESKTOP_THROTTLING_PROFILE,
  evaluateDesktopPerformance,
  formatMarkdownSummary,
  median,
  selectAuditPages,
} from '../../scripts/ci/desktop-performance/evaluate.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('desktop performance evaluator computes 3-round medians and passes enforced targets', () => {
  const report = evaluateDesktopPerformance({
    expectedRounds: 3,
    defaultMinScore: 90,
    pages: [
      { path: '/explore', label: 'Explore Home', enforced: true, minScore: 90 },
      { path: '/studios/game', label: 'Game Studio', enforced: false, minScore: 85 },
    ],
    samplesByPath: {
      '/explore': [
        { score: 88, lcpMs: 2400, tbtMs: 140, cls: 0.02 },
        { score: 94, lcpMs: 1850, tbtMs: 90, cls: 0.01 },
        { score: 91, lcpMs: 2050, tbtMs: 110, cls: 0.015 },
      ],
      '/studios/game': [
        { score: 78, lcpMs: 2900, tbtMs: 250, cls: 0.04 },
        { score: 82, lcpMs: 2700, tbtMs: 210, cls: 0.03 },
        { score: 80, lcpMs: 2800, tbtMs: 230, cls: 0.035 },
      ],
    },
  });

  assert.equal(report.passed, true);
  assert.equal(report.regressions.length, 0);
  assert.equal(report.missing.length, 0);
  assert.equal(report.observed.length, 1);

  const explore = report.pages[0];
  assert.equal(explore.medianScore, 91);
  assert.equal(explore.medianLcpMs, 2050);
  assert.equal(explore.medianTbtMs, 110);
  assert.equal(explore.medianCls, 0.015);
  assert.equal(explore.status, 'pass');

  const game = report.pages[1];
  assert.equal(game.medianScore, 80);
  assert.equal(game.status, 'observe-below-target');

  const md = formatMarkdownSummary(report);
  assert.match(md, /\| `\/explore` \| enforced \| 3\/3 \| 91 \| >= 90 \| 2050 \| 110 \| 0\.015 \| pass \|/);
  assert.match(md, /\| `\/studios\/game` \| observe \| 3\/3 \| 80 \| >= 85 \| 2800 \| 230 \| 0\.035 \| observe-below-target \|/);
});

test('desktop performance evaluator fails on enforced regression or missing rounds', () => {
  const report = evaluateDesktopPerformance({
    expectedRounds: 3,
    pages: [
      { path: '/explore', enforced: true, minScore: 90 },
      { path: '/studios/motion', enforced: true, minScore: 85 },
    ],
    samplesByPath: {
      '/explore': [
        { score: 86, lcpMs: 2800, tbtMs: 180, cls: 0.02 },
        { score: 89, lcpMs: 2600, tbtMs: 160, cls: 0.02 },
        { score: 87, lcpMs: 2700, tbtMs: 170, cls: 0.02 },
      ],
      '/studios/motion': [
        { score: 92, lcpMs: 1900, tbtMs: 80, cls: 0.01 },
      ],
    },
  });

  assert.equal(report.passed, false);
  assert.deepEqual(report.regressions.map(p => p.path), ['/explore']);
  assert.deepEqual(report.missing.map(p => p.path), ['/studios/motion']);
  assert.equal(median([10, 30, 20, 40]), 25);
  assert.equal(DESKTOP_THROTTLING_PROFILE.cpuSlowdownMultiplier, 1);
  assert.equal(DESKTOP_THROTTLING_PROFILE.downloadThroughputKbps, 10240);
});

test('desktop performance evaluator enforces configured LCP, TBT, and CLS budgets even when score passes', () => {
  const report = evaluateDesktopPerformance({
    expectedRounds: 3,
    pages: [
      { path: '/explore', enforced: true, minScore: 90, maxLcpMs: 2500, maxTbtMs: 200, maxCls: 0.1 },
    ],
    samplesByPath: {
      '/explore': [
        { score: 95, lcpMs: 5800, tbtMs: 120, cls: 0.02 },
        { score: 96, lcpMs: 6000, tbtMs: 110, cls: 0.02 },
        { score: 94, lcpMs: 6200, tbtMs: 130, cls: 0.02 },
      ],
    },
  });

  assert.equal(report.passed, false);
  assert.deepEqual(report.regressions.map(p => p.path), ['/explore']);
  assert.match(report.pages[0]!.reasons.join('; '), /median LCP 6000ms > 2500ms/);
});

test('selectAuditPages rejects unknown --only filters and evaluateDesktopPerformance never passes on zero routes', () => {
  const configured = [
    { path: '/explore', enforced: true, minScore: 90 },
    { path: '/studios/game', enforced: false, minScore: 85 },
  ];
  assert.deepEqual(selectAuditPages(configured, ['/explore']).map(p => p.path), ['/explore']);
  assert.throws(() => selectAuditPages(configured, ['/exploree']), /Unknown --only route\(s\): \/exploree/);
  assert.throws(() => selectAuditPages([], undefined), /No routes configured/);

  const emptyReport = evaluateDesktopPerformance({ pages: [], samplesByPath: {} });
  assert.equal(emptyReport.passed, false);
});

test('pages.json defines /explore as enforced with a 3-round median budget', () => {
  const raw = readFileSync(path.join(repoRoot, 'scripts/ci/desktop-performance/pages.json'), 'utf8');
  const parsed = JSON.parse(raw) as { rounds: number; pages: Array<{ path: string; enforced: boolean; minScore: number }> };
  assert.equal(parsed.rounds, 3);
  const explore = parsed.pages.find(p => p.path === '/explore');
  assert.ok(explore);
  assert.equal(explore.enforced, true);
  assert.equal(explore.minScore, 90);
});
