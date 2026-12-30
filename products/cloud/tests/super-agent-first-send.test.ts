import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SuperAgentConversations, setConversationStores } from '../gateway/super-agent.ts';
import type { ChatStore, StoredChat, VersionedChat } from '../src/contracts/agent-conversations.ts';
import { fixture } from './fixtures.ts';

type Internals = {
  active: Map<string, unknown>;
  starting: Set<string>;
  turns: { heldElsewhere: (id: string) => Promise<boolean> };
  createChat: (...args: unknown[]) => Promise<unknown>;
};

const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as never;

function firstTurn(requestId: string) {
  return { requestId, text: 'Make a platformer', attachments: [] };
}

describe('creating a conversation together with its first message (OPEND-6641)', () => {
  it('keeps no conversation when the first message is refused by the running-conversation limit', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const internals = service as unknown as Internals;
    for (let index = 0; index < 5; index += 1) internals.active.set(`busy-${index}`, {});

    await assert.rejects(
      service.createAndStart({ engine: 'codex', requestId: 'first-send-limit' }, firstTurn('first-send-limit'), runtime),
      /Finish an active conversation before starting another/,
    );

    assert.deepEqual(await service.list(), [], 'the refused send leaves no empty conversation');
  }));

  it('deletes the conversation when its first message is rejected before it starts', () => fixture(async store => {
    const service = new SuperAgentConversations(store);

    await assert.rejects(
      service.createAndStart({ engine: 'codex' }, { requestId: 'first-send-empty', text: '   ', attachments: [] }, runtime),
      /message/,
    );

    assert.deepEqual(await service.list(), []);
  }));

  it('writes no conversation for a malformed first message', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const internals = service as unknown as Internals;
    let writes = 0;
    const createChat = internals.createChat.bind(service);
    internals.createChat = (...args) => { writes += 1; return createChat(...args); };

    await assert.rejects(
      service.createAndStart({ engine: 'codex' }, { requestId: 'first-send-bad', text: '' } as never, runtime),
      /message/,
    );

    assert.equal(writes, 0);
  }));

  it('keeps the conversation when another process may be starting its turn', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const internals = service as unknown as Internals;
    internals.turns.heldElsewhere = async () => true;

    await assert.rejects(
      service.createAndStart({ engine: 'codex', requestId: 'first-send-elsewhere' }, firstTurn('first-send-elsewhere'), runtime),
      /running in another window/,
    );

    assert.equal((await service.list()).length, 1, 'a turn held by another process is not deleted under it');
  }));

  it('leaves the conversation alone while an earlier attempt of the same request is still starting it', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const internals = service as unknown as Internals;
    const created = await service.create({ engine: 'codex', requestId: 'first-send-retry' });
    internals.starting.add(created.id);

    await assert.rejects(
      service.createAndStart({ engine: 'codex', requestId: 'first-send-retry' }, firstTurn('first-send-retry'), runtime),
      /already working/,
    );

    internals.starting.delete(created.id);
    const kept = await service.get(created.id);
    assert.equal(kept.id, created.id, 'the retry does not delete the conversation the first attempt is starting');
  }));

  it('keeps a conversation that already holds messages when a later first-send attempt fails', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const internals = service as unknown as Internals;
    const created = await service.create({ engine: 'codex', requestId: 'first-send-kept' });
    const chat = await service.get(created.id);
    chat.messages.push({ id: 'user-1', role: 'user', text: 'Earlier message', createdAt: Date.now(), status: 'completed' });
    await (service as unknown as { changeChat: (id: string, change: (chat: typeof created) => void) => Promise<unknown> })
      .changeChat(created.id, current => { current.messages = chat.messages; });
    for (let index = 0; index < 5; index += 1) internals.active.set(`busy-${index}`, {});

    await assert.rejects(
      service.createAndStart({ engine: 'codex', requestId: 'first-send-kept' }, firstTurn('first-send-other'), runtime),
      /Finish an active conversation/,
    );

    const kept = await service.get(created.id);
    assert.equal(kept.messages.length, 1);
  }));

  it('uses the higher per-pod active conversation ceiling in cloud mode and respects SUPER_AGENT_CLOUD_MAX_ACTIVE_PER_POD', () => fixture(async store => {
    const prevMode = process.env.APP_DEPLOYMENT_MODE;
    const prevCap = process.env.SUPER_AGENT_CLOUD_MAX_ACTIVE_PER_POD;
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.SUPER_AGENT_CLOUD_MAX_ACTIVE_PER_POD = '12';
    try {
      const service = new SuperAgentConversations(store);
      const internals = service as unknown as Internals;
      for (let index = 0; index < 8; index += 1) internals.active.set(`cloud-busy-${index}`, {});

      // With 8 active conversations (< 12 cloud cap), the limit check must NOT reject with the desktop 4-conversation error.
      let caught: Error | null = null;
      try {
        await service.createAndStart({ engine: 'pilot', requestId: 'cloud-send-under-cap' }, firstTurn('cloud-send-under-cap'), runtime);
      } catch (err) {
        caught = err as Error;
      }
      assert.ok(
        !caught || !/Finish an active conversation before starting another/.test(caught.message),
        `cloud mode should allow >4 concurrent conversations per pod (got: ${caught?.message})`,
      );

      // Exceeding the configured cloud pod cap (12) still enforces the ceiling.
      for (let index = 8; index < 13; index += 1) internals.active.set(`cloud-busy-${index}`, {});
      await assert.rejects(
        service.createAndStart({ engine: 'pilot', requestId: 'cloud-send-over-cap' }, firstTurn('cloud-send-over-cap'), runtime),
        /Finish an active conversation before starting another/,
      );
    } finally {
      if (prevMode === undefined) delete process.env.APP_DEPLOYMENT_MODE;
      else process.env.APP_DEPLOYMENT_MODE = prevMode;
      if (prevCap === undefined) delete process.env.SUPER_AGENT_CLOUD_MAX_ACTIVE_PER_POD;
      else process.env.SUPER_AGENT_CLOUD_MAX_ACTIVE_PER_POD = prevCap;
    }
  }));
});

