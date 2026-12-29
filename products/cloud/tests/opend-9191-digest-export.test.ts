import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, it } from 'node:test';
import { zip } from '../scripts/zip.mjs';
import { designProjectsFor } from '../design-projects.ts';
import { conversationDigest } from '../gateway/conversation-digest.ts';
import { createCloudGameTools, isUnmodifiedDesignStarterPlaceholder } from '../gateway/cloud/game-tools.ts';
import { createPilotSessions, PILOT_SESSION_RESTARTED_NOTICE, type PilotSessionsClient } from '../gateway/cloud/pilot/sessions.ts';
import { resolveCloudTurnClarification } from '../gateway/cloud/pilot/input.ts';
import { setChatProjectStore } from '../gateway/chat-project-bindings.ts';
import { SuperAgentConversations, superAgentConversations } from '../gateway/super-agent.ts';
import type { SuperAgentArtifact, SuperAgentChat, SuperAgentMessage } from '../shared/super-agent.ts';
import { PILOT_RUNTIME_ID } from '../shared/agent-runtimes.ts';
import { DEFAULT_PAT_SCOPES, type AuthContext } from '../src/contracts/auth.ts';
import { CloudError } from '../src/contracts/errors.ts';
import type { ChatProjectRecord, ChatProjectStores } from '../src/contracts/agent-chat-projects.ts';
import type { Database } from '../src/db/client.ts';
import { jobs } from '../src/db/schema/jobs.ts';
import { projectFiles, projectVersionFiles, projectVersions } from '../src/db/schema/project-files.ts';
import { projects as projectsTable } from '../src/db/schema/projects.ts';
import { parseConfig } from '../src/infra/config.ts';
import { McpToolDispatcher } from '../src/mcp/tool-dispatcher.ts';
import {
  dispatchCloudCatalog,
  normalizeMotionKernelArgs,
  preparePilotMotionOperation,
} from '../src/mcp/pilot-motion-kernel.ts';
import { MotionWriteCoordinator } from '../src/mcp/motion-write-coordinator.ts';
import { ExportService, synthesizeVersionBoundExportKey } from '../src/services/export-service.ts';
import type { PilotTurnClaims } from '../src/auth/pilot-turn-token.ts';
import type { StoragePort } from '../src/contracts/storage.ts';
import { fixture } from './fixtures.ts';
import { callTool, setup as setupPilotTurn } from './cloud/mcp-pilot-turn.fixture.ts';

function makeChat(overrides: Partial<SuperAgentChat> = {}): SuperAgentChat {
  const now = Date.now();
  return {
    id: 'chat-digest-1',
    title: 'Digest Test',
    engine: 'codex',
    runtimeId: PILOT_RUNTIME_ID,
    model: 'vela/claude-haiku-5.5',
    state: 'idle',
    messages: [],
    artifacts: [],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMessage(id: string, role: 'user' | 'assistant', text: string): SuperAgentMessage {
  return { id, role, text, createdAt: Date.now(), status: 'completed' };
}

function makeArtifact(index: number, overrides: Partial<SuperAgentArtifact> = {}): SuperAgentArtifact {
  const projectId = overrides.projectId ?? `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  return {
    id: `design:${projectId}`,
    kind: 'design-project',
    title: `Quarterly Strategic Presentation Deck #${index} With Very Long Descriptive Subtitle`,
    projectId,
    createdAt: index,
    updatedAt: index,
    ...overrides,
  };
}

function hasLoneSurrogate(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return true;
    }
  }
  return false;
}

