import { useRef, type RefObject } from 'react';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { ScenarioApiError } from './scenarioClient';
import { makeScenarioRequestId } from './useScenarioRun';

function serialized(value: unknown): string {
  return value == null || value === '' || (Array.isArray(value) && !value.length) ? '' : JSON.stringify(value);
}

/**
 * Remembers what each unsaved brief field was edited from. A refresh can load another editor's change
 * before the edit is saved, and only the user may replace that change.
 */
export class BriefConflict {
  run: ScenarioRun | null = null;
  /** The saved values changed elsewhere. Nothing is sent again until the user edits or saves. */
  held = false;
  private runId: string | null = null;
  private revision = 1;
  private base = new Map<string, string>();

  constructor(private dirty: RefObject<Set<string>>) {}

  private start(run: ScenarioRun | null) {
    this.runId = run?.id ?? null;
    // A draft without a run is created at revision 1.
    this.revision = run?.revision ?? 1;
    this.base = new Map([...this.dirty.current].map(id => [id, serialized(run?.brief[id])]));
  }

  edited() {
    const dirty = this.dirty.current;
    const otherRun = this.runId !== null && this.runId !== this.run?.id;
    if (this.held || otherRun || !this.base.size) this.start(this.run);
    this.held = false;
    for (const id of dirty) if (!this.base.has(id)) this.base.set(id, serialized(this.run?.brief[id]));
  }

  /** Drops fields whose earlier save was stored although its response was lost. */
  settle(local: Record<string, unknown>) {
    for (const id of [...this.dirty.current]) {
      if (!this.changed(id) || serialized(this.run?.brief[id]) !== serialized(local[id])) continue;
      this.dirty.current.delete(id);
      this.base.delete(id);
    }
  }

  private changed(id: string): boolean {
    return this.run !== null && (this.runId === null || this.runId === this.run.id)
      && this.base.has(id) && this.base.get(id) !== serialized(this.run.brief[id]);
  }

  /** When a waiting field changed elsewhere, a new request at the old revision reports the conflict. */
  request(): { expectedRevision: number; requestId: string } | undefined {
    if (!this.held && ![...this.dirty.current].some(id => this.changed(id))) return undefined;
    return { expectedRevision: this.revision, requestId: makeScenarioRequestId('brief') };
  }

  reset() {
    this.held = false;
    this.base.clear();
  }

  saved(run: ScenarioRun | undefined) {
    this.reset();
    // The next save can start before React renders this response. A repeated request can return an older run.
    if (run && (this.run?.id !== run.id || this.run.revision < run.revision)) this.run = run;
    if (run && this.dirty.current.size) this.start(run);
  }

  failed(error: unknown) {
    if (error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT') this.held = true;
  }
}

export function useBriefConflict(run: ScenarioRun | null, dirty: RefObject<Set<string>>): BriefConflict {
  const ref = useRef<BriefConflict | null>(null);
  ref.current ??= new BriefConflict(dirty);
  ref.current.run = run;
  // Restoring a version or opening another run drops the waiting edits.
  if (!dirty.current.size) ref.current.reset();
  return ref.current;
}
