import { useRef, type RefObject } from 'react';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { ScenarioApiError } from './scenarioClient';
import { makeScenarioRequestId } from './useScenarioRun';

type Patch = Record<string, unknown>;

function serialized(value: unknown): string {
  return value == null || value === '' || (Array.isArray(value) && !value.length) ? '' : JSON.stringify(value);
}

/**
 * Remembers what each unsaved brief field was edited from. A refresh can load another editor's change
 * before the edit is saved, and only the user may replace that change. Other fields keep saving.
 */
export class BriefConflict {
  private run: ScenarioRun | null = null;
  private base = new Map<string, string>();
  /** Fields whose competing value was already reported to the user. */
  private reported = new Set<string>();
  /** Saves without a confirmed response, with the revision they were sent at. */
  private sent: { revision: number; patch: Patch }[] = [];

  constructor(private dirty: RefObject<Set<string>>) {}

  observe(run: ScenarioRun | null) {
    if (this.run && run && this.run.id !== run.id) this.reset();
    this.run = run;
    if (!run) return;
    for (const { revision, patch } of this.sent) {
      // Exactly one revision later with the same values is this editor's save with a lost response.
      if (run.revision !== revision + 1 || Object.keys(patch).some(id => serialized(patch[id]) !== serialized(run.brief[id]))) continue;
      for (const id of Object.keys(patch)) if (this.base.has(id)) this.base.set(id, serialized(patch[id]));
    }
    this.sent = this.sent.filter(({ revision }) => revision >= run.revision);
    // The conflict was about another field.
    for (const id of this.reported) if (!this.changed(id)) this.reported.delete(id);
  }

  edited(ids: readonly string[]) {
    for (const id of ids) {
      // Typing after the report replaces the competing value.
      if (!this.base.has(id) || this.reported.delete(id)) this.base.set(id, serialized(this.run?.brief[id]));
    }
  }

  private changed(id: string): boolean {
    return this.run !== null && this.base.has(id) && this.base.get(id) !== serialized(this.run.brief[id]);
  }

  /** Nothing can be saved until the user edits a field or repeats an explicit action. */
  get waiting(): boolean {
    return [...this.dirty.current].every(id => this.changed(id) && this.reported.has(id));
  }

  /**
   * The fields to save next. Competing values are left out while anything else can be saved, and are then
   * sent at an old revision so that the server reports the conflict. An explicit action repeated after
   * the report keeps the local text.
   */
  next(local: Patch, explicit: boolean): { ids: string[]; request?: { expectedRevision: number; requestId: string } } {
    for (const id of [...this.dirty.current]) {
      if (!this.changed(id) || serialized(this.run?.brief[id]) !== serialized(local[id])) continue;
      this.dirty.current.delete(id);
      this.forget(id);
    }
    const dirty = [...this.dirty.current];
    const ids = dirty.filter(id => !this.changed(id) || (explicit && this.reported.has(id)));
    if (ids.length || !dirty.length) return { ids };
    return { ids: dirty, request: { expectedRevision: Math.max(1, this.run!.revision - 1), requestId: makeScenarioRequestId('brief') } };
  }

  sending(patch: Patch) {
    this.sent.push({ revision: this.run?.revision ?? 1, patch });
  }

  saved(patch: Patch, run: ScenarioRun | undefined) {
    this.sent = this.sent.filter(entry => entry.patch !== patch);
    // The next save can start before React renders this response. A repeated request can return an older run.
    if (run && (!this.run || (this.run.id === run.id && this.run.revision < run.revision))) this.run = run;
    for (const id of Object.keys(patch)) {
      this.forget(id);
      if (this.dirty.current.has(id)) this.base.set(id, serialized(patch[id]));
    }
  }

  failed(patch: Patch, error: unknown) {
    if (!(error instanceof ScenarioApiError) || error.code !== 'SCENARIO_CONFLICT') return;
    this.sent = this.sent.filter(entry => entry.patch !== patch);
    for (const id of Object.keys(patch)) this.reported.add(id);
  }

  private forget(id: string) {
    this.base.delete(id);
    this.reported.delete(id);
  }

  reset() {
    this.base.clear();
    this.reported.clear();
    this.sent = [];
  }
}

export function useBriefConflict(run: ScenarioRun | null, dirty: RefObject<Set<string>>): BriefConflict {
  const ref = useRef<BriefConflict | null>(null);
  ref.current ??= new BriefConflict(dirty);
  ref.current.observe(run);
  // Restoring a version or opening another run drops the waiting edits.
  if (!dirty.current.size) ref.current.reset();
  return ref.current;
}