describe('Item #2: conversationDigest priority buckets & artifacts-only session rebuild', () => {
  it('enforces <= 4000 UTF-16 budget under heavy load while retaining latest user message and ALL full artifact projectIds', () => {
    const summaryText = 'SUMMARY_HEAD ' + 'S'.repeat(1180) + ' SUMMARY_TAIL';
    const messages: SuperAgentMessage[] = [];
    for (let i = 1; i <= 15; i += 1) {
      const role = i % 2 === 1 ? 'user' : 'assistant';
      const marker = `MSG_${String(i).padStart(2, '0')}`;
      messages.push(makeMessage(`m${i}`, role, `${marker} ${'x'.repeat(245)} END_${i}`));
    }
    const latestUserText = 'LATEST_USER_REQUEST: update hero typography, keep chart data live, and finalize deck layout';
    messages.push(makeMessage('m16', 'user', latestUserText));

    const artifacts = Array.from({ length: 8 }, (_, idx) => makeArtifact(idx + 1));
    const chat = makeChat({
      compactedSummary: summaryText,
      messages,
      artifacts,
    });

    const digest = conversationDigest(chat);
    assert.ok(digest.length <= 4000, `Expected digest <= 4000 chars, got ${digest.length}`);
    assert.ok(digest.includes(latestUserText), 'Latest user request must be retained in full');
    for (const artifact of artifacts) {
      assert.ok(
        digest.includes(`id=${artifact.projectId}`),
        `Artifact projectId ${artifact.projectId} must remain intact without truncation`,
      );
    }
    assert.ok(digest.includes('Previous summary:\nSUMMARY_HEAD'), 'Previous summary bucket should remain present');

    // Selected messages must be emitted in chronological order (older before newer).
    const idx14 = digest.indexOf('MSG_14');
    const idx15 = digest.indexOf('MSG_15');
    const idxLatest = digest.indexOf(latestUserText);
    assert.ok(idx14 >= 0 && idx15 > idx14 && idxLatest > idx15, 'Messages must be emitted chronologically');
  });

  it('shrinks artifact titles before dropping or truncating any full projectId when 12 artifacts have long titles', () => {
    const artifacts = Array.from({ length: 12 }, (_, idx) =>
      makeArtifact(idx + 1, {
        title: `Super Long Executive Brand Deck Presentation Number ${idx + 1} With Extended Subtitle Copy`,
      }),
    );
    const messages = Array.from({ length: 16 }, (_, idx) =>
      makeMessage(`m${idx}`, idx % 2 === 0 ? 'user' : 'assistant', `Turn ${idx + 1}: ${'m'.repeat(240)}`),
    );
    const digest = conversationDigest(makeChat({
      compactedSummary: 'Previous context '.repeat(90),
      messages,
      artifacts,
    }));

    assert.ok(digest.length <= 4000, `Expected <= 4000 chars, got ${digest.length}`);
    for (const artifact of artifacts) {
      assert.ok(
        digest.includes(`id=${artifact.projectId}`),
        `Full projectId ${artifact.projectId} must never be truncated`,
      );
    }
  });

  it('preserves head and tail with explicit ... omission marker when the single latest user request is very long', () => {
    const headMarker = 'HEAD_REQUIREMENT_KEEP_THIS_OPENING';
    const tailMarker = 'TAIL_CONSTRAINT_MUST_NOT_BE_DROPPED';
    const longLatestUser = `${headMarker} ${'a'.repeat(3500)} 🚀 ${tailMarker}`;
    const artifacts = [makeArtifact(1), makeArtifact(2)];
    const digest = conversationDigest(makeChat({
      compactedSummary: 'Prior summary context '.repeat(60),
      messages: [
        makeMessage('m1', 'user', 'Earlier user message'),
        makeMessage('m2', 'assistant', 'Earlier assistant reply'),
        makeMessage('m3', 'user', longLatestUser),
      ],
      artifacts,
    }));

    assert.ok(digest.length <= 4000, `Expected <= 4000 chars, got ${digest.length}`);
    assert.ok(digest.includes(headMarker), 'Long latest user request must preserve its head');
    assert.ok(digest.includes(tailMarker), 'Long latest user request must preserve its tail');
    assert.ok(digest.includes('...'), 'Long latest user request must include an explicit ... omission marker');
    assert.equal(hasLoneSurrogate(digest), false, 'Truncation must not split UTF-16 surrogate pairs');
    for (const artifact of artifacts) {
      assert.ok(digest.includes(`id=${artifact.projectId}`));
    }
  });

  it('reclaims unused budget cleanly for artifacts-only and summary-only chats and returns empty string when blank', () => {
    assert.equal(conversationDigest(makeChat()), '');

    const summaryOnly = 'S'.repeat(1200);
    const summaryDigest = conversationDigest(makeChat({ compactedSummary: summaryOnly }));
    assert.ok(summaryDigest.includes(summaryOnly), 'Summary-only chat should reclaim unused budget for full 1200-char summary');
    assert.ok(summaryDigest.length <= 4000);

    const artifacts = Array.from({ length: 10 }, (_, idx) =>
      makeArtifact(idx + 1, { title: `Full Unshrunk Artifact Title Number ${idx + 1} Retained` }),
    );
    const artifactsOnlyDigest = conversationDigest(makeChat({ artifacts }));
    assert.ok(artifactsOnlyDigest.length <= 4000);
    for (const artifact of artifacts) {
      assert.ok(artifactsOnlyDigest.includes(artifact.title), 'Artifacts-only chat should reclaim unused budget for full titles');
      assert.ok(artifactsOnlyDigest.includes(`id=${artifact.projectId}`));
    }
  });

  it('emits sessionSummary on artifacts-only or compactedSummary-only rebuilds without altering Turn 1 clarification', async () => {
    const sessions = createPilotSessions({
      workspaceDir: '/tmp/unused-digest-sessions',
      persist: async () => {},
      client: () => ({}) as PilotSessionsClient,
      log: () => {},
    });

    // 1. Fresh Turn 1 (no prior messages, no summary, no artifacts) -> empty summary, clarification unchanged.
    const freshChat = makeChat({
      messages: [makeMessage('u1', 'user', 'Build something cool')],
      artifacts: [],
    });
    const freshTurn = { chat: freshChat, turnUserMessageId: 'u1' };
    assert.equal(await sessions.sessionSummary(freshTurn), '');
    assert.equal(
      resolveCloudTurnClarification(freshTurn, {
        hasActiveOrReferencedProjects: false,
        hasAttachments: false,
        hasPublishSelection: false,
        hasCompactedHistory: false,
        supportsChoiceCard: true,
      }),
      undefined,
    );

    // 2. Artifacts-only rebuild (messages has only current turn + restart notice) -> emits digest with full projectId.
    const artProjectId = '22222222-2222-4222-8222-222222222222';
    const artifactsOnlyChat = makeChat({
      messages: [
        makeMessage('notice', 'assistant', PILOT_SESSION_RESTARTED_NOTICE),
        makeMessage('u2', 'user', 'Update the slide footer'),
      ],
      artifacts: [makeArtifact(1, { projectId: artProjectId, title: 'Board Deck' })],
    });
    const rebuiltSummary = await sessions.sessionSummary({ chat: artifactsOnlyChat, turnUserMessageId: 'u2' });
    assert.match(rebuiltSummary, /Artifacts:/);
    assert.ok(rebuiltSummary.includes(`id=${artProjectId}`));
    assert.doesNotMatch(rebuiltSummary, /Update the slide footer/);
    assert.doesNotMatch(rebuiltSummary, /session restarted/i);

    // 3. CompactedSummary-only rebuild -> emits digest with prior summary.
    const summaryOnlyChat = makeChat({
      compactedSummary: 'Earlier user asked for a minimalist dark SaaS dashboard.',
      messages: [makeMessage('u3', 'user', 'Add revenue chart')],
      artifacts: [],
    });
    const summaryRebuilt = await sessions.sessionSummary({ chat: summaryOnlyChat, turnUserMessageId: 'u3' });
    assert.match(summaryRebuilt, /minimalist dark SaaS dashboard/);
  });
});

