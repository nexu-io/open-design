import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { AdaptDraft } from '../../packages/opentv-shared/remake-types.ts';
import { draftSaver } from '../../packages/opentv-studio/web/src/api/adaptDraftSave.ts';

const original = { analysisId: 'film', runId: 'one', adaptedTitle: 'First', revision: 1 } as AdaptDraft;

it('serializes edits during autosave and returns the last acknowledged revision to build', async () => {
  const requests: AdaptDraft[] = [];
  let resume!: () => void;
  const first = new Promise<void>(resolve => { resume = resolve; });
  const saver = draftSaver(original, async (id, draft) => {
    assert.equal(id, original.analysisId);
    requests.push(draft);
    if (requests.length === 1) await first;
    return { ...draft, revision: draft.revision! + 1 };
  });
  let current = original;
  const flush = () => saver.flush(() => current);
  assert.equal(await flush(), original);
  assert.equal(requests.length, 0);
  current = { ...current, adaptedTitle: 'Second' };
  const saving = flush();
  current = { ...current, adaptedTitle: 'Third' };
  const building = flush();
  assert.equal(requests.length, 1);
  resume();
  const [, saved] = await Promise.all([saving, building]);
  assert.deepEqual(saved, { ...current, revision: 3 });
  assert.equal(saver.dirty(current), false);
  assert.equal(await flush(), saved);
  assert.deepEqual(requests.map(d => [d.revision, d.adaptedTitle]), [[1, 'Second'], [2, 'Third']]);
});

it('keeps failed edits dirty, blocks build and never saves a replacement run under an earlier revision', async () => {
  let attempts = 0;
  const saver = draftSaver(original, async (_, draft) => {
    attempts++;
    if (attempts === 1) throw new Error('conflict');
    return { ...draft, revision: 2 };
  });
  const current = { ...original, adaptedTitle: 'Second' };
  await assert.rejects(saver.flush(() => current), /conflict/);
  assert.equal(saver.dirty(current), true);
  assert.equal(await saver.flush(() => ({ ...current, runId: 'other' })), null);
  assert.equal((await saver.flush(() => current))?.revision, 2);
  assert.equal(attempts, 2);
});
