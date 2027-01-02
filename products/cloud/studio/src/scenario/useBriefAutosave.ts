import { isVerifyingPrivateOwner } from '../motion/swrCache';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ScenarioBriefField } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { useBriefConflict } from './briefConflict';
import type { BriefSaveRef, ScenarioRunApi } from './stepContract';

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
  mutate: ScenarioRunApi['mutate'],
  dirtyFields: RefObject<Set<string>>,
  latestValues: RefObject<BriefValues>,
  run: ScenarioRun | null,
  briefSaveRef?: BriefSaveRef,
) {
  const conflict = useBriefConflict(run, dirtyFields);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Promise<string | undefined> | null>(null);
  /** An explicit action reports a conflict once. Repeating the action then keeps the local text. */
  const flushBrief = useCallback((explicit = false) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (pending.current) return pending.current;
    if (!dirtyFields.current.size) return Promise.resolve(undefined);

    const save = async () => {
      let savedRunId: string | undefined;
      while (dirtyFields.current.size) {
        const { ids, request } = conflict.next(cleanBriefForSave(fields, latestValues.current), explicit);
        const dirty = fields.filter(field => ids.includes(field.id));
        if (!dirty.length) break;
        const patch = cleanBriefForSave(dirty, latestValues.current);
        if (!request) conflict.sending(patch);
        try {
          const result = await mutate('brief-autosave', 'update_brief', { brief: patch, ...request });
          savedRunId = result?.run?.id ?? savedRunId;
          const current = cleanBriefForSave(dirty, latestValues.current);
          for (const { id } of dirty) {
            if (JSON.stringify(current[id]) === JSON.stringify(patch[id])) dirtyFields.current.delete(id);
          }
          conflict.saved(patch, result?.run);
        } catch (error) {
          conflict.failed(patch, error);
          throw error;
        }
      }
      return savedRunId;
    };
    pending.current = save().finally(() => { pending.current = null; });
    return pending.current;
  }, [dirtyFields, fields, latestValues, mutate, conflict]);

  const flushInBackground = useCallback(() => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (conflict.waiting) return;
    void flushBrief().catch(() => {
      // Keep failed edits dirty so the next save can retry them.
    });
  }, [flushBrief, conflict]);

  const scheduleAutosave = useCallback((...editedFields: string[]) => {
    conflict.edited(editedFields);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flushInBackground, AUTOSAVE_DELAY_MS);
  }, [flushInBackground, conflict]);

  useEffect(() => {
    if (!briefSaveRef) return;
    briefSaveRef.current = () => pending.current || (dirtyFields.current.size ? flushBrief() : undefined);
    return () => { briefSaveRef.current = null; };
  }, [briefSaveRef, dirtyFields, flushBrief]);

  const flushInBackgroundRef = useRef(flushInBackground);
  flushInBackgroundRef.current = flushInBackground;
  useEffect(() => {
    // Activity can disconnect a dirty editor before the debounce fires.
    if (dirtyFields.current.size) timer.current = setTimeout(() => flushInBackgroundRef.current(), AUTOSAVE_DELAY_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      if (!isVerifyingPrivateOwner()) flushInBackgroundRef.current();
    };
  }, [dirtyFields]);

  // After a conflict, the refreshed run shows which edits can still be saved.
  const revision = run?.revision;
  useEffect(() => {
    if (dirtyFields.current.size && !timer.current && !conflict.waiting) {
      timer.current = setTimeout(() => flushInBackgroundRef.current(), AUTOSAVE_DELAY_MS);
    }
  }, [conflict, dirtyFields, revision]);

  return { flushBrief, flushInBackground, scheduleAutosave };
}
