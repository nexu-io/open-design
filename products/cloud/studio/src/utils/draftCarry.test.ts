// @vitest-environment happy-dom
import entrySource from '../startStudio.ts?raw';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPublicBase, renderPublicBaseMeta, resetPublicBaseCache } from '../../../shared/public-base';
import {
  DRAFT_CARRY_COLLECTOR_SOURCE,
  DRAFT_CARRY_MAX_BYTES,
  collectDraftCarry,
  decodeDraftCarry,
  draftCarryFragment,
} from '../../../shared/draft-carry';
import { applyDraftCarry, expectDraftCarry, mergedHostReturnTo, takeCarriedProducts } from './draftCarry';
import { safeLocalStorage, safeSessionStorage } from './safeStorage';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { currentReturnToPath, savePersistedStudioDraft, matchesAuthReturnPath, readAuthPendingDraft, readPersistedStudioDrafts } from '../motion/authRecoveryStore';

const PENDING = 'openmotion.auth.pending-draft.v1';
const GUEST = 'om:sa-guest-send-draft';
const STUDIO = 'openmotion.studio.drafts.v1';
const HOME = 'motion.home.draft.v1';
const CONVERSATION_A = 'motion.conversation.draft.v1:11111111-1111-4111-8111-111111111111';
const CONVERSATION_B = 'motion.conversation.draft.v1:22222222-2222-4222-8222-222222222222';
const SCOPE = 'om:swr:v1:private-scope';
const ACCOUNT = 'user-1:workspace-1';

class MemoryStorage implements Storage {
  private readonly values = new Map<string, string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  getItem(key: string) { return this.values.has(key) ? this.values.get(key)! : null; }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  removeItem(key: string) { this.values.delete(key); }
  setItem(key: string, value: string) { this.values.set(key, String(value)); }
}

const session = () => safeSessionStorage()!;
const local = () => safeLocalStorage()!;
const originalUrl = window.location.href;
const origin = window.location.origin;
const base = createPublicBase({
  origin,
  pagePrefix: '/studio',
  apiPrefix: '/studio/_api/site',
  authPrefix: '/studio/_api/game',
  assetPrefix: '/studio-assets/game/abc123',
})!;
const NOW = Date.UTC(2026, 11, 22, 8, 0, 0);

function oldHost() {
  return { sessionStorage: new MemoryStorage(), localStorage: new MemoryStorage() };
}

function addMeta() {
  document.head.insertAdjacentHTML('beforeend', renderPublicBaseMeta(base));
  resetPublicBaseCache();
}

