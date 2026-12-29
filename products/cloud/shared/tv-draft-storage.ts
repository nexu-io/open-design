/**
 * Unsent Film & Drama text that the embedded OpenTV app keeps in local storage, so the Studio shell can count it
 * before sign-out and remove it afterwards. The app reserves the `homeDraft` namespace for these slots.
 */
export const TV_GUEST_DRAFT_KEY = 'od.opentv.v1.homeDraft';
export const TV_DRAFT_RECORD_KEY = 'od.opentv.v1.homeDrafts';

type DraftEntry = [key: string, value: string];

// Playback progress shares the record but is not something the user wrote.
const isProgress = ([key]: DraftEntry) => key.startsWith('homeDraft.interactive.');

function readEntries(storage: Pick<Storage, 'getItem'>): DraftEntry[] {
  const saved: unknown = JSON.parse(storage.getItem(TV_DRAFT_RECORD_KEY) ?? '[]');
  return Array.isArray(saved)
    ? saved.filter((entry): entry is DraftEntry => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'string')
    : [];
}

export function hasTvDraft(storage: Pick<Storage, 'getItem'> | null): boolean {
  try {
    return storage !== null && readEntries(storage).some(entry =>
      !isProgress(entry) && !entry[0].startsWith('homeDraft.adapt.') && entry[1].trim() !== '');
  } catch {
    return false; // An unreadable record has nothing to warn about.
  }
}

export function clearTvDrafts(storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  storage.removeItem(TV_GUEST_DRAFT_KEY);
  let progress: DraftEntry[] = [];
  try {
    progress = readEntries(storage).filter(isProgress);
  } catch {
    // A damaged record may still contain readable text, so drop it entirely.
  }
  // Remove first: a failed rewrite must not leave the text behind.
  storage.removeItem(TV_DRAFT_RECORD_KEY);
  try {
    if (progress.length) storage.setItem(TV_DRAFT_RECORD_KEY, JSON.stringify(progress));
  } catch {
    // Losing playback progress must not stop the rest of the sign-out cleanup.
  }
}
