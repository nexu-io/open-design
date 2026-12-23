import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createRunArtifactBaselines,
  diffRunArtifacts,
  projectRelativeArtifactPaths,
  snapshotProjectArtifacts,
} from '../src/run-artifact-fs.js';
import { validateRunDeliverable } from '../src/run-deliverable-validation.js';
import {
  createRunSideEffectLedger,
  foldEventIntoRunSideEffectLedger,
  runArtifactPathsForRun,
} from '../src/runtimes/run-lifecycle-analytics.js';
import { runTouchedArtifactPaths } from '../src/runtimes/chat-run-records.js';

// The touched-paths reader is pure, but its module also re-exports DB-backed
// deliverable helpers. Keep this unit test off the native SQLite binding.
vi.mock('../src/db.js', () => ({ getProject: () => null }));

const temporaryRoots: string[] = [];

afterEach(() => {
  for (const root of temporaryRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function projectFixture(): { projectsRoot: string; projectId: string; projectRoot: string } {
  const projectsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'od-contention-attribution-'));
  temporaryRoots.push(projectsRoot);
  const projectId = 'project-1';
  const projectRoot = path.join(projectsRoot, projectId);
  fs.mkdirSync(path.join(projectRoot, 'check'), { recursive: true });
  fs.writeFileSync(path.join(projectRoot, 'check', 'existing.html'), '<main>Existing page</main>');
  return { projectsRoot, projectId, projectRoot };
}

function ledgerWriting(filePath: string) {
  const ledger = createRunSideEffectLedger();
  foldEventIntoRunSideEffectLedger(ledger, {
    event: 'agent',
    data: { type: 'tool_use', id: `toolu_${filePath}`, name: 'Write', input: { file_path: filePath } },
  });
  foldEventIntoRunSideEffectLedger(ledger, {
    event: 'agent',
    data: { type: 'tool_result', toolUseId: `toolu_${filePath}`, isError: false },
  });
  return ledger;
}

describe('overlapping runs keep their own artifact attribution', () => {
  it('exposes the run-scoped artifactPaths when the contended run has no filesystem diff', () => {
    expect(runTouchedArtifactPaths({
      artifactPaths: ['check/a.html'],
      artifactOutcome: {},
    })).toEqual(['check/a.html']);
    // A real filesystem diff remains the primary source when it exists.
    expect(runTouchedArtifactPaths({
      artifactPaths: ['check/stale.html'],
      artifactOutcome: { diff: { touchedPaths: ['/project/check/a.html'] } },
    })).toEqual(['/project/check/a.html']);
    expect(runTouchedArtifactPaths({ artifactPaths: ['', 7] })).toEqual([]);
  });

  it('keeps each run-scoped write path in its truncation-proof ledger', () => {
    const ledger = ledgerWriting('check/a.html');
    foldEventIntoRunSideEffectLedger(ledger, {
      event: 'agent',
      data: { type: 'tool_use', id: 'toolu_notes', name: 'Write', input: { file_path: 'notes.md' } },
    });
    foldEventIntoRunSideEffectLedger(ledger, {
      event: 'agent',
      data: { type: 'tool_result', toolUseId: 'toolu_notes', isError: false },
    });

    expect(runArtifactPathsForRun({ sideEffectLedger: ledger })).toEqual(['check/a.html']);
    // The ledger is not the only source: a run object without one falls back
    // to the same failure-paired scan of its own events.
    expect(runArtifactPathsForRun({
      events: [
        { event: 'agent', data: { type: 'tool_use', id: 'toolu_b', name: 'Write', input: { file_path: 'check/b.html' } } },
        { event: 'agent', data: { type: 'tool_result', toolUseId: 'toolu_b', isError: false } },
      ],
    })).toEqual(['check/b.html']);
  });

  it('validates each defeated snapshot diff with its own files and reports unattributed runs separately', async () => {
    const { projectsRoot, projectId, projectRoot } = projectFixture();
    const before = snapshotProjectArtifacts(projectRoot);
    const baselines = createRunArtifactBaselines();
    baselines.remember('run-a', projectRoot, before);
    baselines.remember('run-b', projectRoot, before);

    const baselineA = baselines.take('run-a');
    const baselineB = baselines.take('run-b');
    expect(baselineA?.contended).toBe(true);
    expect(baselineB?.contended).toBe(true);

    fs.writeFileSync(path.join(projectRoot, 'check', 'a.html'), '<main>Page A</main>');
    fs.writeFileSync(path.join(projectRoot, 'check', 'b.html'), '<main>Page B</main>');
    // Why contention has to fall back to per-run evidence: the whole-tree diff
    // would credit both writes to each run.
    expect(diffRunArtifacts(before, snapshotProjectArtifacts(projectRoot)).touched).toBe(2);

    for (const [name, ledger] of [
      ['a', ledgerWriting('check/a.html')],
      ['b', ledgerWriting('check/b.html')],
    ] as const) {
      const touchedPaths = projectRelativeArtifactPaths(
        baselineA!.cwd,
        runArtifactPathsForRun({ sideEffectLedger: ledger }),
      );
      expect(touchedPaths).toEqual([`check/${name}.html`]);
      await expect(validateRunDeliverable({
        projectsRoot,
        projectId,
        projectMetadata: { kind: 'prototype' },
        runStatus: 'succeeded',
        artifactCount: touchedPaths.length,
        touchedPaths,
        allowIndependentOutput: true,
        concurrentRun: true,
      })).resolves.toMatchObject({
        valid: true,
        validation: 'valid',
        entryFile: `check/${name}.html`,
      });
    }

    // An overlapping run whose writes the tool stream never recorded cannot be
    // called no_artifact or entry_missing: its attribution is simply unknown.
    await expect(validateRunDeliverable({
      projectsRoot,
      projectId,
      projectMetadata: { kind: 'prototype' },
      runStatus: 'succeeded',
      artifactCount: 0,
      concurrentRun: true,
    })).resolves.toEqual({ valid: false, validation: 'unverified_concurrent_run' });
  });
});
