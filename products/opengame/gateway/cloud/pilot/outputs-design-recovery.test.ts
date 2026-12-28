import assert from 'node:assert/strict';
import test from 'node:test';
import {
  artifactToSuperAgentIntent,
  hasSuperAgentPrimaryProject,
} from '../../../shared/super-agent.ts';
import {
  conversationEntryMode,
  hasTvCanvasProject,
  isTvPilotConversation,
} from './input.ts';
import {
  extractHtmlTitle,
  isDesignOutputsRecoveryEligible,
  promoteOutputsHtmlToDesignProject,
} from './outputs-design-recovery.ts';
import type { ChatProjectRecord } from '../../../src/contracts/agent-chat-projects.ts';

function createFakeShelf(filesByProject: Record<string, Record<string, Buffer>>) {
  const commits: Array<{ projectId: string; requestId: string; baseRevision?: string; puts: Array<{ path: string; body: Buffer }> }> = [];
  return {
    commits,
    async list(input: { projectId: string; revision?: string }) {
      const files = filesByProject[input.projectId] ?? {};
      return {
        revision: input.revision ?? 'rev-1',
        entries: Object.entries(files).map(([filePath, body]) => ({
          kind: 'file' as const,
          path: filePath,
          size: body.length,
          etag: `etag-${filePath}-${body.length}`,
        })),
        nextCursor: undefined,
      };
    },
    async read(input: { projectId: string; path: string }) {
      const body = filesByProject[input.projectId]?.[input.path];
      if (!body) return { status: 'not_found' as const };
      return { status: 'ok' as const, body, etag: `etag-${input.path}`, revision: 'rev-1' };
    },
    async commit(input: { projectId: string; requestId: string; baseRevision?: string; puts?: Array<{ path: string; body: Buffer | Uint8Array | string }> }) {
      const puts = (input.puts ?? []).map(item => ({
        path: item.path,
        body: Buffer.isBuffer(item.body) ? item.body : Buffer.from(item.body),
      }));
      commits.push({ projectId: input.projectId, requestId: input.requestId, baseRevision: input.baseRevision, puts });
      const target = (filesByProject[input.projectId] ??= {});
      for (const put of puts) target[put.path] = put.body;
      return { revision: 'rev-promoted-2' };
    },
  };
}

test('extractHtmlTitle returns clean titles and rejects generic placeholders', () => {
  assert.equal(extractHtmlTitle('<html><head><title>SaaS 增长指标看板 &amp; MRR</title></head></html>'), 'SaaS 增长指标看板 & MRR');
  assert.equal(extractHtmlTitle('<html><head><title>Document</title></head></html>'), undefined);
  assert.equal(extractHtmlTitle('<html><head><title>Untitled</title></head></html>'), undefined);
  assert.equal(extractHtmlTitle('<div>No title tag</div>'), undefined);
});

test('OPEND-8324: promotes _outputs HTML dashboard into a real live-artifact Design project with Clean design system', async () => {
  const shelf = createFakeShelf({
    'shelf-outputs-1': {
      'index.html': Buffer.from('<!doctype html><html><head><title>SaaS 增长指标看板</title><link rel="stylesheet" href="./style.css"></head><body><main>MRR</main><script src="./app.js"></script></body></html>'),
      'style.css': Buffer.from('body { font-family: sans-serif; }'),
      'app.js': Buffer.from('console.log("dashboard");'),
      'data.json': Buffer.from('{"mrr":128400}'),
      '_review/shot.jpg': Buffer.from('ignored'),
      '.hidden': Buffer.from('ignored'),
    },
  });

  const createCalls: Array<{ requestId: string; scenario?: string; title?: string; designSystemId?: string | null }> = [];
  const addedProjects: Array<{ chatId: string; record: Omit<ChatProjectRecord, 'addedAt'> }> = [];

  const turnUserMessage = {
    id: 'msg-u1',
    role: 'user' as const,
    text: '做一个极简 SaaS 增长指标看板，包含 MRR、留存率和折线图',
    createdAt: 1,
    mode: 'design' as const,
    contextTags: [
      { kind: 'mode' as const, optionKey: 'mode', source: 'default' as const, label: '设计工作室', designScenario: 'live-artifact' as const },
      { kind: 'param' as const, optionKey: 'designScenario', source: 'explicit' as const, label: '动态数据看板' },
      { kind: 'param' as const, optionKey: 'designSystemId', source: 'explicit' as const, label: 'Clean', designSystemId: 'clean' },
    ],
  };

  const record = await promoteOutputsHtmlToDesignProject({
    chat: {
      id: 'chat-1',
      title: '做一个极简 SaaS 增长指标看板',
      projectKind: 'workspace',
      intent: 'design',
      messages: [turnUserMessage],
      artifacts: [],
      remote: { outputsShelfProjectId: 'shelf-outputs-1' },
    },
    turnUserMessage,
    pilotRequestId: 'og-turn:chat-1:req-1',
    revisions: { 'shelf-outputs-1': 'rev-outputs-9' },
    mountedProjects: [],
    canWrite: async () => true,
    shelf: shelf as never,
    designs: {
      async create(input) {
        createCalls.push(input);
        return {
          id: 'design-promoted-1',
          title: input.title ?? 'Design Project',
          scenario: (input.scenario ?? 'prototype') as never,
          entry: 'index.html',
          revision: 'rev-create-1',
        } as never;
      },
      async shelfProject(id) {
        return id === 'design-promoted-1' ? 'shelf-design-promoted-1' : undefined;
      },
    },
    chatProjects: {
      async add(chatId, item) {
        addedProjects.push({ chatId, record: item });
        return { ...item, addedAt: 100 };
      },
    },
    resolveSystemId: raw => (raw.toLowerCase() === 'clean' ? 'clean' : undefined),
  });

  assert.ok(record);
  assert.equal(record.studio, 'design');
  assert.equal(record.projectId, 'design-promoted-1');
  assert.equal(record.shelfProjectId, 'shelf-design-promoted-1');
  assert.equal(record.access, 'rw');

  assert.equal(createCalls.length, 1);
  assert.equal(createCalls[0].scenario, 'live-artifact');
  assert.equal(createCalls[0].title, 'SaaS 增长指标看板');
  assert.equal(createCalls[0].designSystemId, 'clean');

  assert.equal(shelf.commits.length, 1);
  assert.equal(shelf.commits[0].projectId, 'shelf-design-promoted-1');
  assert.equal(shelf.commits[0].baseRevision, 'rev-create-1');
  const promotedPaths = shelf.commits[0].puts.map(p => p.path).sort();
  assert.deepEqual(promotedPaths, ['app.js', 'data.json', 'index.html', 'style.css']);

  assert.equal(addedProjects.length, 1);
  assert.equal(addedProjects[0].chatId, 'chat-1');
});

