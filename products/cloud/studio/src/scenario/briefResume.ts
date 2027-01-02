import { useRef, type RefObject } from 'react';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { ScenarioApiError } from './scenarioClient';

type Values = Record<string, unknown>;

function serialized(value: unknown): string {
  return value == null || value === '' || (Array.isArray(value) && !value.length) ? '' : JSON.stringify(value);
}

/**
 * Decides what a brief editor may send on its own after an account check.
 * Another editor can change a field meanwhile, and only the user may overwrite that change.
 */
export class BriefResume {
  run: ScenarioRun | null = null;
  private runId: string | null = null;
  private revision = 0;
  private base = new Map<string, string>();
  private submitted = new Map<string, string>();
  private conflicted = false;
  /** True when a check left a conflict that the user has not acted on. */
  held = false;

  constructor(private dirty: RefObject<Set<string>>) {}

  /** The user edited a field. The values on screen now build on the current run. */
  edited() {
    if (this.run?.id !== this.runId) this.submitted.clear();
    this.runId = this.run?.id ?? null;
    this.revision = this.run?.revision ?? 0;
    this.base = new Map([...this.dirty.current].map(id => [id, serialized(this.run?.brief[id])]));
    this.conflicted = false;
    this.held = false;
  }

  sending(patch: Values) {
    for (const [id, value] of Object.entries(patch)) this.submitted.set(id, serialized(value));
  }

  failed(error: unknown) {
    if (error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT') this.conflicted = true;
  }

  /** Returns the revision to save against, undefined for the current one, or null to send nothing. */
  resume(local: Values): number | undefined | null {
    if (this.conflicted) {
      this.held = true;
      return null;
    }
    if (!this.run || this.runId === null) return undefined;
    let changed = false;
    for (const id of [...this.dirty.current]) {
      const saved = serialized(this.run.brief[id]);
      if (saved === serialized(local[id])) this.dirty.current.delete(id);
      else if (saved !== this.base.get(id) && saved !== this.submitted.get(id)) changed = true;
    }
    if (!this.dirty.current.size) return null;
    if (!changed) return undefined;
    // The old revision reports the conflict instead of overwriting the newer value.
    this.held = true;
    return this.revision;
  }
}

export function useBriefResume(run: ScenarioRun | null, dirty: RefObject<Set<string>>): BriefResume {
  const ref = useRef<BriefResume | null>(null);
  ref.current ??= new BriefResume(dirty);
  ref.current.run = run;
  return ref.current;
}
