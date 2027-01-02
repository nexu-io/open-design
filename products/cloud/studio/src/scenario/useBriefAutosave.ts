import { isVerifyingPrivateOwner } from '../motion/swrCache';
import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ScenarioBriefField } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { useBriefResume } from './briefResume';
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
  const resume = useBriefResume(run, dirtyFields);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Promise<string | undefined> | null>(null);
  const flushBrief = useCallback((baseRevision?: number) => {
    if (timer.current) {
      clearTimeout(timer.current);
      timer.current = null;
    }
    if (pending.current) return pending.current;
    if (!dirtyFields.current.size) return Promise.resolve(undefined);

    const save = async () => {
      let savedRunId: string | undefined;
      while (dirtyFields.current.size) {
        const dirty = fields.filter(field => dirtyFields.current.has(field.id));
        if (!dirty.length) break;
        const patch = cleanBriefForSave(dirty, latestValues.current);
        resume.sending(patch);
        const result = await mutate('brief-autosave', 'update_brief', {
          brief: patch, ...(baseRevision !== undefined && { expectedRevision: baseRevision }),
        });
        baseRevision = undefined;
        savedRunId = result?.run?.id ?? savedRunId;
        const current = cleanBriefForSave(dirty, latestValues.current);
        for (const { id } of dirty) {
          if (JSON.stringify(current[id]) === JSON.stringify(patch[id])) dirtyFields.current.delete(id);
        }
      }
      return savedRunId;
    };
    pending.current = save()
      .catch((error: unknown) => {
        resume.failed(error);
        throw error;
      })
      .finally(() => { pending.current = null; });
    return pending.current;
  }, [dirtyFields, fields, latestValues, mutate, resume]);

  const flushInBackground = useCallback((baseRevision?: number) => {
    void flushBrief(baseRevision).catch(() => {
      // Keep failed edits dirty so the next save can retry them.
    });
  }, [flushBrief]);

  const scheduleAutosave = useCallback(() => {
    resume.edited();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flushInBackground(), AUTOSAVE_DELAY_MS);
  }, [flushInBackground, resume]);

  useEffect(() => {
    if (!briefSaveRef) return;
    briefSaveRef.current = () => pending.current || (dirtyFields.current.size ? flushBrief() : undefined);
    return () => { briefSaveRef.current = null; };
  }, [briefSaveRef, dirtyFields, flushBrief]);

  const flushInBackgroundRef = useRef(flushInBackground);
  flushInBackgroundRef.current = flushInBackground;
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  useEffect(() => {
    // Activity can disconnect a dirty editor before the debounce fires.
    if (dirtyFields.current.size) {
      timer.current = setTimeout(() => {
        const revision = resume.resume(cleanBriefForSave(fieldsRef.current, latestValues.current));
        if (revision !== null) flushInBackgroundRef.current(revision);
      }, AUTOSAVE_DELAY_MS);
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
      if (!isVerifyingPrivateOwner() && !resume.held) flushInBackgroundRef.current();
    };
  }, [dirtyFields, latestValues, resume]);

  return { flushBrief, flushInBackground, scheduleAutosave };
}
