import { createTrackingEntryId } from './tracert';

// Match the composer’s in-memory account/workspace slots. Never emit the scope or text.
export function createHomeDraftTracking() {
  const drafts = new Map<string, { id: string; edited: boolean }>();
  function current(scope: string) {
    let draft = drafts.get(scope);
    if (!draft) {
      draft = { id: createTrackingEntryId(), edited: false };
      drafts.set(scope, draft);
    }
    return draft;
  }
  return {
    edit(scope: string, value: string, attachments = 0) {
      if (!value.trim()) {
        if (!attachments) drafts.delete(scope);
        return;
      }
      const draft = current(scope);
      if (draft.edited) return;
      draft.edited = true;
      return draft.id;
    },
    filesChanged(scope: string, text: string, count: number) {
      if (!count && !text.trim()) drafts.delete(scope);
    },
    id: (scope: string) => current(scope).id,
    reset: (scope: string) => drafts.delete(scope),
  };
}
