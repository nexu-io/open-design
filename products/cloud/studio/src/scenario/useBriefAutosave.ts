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

function sameValue(a: string | string[] | undefined, b: string | string[] | undefined) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function briefChanged(edit: BriefEdit, original: BriefValues, latest: BriefValues, patch: BriefValues) {
  return Object.keys(patch).some(id => {
    const base = id in edit.values && id in edit.base ? edit.base[id] : original[id];
    return !sameValue(latest[id], base) && !sameValue(latest[id], patch[id]);
  });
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
  const flushBrief = useCallback((explicit = true) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (edit.pending) return edit.pending;
    if (!Object.keys(edit.values).length) return Promise.resolve(undefined);

    if (edit.conflict) {
      if (!explicit) return Promise.reject(edit.conflict);
      for (const id of Object.keys(edit.values)) edit.base[id] = run?.brief[id];
      edit.conflict = undefined;
    }
    const save = async () => {
      let savedRunId: string | undefined;
      while (true) {
        const dirty = fields.filter(field => field.id in edit.values);
        if (!dirty.length) break;
        const patch = cleanBriefForSave(dirty, edit.values);
        const result = await mutate('brief-autosave', 'update_brief', { brief: patch });
        savedRunId = result?.run?.id ?? savedRunId;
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
      if (error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT') edit.conflict = error;
      setFailed(true);
      throw error;
    }).finally(() => { edit.pending = undefined; });
    return edit.pending;
  }, [edit, fields, mutate, run]);

  const flushInBackground = useCallback(() => {
    void flushBrief(false).catch(() => {
      // Keep failed edits dirty so the next save can retry them.
    });
  }, [flushBrief]);

  const scheduleAutosave = useCallback((patch: BriefValues) => {
    for (const id of Object.keys(patch)) {
      // A refresh can confirm a write whose response never arrived.
      if (!(id in edit.values) || edit.conflict || sameValue(run?.brief[id], edit.values[id])) {
        if (run) edit.base[id] = run.brief[id];
        else delete edit.base[id];
      }
    }
    edit.conflict = undefined;
    setFailed(false);
    Object.assign(edit.values, patch);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flushInBackground, AUTOSAVE_DELAY_MS);
  }, [edit, flushInBackground, run]);

  useEffect(() => {
    if (!briefSaveRef) return;
    briefSaveRef.current = () => edit.pending ?? (Object.keys(edit.values).length ? flushBrief(false) : undefined);
    return () => { briefSaveRef.current = null; };
  }, [briefSaveRef, edit, flushBrief]);

  const background = useRef(flushInBackground);
  useEffect(() => { background.current = flushInBackground; }, [flushInBackground]);
  useEffect(() => {
    // React cleans up the outgoing edit before installing the next editor's writer.
    if (Object.keys(edit.values).length) timer.current = setTimeout(background.current, AUTOSAVE_DELAY_MS);
    return () => background.current();
  }, [edit]);

  return { edit, failed: failed || Boolean(edit.conflict), flushBrief, flushInBackground, scheduleAutosave };
}
