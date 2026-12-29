import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Preferences } from '../../store/preferences.ts';

export type SourceTab = 'link' | 'story' | 'upload';

interface SourceDraft {
  sourceTab: SourceTab;
  videoUrl: string;
  storyTitle: string;
  storyText: string;
}

function readDraft(preferences: Preferences, key: string | undefined): SourceDraft {
  let saved: Partial<SourceDraft> | null = null;
  try {
    if (key) saved = JSON.parse(preferences.get(key) ?? 'null');
  } catch { /* fail-open: Storage can be disabled or contain an invalid draft. */ }
  const tab = saved?.sourceTab;
  return {
    sourceTab: tab === 'story' || tab === 'upload' ? tab : 'link',
    videoUrl: typeof saved?.videoUrl === 'string' ? saved.videoUrl : '',
    storyTitle: typeof saved?.storyTitle === 'string' ? saved.storyTitle : '',
    storyText: typeof saved?.storyText === 'string' ? saved.storyText : '',
  };
}

// Share the live draft across route mounts, including when storage is unavailable
// or a pending analysis completes after the user has returned to the composer.
const stores = new WeakMap<Preferences, Map<string, StoreApi<SourceDraft>>>();

export function sourceDraftStore(preferences: Preferences, scope: string, persist: boolean) {
  let scopes = stores.get(preferences);
  if (!scopes) {
    scopes = new Map();
    stores.set(preferences, scopes);
  }
  const slot = persist ? 'homeDraft.adapt.' + scope : 'memory.' + scope;
  let store = scopes.get(slot);
  if (!store) {
    // Both standalone and hosted preferences reserve homeDraft.* for scoped draft slots.
    const key = persist ? slot : undefined;
    store = createStore<SourceDraft>(() => readDraft(preferences, key));
    scopes.set(slot, store);
    store.subscribe(value => {
      try { if (key) preferences.set(key, JSON.stringify(value)); }
      catch { /* fail-open: Keep the in-memory draft when storage is full. */ }
    });
  }
  return store;
}

// A late success must not discard edits made while the request was in flight.
export function clearSourceDraft(store: StoreApi<SourceDraft>, submitted: SourceDraft) {
  const current = store.getState();
  switch (submitted.sourceTab) {
    case 'link':
      if (current.videoUrl === submitted.videoUrl) store.setState({ videoUrl: '' });
      break;
    case 'story':
      if (current.storyTitle === submitted.storyTitle && current.storyText === submitted.storyText) {
        store.setState({ storyTitle: '', storyText: '' });
      }
      break;
  }
}
