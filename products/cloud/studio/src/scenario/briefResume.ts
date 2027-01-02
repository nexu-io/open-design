import { useRef, type RefObject } from 'react';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { ScenarioApiError } from './scenarioClient';

function serialized(value: unknown): string {
  return value == null || value === '' || (Array.isArray(value) && !value.length) ? '' : JSON.stringify(value);
}

/**
 * An account check can reload the run while an edit waits. Saving that edit at the new revision would
 * hide a change made by another editor, so the edit keeps the revision and values it had before the check.
 */
export class BriefResume {
  run: ScenarioRun | null = null;
  private before: { runId: string | null; revision: number; values: Map<string, string> } | null = null;
  private conflicted = false;

  constructor(private dirty: RefObject<Set<string>>) {}

  /** A check is hiding the editor. */
  hidden() {
    if (!this.dirty.current.size) return;
    this.before ??= this.snapshot(this.run);
    for (const id of this.dirty.current) {
      if (!this.before.values.has(id)) this.before.values.set(id, serialized(this.run?.brief[id]));
    }
  }

  private snapshot(run: ScenarioRun | null) {
    return {
      runId: run?.id ?? null,
      // A draft without a run is created at revision 1.
      revision: run?.revision ?? 1,
      values: new Map([...this.dirty.current].map(id => [id, serialized(run?.brief[id])])),
    };
  }

  /** After a reported conflict, a new edit is a decision to keep the local text. */
  edited() {
    if (this.conflicted) this.before = null;
    this.conflicted = false;
  }

  /** A conflict found after a check stays unsaved until the user edits or saves. */
  get held() {
    return this.conflicted && this.before !== null;
  }

  /** The revision an edit that waited through a check builds on. Undefined means the current one. */
  expectedRevision(): number | undefined {
    const { before, run } = this;
    if (!before || this.conflicted || !run) return undefined;
    if (before.runId !== null && before.runId !== run.id) {
      this.before = null;
      return undefined;
    }
    const changed = [...this.dirty.current].some(id =>
      before.values.has(id) && before.values.get(id) !== serialized(run.brief[id]));
    return changed ? before.revision : run.revision;
  }

  saved(run: ScenarioRun | undefined) {
    this.conflicted = false;
    if (run && run.id === this.run?.id && run.revision > this.run.revision) this.run = run;
    this.before = this.before && this.dirty.current.size && run ? this.snapshot(run) : null;
  }

  failed(error: unknown) {
    if (error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT') this.conflicted = true;
  }
}

export function useBriefResume(run: ScenarioRun | null, dirty: RefObject<Set<string>>): BriefResume {
  const ref = useRef<BriefResume | null>(null);
  ref.current ??= new BriefResume(dirty);
  ref.current.run = run;
  return ref.current;
}