describe('Choice Card live display filtering and turn completion extraction', () => {
  const sampleCardFence = [
    'Before I build, pick your direction:',
    '',
    '```opendesign-choice-card',
    JSON.stringify({
      id: 'card-cloud-1',
      title: 'Pick your game direction',
      groups: [
        {
          id: 'loop',
          label: 'Core loop',
          selectionMode: 'single',
          options: [
            { id: 'waves', label: 'Arena waves' },
            { id: 'crawl', label: 'Dungeon crawl' },
          ],
          defaultOptionIds: ['waves'],
        },
      ],
      conceptArtOption: { enabled: true, defaultChecked: true, label: 'Legacy toggle' },
    }),
    '```',
  ].join('\n');

  it('strips streaming fences in get() with choiceCardStreaming while preserving raw draft in active chat and extracts choiceCard on stop()', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const created = await service.create({
      engine: 'codex',
      intent: 'game',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
    });
    const storedChat = await (service as unknown as { readChat: (id: string, hydrate: boolean) => Promise<typeof created> })
      .readChat(created.id, false);
    storedChat.state = 'running';
    storedChat.interactionTrack = 'creative-align';
    storedChat.supportsChoiceCard = true;
    storedChat.messages.push(
      {
        id: 'u-1',
        role: 'user',
        text: 'Make a cozy game',
        createdAt: Date.now(),
        interactionTrack: 'creative-align',
        supportsChoiceCard: true,
      },
      {
        id: 'pilot:turn-1:0',
        role: 'assistant',
        text: 'Before I build, pick your direction:\n\n```opendesign-choice-card\n{"id":"card-cloud-1","title":"Pick',
        status: 'streaming',
        createdAt: Date.now() + 1,
      },
    );

    const active = (service as unknown as {
      newActiveTurn: (chat: typeof created, init: Record<string, unknown>) => Record<string, unknown>;
      active: Map<string, Record<string, unknown>>;
    }).newActiveTurn(storedChat, {
      startedAt: Date.now(),
      attachedDesignComments: [],
      runtime,
      limitMs: 60_000,
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
    });
    active.turnUserMessageId = 'u-1';
    (service as unknown as { active: Map<string, Record<string, unknown>> }).active.set(created.id, active);

    // Client read strips partial choice-card fence and exposes ephemeral choiceCardStreaming flag,
    // while leaving raw text intact on active.chat so resumePilotTurn keeps exact draft prefix parity.
    const liveView = await service.get(created.id);
    const liveAssistant = liveView.messages.find(m => m.id === 'pilot:turn-1:0');
    assert.equal(liveAssistant?.text, 'Before I build, pick your direction:');
    assert.equal(liveAssistant?.choiceCardStreaming, true);
    assert.equal(liveAssistant?.choiceCard, undefined);
    assert.match(storedChat.messages[1].text, /opendesign-choice-card/);

    // Complete the turn with a full fenced Choice Card and verify extraction strips conceptArtOption.
    storedChat.messages[1].text = sampleCardFence;
    const finished = await service.stop(created.id, undefined, 'idle');
    const finalAssistant = finished.messages.find(m => m.id === 'pilot:turn-1:0');
    assert.equal(finalAssistant?.text, 'Before I build, pick your direction:');
    assert.equal(finalAssistant?.choiceCardStreaming, undefined);
    assert.equal(finalAssistant?.choiceCard?.id, 'card-cloud-1');
    assert.equal(finalAssistant?.choiceCard?.conceptArtOption, undefined);
  }));

  it('strips choice-card fences without attaching choiceCard when a turn mutated a project or ran on direct track', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const created = await service.create({
      engine: 'codex',
      intent: 'game',
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
    });
    const storedChat = await (service as unknown as { readChat: (id: string, hydrate: boolean) => Promise<typeof created> })
      .readChat(created.id, false);
    storedChat.state = 'running';
    storedChat.messages.push(
      { id: 'u-1', role: 'user', text: 'Make a game', createdAt: Date.now(), interactionTrack: 'creative-align', supportsChoiceCard: true },
      { id: 'pilot:turn-2:0', role: 'assistant', text: sampleCardFence, status: 'streaming', createdAt: Date.now() + 1 },
    );

    const active = (service as unknown as {
      newActiveTurn: (chat: typeof created, init: Record<string, unknown>) => Record<string, unknown>;
      active: Map<string, Record<string, unknown>>;
    }).newActiveTurn(storedChat, {
      startedAt: Date.now(),
      attachedDesignComments: [],
      runtime,
      limitMs: 60_000,
      interactionTrack: 'creative-align',
      supportsChoiceCard: true,
    });
    active.turnUserMessageId = 'u-1';
    active.deliveredGameRevisions = new Map([['game-1', 'rev-1']]);
    (service as unknown as { active: Map<string, Record<string, unknown>> }).active.set(created.id, active);

    const finished = await service.stop(created.id, undefined, 'idle');
    const finalAssistant = finished.messages.find(m => m.id === 'pilot:turn-2:0');
    assert.equal(finalAssistant?.text, 'Before I build, pick your direction:');
    assert.equal(finalAssistant?.choiceCard, undefined);
  }));
});

