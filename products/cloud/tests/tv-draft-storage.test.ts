import assert from 'node:assert/strict';
import test from 'node:test';
import { localPreferences, storagePrefix } from '../packages/opentv-studio/web/src/store/preferences.ts';
import { clearTvDrafts, hasTvDraft, TV_DRAFT_RECORD_KEY, TV_GUEST_DRAFT_KEY } from '../shared/tv-draft-storage.ts';

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test('reads and clears the slots the embedded app writes', () => {
  assert.equal(TV_GUEST_DRAFT_KEY, storagePrefix + 'homeDraft');
  assert.equal(TV_DRAFT_RECORD_KEY, storagePrefix + 'homeDrafts');
  const storage = memoryStorage();
  const preferences = localPreferences(storage);
  preferences.set('homeDraft.interactive.story', 'progress');
  preferences.set('homeDraft', 'typed before sign-in');
  preferences.set('homeDraft.ada', '  ');
  assert.equal(hasTvDraft(storage), false);
  preferences.set('homeDraft.ada', 'Work in progress');
  preferences.set('homeDraft.adapt.ada', '{"storyText":"Work in progress"}');
  assert.equal(hasTvDraft(storage), true);
  clearTvDrafts(storage);
  assert.equal(hasTvDraft(storage), false);
  assert.deepEqual([...storage.values], [[TV_DRAFT_RECORD_KEY, '[["homeDraft.interactive.story","progress"]]']]);
});

test('drops a damaged record and survives a full disk', () => {
  const storage = memoryStorage();
  storage.setItem(TV_DRAFT_RECORD_KEY, '[["homeDraft.ada","Work in prog');
  assert.equal(hasTvDraft(storage), false);
  clearTvDrafts(storage);
  assert.equal(storage.values.size, 0);
  storage.setItem(TV_DRAFT_RECORD_KEY, '[["homeDraft.ada","text"],["homeDraft.interactive.story","progress"]]');
  const full = { ...storage, setItem() { throw new Error('QuotaExceededError'); } };
  clearTvDrafts(full);
  assert.equal(storage.values.size, 0);
  const progress = '[["homeDraft.interactive.story","progress"]]';
  storage.setItem(TV_DRAFT_RECORD_KEY, progress);
  clearTvDrafts(full);
  assert.equal(storage.getItem(TV_DRAFT_RECORD_KEY), progress);
});
