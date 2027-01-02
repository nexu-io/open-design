import { useCallback, useEffect, useRef, useState } from 'react';
import type { ScenarioBriefField } from '../../../shared/scenarios';
import { ScenarioApiError } from './scenarioClient';
import type { BriefEdit, BriefSaveRef, ScenarioRunApi } from './stepContract';

const AUTOSAVE_DELAY_MS = 800;
type BriefValues = Record<string, string | string[]>;

export function cleanBriefForSave(fields: readonly ScenarioBriefField[], values: BriefValues): BriefValues {
  const cleaned: BriefValues = {};
  for (const field of fields) {
    const value = values[field.id];
    if (field.kind === 'list' || field.kind === 'multi') {
      cleaned[field.id] = Array.isArray(value) ? value.map(item => item.trim()).filter(Boolean) : [];
    } else {
      cleaned[field.id] = typeof value === 'string' ? value : '';
    }
  }
  return cleaned;
}

export function sameValue(a: string | string[] | undefined, b: string | string[] | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function lostResponse(error: unknown) {
  if (error instanceof ScenarioApiError) return error.applied !== false && (error.status ?? 0) >= 500;
  return !(error instanceof DOMException && error.name === 'AbortError');
}

export function briefChanges(base: Partial<BriefValues>, values: BriefValues, latest = base, unanswered?: BriefValues) {
  const changes: BriefValues = {};
  for (const [id, value] of Object.entries(values)) {
    if (sameValue(value, latest[id])) continue;
    // A later revision may have reverted an unanswered write, even back to its base.
    const submitted = unanswered?.[id];
    if (submitted === undefined && sameValue(value, base[id])) continue;
    if (!sameValue(latest[id], submitted ?? base[id])) {
      throw new ScenarioApiError('SCENARIO_CONFLICT', 'Brief changed elsewhere');
    }
    changes[id] = value;
  }
  return changes;
}

export function useBriefAutosave(
  fields: readonly ScenarioBriefField[],
  { mutate, run, edits }: ScenarioRunApi,
  briefSaveRef?: BriefSaveRef,
) {
  const local = useRef<BriefEdit>({ values: {}, base: {} });
  const [failed, setFailed] = useState(false);
  const edit = edits?.brief ?? local.current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetBrief = (unanswered?: BriefEdit['unanswered']) => {
    edit.values = {};
    edit.base = {};
    edit.versionBase = undefined;
    edit.retry = undefined;
    edit.unanswered = unanswered;
    edit.conflict = undefined;
    setFailed(false);
  };
  const flushBrief = useCallback((explicit = false) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    // Another mode can request a flush before the restored brief is available.
    if (edit.restore) return Promise.reject(new DOMException('The brief is being restored.', 'AbortError'));
    if (edit.pending) return edit.pending;
    if (!Object.keys(edit.values).length) return Promise.resolve(undefined);

    if (edit.conflict) {
      if (!explicit) return Promise.reject(edit.conflict);
      for (const id of Object.keys(edit.values)) edit.base[id] = run?.brief[id];
      edit.unanswered = undefined;
      edit.conflict = undefined;
    }
    const save = async () => {
      let savedRunId: string | undefined;
      while (true) {
        const dirty = fields.filter(field => field.id in edit.values);
        if (!dirty.length) break;
        const submitted = edit.values;
        const patch = cleanBriefForSave(dirty, submitted);
        try {
          const result = await mutate('brief-autosave', 'update_brief', { brief: patch });
          savedRunId = result?.run?.id ?? savedRunId;
        } catch (error) {
          // The debounce for newer text may already have fired while this save was pending.
          if (!timer.current && edit.values !== submitted && lostResponse(error)) continue;
          throw error;
        }
        edit.unanswered = undefined;
        const current = cleanBriefForSave(dirty, edit.values);
        for (const { id } of dirty) {
          if (sameValue(current[id], patch[id])) {
            delete edit.values[id];
            delete edit.base[id];
          } else {
            // Text typed during this write starts from the value we just saved.
            edit.base[id] = patch[id];
          }
        }
      }
      setFailed(false);
      return savedRunId;
    };
    edit.pending = save().catch(error => {
      setFailed(true);
      throw error;
    }).finally(() => { edit.pending = undefined; });
    return edit.pending;
  }, [edit, fields, mutate, run]);

  const flushInBackground = useCallback(() => {
    void flushBrief().catch(() => {
      // Keep failed edits dirty so the next save can retry them.
    });
  }, [flushBrief]);

  const scheduleAutosave = useCallback((patch: BriefValues) => {
    // Autosave advances the run before Save version captures the whole form.
    const base = { ...edit.versionBase };
    edit.versionBase = base;
    if (edit.retry && 'restoreId' in edit.retry) edit.values = { ...edit.retry.values, ...edit.values };
    edit.retry = undefined;
    for (const id of Object.keys(patch)) {
      if (!(id in base)) base[id] = run?.brief[id];
      if (!(id in edit.values) || edit.conflict) {
        if (run) edit.base[id] = run.brief[id];
        else delete edit.base[id];
      }
    }
    edit.conflict = undefined;
    setFailed(false);
    edit.values = { ...edit.values, ...patch };
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flushInBackground, AUTOSAVE_DELAY_MS);
  }, [edit, flushInBackground, run]);

  useEffect(() => {
    if (!briefSaveRef) return;
    briefSaveRef.current = () => edit.pending ?? (Object.keys(edit.values).length ? flushBrief() : undefined);
    return () => { briefSaveRef.current = null; };
  }, [briefSaveRef, edit, flushBrief]);

  const background = useRef(flushInBackground);
  useEffect(() => { background.current = flushInBackground; }, [flushInBackground]);
  useEffect(() => {
    // React cleans up the outgoing edit before installing the next editor's writer.
    if (Object.keys(edit.values).length) timer.current = setTimeout(background.current, AUTOSAVE_DELAY_MS);
    return () => background.current();
  }, [edit]);

  return { edit, resetBrief, failed: failed || Boolean(edit.conflict), flushBrief, flushInBackground, scheduleAutosave };
}