describe('Item #7a: actionable error codes, concrete examples, and zero silent parameter swallowing', () => {
  it('returns clear error codes and concrete valid call examples for _outputs, catalog mismatches, and unsupported actions without swallowing fields', async () => {
    const { app, token, motionCalls, assetCalls, bridgeCalls, SAMPLE_ASSET_ID } = setupPilotTurn();

    // 1. _outputs passed to opendesign_project_read across design, game (versions), and motion
    for (const args of [
      { studio: 'design', action: 'get', projectId: '_outputs' },
      { studio: 'game', action: 'versions', projectId: '_outputs' },
      { studio: 'motion', action: 'get', projectId: '_outputs' },
    ]) {
      const res = await callTool(app, token, 'opendesign_project_read', args, null);
      assert.equal(res.result.isError, true, JSON.stringify(res));
      const err = res.result.structuredContent.error!;
      assert.equal(err.status, 403);
      assert.equal(err.details?.legacyCode, 'project_not_mounted');
      assert.match(err.message, /OUTPUTS_NOT_A_PROJECT/);
      assert.match(err.message, /Example:.*opendesign_project_read\(/);
    }

    // 2. _outputs passed to opendesign_present and opendesign_asset_write
    const presentOutputs = await callTool(
      app,
      token,
      'opendesign_present',
      { target: 'artifact', studio: 'design', projectId: '_outputs' },
      null,
    );
    assert.equal(presentOutputs.result.isError, true);
    assert.match(presentOutputs.result.structuredContent.error!.message, /OUTPUTS_NOT_A_PROJECT/);
    assert.match(presentOutputs.result.structuredContent.error!.message, /opendesign_asset_write\(action="import"/);

    const importOutputs = await callTool(
      app,
      token,
      'opendesign_asset_write',
      { action: 'import', params: { projectId: '_outputs', path: 'assets/hero.png' } },
      null,
    );
    assert.equal(importOutputs.result.isError, true);
    assert.match(importOutputs.result.structuredContent.error!.message, /OUTPUTS_NOT_A_PROJECT/);
    assert.match(importOutputs.result.structuredContent.error!.message, /opendesign_asset_write\(action="import"/);

    // 3. Cross-studio catalog mismatches (e.g. kind="craft" on non-design, models_3d on design)
    for (const [studio, kind, expectedStudio] of [
      ['game', 'craft', 'design'],
      ['motion', 'craft', 'design'],
      ['tv', 'craft', 'design'],
      ['game', 'design_systems', 'design'],
      ['design', 'models_3d', 'game'],
    ] as const) {
      const res = await callTool(app, token, 'opendesign_catalog', { studio, kind, action: 'list' }, null);
      assert.equal(res.result.isError, true, JSON.stringify(res));
      const err = res.result.structuredContent.error!;
      assert.equal(err.status, 400);
      assert.match(err.message, /CATALOG_STUDIO_KIND_MISMATCH/);
      assert.match(err.message, new RegExp(`Valid kinds for studio="${studio}"`));
      assert.match(err.message, new RegExp(`Example: opendesign_catalog\\(studio="${expectedStudio}", kind="${kind}"`));
    }

    // 4. Unsupported actions return clear UNSUPPORTED_ACTION + concrete valid example
    const badDesignRead = await callTool(
      app,
      token,
      'opendesign_project_read',
      { studio: 'design', action: 'versions', projectId: 'design-1' },
      null,
    );
    assert.equal(badDesignRead.result.isError, true);
    assert.match(badDesignRead.result.structuredContent.error!.message, /UNSUPPORTED_ACTION/);
    assert.match(badDesignRead.result.structuredContent.error!.message, /opendesign_project_read\(studio="design", action="list"\)/);

    const badMotionRead = await callTool(
      app,
      token,
      'opendesign_project_read',
      { studio: 'motion', action: 'outputs', projectId: 'motion-1' },
      null,
    );
    assert.equal(badMotionRead.result.isError, true);
    assert.match(badMotionRead.result.structuredContent.error!.message, /UNSUPPORTED_ACTION/);
    assert.match(badMotionRead.result.structuredContent.error!.message, /opendesign_project_read\(studio="motion", action="get"/);

    const badMotionWrite = await callTool(
      app,
      token,
      'opendesign_project_write',
      { studio: 'motion', action: 'set_status', projectId: 'motion-1', status: 'ready' },
      null,
    );
    assert.equal(badMotionWrite.result.isError, true);
    assert.match(badMotionWrite.result.structuredContent.error!.message, /UNSUPPORTED_ACTION/);
    assert.match(badMotionWrite.result.structuredContent.error!.message, /opendesign_project_write\(studio="game", action="set_status"/);

    const badDesignWrite = await callTool(
      app,
      token,
      'opendesign_project_write',
      { studio: 'design', action: 'update_meta', projectId: 'design-1', title: 'Renamed' },
      null,
    );
    assert.equal(badDesignWrite.result.isError, true, 'Unsupported design update_meta must never fake success');

    // 5. Zero silent swallowing of projectId on list or present-with-assetId
    const motionCountBefore = motionCalls.length;
    const assetCountBefore = assetCalls.length;
    const bridgeCountBefore = bridgeCalls.length;

    const swallowedDesignList = await callTool(
      app,
      token,
      'opendesign_project_read',
      { studio: 'design', action: 'list', projectId: 'design-1' },
      null,
    );
    assert.equal(swallowedDesignList.result.isError, true);
    assert.match(swallowedDesignList.result.structuredContent.error!.message, /INVALID_COMBINATION/);
    assert.match(swallowedDesignList.result.structuredContent.error!.message, /opendesign_project_read\(studio="design", action="list"\)/);

    const swallowedPresent = await callTool(
      app,
      token,
      'opendesign_present',
      { target: 'artifact', assetId: SAMPLE_ASSET_ID, projectId: 'design-1' },
      null,
    );
    assert.equal(swallowedPresent.result.isError, true);
    assert.match(swallowedPresent.result.structuredContent.error!.message, /INVALID_COMBINATION/);
    assert.equal(motionCalls.length, motionCountBefore);
    assert.equal(assetCalls.length, assetCountBefore);
    assert.equal(bridgeCalls.length, bridgeCountBefore);

    // Direct dispatchCloudCatalog check for unsupported catalog kind
    const auth: AuthContext = {
      workspaceId: 'ws-cat',
      userId: 'u-cat',
      role: 'editor',
      authMode: 'oidc',
      authMethod: 'pilot_turn',
      scopes: ['projects:read'],
    };
    await assert.rejects(
      () => dispatchCloudCatalog(auth, {}, { studio: 'design', kind: 'unknown_kind', action: 'list' }),
      (err: unknown) =>
        err instanceof Error
        && err.message.includes('UNSUPPORTED_CATALOG_KIND')
        && err.message.includes('opendesign_catalog('),
    );
  });

  it('game-tools applyDesignSystem and getDesign return OUTPUTS_NOT_A_PROJECT for _outputs and outputs Shelf ID', () =>
    fixture(async store => {
      const owner = { workspaceId: randomUUID(), userId: randomUUID() };
      const mounted = new Map<string, ChatProjectRecord[]>();
      const projectStores: ChatProjectStores = {
        forOwner: () => ({
          list: async chatId => mounted.get(chatId) ?? [],
          add: async (chatId, project) => {
            const record = { ...project, addedAt: Date.now() };
            const prev = mounted.get(chatId) ?? [];
            mounted.set(chatId, [...prev.filter(p => p.projectId !== project.projectId), record]);
            return record;
          },
          remove: async () => {},
        }),
      };
      const convs = superAgentConversations(store);
      const createdChat = await convs.create({ title: 'Outputs Check' });
      const rawChat = await convs.get(createdChat.id);
      rawChat.remote = { outputsShelfProjectId: 'shelf-outputs-777' };
      await writeFile(
        path.join(store.directory, 'super-agent', 'chats', `${createdChat.id}.json`),
        JSON.stringify(rawChat, null, 2),
        'utf8',
      );
      const tools = createCloudGameTools({
        storeFor: async () => store,
        shelf: {} as never,
        projects: projectStores,
      });
      const claims: PilotTurnClaims = { ...owner, chatId: createdChat.id, turnId: 'turn-out-1' };

      for (const badId of ['_outputs', 'shelf-outputs-777']) {
        await assert.rejects(
          () => tools.getDesign(claims, badId),
          (err: unknown) =>
            err instanceof Error
            && (err as { status?: number; code?: string }).status === 403
            && (err as { code?: string }).code === 'project_not_mounted'
            && err.message.includes('OUTPUTS_NOT_A_PROJECT')
            && err.message.includes('opendesign_asset_write(action="import"'),
        );
        await assert.rejects(
          () => tools.applyDesignSystem(claims, { projectId: badId, designSystemId: 'stripe', revisions: {} }),
          (err: unknown) =>
            err instanceof Error
            && (err as { status?: number; code?: string }).status === 403
            && (err as { code?: string }).code === 'project_not_mounted'
            && err.message.includes('OUTPUTS_NOT_A_PROJECT'),
        );
      }
    }));
});

describe('Item #7b: Design unmodified starter-placeholder guard on explicit present AND auto-card delivery', () => {
  it('blocks unmodified blank starter on explicit opendesign_present while allowing modified, repeat-view, template, and imported projects', () =>
    fixture(async store => {
      const designs = designProjectsFor(store.directory);
      const owner = { workspaceId: randomUUID(), userId: randomUUID() };
      const chatId = 'chat-starter-guard-1';
      const claims: PilotTurnClaims = { ...owner, chatId, turnId: 'turn-starter-1' };
      const mounted: ChatProjectRecord[] = [];
      const projectStores: ChatProjectStores = {
        forOwner: () => ({
          list: async () => mounted,
          add: async (_cid, project) => {
            const record = { ...project, addedAt: Date.now() };
            mounted.push(record);
            return record;
          },
          remove: async () => {},
        }),
      };
      const tools = createCloudGameTools({
        storeFor: async () => store,
        shelf: undefined,
        projects: projectStores,
      });
      const config = parseConfig({
        APP_PRODUCT: 'opengame',
        NODE_ENV: 'test',
        WORKER_ROLE: 'api',
        APP_PUBLIC_ORIGIN: 'https://motion.example.test',
        AUTH_MODE: 'oidc',
        PAT_AUTH_ENABLED: 'true',
        OIDC_ISSUER: 'https://idp.example.test',
        OIDC_CLIENT_ID: 'openmotion-cloud',
        SESSION_SECRET: '0'.repeat(32),
        MODEL_GATEWAY_MODE: 'mock',
        DATABASE_URL: 'postgres://postgres:postgres@127.0.0.1:5432/openmotion',
        REDIS_URL: 'redis://127.0.0.1:6379',
      });
      const dispatcher = new McpToolDispatcher(config, {
        pilotGames: {
          callGameTool: async () => ({}),
          createGame: async () => ({}),
          getDesign: (c, id, opts) => tools.getDesign(c, id, opts),
        },
      });
      const auth: AuthContext = {
        ...owner,
        role: 'editor',
        authMode: 'oidc',
        authMethod: 'pilot_turn',
        scopes: ['projects:read', 'projects:write', 'mcp:tools'],
        pilotTurn: { chatId, turnId: claims.turnId },
      };
      const presentDesign = (projectId: string) =>
        dispatcher.dispatch(
          'opendesign_present',
          { target: 'artifact', studio: 'design', projectId },
          { auth, supportsMcpAppsUi: false },
        );

      // 1. Blank starter project (unmodified v1) -> BLOCKED on explicit opendesign_present
      const blank = await designs.create({ requestId: 'req-blank-1', scenario: 'prototype', title: 'Untouched Blank' });
      mounted.push({ studio: 'design', projectId: blank.id, access: 'rw', addedAt: Date.now() });
      const blankMeta = await tools.getDesign(claims, blank.id, { syncAgentChange: true });
      assert.equal(blankMeta.isStarterPlaceholder, true);
      const blockedBlank = await presentDesign(blank.id);
      assert.equal(blockedBlank.isError, true, 'Untouched blank starter must be rejected by opendesign_present');
      const blockedErr = (blockedBlank.structuredContent as { error?: { status?: number; message?: string; details?: { legacyCode?: string } } }).error!;
      assert.equal(blockedErr.status, 422);
      assert.equal(blockedErr.details?.legacyCode, 'DESIGN_STARTER_PLACEHOLDER');
      assert.match(String(blockedErr.message), /unmodified blank starter/i);
      assert.match(String(blockedErr.message), /Write your actual deliverable files/);

      // 2. Adding only README.md without modifying starter index.html -> STILL BLOCKED
      await writeFile(path.join(blank.path, 'README.md'), '# Notes only\n', 'utf8');
      const blockedScratch = await presentDesign(blank.id);
      assert.equal(blockedScratch.isError, true, 'Scratch-only edits leaving starter index.html untouched must still be blocked');

      // 3. Writing real deliverable HTML (valid intermediate preview / completed build) -> ALLOWED
      await writeFile(
        path.join(blank.path, 'index.html'),
        '<!doctype html><html><body><h1>Real Product Dashboard</h1><main>Live KPIs</main></body></html>',
        'utf8',
      );
      const allowedModified = await presentDesign(blank.id);
      assert.equal(allowedModified.isError, undefined, JSON.stringify(allowedModified.structuredContent));
      assert.equal((allowedModified.structuredContent as { presented?: boolean }).presented, true);

      // 4. Repeat viewing of already-built completed project (contentChanged === false) -> ALLOWED!
      const repeatMeta = await tools.getDesign(claims, blank.id, { syncAgentChange: true });
      assert.equal(repeatMeta.contentChanged, false);
      assert.equal(repeatMeta.isStarterPlaceholder, false);
      const allowedRepeat = await presentDesign(blank.id);
      assert.equal(allowedRepeat.isError, undefined, JSON.stringify(allowedRepeat.structuredContent));
      assert.equal((allowedRepeat.structuredContent as { presented?: boolean }).presented, true);

      // 5. Template-based project (untouched v1) -> ALLOWED!
      const { designCatalog } = await import('../shared/design-catalog.ts');
      const firstTemplate = designCatalog().templates({ limit: 1 }).items[0]!;
      const fromTemplate = await designs.create({
        requestId: 'req-tpl-1',
        title: 'Template Project',
        templateId: firstTemplate.id,
      });
      assert.equal(fromTemplate.source, 'template');
      mounted.push({ studio: 'design', projectId: fromTemplate.id, access: 'rw', addedAt: Date.now() });
      const allowedTemplate = await presentDesign(fromTemplate.id);
      assert.equal(allowedTemplate.isError, undefined, JSON.stringify(allowedTemplate.structuredContent));
      assert.equal((allowedTemplate.structuredContent as { presented?: boolean }).presented, true);

      // 6. Imported project (untouched v1) -> ALLOWED!
      const zipBuf = zip([
        {
          name: 'index.html',
          data: Buffer.from('<!doctype html><html><body><h1>Imported Landing Page</h1></body></html>', 'utf8'),
        },
      ]);
      const [imported] = await designs.importZip(zipBuf, { titleHint: 'Imported Site' });
      assert.equal(imported.source, 'import');
      mounted.push({ studio: 'design', projectId: imported.id, access: 'rw', addedAt: Date.now() });
      const allowedImported = await presentDesign(imported.id);
      assert.equal(allowedImported.isError, undefined, JSON.stringify(allowedImported.structuredContent));
      assert.equal((allowedImported.structuredContent as { presented?: boolean }).presented, true);
      assert.equal(await isUnmodifiedDesignStarterPlaceholder(designs, imported), false);
    }));

  it('blocks unmodified blank starter on auto-card delivery (deliverPilotDesigns) while allowing modified, repeat, template, and imported projects', () =>
    fixture(async store => {
      const designs = designProjectsFor(store.directory);
      const service = new SuperAgentConversations(store) as unknown as {
        deliverPilotDesigns: (active: Record<string, unknown>, outcome: Record<string, unknown>) => Promise<void>;
      };

      const blank = await designs.create({ requestId: 'auto-blank-1', scenario: 'deck', title: 'Untouched Deck' });
      const { designCatalog } = await import('../shared/design-catalog.ts');
      const firstTemplate = designCatalog().templates({ limit: 1 }).items[0]!;
      const fromTemplate = await designs.create({
        requestId: 'auto-tpl-1',
        title: 'Template Deck',
        templateId: firstTemplate.id,
      });
      const [imported] = await designs.importZip(
        zip([{ name: 'index.html', data: Buffer.from('<!doctype html><html><body><h1>Imported</h1></body></html>') }]),
        { titleHint: 'Imported Deck' },
      );

      let boundProjects: ChatProjectRecord[] = [
        { studio: 'design', projectId: blank.id, shelfProjectId: 'shelf-blank', access: 'rw', addedAt: Date.now() },
      ];
      setChatProjectStore(store.directory, {
        list: async () => boundProjects,
        add: async () => {},
        remove: async () => {},
      });

      // 1. Untouched blank starter -> auto-card delivery MUST skip presenting card
      const activeBlank = { chat: makeChat({ id: 'chat-auto-1' }) };
      await service.deliverPilotDesigns(activeBlank, { state: 'idle', revisions: {} });
      assert.equal(
        activeBlank.chat.artifacts.some(a => a.projectId === blank.id),
        false,
        'Unmodified blank starter must NOT be auto-presented as a completed artifact card',
      );

      // 2. Adding only README.md while starter index.html stays unchanged -> STILL skipped
      await writeFile(path.join(blank.path, 'README.md'), '# Scratch notes\n', 'utf8');
      await service.deliverPilotDesigns(activeBlank, { state: 'idle', revisions: { 'shelf-blank': 'rev-2' } });
      assert.equal(
        activeBlank.chat.artifacts.some(a => a.projectId === blank.id),
        false,
        'Blank project with unmodified starter index.html must remain blocked after non-entry file write',
      );

      // 3. Author real HTML -> auto-card delivery succeeds
      await writeFile(
        path.join(blank.path, 'index.html'),
        '<!doctype html><html><body><section class="slide active"><h1>Q4 Results</h1></section></body></html>',
        'utf8',
      );
      await service.deliverPilotDesigns(activeBlank, { state: 'idle', revisions: { 'shelf-blank': 'rev-3' } });
      assert.equal(
        activeBlank.chat.artifacts.some(a => a.kind === 'design-project' && a.projectId === blank.id),
        true,
        'Modified blank project must auto-present its card',
      );

      // 4. Repeat viewing of already-built modified blank project on fresh chat (contentChanged === false) -> succeeds
      const activeRepeat = { chat: makeChat({ id: 'chat-auto-repeat' }) };
      await service.deliverPilotDesigns(activeRepeat, { state: 'idle', revisions: {} });
      assert.equal(
        activeRepeat.chat.artifacts.some(a => a.kind === 'design-project' && a.projectId === blank.id),
        true,
        'Already-built modified project with contentChanged=false must still present cleanly',
      );

      // 5. Untouched template-based and imported projects -> auto-card delivery succeeds
      boundProjects = [
        { studio: 'design', projectId: fromTemplate.id, shelfProjectId: 'shelf-tpl', access: 'rw', addedAt: Date.now() },
        { studio: 'design', projectId: imported.id, shelfProjectId: 'shelf-imp', access: 'rw', addedAt: Date.now() },
      ];
      const activeNonBlank = { chat: makeChat({ id: 'chat-auto-nonblank' }) };
      await service.deliverPilotDesigns(activeNonBlank, { state: 'idle', revisions: {} });
      assert.equal(activeNonBlank.chat.artifacts.some(a => a.projectId === fromTemplate.id), true);
      assert.equal(activeNonBlank.chat.artifacts.some(a => a.projectId === imported.id), true);
    }));

  it('defers artifact card on cloud Pilot blank design create while preserving authored delivery, template create, and local desktop create', () =>
    fixture(async store => {
      const designs = designProjectsFor(store.directory);
      const service = new SuperAgentConversations(store) as unknown as {
        extractArtifactFromTool: (
          active: Record<string, unknown>,
          toolName: string,
          args: Record<string, unknown>,
          value: unknown,
          origin: string,
        ) => Promise<SuperAgentArtifact | undefined>;
        deliverPilotDesigns: (active: Record<string, unknown>, outcome: Record<string, unknown>) => Promise<void>;
      };

      const existing = await designs.create({ requestId: 'create-guard-existing', scenario: 'prototype', title: 'Existing Timer' });
      await writeFile(path.join(existing.path, 'index.html'), '<!doctype html><html><body><h1>Timer</h1></body></html>', 'utf8');
      await designs.recordAgentChange(existing.id, '');

      const blankFlat = await designs.create({ requestId: 'create-guard-blank-flat', scenario: 'prototype', title: 'Blank Guard Probe' });
      const blankNested = await designs.create({ requestId: 'create-guard-blank-nested', scenario: 'poster', title: 'Blank Nested Probe' });
      const { designCatalog } = await import('../shared/design-catalog.ts');
      const firstTemplate = designCatalog().templates({ limit: 1 }).items[0]!;
      const fromTemplate = await designs.create({
        requestId: 'create-guard-template',
        title: 'Template Design',
        templateId: firstTemplate.id,
      });

      const existingArtifact: SuperAgentArtifact = {
        id: `design:${existing.id}`,
        kind: 'design-project',
        title: 'Existing Timer',
        subtitle: 'prototype',
        projectId: existing.id,
        scenario: 'prototype',
        entry: 'index.html',
        revision: '2',
        url: `/motion-api/design/raw/${existing.id}/index.html?rev=2`,
        createdAt: 1000,
        updatedAt: 1000,
        presentedAt: 1000,
      };

      const createdCloudChat = await (service as unknown as SuperAgentConversations).create({ engine: 'codex' });
      const cloudChat: SuperAgentChat = {
        ...createdCloudChat,
        title: 'Existing Timer',
        runtimeId: PILOT_RUNTIME_ID,
        activeArtifactId: existingArtifact.id,
        artifacts: [existingArtifact],
      };
      const activeCloud: Record<string, unknown> = {
        runtimeId: PILOT_RUNTIME_ID,
        chat: cloudChat,
        writes: Promise.resolve(),
        listeners: new Set(),
      };

      // 1. Cloud Pilot blank create (flat projectId payload from opendesign_project_write) -> deferred!
      const flatResult = await service.extractArtifactFromTool(
        activeCloud,
        'opendesign_project_write',
        { studio: 'design', action: 'create', requestId: 'req-flat', title: 'Blank Guard Probe', scenario: 'prototype' },
        { studio: 'design', projectId: blankFlat.id, title: 'Blank Guard Probe', scenario: 'prototype', entry: 'index.html' },
        'http://127.0.0.1:4173',
      );
      assert.equal(flatResult, undefined, 'Cloud Pilot blank design create must not present a placeholder card immediately');
      assert.equal(cloudChat.artifacts.some(a => a.projectId === blankFlat.id), false);
      assert.equal(cloudChat.activeArtifactId, existingArtifact.id, 'Existing preview selection must remain untouched');
      assert.equal(cloudChat.title, 'Existing Timer', 'Conversation title must not be overwritten by blank starter');

      // 2. Cloud Pilot blank create (nested value.project payload) -> also deferred!
      const nestedResult = await service.extractArtifactFromTool(
        activeCloud,
        'openmotion_design_project',
        { action: 'create', requestId: 'req-nested', title: 'Blank Nested Probe', scenario: 'poster' },
        { project: blankNested },
        'http://127.0.0.1:4173',
      );
      assert.equal(nestedResult, undefined, 'Nested blank design create payload must also be deferred in cloud Pilot');
      assert.equal(cloudChat.artifacts.some(a => a.projectId === blankNested.id), false);

      // 3. Turn ends with no file edits -> deliverPilotDesigns skips unmodified blank starter too (zero leak)
      setChatProjectStore(store.directory, {
        list: async () => [
          { studio: 'design', projectId: blankFlat.id, shelfProjectId: 'shelf-flat', access: 'rw', addedAt: Date.now() },
        ],
        add: async () => {},
        remove: async () => {},
      });
      await service.deliverPilotDesigns(activeCloud, { state: 'idle', revisions: {} });
      assert.equal(cloudChat.artifacts.some(a => a.projectId === blankFlat.id), false);
      assert.equal(cloudChat.activeArtifactId, existingArtifact.id);

      // 4. Author real HTML -> turn-end deliverPilotDesigns now presents the authored card cleanly
      await writeFile(
        path.join(blankFlat.path, 'index.html'),
        '<!doctype html><html><body><main><h1>Real Authored Page</h1></main></body></html>',
        'utf8',
      );
      await service.deliverPilotDesigns(activeCloud, { state: 'idle', revisions: { 'shelf-flat': 'rev-2' } });
      const delivered = cloudChat.artifacts.find(a => a.kind === 'design-project' && a.projectId === blankFlat.id);
      assert.ok(delivered, 'Authored blank project must be delivered once real HTML is written');
      assert.equal(typeof delivered.presentedAt, 'number');

      // 5. Cloud Pilot template-backed create -> still presents immediately (template already has real content)
      const tplResult = await service.extractArtifactFromTool(
        activeCloud,
        'opendesign_project_write',
        { studio: 'design', action: 'create', requestId: 'req-tpl', title: 'Template Design', templateId: firstTemplate.id },
        { studio: 'design', projectId: fromTemplate.id, title: 'Template Design', scenario: fromTemplate.scenario, entry: fromTemplate.entry },
        'http://127.0.0.1:4173',
      );
      assert.ok(tplResult, 'Template-backed design create in cloud Pilot must still present immediately');
      assert.equal(cloudChat.artifacts.some(a => a.projectId === fromTemplate.id), true);

      // 6. Local non-Pilot desktop create -> behavior unchanged (still auto-presents immediately)
      const localBlank = await designs.create({ requestId: 'create-guard-local-blank', scenario: 'prototype', title: 'Local Blank' });
      const createdLocalChat = await (service as unknown as SuperAgentConversations).create({ engine: 'codex' });
      const localChat: SuperAgentChat = { ...createdLocalChat, runtimeId: undefined, artifacts: [] };
      const localResult = await service.extractArtifactFromTool(
        { chat: localChat, writes: Promise.resolve(), listeners: new Set() },
        'openmotion_design_project',
        { action: 'create', title: 'Local Blank', scenario: 'prototype' },
        { project: localBlank },
        'http://127.0.0.1:4173',
      );
      assert.ok(localResult, 'Local desktop blank design create must preserve existing immediate presentation');
      assert.equal(localChat.artifacts.some(a => a.projectId === localBlank.id), true);
    }));
});

describe('Item #7c: Motion export auto-idempotency bound to immutable content version inside lock', () => {
  const WID = '11111111-1111-4111-8111-111111111111';
  const UID = '33333333-3333-4333-8333-333333333333';
  const PID = '55555555-5555-4555-8555-555555555555';
  const VID_1 = '77777777-7777-4777-8777-777777777701';
  const VID_2 = '77777777-7777-4777-8777-777777777702';
  const REV_1 = '1'.repeat(64);
  const REV_2 = '2'.repeat(64);
  const REV_3 = '3'.repeat(64);
  const SHA_1 = 'a'.repeat(64);
  const SHA_2 = 'b'.repeat(64);
  const SHA_3 = 'c'.repeat(64);

  function extractParamsFromSql(node: unknown, out: unknown[] = []): unknown[] {
    if (!node || typeof node !== 'object') return out;
    if ('queryChunks' in node && Array.isArray((node as { queryChunks: unknown[] }).queryChunks)) {
      for (const chunk of (node as { queryChunks: unknown[] }).queryChunks) {
        extractParamsFromSql(chunk, out);
      }
      return out;
    }
    if ('value' in node && !('name' in node)) {
      out.push((node as { value: unknown }).value);
    }
    return out;
  }

  function createStatefulExportHarness() {
    let projectState = {
      id: PID,
      workspaceId: WID,
      sessionId: UID,
      artifactId: null,
      title: 'Launch Teaser',
      revision: REV_1,
      currentVersionId: VID_1 as string | null,
      currentVersionNumber: 1,
      trashed: false,
      trashedAt: null as Date | null,
      createdAt: new Date(),
      openedAt: new Date(),
      updatedAt: new Date(),
    };
    let liveFilesState = [
      {
        workspaceId: WID,
        projectId: PID,
        path: 'index.html',
        blobScope: 'workspace',
        sha256: SHA_1,
        sizeBytes: 120,
        mimeType: 'text/html',
        isText: true,
        updatedAt: new Date(),
      },
    ];
    const versionsStore = new Map<string, { id: string; workspaceId: string; projectId: string; revision: string; versionNumber: number }>([
      [VID_1, { id: VID_1, workspaceId: WID, projectId: PID, revision: REV_1, versionNumber: 1 }],
    ]);
    const versionFilesStore = new Map<string, Array<{ versionId: string; path: string; sha256: string; blobScope: string }>>([
      [VID_1, [{ versionId: VID_1, path: 'index.html', sha256: SHA_1, blobScope: 'workspace' }]],
    ]);
    const jobsStore: Array<Record<string, unknown>> = [];
    const enqueued: Array<{ jobId: string; versionId: string; revision: string; format: string }> = [];

    const makeExecutor = () => ({
      select() {
        let targetTable: unknown;
        let whereExpr: unknown;
        const builder: Record<string, unknown> = {
          from(tbl: unknown) {
            targetTable = tbl;
            return builder;
          },
          where(expr: unknown) {
            whereExpr = expr;
            return builder;
          },
          for() {
            return builder;
          },
          orderBy() {
            return builder;
          },
          limit() {
            return builder;
          },
          then(resolve: (rows: unknown[]) => unknown) {
            const params = extractParamsFromSql(whereExpr);
            if (targetTable === projectsTable) {
              return Promise.resolve(resolve([projectState]));
            }
            if (targetTable === projectFiles) {
              return Promise.resolve(resolve(liveFilesState));
            }
            if (targetTable === projectVersions) {
              const verId = params.find(p => typeof p === 'string' && versionsStore.has(p)) as string | undefined;
              return Promise.resolve(resolve(verId ? [versionsStore.get(verId)!] : []));
            }
            if (targetTable === projectVersionFiles) {
              const verId = params.find(p => typeof p === 'string' && versionFilesStore.has(p)) as string | undefined;
              return Promise.resolve(resolve(verId ? versionFilesStore.get(verId)! : []));
            }
            if (targetTable === jobs) {
              // Match by idempotencyKey (used by startExport), jobId (used by cancelExport), or projectId (priorAttempts).
              const byIdem = jobsStore.filter(j =>
                typeof j.idempotencyKey === 'string' && params.includes(j.idempotencyKey),
              );
              if (byIdem.length > 0) return Promise.resolve(resolve(byIdem));
              const byJobId = jobsStore.filter(j => typeof j.id === 'string' && params.includes(j.id));
              if (byJobId.length > 0) return Promise.resolve(resolve(byJobId));
              // If querying for a specific idempotencyKey that does not exist yet, return empty.
              const looksLikeIdemLookup = params.some(
                p => typeof p === 'string' && p !== WID && p !== PID && p !== 'export_render',
              );
              if (looksLikeIdemLookup) return Promise.resolve(resolve([]));
              return Promise.resolve(resolve(jobsStore.filter(j => j.projectId === PID)));
            }
            return Promise.resolve(resolve([]));
          },
        };
        return builder;
      },
      insert(tbl: unknown) {
        return {
          values(vals: unknown) {
            const rows = Array.isArray(vals) ? vals : [vals];
            const materialized = rows.map(row => {
              const rec = { ...(row as Record<string, unknown>) };
              if (tbl === projectVersions) {
                const id = (rec.id as string) || randomUUID();
                rec.id = id;
                versionsStore.set(id, {
                  id,
                  workspaceId: WID,
                  projectId: PID,
                  revision: String(rec.revision ?? projectState.revision),
                  versionNumber: Number(rec.versionNumber ?? versionsStore.size + 1),
                });
                projectState = { ...projectState, currentVersionId: id };
              } else if (tbl === projectVersionFiles) {
                const verId = String(rec.versionId);
                const list = versionFilesStore.get(verId) ?? [];
                list.push({
                  versionId: verId,
                  path: String(rec.path),
                  sha256: String(rec.sha256),
                  blobScope: String(rec.blobScope ?? 'workspace'),
                });
                versionFilesStore.set(verId, list);
              } else if (tbl === jobs) {
                const now = new Date();
                const stored = {
                  ...rec,
                  createdAt: rec.createdAt ?? now,
                  updatedAt: rec.updatedAt ?? now,
                  startedAt: rec.startedAt ?? null,
                  terminalAt: rec.terminalAt ?? null,
                  deletedAt: rec.deletedAt ?? null,
                  resultJson: rec.resultJson ?? null,
                  errorCode: rec.errorCode ?? null,
                  errorMessage: rec.errorMessage ?? null,
                };
                jobsStore.push(stored);
                return stored;
              }
              return rec;
            });
            const chain = {
              onConflictDoUpdate() {
                return chain;
              },
              onConflictDoNothing() {
                return chain;
              },
              returning() {
                return Promise.resolve(materialized);
              },
              then(resolve: (res: unknown) => unknown) {
                return Promise.resolve(resolve(materialized));
              },
            };
            return chain;
          },
        };
      },
      update(tbl: unknown) {
        return {
          set(patch: Record<string, unknown>) {
            return {
              where(expr: unknown) {
                const params = extractParamsFromSql(expr);
                const updated: Record<string, unknown>[] = [];
                if (tbl === projectsTable) {
                  projectState = { ...projectState, ...patch };
                  updated.push(projectState);
                } else if (tbl === jobs) {
                  for (const row of jobsStore) {
                    if (typeof row.id === 'string' && params.includes(row.id)) {
                      Object.assign(row, patch);
                      updated.push(row);
                    }
                  }
                }
                return {
                  returning() {
                    return Promise.resolve(updated);
                  },
                  then(resolve: (res: unknown) => unknown) {
                    return Promise.resolve(resolve(updated));
                  },
                };
              },
            };
          },
        };
      },
    });

    const db = {
      ...makeExecutor(),
      async transaction<T>(fn: (tx: unknown) => Promise<T>): Promise<T> {
        return fn(makeExecutor());
      },
    } as unknown as Database;

    const exportService = new ExportService({
      db,
      storage: {} as StoragePort,
      eventBus: {
        publish: async () => {},
        subscribe: async () => async () => {},
      },
      queues: {
        enqueueRenderExport: async (_name, payload) => {
          const p = payload as { jobId: string; versionId: string; revision: string; format: string };
          enqueued.push({ jobId: p.jobId, versionId: p.versionId, revision: p.revision, format: p.format });
          return {} as never;
        },
        enqueueMediaIngest: async () => ({}) as never,
        renderExport: { getJob: async () => null } as never,
      },
    });

    return {
      exportService,
      jobsStore,
      enqueued,
      advanceVersion(nextVersionId: string, nextRevision: string, nextSha: string) {
        projectState = {
          ...projectState,
          revision: nextRevision,
          currentVersionId: nextVersionId,
          currentVersionNumber: projectState.currentVersionNumber + 1,
        };
        liveFilesState = [{ ...liveFilesState[0], sha256: nextSha }];
        versionsStore.set(nextVersionId, {
          id: nextVersionId,
          workspaceId: WID,
          projectId: PID,
          revision: nextRevision,
          versionNumber: projectState.currentVersionNumber,
        });
        versionFilesStore.set(nextVersionId, [
          { versionId: nextVersionId, path: 'index.html', sha256: nextSha, blobScope: 'workspace' },
        ]);
      },
      mutateLiveFilesWithoutVersion(nextRevision: string, nextSha: string) {
        projectState = { ...projectState, revision: nextRevision };
        liveFilesState = [{ ...liveFilesState[0], sha256: nextSha }];
      },
    };
  }

  it('produces a distinct export job when content version advances without requestId, while preserving explicit requestId retry, conflict, and cancel', async () => {
    const harness = createStatefulExportHarness();
    const coordinator = new MotionWriteCoordinator();
    const pilotAuth: AuthContext = {
      workspaceId: WID,
      userId: UID,
      role: 'editor',
      scopes: [...DEFAULT_PAT_SCOPES],
      authMode: 'oidc',
      authMethod: 'pilot_turn',
      entry: 'mcp',
      pilotTurn: { chatId: 'chat-exp-1', turnId: 'turn-exp-1' },
    };

    // Wire preparePilotMotionOperation -> api.ts-equivalent exportRequest forwarding -> ExportService.startExport
    const ports = {
      exports: {
        async exportRequest(auth: AuthContext, args: Record<string, unknown>) {
          return (await harness.exportService.startExport(auth, String(args.projectId ?? ''), {
            expectedRevision: typeof args.expectedRevision === 'string' ? args.expectedRevision : undefined,
            expectedVersionId: typeof args.versionId === 'string' ? args.versionId : undefined,
            // Mirrors src/entrypoints/api.ts:2556 forwarding `String(args.requestId ?? '')`
            requestId: String(args.requestId ?? ''),
            compositionPath: typeof args.compositionPath === 'string' ? args.compositionPath : undefined,
            format: typeof args.format === 'string' ? (args.format as 'mp4' | 'mov' | 'webm' | 'gif') : undefined,
            settings: args.settings && typeof args.settings === 'object' ? (args.settings as Record<string, unknown>) : undefined,
            exportRoute: 'mcp',
            phase1: true,
          })) as unknown as Record<string, unknown>;
        },
        async exportCancel(auth: AuthContext, args: Record<string, unknown>) {
          const job = await harness.exportService.cancelExport(auth, String(args.jobId ?? ''));
          return { projectId: args.projectId, job };
        },
      },
    };

    const runExport = async (rawArgs: Record<string, unknown>) => {
      const normalized = normalizeMotionKernelArgs('opendesign_studio_action', {
        studio: 'motion',
        action: 'export',
        projectId: PID,
        ...rawArgs,
      }) as Record<string, unknown>;
      return preparePilotMotionOperation('opendesign_studio_action', normalized, { coordinator }).execute(pilotAuth, ports);
    };

    // 1. Export #1 on V1/REV_1 with omitted requestId -> creates job J1 bound to V1
    const first = (await runExport({})) as { replayed: boolean; job: { id: string; versionId: string; revision: string; requestId: string } };
    assert.equal(first.replayed, false);
    assert.equal(first.job.versionId, VID_1);
    assert.equal(first.job.revision, REV_1);
    assert.match(first.job.requestId, /^auto-exp-[a-f0-9]{24}$/);
    assert.equal(harness.enqueued.length, 1);

    // 2. Exact retry on unchanged V1/REV_1 -> replays J1 idempotently (no duplicate enqueue)
    const retryV1 = (await runExport({})) as { replayed: boolean; job: { id: string; requestId: string } };
    assert.equal(retryV1.replayed, true);
    assert.equal(retryV1.job.id, first.job.id);
    assert.equal(retryV1.job.requestId, first.job.requestId);
    assert.equal(harness.enqueued.length, 1);

    // 3. Content advances to V2/REV_2 -> Export #2 (still omitting requestId!) produces a DISTINCT job J2 (NO stale V1 reuse!)
    harness.advanceVersion(VID_2, REV_2, SHA_2);
    const second = (await runExport({})) as { replayed: boolean; job: { id: string; versionId: string; revision: string; requestId: string } };
    assert.equal(second.replayed, false, 'Export after version advance must NOT replay stale V1 job');
    assert.notEqual(second.job.id, first.job.id);
    assert.notEqual(second.job.requestId, first.job.requestId);
    assert.equal(second.job.versionId, VID_2);
    assert.equal(second.job.revision, REV_2);
    assert.equal(harness.enqueued.length, 2);

    // 4. Live files edited without pre-existing version snapshot -> freezes a brand-new immutable version inside lock and creates distinct job J3
    harness.mutateLiveFilesWithoutVersion(REV_3, SHA_3);
    const third = (await runExport({})) as { replayed: boolean; job: { id: string; versionId: string; revision: string; requestId: string } };
    assert.equal(third.replayed, false);
    assert.notEqual(third.job.id, second.job.id);
    assert.notEqual(third.job.versionId, VID_2);
    assert.equal(third.job.revision, REV_3);
    assert.equal(harness.enqueued.length, 3);

    // 5. Canonical settings key order produces identical auto-key, while changed format produces a distinct auto-key
    const webmA = await harness.exportService.startExport(pilotAuth, PID, {
      exportRoute: 'mcp',
      format: 'webm',
      settings: { fps: 30, quality: 'high' },
    });
    const webmB = await harness.exportService.startExport(pilotAuth, PID, {
      exportRoute: 'mcp',
      format: 'webm',
      settings: { quality: 'high', fps: 30 },
    });
    assert.equal(webmA.replayed, false);
    assert.equal(webmB.replayed, true);
    assert.equal(webmB.job.id, webmA.job.id);

    const k1 = synthesizeVersionBoundExportKey({
      operationKind: 'export_render',
      projectId: PID,
      versionId: VID_1,
      revision: REV_1,
      compositionPath: 'index.html',
      outputName: 'launch.mp4',
      format: 'mp4',
      phase1: true,
      settings: { a: 1, b: 2 },
      expected: null,
      workId: null,
      skipArchive: false,
    });
    const k2 = synthesizeVersionBoundExportKey({
      operationKind: 'export_render',
      projectId: PID,
      versionId: VID_2,
      revision: REV_2,
      compositionPath: 'index.html',
      outputName: 'launch.mp4',
      format: 'mp4',
      phase1: true,
      settings: { b: 2, a: 1 },
      expected: null,
      workId: null,
      skipArchive: false,
    });
    assert.notEqual(k1.key, k2.key);

    // 6. Explicit requestId strictly preserves retry, conflict detection, and cancel semantics
    const explicit1 = (await runExport({ requestId: 'explicit-export-req-1' })) as { replayed: boolean; job: { id: string; requestId: string } };
    assert.equal(explicit1.replayed, false);
    assert.equal(explicit1.job.requestId, 'explicit-export-req-1');

    // Exact explicit retry replays even if content later advances
    harness.advanceVersion(randomUUID(), '4'.repeat(64), 'd'.repeat(64));
    const explicitReplay = (await runExport({ requestId: 'explicit-export-req-1' })) as { replayed: boolean; job: { id: string } };
    assert.equal(explicitReplay.replayed, true);
    assert.equal(explicitReplay.job.id, explicit1.job.id);

    // Explicit requestId reused with different options -> 409 REQUEST_ID_CONFLICT
    await assert.rejects(
      () => runExport({ requestId: 'explicit-export-req-1', params: { format: 'webm' } }),
      (err: unknown) => err instanceof CloudError && err.code === 'REQUEST_ID_CONFLICT' && err.status === 409,
    );

    // Cancel still requires explicit requestId and cancels the job cleanly
    assert.throws(
      () =>
        preparePilotMotionOperation('opendesign_studio_action', {
          studio: 'motion',
          action: 'export',
          projectId: PID,
          params: { subAction: 'cancel', jobId: explicit1.job.id },
        }),
      /requestId is required to cancel/,
    );
    const cancelled = (await runExport({
      requestId: 'cancel-req-1',
      params: { subAction: 'cancel', jobId: explicit1.job.id },
    })) as { job: { id: string; state: string } };
    assert.equal(cancelled.job.id, explicit1.job.id);
    assert.equal(cancelled.job.state, 'cancelled');
  });
});
