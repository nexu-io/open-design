import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { designProjectsFor } from '../design-projects.ts';
import { setChatProjectStore } from '../gateway/chat-project-bindings.ts';
import { describe, it } from 'node:test';
import { SuperAgentConversations } from '../gateway/super-agent.ts';
import type { SuperAgentChat } from '../shared/super-agent.ts';
import { PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';
import { CHAT_SAVE_CONFLICT, CHAT_TURN_HELD_ELSEWHERE } from '../src/contracts/agent-conversations.ts';
import { fixture } from './fixtures.ts';

type Internals = {
  active: Map<string, unknown>;
  endPilotTurn: (active: unknown, outcome: { state: 'idle'; revisions: Record<string, string> }) => Promise<void>;
  stores: { chats: { save: (...args: unknown[]) => Promise<unknown> } };
  broadcast: (id: string, snapshot: SuperAgentChat) => void;
  newActiveTurn: (chat: SuperAgentChat, init: Record<string, unknown>) => { chat: SuperAgentChat };
  changeChat: (id: string, change: (chat: SuperAgentChat) => boolean | void) => Promise<SuperAgentChat>;
  pilotTurnDeps: (active: unknown, runtime: unknown) => unknown;
};

/** A conversation with a running turn held by this process, whose saves go through `save`. */
async function runningTurn(service: SuperAgentConversations, save: (real: () => Promise<unknown>) => Promise<unknown>) {
  const internals = service as unknown as Internals;
  const created = await service.create({ engine: 'codex' });
  const chat = await service.get(created.id);
  chat.state = 'running';
  const active = internals.newActiveTurn(chat, {
    startedAt: Date.now(),
    attachedDesignComments: [],
    runtime: { origin: 'http://127.0.0.1:4173' },
    limitMs: 60_000,
  });
  internals.active.set(chat.id, active);
  const realSave = internals.stores.chats.save.bind(internals.stores.chats);
  internals.stores.chats.save = (...args) => save(() => realSave(...args));
  const events: string[] = [];
  internals.broadcast = (_id, snapshot) => { events.push(`broadcast:${snapshot.state}`); };
  return { id: chat.id, active, internals, events };
}

describe('Pilot Design comment review at turn completion', () => {
  it('reviews the selected comments after storing the completed turn and before notifying Studio', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const { id, active, events, internals } = await runningTurn(service, async real => {
      const result = await real();
      events.push('saved');
      return result;
    });
    const designs = designProjectsFor(store.directory);
    const project = await designs.create({ requestId: 'review-1', scenario: 'prototype', title: 'Review' });
    await writeFile(path.join(project.path, 'index.html'), '<!doctype html><title>Edited</title><p>Updated</p>');
    setChatProjectStore(store.directory, {
      list: async () => [{ studio: 'design', projectId: project.id, shelfProjectId: 'shelf', access: 'rw', addedAt: Date.now() }],
      add: async () => {}, remove: async () => {},
    });
    active.chat.messages.push({
      id: 'prompt', role: 'user', text: 'Edit', createdAt: Date.now(),
      attachments: [project.id, 'other'].map((projectId, index) => ({
        id: 'note-' + index, kind: 'browser-annotation', title: 'Review',
        annotation: { mode: 'design-comment', projectId, commentId: 'note-' + index, comment: 'Edit title', pageUrl: '/projects/' + projectId },
      })),
    });
    Object.assign(active, { turnUserMessageId: 'prompt', runtimeId: PILOT_RUNTIME_ID });
    const reviews: unknown[] = [];
    designs.reviewSavedComments = async (projectId, versionId, ids) => {
      reviews.push([projectId, versionId, ids]);
      events.push('review');
    };
    await internals.endPilotTurn(active, { state: 'idle', revisions: { shelf: 'updated' } });
    const stored = await service.get(id);
    assert.equal(stored.state, 'idle');
    assert.deepEqual(stored.messages.find(m => m.id === 'prompt')?.savedDesignProjectIds, [project.id]);
    const { versionId } = await designs.get(project.id);
    assert.ok(versionId && versionId !== project.versionId);
    assert.deepEqual(reviews, [[project.id, versionId, [{ id: 'note-0', body: 'Edit title' }]]]);
    assert.deepEqual(events.slice(-3), ['saved', 'review', 'broadcast:idle']);
  }));

  for (const delivery of ['shown', 'unshown', 'another turn'] as const) {
    it('only reuses a preview save from the completing Pilot turn: ' + delivery, () => fixture(async store => {
      const service = new SuperAgentConversations(store);
      const { id, active, internals } = await runningTurn(service, real => real());
      const designs = designProjectsFor(store.directory);
      const project = await designs.create({ requestId: 'early-save', scenario: 'prototype', title: 'Preview' });
      await writeFile(path.join(project.path, 'index.html'), '<h1>Saved before completion</h1>');
      const sameTurn = delivery !== 'another turn';
      if (delivery === 'shown') active.chat.artifacts.push({
        id: 'design:' + project.id, kind: 'design-project', title: 'Preview', projectId: project.id,
        createdAt: Date.now(), updatedAt: Date.now(),
      });
      const preview = await designs.recordAgentChange(project.id, '', { chatId: id, pilotRequestId: 'present' });
      assert.ok(preview.version);
      setChatProjectStore(store.directory, {
        list: async () => [{ studio: 'design', projectId: project.id, shelfProjectId: 'shelf', access: 'rw', addedAt: Date.now() }],
        add: async () => {}, remove: async () => {},
      });
      active.chat.messages.push({
        id: 'prompt', role: 'user', text: 'Edit', createdAt: Date.now(),
        attachments: [{ id: 'note', kind: 'browser-annotation', title: 'Review',
          annotation: { mode: 'design-comment', projectId: project.id, commentId: 'note', comment: 'Edit title', pageUrl: '/projects/' + project.id } }],
      });
      Object.assign(active, { turnUserMessageId: 'prompt', runtimeId: PILOT_RUNTIME_ID,
        pilotRequestId: sameTurn ? 'present' : 'next' });
      const reviews: string[] = [];
      designs.reviewSavedComments = async (_projectId, versionId) => { reviews.push(versionId); };
      await internals.endPilotTurn(active, { state: 'idle', revisions: { shelf: preview.project.revision } });
      assert.deepEqual(reviews, sameTurn ? [preview.version.id] : []);
      assert.equal((await designs.listVersions(project.id)).versions.length, 2);
    }));
  }

  for (const outcome of ['cancelled', 'failed', 'save failure', 'unchanged'] as const) {
    it('does not review comments on ' + outcome, () => fixture(async store => {
      const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
      const { id, active } = await runningTurn(service, async real => {
        if (outcome === 'save failure') throw new Error('save failed');
        return real();
      });
      Object.assign(active, {
        turnUserMessageId: 'prompt',
        savedDesignVersions: outcome === 'unchanged' ? undefined : new Map([['project', 'version']]),
        mutatedDesignIds: outcome === 'unchanged' ? undefined : new Set(['project']),
      });
      active.chat.messages.push({
        id: 'prompt', role: 'user', text: 'Edit', createdAt: Date.now(),
        attachments: [{
          id: 'note', kind: 'browser-annotation', title: 'Review',
          annotation: { mode: 'design-comment', projectId: 'project', commentId: 'note', comment: 'Edit title', pageUrl: '/projects/project' },
        }],
      });
      let reviews = 0;
      designProjectsFor(store.directory).reviewSavedComments = async () => { reviews++; };
      const ended = await service.stop(id, outcome === 'failed' ? 'failed' : undefined, outcome === 'cancelled' ? 'cancelled' : 'idle');
      assert.equal(ended.state, outcome === 'unchanged' ? 'idle' : outcome === 'cancelled' ? 'cancelled' : 'failed');
      assert.equal(reviews, 0);
    }));
  }
});