describe('OPEND-6708: SuperAgentConversations read coalescing and lightweight summary listing', () => {
  it('coalesces concurrent get(id) calls, preserves chatBases for racing writes, and uses listForSummary() for sidebar listing', () => fixture(async store => {
    const chatId = '11111111-1111-4111-8111-111111111111';
    const storedChat: StoredChat = {
      id: chatId,
      title: 'Multi-turn Game',
      intent: 'game',
      engine: 'codex',
      model: 'gpt-5',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: 1000,
      updatedAt: 2000,
      artifacts: [],
      messages: [
        { id: 'u1', role: 'user', text: 'Build a game', createdAt: 1001 },
        { id: 't1', role: 'tool', text: 'huge tool payload', createdAt: 1002 },
        { id: 'a1', role: 'assistant', text: 'Done!', createdAt: 1003 },
      ],
    };

    let readCalls = 0;
    let fullListCalls = 0;
    let summaryListCalls = 0;

    const chats: ChatStore = {
      async read(id: string): Promise<VersionedChat | null> {
        if (id !== chatId) return null;
        readCalls += 1;
        await new Promise(resolve => setTimeout(resolve, 20));
        return { chat: structuredClone(storedChat), version: 1 };
      },
      async list(): Promise<VersionedChat[]> {
        fullListCalls += 1;
        return [{ chat: structuredClone(storedChat), version: 1 }];
      },
      async listForSummary(): Promise<VersionedChat[]> {
        summaryListCalls += 1;
        return [{
          chat: {
            ...structuredClone(storedChat),
            messages: storedChat.messages.filter(m => m.role !== 'tool' && m.role !== 'reasoning'),
          },
          version: 1,
        }];
      },
      async save() {
        return 2;
      },
      async remove() {},
    };

    setConversationStores(store.directory, {
      chats,
      preferences: { async read() { return null; }, async update(fn) { return fn(null); } },
      uploads: { async read() { return null; }, async save() {}, async claimChat() { return 'not_found'; }, async releaseChat() {} },
    });

    const service = new SuperAgentConversations(store);
    try {
      const [first, second] = await Promise.all([service.get(chatId), service.get(chatId)]);
      assert.equal(readCalls, 1, 'concurrent get(id) calls must coalesce into one store read');
      assert.equal(first.id, chatId);
      assert.equal(second.id, chatId);
      assert.notEqual(first, second, 'coalesced callers must not share a mutable object reference');

      let saveCalls = 0;
      const savedVersions: Array<number | null> = [];
      chats.save = async (chat, opts) => {
        saveCalls += 1;
        savedVersions.push(opts.version);
        storedChat.title = chat.title;
        return 2;
      };
      const [racedGet, updated] = await Promise.all([
        service.get(chatId),
        service.update(chatId, { title: 'Renamed While Reading' }),
      ]);
      assert.equal(readCalls, 2, 'concurrent get + update should share a single extra store read');
      assert.equal(saveCalls, 1, 'coalesced write waiter must save on the first attempt without CHAT_SAVE_CONFLICT');
      assert.deepEqual(savedVersions, [1]);
      assert.equal(racedGet.id, chatId);
      assert.equal(updated.title, 'Renamed While Reading');

      const summaries = await service.list();
      assert.equal(summaryListCalls, 1);
      assert.equal(fullListCalls, 0);
      assert.equal(summaries.length, 1);
      assert.equal(summaries[0].id, chatId);
      assert.equal(summaries[0].messageCount, 2, 'non-tool message count must stay exact');
    } finally {
      await service.close();
    }
  }));
});

describe('general canvas conversations', () => {
  it('persists the layout and lists the canvas independently of studio intent', () => fixture(async store => {
    const service = new SuperAgentConversations(store);
    const created = await service.create({ engine: 'codex', createCanvas: true });
    assert.deepEqual(created.canvas, { positions: [], edges: [] });
    assert.equal(created.artifacts.length, 0);
    assert.notEqual(created.intent, 'tv');
    const canvas = { positions: [{ id: 'source', x: 20, y: 40 }], edges: [{ source: 'source', target: 'movie' }] };
    await service.update(created.id, { canvas });
    const reloaded = new SuperAgentConversations(store);
    assert.deepEqual((await reloaded.get(created.id)).canvas, canvas);
    assert.equal((await reloaded.listWithExternal()).conversations[0].hasCanvas, true);
    const ordinary = await service.create({ engine: 'codex' });
    assert.equal(ordinary.canvas, undefined);
    await assert.rejects(service.update(ordinary.id, { canvas }), /no canvas/);
  }));
});
