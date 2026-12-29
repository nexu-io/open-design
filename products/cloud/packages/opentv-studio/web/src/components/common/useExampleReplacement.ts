import { useEffect, useState, type KeyboardEvent } from 'react';

type Draft = { title: string; text: string };

function same(a: Draft, b: Draft) {
  return a.title === b.title && a.text === b.text;
}

// Browser text controls do not consistently record programmatic replacements.
// Group subsequent typing separately and never undo across an external draft change.
export function useExampleReplacement(scope: unknown, value: Draft, write: (draft: Draft) => void) {
  const [entry, setEntry] = useState<{
    scope: unknown; before: Draft; after: Draft; appended: boolean; edited?: Draft;
  } | null>(null);
  const empty = !value.title && !value.text;
  useEffect(() => {
    if (empty || entry?.scope !== scope) setEntry(null);
  }, [empty, entry, scope]);
  const edited = entry && entry.scope === scope && entry.edited && same(value, entry.edited);
  const current = entry?.scope === scope && entry && same(value, entry.after) ? entry : null;
  const undo = () => {
    if (!current) return;
    write(current.before);
    setEntry(null);
  };
  return {
    canInsert: empty || Boolean(current && !current.appended),
    apply(next: Draft, appended = false) {
      const before = current && !current.appended ? current.before : value;
      setEntry({ scope, before, after: next, appended });
      write(next);
    },
    recordEdit(next: Draft) {
      if (entry && (current || edited)) setEntry({ ...entry, edited: next });
    },
    undo: current ? undo : null,
    appended: current?.appended,
    onKeyDown(event: KeyboardEvent) {
      if ((current || edited) && !event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey) &&
          !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        event.stopPropagation();
        if (!current && edited && entry) write(entry.after);
        else undo();
      }
    },
  };
}
