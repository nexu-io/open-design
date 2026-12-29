import type { AdaptDraft } from '../../../../../packages/opentv-shared/remake-types.ts';

// One queue per open adaptation. Keep editor identity separate from the
// acknowledged revision so a slow response never replaces newer input.
export function draftSaver(initial: AdaptDraft, save: (id: string, draft: AdaptDraft) => Promise<AdaptDraft>) {
  let clean = initial;
  let saved = initial;
  let writing: Promise<void> | undefined;

  async function flush(current: () => AdaptDraft | null): Promise<AdaptDraft | null> {
    for (;;) {
      if (writing) {
        await writing;
        continue;
      }
      const edit = current();
      if (!edit || edit.analysisId !== initial.analysisId || edit.runId !== initial.runId) return null;
      if (edit === clean) return saved;
      const payload = saved.revision === undefined ? edit : { ...edit, revision: saved.revision };
      writing = save(edit.analysisId, payload).then(result => {
        saved = result;
        clean = edit;
      }).finally(() => { writing = undefined; });
      await writing;
    }
  }
  return { flush, dirty: (draft: AdaptDraft) => draft !== clean };
}