function encode(payload: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

const EXPECTED = 'og:draft-carry-expected';

/** Lands on a merged-host URL; a carry URL arrives in the tab that started the handoff unless `started` is false. */
function land(path: string, started = true) {
  if (started && path.includes('og_carry=')) expectDraftCarry(session(), NOW - 2_000);
  window.history.replaceState(null, '', path);
}

function pendingDraft(overrides: Record<string, unknown> = {}) {
  return {
    returnTo: '/explore?tab=video',
    action: 'create_brief',
    idempotencyKey: 'idem-old-host',
    instruction: 'A lighthouse at dusk',
    homeDraftSnapshot: 'Snapshot of the home draft',
    savedAt: NOW - 5 * 60_000,
    ...overrides,
  };
}

function guestDraft(overrides: Record<string, unknown> = {}) {
  return { text: 'Make a pixel art platformer', example: false, gameTemplate: null, modeId: 'game', returnTo: '/studios/game', savedAt: NOW - 60_000, ...overrides };
}

function studioDrafts() {
  return {
    'image:default': {
      modality: 'image',
      prompt: 'Neon koi fish',
      references: [{ reference: { assetId: 'asset-1', versionId: 'version-1' }, name: 'koi.png' }],
      parameters: { aspect: '1:1' },
    },
  };
}

function fillOldHost() {
  const host = oldHost();
  host.sessionStorage.setItem(PENDING, JSON.stringify(pendingDraft()));
  host.sessionStorage.setItem(GUEST, JSON.stringify(guestDraft()));
  host.sessionStorage.setItem('om:studio-draft-owner', JSON.stringify([ACCOUNT, ACCOUNT, null]));
  host.sessionStorage.setItem(STUDIO, JSON.stringify(studioDrafts()));
  host.localStorage.setItem(HOME, 'A short film about tea');
  host.localStorage.setItem(CONVERSATION_A, 'Make the intro slower');
  host.localStorage.setItem(CONVERSATION_B, 'Add captions');
  host.localStorage.setItem(SCOPE, ACCOUNT);
  host.localStorage.setItem('unrelated.preference', 'dark');
  return host;
}

beforeEach(() => {
  resetPublicBaseCache();
  session().clear();
  local().clear();
  takeCarriedProducts();
});

afterEach(() => {
  document.head.querySelectorAll('meta[name="od-public-base"], meta[name="od-disable-draft-carry"]').forEach(node => node.remove());
  resetPublicBaseCache();
  window.history.replaceState(null, '', originalUrl);
  session().clear();
  local().clear();
});

it.each(['', '/studio'])('matches only the Agent landing slash variant under "%s"', prefix => {
  if (prefix) addMeta();
  for (const slash of ['', '/']) {
    land(prefix + '/agent' + slash + '?tab=web#brief');
    const saved = currentReturnToPath();
    land(prefix + '/agent' + (slash ? '' : '/') + '?tab=web#brief');
    expect(matchesAuthReturnPath(saved)).toBe(true);
    expect(matchesAuthReturnPath(prefix + '/agent' + slash + '?tab=web#brief')).toBe(true);
    for (const different of ['/agent/chat?tab=web#brief', '/agent/?tab=app#brief', '/agent/?tab=web#other', '/design/?tab=web#brief']) {
      land(prefix + different);
      expect(matchesAuthReturnPath(saved)).toBe(false);
    }
  }
});

it.each(['', '/studio'])('matches only the Design landing slash variant under "%s"', prefix => {
  if (prefix) addMeta();
  for (const slash of ['', '/']) {
    land(prefix + '/design' + slash + '?tab=web#brief');
    const saved = currentReturnToPath();
    land(prefix + '/design' + (slash ? '' : '/') + '?tab=web#brief');
    expect(matchesAuthReturnPath(saved)).toBe(true);
    expect(matchesAuthReturnPath(prefix + '/design' + slash + '?tab=web#brief')).toBe(true);
    for (const different of ['/motion/?tab=web#brief', '/design/project?tab=web#brief', '/design/?tab=app#brief', '/design/?tab=web#other']) {
      land(prefix + different);
      expect(matchesAuthReturnPath(saved)).toBe(false);
    }
  }
});

describe('draft carry collector', () => {
  it.each(['switch', 'logout', 'mismatched handoff'])('omits the guest composer backup after a source %s', reason => {
    const host = fillOldHost();
    if (reason === 'switch') host.localStorage.setItem(SCOPE, 'new:scope');
    if (reason === 'logout') host.localStorage.setItem('om:studio-logout-revision', 'new');
    const expectedScope = reason === 'mismatched handoff' ? 'new:scope' : host.localStorage.getItem(SCOPE)!;
    const payload = decodeDraftCarry(collectDraftCarry(host, { expectedScope }).value)!;
    expect(payload.drafts[GUEST]).toBeUndefined();
  });

  it('removes send authority at the source and preserves an oversized original for retry', () => {
    const host = fillOldHost();
    const original = JSON.stringify(guestDraft({ autoSend: true }));
    host.sessionStorage.setItem(GUEST, original);
    const full = collectDraftCarry(host, { expectedScope: ACCOUNT });
    expect(JSON.parse(decodeDraftCarry(full.value)!.drafts[GUEST]!)).toEqual(guestDraft());
    const tight = collectDraftCarry(host, { expectedScope: ACCOUNT, maxBytes: 200 });
    expect(tight.droppedKeys).toContain(GUEST);
    expect(host.sessionStorage.getItem(GUEST)).toBe(original);
  });

  it('collects every carried key and nothing else', () => {
    const collection = collectDraftCarry(fillOldHost());
    expect(collection.dropped).toBe(0);
    const payload = decodeDraftCarry(collection.value)!;
    expect(Object.keys(payload.drafts).sort()).toEqual([SCOPE, CONVERSATION_A, CONVERSATION_B, HOME, STUDIO, GUEST, PENDING].sort());
    expect(payload.drafts[HOME]).toBe('A short film about tea');
    expect(draftCarryFragment(collection)).toBe(`#og_carry=${collection.value}`);
  });

  it.each(['unowned', 'switched', 'logout', 'handoff mismatch'])('omits stale Studio drafts at the source (%s)', reason => {
    const host = fillOldHost();
    if (reason === 'unowned') host.sessionStorage.removeItem('om:studio-draft-owner');
    if (reason === 'switched') host.localStorage.setItem(SCOPE, 'other:workspace');
    if (reason === 'logout') host.localStorage.setItem('om:studio-logout-revision', 'new');
    const expectedScope = reason === 'handoff mismatch' ? 'other:workspace' : host.localStorage.getItem(SCOPE)!;
    const payload = decodeDraftCarry(collectDraftCarry(host, { expectedScope }).value)!;
    expect(payload.drafts[STUDIO]).toBeUndefined();
    expect(payload.drafts[HOME]).toBeTruthy();
  });

  it('carries reference images as asset references only and strips inline image data', () => {
    const host = oldHost();
    host.sessionStorage.setItem('om:studio-draft-owner', JSON.stringify([null, null, null]));
    host.sessionStorage.setItem(STUDIO, JSON.stringify({
      'image:default': {
        modality: 'image',
        prompt: 'Koi',
        references: [{ reference: { assetId: 'asset-1', versionId: 'version-1' }, name: 'koi.png' }],
        preview: `data:image/png;base64,${'A'.repeat(20_000)}`,
      },
    }));
    host.sessionStorage.setItem(GUEST, JSON.stringify(guestDraft({ modeOptions: { webReferenceUrl: 'blob:https://apps.example/123' } })));
    const payload = decodeDraftCarry(collectDraftCarry(host).value)!;
    const studio = JSON.parse(payload.drafts[STUDIO]!);
    expect(studio['image:default'].references).toEqual([{ reference: { assetId: 'asset-1', versionId: 'version-1' }, name: 'koi.png' }]);
    expect(studio['image:default']).not.toHaveProperty('preview');
    expect(JSON.parse(payload.drafts[GUEST]!).modeOptions).toEqual({});
  });

  it('returns no value when there is nothing to carry', () => {
    const host = oldHost();
    host.localStorage.setItem(HOME, '   ');
    host.localStorage.setItem(SCOPE, ACCOUNT);
    expect(collectDraftCarry(host)).toEqual({ value: '', dropped: 0, droppedKeys: [], bytes: 0 });
    expect(draftCarryFragment({ value: '' })).toBe('');
  });

  it('drops the lowest priority drafts first when the total exceeds the limit and counts them', () => {
    const host = fillOldHost();
    host.localStorage.setItem(CONVERSATION_A, 'x'.repeat(40_000));
    const collection = collectDraftCarry(host);
    expect(collection.bytes).toBeLessThanOrEqual(DRAFT_CARRY_MAX_BYTES);
    expect(collection.droppedKeys).toEqual([CONVERSATION_A]);
    expect(collection.dropped).toBe(1);
    const payload = decodeDraftCarry(collection.value)!;
    expect(Object.keys(payload.drafts)).toContain(CONVERSATION_B);

    const tight = collectDraftCarry(fillOldHost(), { maxBytes: 900 });
    expect(tight.bytes).toBeLessThanOrEqual(900);
    expect(tight.dropped).toBeGreaterThan(0);
    const kept = Object.keys(decodeDraftCarry(tight.value)!.drafts);
    expect(kept.slice(0, 2)).toEqual([SCOPE, PENDING]);
    expect(tight.droppedKeys).not.toContain(PENDING);
  });

  it('carries products after the drafts they outrank and trims them under the limit', () => {
    const products = Array.from({ length: 50 }, (_, index) => ({ id: `p${index}`, name: `Product ${index}`, description: 'd'.repeat(200) }));
    const collection = collectDraftCarry(fillOldHost(), { products, maxBytes: 4_000 });
    const payload = decodeDraftCarry(collection.value)!;
    expect(payload.drafts[HOME]).toBe('A short film about tea');
    expect(payload.products!.length).toBeGreaterThan(0);
    expect(payload.products!.length).toBeLessThan(50);
    expect(collection.droppedKeys.some(key => key.startsWith('products['))).toBe(true);
  });

  it('is self-contained so the handoff page can inline it', () => {
    const collect = new Function(`return (${DRAFT_CARRY_COLLECTOR_SOURCE});`)();
    expect(typeof collect).toBe('function');
    expect(DRAFT_CARRY_COLLECTOR_SOURCE).not.toMatch(/\bimport\b|\brequire\(/);
  });
});

describe('draft carry write-back on the merged host', () => {
  it('rejects another account’s guest backup and strips autoSend from older clients', () => {
    addMeta();
    const value = encode({ v: 1, drafts: { [SCOPE]: ACCOUNT, [GUEST]: JSON.stringify(guestDraft({ autoSend: true })) } });
    local().setItem(SCOPE, 'new:scope');
    land('/studio/game/#og_carry=' + value);
    expect(applyDraftCarry({ now: NOW }).skipped).toContain(GUEST);
    expect(session().getItem(GUEST)).toBeNull();
    local().clear();
    land('/studio/game/#og_carry=' + value);
    expect(applyDraftCarry({ now: NOW }).written).toContain(GUEST);
    expect(local().getItem(SCOPE)).toBe(ACCOUNT);
    expect(JSON.parse(session().getItem(GUEST)!)).toEqual(guestDraft());
  });

  it('discards carry fragments without collecting a marker or changing saved data in passthrough mode', () => {
    addMeta();
    document.head.insertAdjacentHTML('beforeend', '<meta name="od-disable-draft-carry">');
    local().setItem(HOME, 'saved');
    land('/studio/motion#og_carry=' + collectDraftCarry(fillOldHost()).value);
    expect(session().getItem(EXPECTED)).toBeNull();
    session().setItem(EXPECTED, String(NOW));
    expect(applyDraftCarry({ now: NOW }).status).toBe('disabled');
    expect(local().getItem(HOME)).toBe('saved');
    expect(session().getItem(PENDING)).toBeNull();
    expect(takeCarriedProducts()).toBeNull();
    expect(window.location.hash).toBe('');
  });

  it('writes every carried key back and lets the existing sign-in recovery pick it up', () => {
    addMeta();
    const value = collectDraftCarry(fillOldHost()).value;
    land(`/studio/explore?tab=video#og_carry=${value}`);
    const result = applyDraftCarry({ now: NOW });
    expect(result.status).toBe('applied');
    expect(result.skipped).toEqual([]);
    expect(result.written.sort()).toEqual([SCOPE, CONVERSATION_A, CONVERSATION_B, HOME, STUDIO, GUEST, PENDING].sort());
    expect(local().getItem(SCOPE)).toBe(ACCOUNT);

    expect(local().getItem(HOME)).toBe('A short film about tea');
    expect(local().getItem(CONVERSATION_A)).toBe('Make the intro slower');
    expect(local().getItem(CONVERSATION_B)).toBe('Add captions');
    expect(local().getItem('unrelated.preference')).toBeNull();
    expect(readPersistedStudioDrafts()).toEqual(studioDrafts());
    expect(JSON.parse(session().getItem(GUEST)!)).toEqual(guestDraft());

    const pending = readAuthPendingDraft(NOW)!;
    expect(pending).toMatchObject({ returnTo: '/explore?tab=video', idempotencyKey: 'idem-old-host', homeDraftSnapshot: 'Snapshot of the home draft', savedAt: NOW - 5 * 60_000 });
    // The merged host's address bar is /studio/explore?tab=video; the carried internal returnTo resolves against this origin.
    expect(matchesAuthReturnPath(pending.returnTo)).toBe(true);
    // The original savedAt is kept, so the 30-minute expiry continues from the original host.
    expect(readAuthPendingDraft(NOW - 5 * 60_000 + 31 * 60_000)).toBeNull();
  });

  it('clears the fragment right away and keeps the rest of the URL', () => {
    addMeta();
    const value = collectDraftCarry(fillOldHost()).value;
    land(`/studio/agent?mode=game#section=2&og_carry=${value}`);
    applyDraftCarry({ now: NOW });
    expect(window.location.pathname).toBe('/studio/agent');
    expect(window.location.search).toBe('?mode=game');
    expect(window.location.hash).toBe('#section=2');

    land(`/studio/agent#og_carry=${value}`);
    applyDraftCarry({ now: NOW });
    expect(window.location.hash).toBe('');
    expect(window.location.href).toBe(`${origin}/studio/agent`);
  });

  it.each([
    ['not base64url', '%%%'],
    ['not JSON', encode('x').slice(0, -2) + 'zz'],
    ['wrong version', encode({ v: 2, drafts: { [HOME]: 'x' } })],
    ['drafts not an object', encode({ v: 1, drafts: ['x'] })],
    ['unknown storage key', encode({ v: 1, drafts: { [HOME]: 'x', 'om_session': 'steal' } })],
    ['conversation id escaping the namespace', encode({ v: 1, drafts: { 'motion.conversation.draft.v1:../x': 'x' } })],
    ['non-string draft value', encode({ v: 1, drafts: { [HOME]: { text: 'x' } } })],
    ['extra top-level field', encode({ v: 1, drafts: { [HOME]: 'x' }, redirect: 'https://evil.example' })],
    ['products not an array', encode({ v: 1, drafts: {}, products: { a: 1 } })],
    ['over the size limit', encode({ v: 1, drafts: { [HOME]: 'x'.repeat(DRAFT_CARRY_MAX_BYTES) } })],
    ['empty value', ''],
  ])('discards an invalid fragment (%s) and still clears it', (_name, value) => {
    addMeta();
    land(`/studio/explore#og_carry=${value}`);
    const result = applyDraftCarry({ now: NOW });
    expect(result.status).toBe('invalid');
    expect(local().length).toBe(0);
    expect(session().length).toBe(0);
    expect(window.location.hash).toBe('');
  });

  it('never replaces a newer value already on the merged host', () => {
    addMeta();
    session().setItem(PENDING, JSON.stringify(pendingDraft({ idempotencyKey: 'idem-new-host', savedAt: NOW - 60_000 })));
    session().setItem(GUEST, JSON.stringify({ text: 'Typed on the new host', example: false, gameTemplate: null, modeId: 'game' }));
    local().setItem(SCOPE, ACCOUNT);
    savePersistedStudioDraft('image:default', { modality: 'image', prompt: 'New host prompt', references: [] });
    local().setItem(HOME, 'New host home draft');
    local().setItem(CONVERSATION_A, 'New host reply');

    const host = fillOldHost();
    host.sessionStorage.setItem(STUDIO, JSON.stringify({ ...studioDrafts(), 'video:default': { modality: 'video', prompt: 'Old host video', references: [] } }));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    const result = applyDraftCarry({ now: NOW });

    expect(result.skipped.sort()).toEqual([CONVERSATION_A, HOME, GUEST, PENDING].sort());
    expect(readAuthPendingDraft(NOW)!.idempotencyKey).toBe('idem-new-host');
    expect(JSON.parse(session().getItem(GUEST)!).text).toBe('Typed on the new host');
    expect(local().getItem(HOME)).toBe('New host home draft');
    expect(local().getItem(CONVERSATION_A)).toBe('New host reply');
    expect(local().getItem(CONVERSATION_B)).toBe('Add captions');
    const studio = readPersistedStudioDrafts<{ prompt: string }>();
    expect(studio['image:default']!.prompt).toBe('New host prompt');
    expect(studio['video:default']!.prompt).toBe('Old host video');
  });

  it('writes account-private conversation drafts only under the same account scope', () => {
    addMeta();
    const value = collectDraftCarry(fillOldHost()).value;

    local().setItem(SCOPE, ACCOUNT);
    land(`/studio/explore#og_carry=${value}`);
    let result = applyDraftCarry({ now: NOW });
    expect(result.written).toEqual(expect.arrayContaining([CONVERSATION_A, CONVERSATION_B]));
    expect(result.written).not.toContain(SCOPE);

    local().clear();
    local().setItem(SCOPE, 'user-2:workspace-9');
    session().removeItem(STUDIO);
    land(`/studio/explore#og_carry=${value}`);
    result = applyDraftCarry({ now: NOW });
    expect(result.skipped).toEqual(expect.arrayContaining([CONVERSATION_A, CONVERSATION_B]));
    expect(local().getItem(CONVERSATION_A)).toBeNull();
    expect(local().getItem(SCOPE)).toBe('user-2:workspace-9');
    expect(session().getItem(STUDIO)).toBeNull();
    expect(result.skipped).toContain(STUDIO);
    expect(local().getItem(HOME)).toBe('A short film about tea');

    local().clear();
    const unscoped = fillOldHost();
    unscoped.localStorage.removeItem(SCOPE);
    land(`/studio/explore#og_carry=${collectDraftCarry(unscoped).value}`);
    result = applyDraftCarry({ now: NOW });
    expect(result.skipped).toEqual(expect.arrayContaining([CONVERSATION_A, CONVERSATION_B]));
    expect(local().getItem(SCOPE)).toBeNull();
  });

  it('replaces an older pending or guest draft with the newer carried one', () => {
    addMeta();
    session().setItem(PENDING, JSON.stringify(pendingDraft({ idempotencyKey: 'idem-stale', savedAt: NOW - 20 * 60_000 })));
    session().setItem(GUEST, JSON.stringify(guestDraft({ text: 'stale', savedAt: NOW - 10 * 60_000 })));
    land(`/studio/explore#og_carry=${collectDraftCarry(fillOldHost()).value}`);
    applyDraftCarry({ now: NOW });
    expect(readAuthPendingDraft(NOW)!.idempotencyKey).toBe('idem-old-host');
    expect(JSON.parse(session().getItem(GUEST)!).text).toBe('Make a pixel art platformer');
  });

  it('carries text waiting for another editor and rewrites its return path', () => {
    addMeta();
    const host = fillOldHost();
    const waiting = { composer: 'home', text: 'Make a poster' };
    host.sessionStorage.setItem(GUEST, JSON.stringify(guestDraft({ parked: [{ ...waiting, returnTo: '/studio/explore', autoSend: true }] })));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    applyDraftCarry({ now: NOW });
    expect(JSON.parse(session().getItem(GUEST)!).parked).toEqual([{ ...waiting, returnTo: '/explore' }]);
  });

  it('keeps the newer draft of each editor when both hosts have some', () => {
    addMeta();
    const host = fillOldHost();
    const home = { composer: 'home', savedAt: NOW - 60_000 };
    host.sessionStorage.setItem(GUEST, JSON.stringify(guestDraft({
      composer: 'design', text: 'carried design', savedAt: NOW - 30_000, parked: [{ ...home, text: 'carried home' }],
    })));
    session().setItem(GUEST, JSON.stringify(guestDraft({
      composer: 'agent', text: 'agent here', savedAt: NOW - 90_000, autoSend: true,
      parked: [{ ...home, text: 'newer home here', savedAt: NOW - 10_000 }, { composer: 'design', text: 'old design', savedAt: NOW - 90_000 }],
    })));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    applyDraftCarry({ now: NOW });
    const { parked, ...first } = JSON.parse(session().getItem(GUEST)!);
    expect(first.text).toBe('carried design');
    expect(parked.map((item: { text: string }) => item.text)).toEqual(['agent here', 'newer home here']);
    expect(parked[0]).not.toHaveProperty('autoSend');
  });

  it('skips an expired pending draft and a pending draft without an idempotency key', () => {
    addMeta();
    const host = oldHost();
    host.sessionStorage.setItem(PENDING, JSON.stringify(pendingDraft({ savedAt: NOW - 31 * 60_000 })));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    expect(applyDraftCarry({ now: NOW }).skipped).toEqual([PENDING]);
    expect(session().getItem(PENDING)).toBeNull();

    host.sessionStorage.setItem(PENDING, JSON.stringify({ ...pendingDraft(), idempotencyKey: 3 }));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    expect(applyDraftCarry({ now: NOW }).skipped).toEqual([PENDING]);
  });

  it('rewrites returnTo to an internal path on the merged host', () => {
    expect(mergedHostReturnTo('/agent?x=1#y', base)).toBe('/agent?x=1#y');
    expect(mergedHostReturnTo('/studio/agent?x=1', base)).toBe('/agent?x=1');
    expect(mergedHostReturnTo('//evil.example/agent', base)).toBe('/');
    expect(mergedHostReturnTo('/\\evil.example', base)).toBe('/');
    expect(mergedHostReturnTo('https://apps.example.test/agent', base)).toBe('/');
    expect(mergedHostReturnTo(42, base)).toBe('/');
    expect(mergedHostReturnTo('/studio//evil.example', base)).toBe('/');
    expect(mergedHostReturnTo('/studio/\\evil.example', base)).toBe('/');
    expect(mergedHostReturnTo('/\t/evil.example', base)).toBe('/');
    expect(mergedHostReturnTo('/studio/\n/evil.example', base)).toBe('/');
    expect(mergedHostReturnTo('/agent\u007f', base)).toBe('/');

    addMeta();
    setPrivateSwrIdentity(null); // This guest fixture has no account scope.
    const host = oldHost();
    host.sessionStorage.setItem(PENDING, JSON.stringify(pendingDraft({ returnTo: '//evil.example/x' })));
    host.sessionStorage.setItem(GUEST, JSON.stringify(guestDraft({ returnTo: 'https://apps.example.test/studios/game' })));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    applyDraftCarry({ now: NOW });
    expect(readAuthPendingDraft(NOW)!.returnTo).toBe('/');
    expect(JSON.parse(session().getItem(GUEST)!).returnTo).toBe('/');
  });

  it('discards a carry this tab did not start and clears it', () => {
    addMeta();
    const value = collectDraftCarry(fillOldHost()).value;
    land(`/studio/explore#og_carry=${value}`, false);
    expect(applyDraftCarry({ now: NOW }).status).toBe('unexpected');
    expect(window.location.hash).toBe('');
    expect(local().getItem(HOME)).toBeNull();
    expect(session().getItem(PENDING)).toBeNull();

    // Expired marker.
    expectDraftCarry(session(), NOW - 11 * 60_000);
    land(`/studio/explore#og_carry=${value}`, false);
    expect(applyDraftCarry({ now: NOW }).status).toBe('unexpected');
    expect(session().getItem(EXPECTED)).toBeNull();

    // The marker is consumed: the same tab cannot apply a second carry.
    land(`/studio/explore#og_carry=${value}`);
    expect(applyDraftCarry({ now: NOW }).status).toBe('applied');
    land(`/studio/explore#og_carry=${value}`, false);
    expect(applyDraftCarry({ now: NOW }).status).toBe('unexpected');
  });

  it('never lets a carried pending draft resume on its own', () => {
    addMeta();
    setPrivateSwrIdentity(null); // This guest fixture has no account scope.
    const host = oldHost();
    host.sessionStorage.setItem(PENDING, JSON.stringify(pendingDraft({ action: 'create_project', autoResume: true, returnTo: '/explore' })));
    land(`/studio/explore#og_carry=${collectDraftCarry(host).value}`);
    applyDraftCarry({ now: NOW });
    expect(JSON.parse(session().getItem(PENDING)!)).not.toHaveProperty('autoResume');
    expect(readAuthPendingDraft(NOW)!.autoResume).toBeUndefined();
  });

  it('never attributes unscoped products to the destination account', () => {
    addMeta();
    local().setItem(SCOPE, ACCOUNT);
    const products = [{ id: 'p1', name: 'Mug' }];
    land(`/studio/explore#og_carry=${collectDraftCarry(oldHost(), { products }).value}`);
    expect(applyDraftCarry({ now: NOW }).status).toBe('applied');
    expect(takeCarriedProducts()).toBeNull();
  });

  it('hands carried products to their owner once', () => {
    addMeta();
    const products = [{ id: 'p1', name: 'Mug' }];
    const host = oldHost();
    host.localStorage.setItem(SCOPE, ACCOUNT);
    land(`/studio/explore#og_carry=${collectDraftCarry(host, { products }).value}`);
    expect(applyDraftCarry({ now: NOW }).status).toBe('applied');
    expect(takeCarriedProducts()).toEqual({ scope: ACCOUNT, products });
    expect(takeCarriedProducts()).toBeNull();
  });

  it('does nothing without the merged-site switch', () => {
    const value = collectDraftCarry(fillOldHost()).value;
    land(`/explore#og_carry=${value}`, false);
    const result = applyDraftCarry({ now: NOW });
    expect(result).toEqual({ status: 'disabled', written: [], skipped: [] });
    expect(window.location.hash).toBe(`#og_carry=${value}`);
    expect(local().length).toBe(0);
    expect(session().length).toBe(0);
  });

  it('leaves the URL alone when no carry is present', () => {
    addMeta();
    land('/studio/explore#section=2');
    expect(applyDraftCarry({ now: NOW }).status).toBe('absent');
    expect(window.location.hash).toBe('#section=2');
  });

  it('runs before any route: the entry imports the write-back right after the public base boot', () => {
    const imports = [...entrySource.matchAll(/^import\s+(?:[^'"]+from\s+)?['"]([^'"]+)['"]/gm)].map(match => match[1]);
    expect(imports.slice(0, 2)).toEqual(['./publicBaseBoot', './draftCarryBoot']);
  });
});