test('OPEND-8324: outputs recovery skips when design project is already mounted, non-HTML mode, no revision, or no index.html', async () => {
  const baseChat = {
    id: 'chat-2',
    title: 'Test',
    projectKind: 'workspace' as const,
    intent: 'design' as const,
    messages: [],
    artifacts: [],
    remote: { outputsShelfProjectId: 'shelf-outputs-2' },
  };

  // Already mounted design project -> ineligible
  assert.equal(
    isDesignOutputsRecoveryEligible({
      chat: baseChat,
      mountedProjects: [{ studio: 'design', projectId: 'd-1', shelfProjectId: 's-1', access: 'rw', addedAt: 1 }],
    }),
    false,
  );

  // Explicit image format -> ineligible
  assert.equal(
    isDesignOutputsRecoveryEligible({
      chat: baseChat,
      turnUserMessage: {
        id: 'u1',
        role: 'user',
        text: '画一张海报图',
        createdAt: 1,
        mode: 'design',
        contextTags: [{ kind: 'param', optionKey: 'designFormat', label: 'Image design', source: 'explicit' }],
      },
      mountedProjects: [],
    }),
    false,
  );

  // Neutral homepage super-agent without mounted projects is eligible (OPEND-8627),
  // while TV artifacts opt out cleanly.
  assert.equal(
    isDesignOutputsRecoveryEligible({
      chat: { ...baseChat, intent: 'chat' },
      mountedProjects: [],
    }),
    true,
  );
  assert.equal(
    isDesignOutputsRecoveryEligible({
      chat: {
        ...baseChat,
        intent: 'chat',
        artifacts: [{
          id: 'tv:1',
          kind: 'web',
          title: 'TV',
          url: '/opentv-app/projects/tv-1/canvas/c-1?cloud=1&embed=studio',
          createdAt: 1,
          updatedAt: 1,
        }],
      },
      mountedProjects: [],
      turnArtifactIds: new Set(['tv:1']),
    }),
    false,
  );
  const interactiveArtifact = {
    id: 'tv-interactive:tv-1:story-1',
    kind: 'web' as const,
    title: 'Midnight Elevator',
    url: '/opentv-app/projects/tv-1/interactive?cloud=1&embed=studio&story=story-1',
    createdAt: 1,
    updatedAt: 1,
  };
  const interactiveChat = { ...baseChat, intent: undefined, remote: undefined, artifacts: [interactiveArtifact] };
  assert.equal(artifactToSuperAgentIntent(interactiveArtifact), 'tv');
  assert.equal(hasSuperAgentPrimaryProject(interactiveChat), true);
  assert.equal(conversationEntryMode(interactiveChat), 'tv');
  assert.equal(hasTvCanvasProject(interactiveChat), true);
  assert.equal(isTvPilotConversation(interactiveChat), true);
  assert.equal(
    isDesignOutputsRecoveryEligible({
      chat: { ...baseChat, intent: 'chat', artifacts: [interactiveArtifact] },
      mountedProjects: [],
      turnArtifactIds: new Set([interactiveArtifact.id]),
    }),
    false,
  );

  // Game mode -> ineligible
  assert.equal(
    isDesignOutputsRecoveryEligible({
      chat: { ...baseChat, intent: 'game' },
      turnUserMessage: { id: 'u2', role: 'user', text: 'make a game', createdAt: 1, mode: 'game' },
      mountedProjects: [],
    }),
    false,
  );

  // Standalone media only in _outputs (no index.html) -> returns null without creating a project
  const mediaOnlyShelf = createFakeShelf({
    'shelf-outputs-2': {
      'assets/poster.png': Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    },
  });
  let createCalled = false;
  const result = await promoteOutputsHtmlToDesignProject({
    chat: baseChat,
    revisions: { 'shelf-outputs-2': 'rev-2' },
    mountedProjects: [],
    shelf: mediaOnlyShelf as never,
    designs: {
      async create() {
        createCalled = true;
        throw new Error('should not be called');
      },
      async shelfProject() {
        return undefined;
      },
    },
    chatProjects: {
      async add() {
        throw new Error('should not be called');
      },
    },
  });
  assert.equal(result, null);
  assert.equal(createCalled, false);
});
