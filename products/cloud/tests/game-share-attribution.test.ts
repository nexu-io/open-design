import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { gameProjectsFor } from '../game-projects.ts';
import {
  installCloudTrackingBridgeHooks,
  runWithCloudTrackingActor,
} from '../gateway/cloud-tracking-context.ts';
import { buildSuperAgentTurnTrackingActor } from '../gateway/super-agent-tracking-helpers.ts';
import { superAgentConversations } from '../gateway/super-agent.ts';
import type { CloudBridgeWorkCreatedEvent } from '../shared/cloud-tracking-bridge.ts';
import { WorkspaceStore } from '../workspace.ts';

const TEST_SLUG = 'ef2d05a4-8621-4365-982c-140ec5bdd10e';
const VISITOR_USER_ID = 'user_other_visitor_456';

describe('OPEND-9857: Super Agent Share Referral Attribution Propagation', () => {
  it('persists refShareId on Super Agent chats and propagates it into turn actor and work_created', async () => {
    const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'od-opend9857-'));
    try {
      const store = new WorkspaceStore(tmpDir);
      const conversations = superAgentConversations(store);
      const chat = await conversations.create({
        title: 'Game from share',
        intent: 'game',
        refShareId: TEST_SLUG,
      });
      assert.equal(chat.refShareId, TEST_SLUG);

      // Reload from disk to confirm persistence.
      const reloaded = await conversations.get(chat.id);
      assert.equal(reloaded.refShareId, TEST_SLUG);

      // Build turn tracking actor and verify refShareId is forwarded.
      const turnActor = buildSuperAgentTurnTrackingActor(
        { chat: reloaded, v2TurnId: 'turn_1' },
        {
          accountId: VISITOR_USER_ID,
          externalWorkspaceId: 'ws_1',
          workspaceType: 'personal',
        },
      );
      assert.equal(turnActor?.refShareId, TEST_SLUG);
      assert.equal(turnActor?.chatId, chat.id);

      // Emit game creation under turnActor without explicit refShareId on brief -> inherits chat refShareId.
      const recorded: CloudBridgeWorkCreatedEvent[] = [];
      installCloudTrackingBridgeHooks({
        onWorkCreated: (_actor, evt) => {
          recorded.push(evt);
        },
        onWorkUsableReached: () => {},
        onTurnStarted: async () => ({ isWorkUsableBeforeTurn: false }),
        onTurnFinished: () => {},
        onFeedbackSubmitted: () => {},
        onGenerationFinished: () => {},
      });
      const games = gameProjectsFor(tmpDir);
      await runWithCloudTrackingActor(turnActor, tmpDir, async () => {
        await games.createForTurn(
          { prompt: 'A cozy mochi clicking game', multiplayer: false } as never,
          'Mochi Test',
          { turnKey: `turn-${Date.now()}`, callerRequestId: `req-${Date.now()}` },
        );
      });
      assert.equal(recorded.length, 1);
      assert.equal(recorded[0].workType, 'game');
      assert.equal(recorded[0].refShareId, TEST_SLUG);
      assert.equal(recorded[0].chatId, chat.id);
    } finally {
      installCloudTrackingBridgeHooks(null);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