describe('saving a running turn when the conversation store fails (OPEND-6664)', () => {
  it('shows a turn end as failed, and only after its save gave up, when the store keeps failing', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    let attempts = 0;
    const { id, events } = await runningTurn(service, async () => {
      attempts += 1;
      events.push('save');
      throw new Error('connection terminated');
    });

    const ended = await service.stop(id, undefined, 'idle');

    assert.equal(attempts, 4, 'the save is retried before the failure is reported');
    assert.equal(ended.state, 'failed');
    assert.match(ended.error ?? '', /could not be saved/);
    assert.deepEqual(events, ['save', 'save', 'save', 'save', 'broadcast:failed'], 'the end is not shown as finished before it is stored');
  }));

  it('stores a turn end that a transient store failure delayed, and shows it after', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    let attempts = 0;
    const { id, active, events } = await runningTurn(service, async real => {
      attempts += 1;
      events.push('save');
      if (attempts === 1) throw new Error('connection terminated');
      return real();
    });
    active.chat.messages.push({ id: 'reply-1', role: 'assistant', text: 'Your game is ready.', createdAt: Date.now(), status: 'completed' });

    const ended = await service.stop(id, undefined, 'idle');

    assert.equal(ended.state, 'idle');
    assert.deepEqual(events, ['save', 'save', 'broadcast:idle']);
    const stored = await service.get(id);
    assert.equal(stored.state, 'idle');
    assert.ok(stored.messages.some(message => message.id === 'reply-1'), 'the last reply is stored');
  }));

  it('keeps a change to a running turn that could not be saved yet, and stores it with the turn end', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    let storeDown = true;
    const { id, internals } = await runningTurn(service, async real => {
      if (storeDown) throw new Error('connection terminated');
      return real();
    });

    const changed = await internals.changeChat(id, chat => { chat.title = 'Renamed'; });
    assert.equal(changed.title, 'Renamed');

    storeDown = false;
    await service.stop(id, undefined, 'idle');
    assert.equal((await service.get(id)).title, 'Renamed');
  }));

  it('keeps renewing the turn hold while a slow store saves the turn end', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    let release = () => {};
    const blocked = new Promise<void>(resolve => { release = resolve; });
    const { id, internals } = await runningTurn(service, async real => { await blocked; return real(); });
    const renewed: string[] = [];
    const hooks = internals as unknown as { renewHold: (id: string) => Promise<void>; renewHolds: () => Promise<void> };
    hooks.renewHold = async chatId => { renewed.push(chatId); };

    const ending = service.stop(id, undefined, 'idle');
    await new Promise(resolve => setTimeout(resolve, 20));
    await hooks.renewHolds();
    release();
    await ending;

    assert.deepEqual(renewed, [id]);
  }));

  it('lets go of the turn hold only after a renewal sent while saving the turn end has finished', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    let releaseSave = () => {};
    const saveBlocked = new Promise<void>(resolve => { releaseSave = resolve; });
    const { id, internals } = await runningTurn(service, async real => { await saveBlocked; return real(); });
    const turns = (internals as unknown as { turns: { hold: (...args: unknown[]) => Promise<boolean>; release: (...args: unknown[]) => Promise<void> } }).turns;
    const order: string[] = [];
    let finishHold = () => {};
    const holdBlocked = new Promise<void>(resolve => { finishHold = resolve; });
    turns.hold = async () => { await holdBlocked; order.push('hold'); return true; };
    const realRelease = turns.release.bind(turns);
    turns.release = async (...args) => { order.push('release'); return realRelease(...args); };

    const ending = service.stop(id, undefined, 'idle');
    await new Promise(resolve => setTimeout(resolve, 20));
    const renewing = (internals as unknown as { renewHolds: () => Promise<void> }).renewHolds();
    releaseSave();
    await new Promise(resolve => setTimeout(resolve, 20));
    finishHold();
    await Promise.all([ending, renewing]);

    assert.deepEqual(order, ['hold', 'release'], 'a late renewal would otherwise hold the ended turn again');
  }));

  it('lets go of the turn hold only after every overlapping renewal has finished', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    const { id, internals } = await runningTurn(service, real => real());
    const turns = (internals as unknown as { turns: { hold: (...args: unknown[]) => Promise<boolean>; release: (...args: unknown[]) => Promise<void> } }).turns;
    const renewHolds = (internals as unknown as { renewHolds: () => Promise<void> }).renewHolds.bind(internals);
    const order: string[] = [];
    let finishSlowHold = () => {};
    const slowHold = new Promise<void>(resolve => { finishSlowHold = resolve; });
    let holds = 0;
    turns.hold = async () => {
      holds += 1;
      const label = `hold-${holds}`;
      // The first renewal is slower than a heartbeat, so the next heartbeat's renewal starts while it is in flight.
      if (holds === 1) await slowHold;
      order.push(label);
      return true;
    };
    const realRelease = turns.release.bind(turns);
    turns.release = async (...args) => { order.push('release'); return realRelease(...args); };

    const first = renewHolds();
    const second = renewHolds();
    await second;
    const ending = service.stop(id, undefined, 'idle');
    await new Promise(resolve => setTimeout(resolve, 20));
    finishSlowHold();
    await Promise.all([ending, first]);

    assert.deepEqual(order, ['hold-2', 'hold-1', 'release'], 'the slower renewal would otherwise hold the ended turn again');
  }));

  it('reports a change that could not be saved while the turn is ending',() => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    const { id, active, internals } = await runningTurn(service, async () => { throw new Error('connection terminated'); });
    const ending = active as unknown as { stopped?: boolean };

    ending.stopped = true;
    await assert.rejects(
      internals.changeChat(id, chat => { chat.title = 'Renamed'; }),
      { status: 503, code: 'CONVERSATION_SAVE_FAILED' },
    );
    ending.stopped = false;
    await service.stop(id, undefined, 'cancelled');
  }));

  it('makes a cloud turn stop before Pilot only when what Pilot needs could not be stored', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    const { id, active, internals } = await runningTurn(service, async () => { throw new Error('connection terminated'); });
    (active as { abortController?: AbortController }).abortController ??= new AbortController();
    const deps = internals.pilotTurnDeps(active, { origin: 'http://127.0.0.1:4173' }) as { persist(): Promise<unknown>; record(): Promise<void> };

    await assert.rejects(deps.record(), { code: 'CONVERSATION_SAVE_FAILED' });
    assert.equal(await deps.persist(), 'failed', 'other saves report the failure without ending the turn');
    await service.stop(id, undefined, 'cancelled');
  }));

  it('makes a cloud turn stop before Pilot when another process took the turn over', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    const { active, internals, events } = await runningTurn(service, async () => { throw new Error(CHAT_TURN_HELD_ELSEWHERE); });
    const turn = active as { runtimeId?: string; abortController?: AbortController; stopped?: boolean };
    turn.runtimeId = PILOT_RUNTIME_ID;
    turn.abortController ??= new AbortController();
    const deps = internals.pilotTurnDeps(active, { origin: 'http://127.0.0.1:4173' }) as { record(): Promise<void> };

    await assert.rejects(deps.record(), { message: /no longer runs here/ });
    assert.equal(turn.stopped, true, 'the turn is let go for the process that holds it');
    assert.ok(!events.includes('broadcast:failed'), 'nothing is shown as failed here');
  }));

  it('makes a cloud turn stop before Pilot when its conversation was deleted', () => fixture(async store => {
    const service = new SuperAgentConversations(store, { turnSaveRetryMs: 1 });
    const { id, active, internals, events } = await runningTurn(service, async () => { throw new Error(CHAT_SAVE_CONFLICT); });
    (internals as unknown as { stores: { chats: { read: (chatId: string) => Promise<unknown> } } }).stores.chats.read = async () => null;
    const turn = active as { runtimeId?: string; abortController?: AbortController };
    turn.runtimeId = PILOT_RUNTIME_ID;
    turn.abortController ??= new AbortController();
    const deps = internals.pilotTurnDeps(active, { origin: 'http://127.0.0.1:4173' }) as { record(): Promise<void> };

    await assert.rejects(deps.record(), { message: /no longer runs here/ });
    await (active as { done?: Promise<void> }).done;
    assert.equal(internals.active.has(id), false, 'the turn ends');
    assert.ok(!events.includes('broadcast:failed'), 'nothing is shown as failed');
  }));
});
