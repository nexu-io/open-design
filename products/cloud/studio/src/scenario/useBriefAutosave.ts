import { useCallback, useEffect, useRef } from 'react';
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

export function useBriefAutosave(
  fields: readonly ScenarioBriefField[],
  { mutate, revision, edits }: ScenarioRunApi,
  briefSaveRef?: BriefSaveRef,
) {
  const local = useRef<BriefEdit>({ values: {} });
  const edit = edits?.brief ?? local.current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushBrief = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (edit.pending) return edit.pending;
    if (!Object.keys(edit.values).length) return Promise.resolve(undefined);

    const save = async () => {
      let savedRunId: string | undefined;
      while (true) {
        const dirty = fields.filter(field => field.id in edit.values);
        if (!dirty.length) break;
        const patch = cleanBriefForSave(dirty, edit.values);
        const result = await mutate('brief-autosave', 'update_brief', {
          brief: patch,
          ...(edit.revision === undefined ? {} : { expectedRevision: edit.revision }),
        });
        savedRunId = result?.run?.id ?? savedRunId;
        const current = cleanBriefForSave(dirty, edit.values);
        for (const { id } of dirty) {
          if (JSON.stringify(current[id]) === JSON.stringify(patch[id])) delete edit.values[id];
        }
        // Only our own accepted write advances the base of edits made during the save.
        edit.revision = Object.keys(edit.values).length ? result.run.revision : undefined;
      }
      return savedRunId;
    };
    edit.pending = save().catch(error => {
      if (error instanceof ScenarioApiError && error.code === 'SCENARIO_CONFLICT') edit.conflicted = true;
      throw error;
    }).finally(() => { edit.pending = undefined; });
    return edit.pending;
  }, [edit, fields, mutate]);

  const flushInBackground = useCallback(() => {
    void flushBrief().catch(() => {
      // Keep failed edits dirty so the next save can retry them.
    });
  }, [flushBrief]);

  const scheduleAutosave = useCallback((patch: BriefValues) => {
    if (!Object.keys(edit.values).length || edit.conflicted) {
      edit.revision = revision;
      edit.conflicted = false;
    }
    Object.assign(edit.values, patch);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flushInBackground, AUTOSAVE_DELAY_MS);
  }, [edit, flushInBackground, revision]);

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

  return { edit, flushBrief, flushInBackground, scheduleAutosave };
}
