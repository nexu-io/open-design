// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeStudioWindowEvent } from '../utils/cloudRuntime';
import {
  connectDesktopCloudMcp,
  connectDesktopLocalAgentHandshake,
  disconnectDesktopLocalAgent,
  fetchDesktopLocalMediaBlobUrl,
  getDesktopLocalAgentEpoch,
  isDesktopLocalAgentAvailable,
  listDesktopLocalSessions,
  resetDesktopLocalAgentForTest,
  type LocalAgentBootstrapSnapshot,
  type LocalAgentSession,
  type LocalAgentSessionDetail,
  type NormalizedAgentEvent,
} from './desktopLocalAgentClient';
import {
  buildLocalMcpApprovalId,
  extractLocalMediaRelativePath,
  isLocalAgentChatId,
  localSessionDetailToSuperAgentChat,
  parseRecognizedStudioUrl,
} from './localAgentProjection';
import {
  getLocalSessionSummariesSnapshot,
  getPendingLocalMcpDraft,
  getProjectedLocalChat,
  hasDeclinedCloudMcp,
  reconcileLocalSession,
  resetLocalAgentSessionStoreForTest,
  subscribeLocalSessionChat,
} from './localAgentSessionStore';
import {
  approveLocalAction,
  createLocalChat,
  getChatCapabilities,
  startLocalTurn,
  stopLocalChat,
} from './localAgentSuperAgentAdapter';

function makeSnapshot(overrides: Partial<LocalAgentBootstrapSnapshot> = {}): LocalAgentBootstrapSnapshot {
  return {
    mode: 'local',
    accountId: 'acc_1',
    providers: [
      {
        id: 'codex',
        label: 'Codex CLI',
        kind: 'byoa-cli',
        installed: true,
        version: '0.180.0',
        authStatus: 'ready',
        models: [{ id: 'gpt-5.3-codex', label: 'GPT-5.3 Codex' }],
      },
      {
        id: 'claude',
        label: 'Claude Code',
        kind: 'byoa-cli',
        installed: true,
        version: '2.1.358',
        authStatus: 'ready',
        models: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
      },
      {
        id: 'pi-byok',
        label: 'Pi Agent (BYOK)',
        kind: 'byok-builtin',
        installed: true,
        authStatus: 'needs-key',
        models: [],
      },
    ],
    textProviders: [],
    mediaProviders: [],
    mediaRoutingMode: 'byok-first',
    defaultMediaProviders: { image: null, video: null, audio: null },
    cloudMcp: {
      connected: false,
      endpoint: 'https://apps.open-design.ai/mcp',
      accountId: null,
      workspaceId: null,
      expiresAtMs: null,
      scope: null,
      toolCount: null,
      lastError: null,
    },
    sessions: [],
    activeTurn: null,
    legacyScan: {
      foundLegacyDir: false,
      legacyDirLabel: null,
      mediaEntries: [],
      textHints: [],
      preferredLegacyAgentId: null,
      localStorageNote: '',
      dismissed: true,
    },
    ...overrides,
  };
}

function makeSession(overrides: Partial<LocalAgentSession> = {}): LocalAgentSession {
  return {
    sessionId: 'las_test_001',
    accountKey: 'acct_1',
    title: 'New Local Agent Session',
    providerId: 'codex',
    model: 'default',
    state: 'idle',
    messageCount: 0,
    createdAtMs: 1_000,
    updatedAtMs: 1_000,
    ...overrides,
  };
}

describe('localAgentProjection', () => {
  it('maps Codex tool calls, displayText/contextTags, recognized Studio URLs, and rejects arbitrary external URLs', () => {
    expect(isLocalAgentChatId('las_abc')).toBe(true);
    expect(isLocalAgentChatId('chat_abc')).toBe(false);
    expect(extractLocalMediaRelativePath('/tmp/data/local-agent-media/las_1/img.png', 'las_1')).toBe('las_1/img.png');
    expect(extractLocalMediaRelativePath('/tmp/data/local-agent-media/las_other/img.png', 'las_1')).toBeNull();
    expect(parseRecognizedStudioUrl('https://apps.open-design.ai/design/proj_42')?.studio).toBe('design');
    expect(parseRecognizedStudioUrl('https://evil.example.com/design/proj_42')).toBeNull();
    expect(parseRecognizedStudioUrl('https://apps.open-design.ai/studios/game?game=game_123')).toMatchObject({
      studio: 'game',
      projectId: 'game_123',
    });
    expect(parseRecognizedStudioUrl('https://apps.open-design.ai/game?game=game-456')).toMatchObject({
      studio: 'game',
      projectId: 'game-456',
    });
    expect(parseRecognizedStudioUrl('https://apps.open-design.ai/studios/game/editor/game-1')).toMatchObject({
      studio: 'game',
      projectId: 'game-1',
    });
    expect(parseRecognizedStudioUrl('https://open-design.ai/studio/studios/game?game=game_123')).toMatchObject({
      studio: 'game',
      projectId: 'game_123',
    });
    expect(parseRecognizedStudioUrl('https://open-design.ai/studio/game/?game=game-456')).toMatchObject({
      studio: 'game',
      projectId: 'game-456',
    });
    expect(parseRecognizedStudioUrl('https://open-design.ai/studio/game/editor/game-1')).toMatchObject({
      studio: 'game',
      projectId: 'game-1',
    });
    expect(parseRecognizedStudioUrl('https://apps.open-design.ai/studios/game?game=../bad')).toBeNull();
    expect(parseRecognizedStudioUrl('https://apps.open-design.ai/studios/game?game=ab')).toBeNull();

    const detail: LocalAgentSessionDetail = {
      session: makeSession({ sessionId: 'las_1', title: 'Make headphones video' }),
      messages: [
        {
          messageId: 'm_user',
          sessionId: 'las_1',
          role: 'user',
          content: 'Full prompt with hidden instructions',
          displayText: 'Make headphones video',
          contextTags: [{ kind: 'mode', label: 'Motion' }],
          status: 'completed',
          createdAtMs: 1_000,
        },
        {
          messageId: 'm_asst',
          sessionId: 'las_1',
          role: 'assistant',
          content: 'Rendered your video.',
          reasoning: 'Checking ffmpeg first',
          toolCalls: [
            {
              callId: 'cmd_1',
              name: 'bash',
              category: 'command',
              command: 'ffmpeg -version',
              exitCode: 0,
              status: 'completed',
              resultSummary: 'ffmpeg version 7.1',
              route: 'local',
              startedAtMs: 1_100,
              finishedAtMs: 1_350,
            },
            {
              callId: 'file_1',
              name: 'edit_file',
              category: 'file_edit',
              status: 'completed',
              resultSummary: 'update src/scene.ts',
              route: 'local',
              startedAtMs: 1_400,
              finishedAtMs: 1_500,
            },
          ],
          artifacts: [
            {
              id: 'studio:design:proj_9',
              kind: 'studio',
              title: 'DESIGN Studio',
              studio: 'design',
              projectId: 'proj_9',
              studioUrl: 'https://apps.open-design.ai/design/proj_9',
              route: 'cloud-mcp',
            },
            {
              id: 'studio:untrusted:1',
              kind: 'studio',
              title: 'Untrusted',
              studioUrl: 'https://untrusted.example/page',
            },
            {
              id: 'media-1',
              kind: 'image',
              title: 'Render PNG',
              localPath: '/data/local-agent-media/las_1/frame.png',
              mimeType: 'image/png',
              route: 'byok-media',
              providerId: 'openai',
            },
          ],
          status: 'completed',
          createdAtMs: 1_050,
        },
      ],
    };

    const blobMap = new Map([['media-1', 'blob:https://apps.open-design.ai/media-1']]);
    const chat = localSessionDetailToSuperAgentChat(detail, { blobUrlsByArtifactId: blobMap });

    expect(chat.state).toBe('idle');
    expect(chat.messages.map(m => m.role)).toEqual(['user', 'reasoning', 'tool', 'tool', 'assistant']);
    expect(chat.messages[0]?.text).toBe('Make headphones video');
    expect(chat.messages[0]?.turnOutcome).toBe('completed');
    expect(chat.messages[0]?.contextTags).toEqual([{ kind: 'mode', label: 'Motion' }]);
    expect(chat.messages[2]?.toolEvent?.command).toBe('ffmpeg -version');
    expect(chat.messages[2]?.toolEvent?.exitCode).toBe(0);
    expect(chat.messages[2]?.toolEvent?.durationMs).toBe(250);
    expect(chat.messages[3]?.toolEvent?.fileOp).toEqual({ action: 'edit', path: 'src/scene.ts' });
    // Untrusted URL is dropped; recognized studio + blob media stay.
    expect(chat.artifacts.map(a => a.id)).toEqual(['studio:design:proj_9', 'media-1']);
    expect(chat.artifacts[0]?.kind).toBe('design-project');
    expect(chat.artifacts[1]?.kind).toBe('asset-image');
    expect(chat.artifacts[1]?.url).toBe('blob:https://apps.open-design.ai/media-1');
    expect(chat.activeArtifactId).toBe('studio:design:proj_9');
  });

  it('projects Game Studio previews from root-relative and merged-site URL forms identically', () => {
    const detail: LocalAgentSessionDetail = {
      session: makeSession({ sessionId: 'las_game', title: 'Build a game' }),
      messages: [
        {
          messageId: 'm_game',
          sessionId: 'las_game',
          role: 'assistant',
          content: 'Built the game.',
          artifacts: [
            {
              id: 'game:root-studios',
              kind: 'studio',
              title: 'Game root studios',
              studio: 'game',
              studioUrl: 'https://apps.open-design.ai/studios/game?game=game_123',
            },
            {
              id: 'game:root-game',
              kind: 'studio',
              title: 'Game root game',
              studio: 'game',
              studioUrl: 'https://open-design.ai/game/?game=game_123',
            },
            {
              id: 'game:merged-studios',
              kind: 'studio',
              title: 'Game merged studios',
              studio: 'game',
              studioUrl: 'https://open-design.ai/studio/studios/game?game=game_123',
            },
            {
              id: 'game:merged-game',
              kind: 'studio',
              title: 'Game merged game',
              studio: 'game',
              studioUrl: 'https://open-design.ai/studio/game/?game=game_123',
            },
            {
              id: 'game:untrusted',
              kind: 'studio',
              title: 'Untrusted game',
              studio: 'game',
              studioUrl: 'https://evil.example/studio/studios/game?game=game_123',
            },
          ],
          status: 'completed',
          createdAtMs: 1_000,
        },
      ],
    };

    const chat = localSessionDetailToSuperAgentChat(detail);
    expect(chat.artifacts.map(a => a.id)).toEqual([
      'game:root-studios',
      'game:root-game',
      'game:merged-studios',
      'game:merged-game',
    ]);
    expect(chat.artifacts.map(a => a.kind)).toEqual(['game-project', 'game-project', 'game-project', 'game-project']);
    expect(chat.artifacts.map(a => a.projectId)).toEqual(['game_123', 'game_123', 'game_123', 'game_123']);
  });

  it('reports local capabilities as disabled for cloud-only features', () => {
    const localCaps = getChatCapabilities('las_123');
    expect(localCaps.transport).toBe('local');
    expect(localCaps.supportsFeedback).toBe(false);
    expect(localCaps.supportsQueue).toBe(false);
    expect(localCaps.supportsCloudUpload).toBe(false);
    expect(localCaps.supportsModelSwitchInPlace).toBe(false);

    const cloudCaps = getChatCapabilities('chat_123');
    expect(cloudCaps.transport).toBe('cloud');
    expect(cloudCaps.supportsFeedback).toBe(true);
    expect(cloudCaps.supportsQueue).toBe(true);
  });
});

describe('localAgentSessionStore & localAgentSuperAgentAdapter', () => {
  const revokedUrls: string[] = [];
  let blobSeq = 0;

  beforeEach(() => {
    revokedUrls.length = 0;
    blobSeq = 0;
    resetDesktopLocalAgentForTest();
    resetLocalAgentSessionStoreForTest();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test-${++blobSeq}`);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(url => {
      revokedUrls.push(url);
    });
  });

  afterEach(() => {
    resetLocalAgentSessionStoreForTest();
    resetDesktopLocalAgentForTest();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('rejects stale streaming GET snapshots after SSE turn.completed and revokes blobs on epoch switch', async () => {
    const session = makeSession({ sessionId: 'las_race_1' });
    let sseController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();

    const staleStreamingDetail: LocalAgentSessionDetail = {
      session: { ...session, state: 'running' },
      messages: [
        { messageId: 'u1', sessionId: session.sessionId, role: 'user', content: 'Hi', status: 'completed', createdAtMs: 1_000 },
        { messageId: 'a1', sessionId: session.sessionId, role: 'assistant', content: 'Halfway...', status: 'streaming', createdAtMs: 1_001 },
      ],
    };

    let releaseDelayedGet: (() => void) | null = null;
    let getCallCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/handshake')) {
          return Response.json({ ok: true, sessionToken: 'tok_race' });
        }
        if (url.endsWith('/v1/events')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              sseController = controller;
              controller.enqueue(encoder.encode(': connected\n\n'));
            },
          });
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (url.includes('/v1/media/')) {
          return new Response(new Blob(['png'], { type: 'image/png' }), { status: 200 });
        }
        if (url.endsWith('/v1/rpc')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { capability: string };
          if (body.capability === 'localAgent.bootstrap') {
            return Response.json({ ok: true, data: makeSnapshot({ sessions: [session] }) });
          }
          if (body.capability === 'localAgent.sessions.get') {
            getCallCount += 1;
            if (getCallCount === 1) {
              return Response.json({ ok: true, data: staleStreamingDetail });
            }
            // Simulate a slow GET returning an outdated streaming state AFTER SSE already completed!
            await new Promise<void>(resolve => {
              releaseDelayedGet = resolve;
            });
            return Response.json({ ok: true, data: staleStreamingDetail });
          }
        }
        return new Response('not found', { status: 404 });
      }),
    );

    const connected = await connectDesktopLocalAgentHandshake({ port: 43210, nonce: 'n1' });
    expect(connected).toBe(true);
    expect(isDesktopLocalAgentAvailable()).toBe(true);

    const snapshots: Array<{ state: string; text: string }> = [];
    const unsubscribe = subscribeLocalSessionChat(session.sessionId, chat => {
      const asst = chat.messages.find(m => m.role === 'assistant');
      snapshots.push({ state: chat.state, text: asst?.text ?? '' });
    });

    await vi.waitFor(() => expect(getProjectedLocalChat(session.sessionId)?.state).toBe('running'));
    expect(getCallCount).toBe(1);

    // Emit delta + media artifact + turn.completed over SSE
    const pushEvent = (ev: NormalizedAgentEvent) => {
      sseController?.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
    };
    pushEvent({ type: 'text.delta', sessionId: session.sessionId, turnId: 't1', messageId: 'a1', delta: ' Done!' });
    pushEvent({
      type: 'tool.completed',
      sessionId: session.sessionId,
      turnId: 't1',
      messageId: 'a1',
      callId: 'c1',
      ok: true,
      name: 'opendesign_byok_media_generate',
      artifact: {
        id: 'art_blob_1',
        kind: 'image',
        title: 'Img',
        localPath: `/tmp/local-agent-media/${session.sessionId}/out.png`,
        mimeType: 'image/png',
      },
    });
    pushEvent({ type: 'turn.completed', sessionId: session.sessionId, turnId: 't1', messageId: 'a1' });

    await vi.waitFor(() => expect(getProjectedLocalChat(session.sessionId)?.state).toBe('idle'));
    await vi.waitFor(() => expect(getProjectedLocalChat(session.sessionId)?.artifacts[0]?.url).toBe('blob:test-1'));

    // Now release the slow GET that returned stale `status: "streaming"` — MUST NOT revert to running!
    releaseDelayedGet?.();
    await reconcileLocalSession(session.sessionId);
    const afterStaleGet = getProjectedLocalChat(session.sessionId);
    expect(afterStaleGet?.state).toBe('idle');
    expect(afterStaleGet?.messages.find(m => m.role === 'assistant')?.text).toBe('Halfway... Done!');

    // Account switch / disconnect increments epoch and revokes cached Blob URLs immediately
    const epochBefore = getDesktopLocalAgentEpoch();
    disconnectDesktopLocalAgent('account switched');
    expect(getDesktopLocalAgentEpoch()).toBe(epochBefore + 1);
    expect(isDesktopLocalAgentAvailable()).toBe(false);
    expect(revokedUrls).toContain('blob:test-1');
    expect(getLocalSessionSummariesSnapshot()).toEqual([]);

    unsubscribe();
  });

  it('handles MCP approval lifecycle: waiting card, OAuth retry after error, decline with skipCloudMcp=true, and targeted abort', async () => {
    const session = makeSession({ sessionId: 'las_mcp_1' });
    let cloudConnected = false;
    let connectAttempts = 0;
    const sentPayloads: Array<Record<string, unknown>> = [];
    const abortPayloads: Array<Record<string, unknown>> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/handshake')) {
          return Response.json({ ok: true, sessionToken: 'tok_mcp' });
        }
        if (url.endsWith('/v1/events')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new TextEncoder().encode(': connected\n\n'));
            },
          });
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (url.endsWith('/v1/rpc')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { capability: string; input?: Record<string, unknown> };
          if (body.capability === 'localAgent.bootstrap') {
            return Response.json({ ok: true, data: makeSnapshot({ sessions: [session] }) });
          }
          if (body.capability === 'localAgent.sessions.create') {
            return Response.json({ ok: true, data: session });
          }
          if (body.capability === 'localAgent.sessions.list') {
            return Response.json({ ok: true, data: [session] });
          }
          if (body.capability === 'localAgent.sessions.get') {
            return Response.json({
              ok: true,
              data: {
                session,
                messages: [
                  { messageId: 'u1', sessionId: session.sessionId, role: 'user', content: 'Build game', status: 'completed', createdAtMs: 1_000 },
                  { messageId: 'a1', sessionId: session.sessionId, role: 'assistant', content: '', status: 'aborted', createdAtMs: 1_001 },
                ],
              },
            });
          }
          if (body.capability === 'localAgent.cloudMcp.connect') {
            connectAttempts += 1;
            if (connectAttempts === 1) {
              return Response.json({
                ok: true,
                data: {
                  connected: false,
                  endpoint: 'https://apps.open-design.ai/mcp',
                  accountId: null,
                  workspaceId: null,
                  expiresAtMs: null,
                  scope: null,
                  toolCount: null,
                  lastError: 'Authorization cancelled',
                },
              });
            }
            cloudConnected = true;
            return Response.json({
              ok: true,
              data: {
                connected: true,
                endpoint: 'https://apps.open-design.ai/mcp',
                accountId: 'acc_1',
                workspaceId: 'ws_1',
                expiresAtMs: Date.now() + 3600_000,
                scope: 'mcp',
                toolCount: 16,
                lastError: null,
              },
            });
          }
          if (body.capability === 'localAgent.turn.send') {
            sentPayloads.push(body.input ?? {});
            return Response.json({
              ok: true,
              data: { turnId: 'turn_1', userMessageId: 'u1', assistantMessageId: 'a1' },
            });
          }
          if (body.capability === 'localAgent.turn.abort') {
            abortPayloads.push(body.input ?? {});
            return Response.json({ ok: true, data: { aborted: true } });
          }
        }
        return new Response('not found', { status: 404 });
      }),
    );

    await connectDesktopLocalAgentHandshake({ port: 43211, nonce: 'n2' });

    // 1. First turn while Cloud MCP disconnected -> enters native waiting state with ApprovalCard, ZERO turn.send yet
    const created = await createLocalChat({
      engine: 'codex',
      model: 'gpt-5.3-codex',
      turn: {
        requestId: 'req_1',
        text: 'Build game',
        engine: 'codex',
        model: 'gpt-5.3-codex',
      },
    });
    expect(created.conversation.state).toBe('waiting');
    expect(created.conversation.approvals).toHaveLength(1);
    expect(created.conversation.approvals[0]?.id).toBe(buildLocalMcpApprovalId(session.sessionId, 'req_1'));
    expect(sentPayloads).toHaveLength(0);

    // 2. First Approve attempt fails (user closed OAuth window) -> draft stays recoverable!
    await expect(
      approveLocalAction(session.sessionId, buildLocalMcpApprovalId(session.sessionId, 'req_1'), true),
    ).rejects.toThrow(/cancelled/i);
    expect(getPendingLocalMcpDraft(session.sessionId)).not.toBeNull();
    expect(sentPayloads).toHaveLength(0);

    // 3. Decline -> sends skipCloudMcp: true, marks declined, clears draft!
    const declinedRes = await approveLocalAction(
      session.sessionId,
      buildLocalMcpApprovalId(session.sessionId, 'req_1'),
      false,
    );
    expect(declinedRes.conversation.state).toBe('running');
    expect(hasDeclinedCloudMcp(session.sessionId)).toBe(true);
    expect(getPendingLocalMcpDraft(session.sessionId)).toBeNull();
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]?.skipCloudMcp).toBe(true);
    expect(sentPayloads[0]?.displayText).toBe('Build game');

    // 4. Stop sends targeted sessionId + turnId
    await stopLocalChat(session.sessionId);
    expect(abortPayloads).toEqual([{ sessionId: session.sessionId, turnId: 'turn_1' }]);
    expect(cloudConnected).toBe(false);

    // 5. Subsequent turn on a declined session does NOT re-prompt for MCP
    await startLocalTurn(session.sessionId, {
      requestId: 'req_2',
      text: 'Follow up locally',
      engine: 'codex',
      model: 'gpt-5.3-codex',
    });
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[1]?.skipCloudMcp).toBe(true);
  });

  it('prevents stale snapshot.activeTurn resurrection, preserves SSE-before-RPC deltas, survives media 403, and bypasses pre-abort GET coalescing', async () => {
    const session = makeSession({ sessionId: 'las_p0p1_1', title: 'New Local Agent Session' });
    let sseController: ReadableStreamDefaultController<Uint8Array> | null = null;
    const encoder = new TextEncoder();
    const pushEvent = (ev: NormalizedAgentEvent) => {
      sseController?.enqueue(encoder.encode(`data: ${JSON.stringify(ev)}\n\n`));
    };

    let releasePreAbortGet: (() => void) | null = null;
    let getPhase: 'boot-running' | 'boot-done' | 'pre-abort-slow' | 'post-abort' = 'boot-running';
    const futureTs = Date.now() + 10_000;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/handshake')) {
          return Response.json({ ok: true, sessionToken: 'tok_p0p1' });
        }
        if (url.endsWith('/v1/events')) {
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              sseController = controller;
              controller.enqueue(encoder.encode(': connected\n\n'));
            },
          });
          return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
        }
        if (url.includes('/v1/media/missing.png')) {
          return new Response('Forbidden', { status: 403 });
        }
        if (url.endsWith('/v1/rpc')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { capability: string };
          if (body.capability === 'localAgent.bootstrap') {
            return Response.json({
              ok: true,
              data: makeSnapshot({
                cloudMcp: {
                  connected: true,
                  endpoint: 'https://apps.open-design.ai/mcp',
                  accountId: 'acc_1',
                  workspaceId: 'ws_1',
                  expiresAtMs: Date.now() + 3600_000,
                  scope: 'mcp',
                  toolCount: 10,
                  lastError: null,
                },
                sessions: [{ ...session, state: 'running', lastTurnId: 'msg_boot_1' }],
                activeTurn: {
                  sessionId: session.sessionId,
                  turnId: 'turn_boot_1',
                  messageId: 'msg_boot_1',
                  phase: 'running',
                },
              }),
            });
          }
          if (body.capability === 'localAgent.sessions.list') {
            return Response.json({ ok: true, data: [session] });
          }
          if (body.capability === 'localAgent.turn.send') {
            // Simulate daemon emitting SSE turn.started + text.delta + turn.completed BEFORE RPC resolves!
            pushEvent({
              type: 'turn.started',
              sessionId: session.sessionId,
              turnId: 'turn_fast_2',
              messageId: 'msg_fast_2',
              providerId: 'codex',
            });
            pushEvent({
              type: 'text.delta',
              sessionId: session.sessionId,
              turnId: 'turn_fast_2',
              messageId: 'msg_fast_2',
              delta: 'Fast SSE reply',
            });
            pushEvent({
              type: 'turn.completed',
              sessionId: session.sessionId,
              turnId: 'turn_fast_2',
              messageId: 'msg_fast_2',
            });
            await new Promise(r => setTimeout(r, 15));
            return Response.json({
              ok: true,
              data: { turnId: 'turn_fast_2', userMessageId: 'u_fast_2', assistantMessageId: 'msg_fast_2' },
            });
          }
          if (body.capability === 'localAgent.turn.abort') {
            getPhase = 'post-abort';
            return Response.json({ ok: true, data: { aborted: true } });
          }
          if (body.capability === 'localAgent.sessions.get') {
            if (getPhase === 'boot-running') {
              return Response.json({
                ok: true,
                data: {
                  session: { ...session, state: 'running' },
                  messages: [
                    { messageId: 'u_boot', sessionId: session.sessionId, role: 'user', content: 'boot', status: 'completed', createdAtMs: 1_000 },
                    { messageId: 'msg_boot_1', sessionId: session.sessionId, role: 'assistant', content: 'working', status: 'streaming', createdAtMs: 1_001 },
                  ],
                },
              });
            }
            if (getPhase === 'boot-done') {
              return Response.json({
                ok: true,
                data: {
                  session: { ...session, state: 'idle' },
                  messages: [
                    { messageId: 'u_boot', sessionId: session.sessionId, role: 'user', content: 'boot', status: 'completed', createdAtMs: 1_000 },
                    { messageId: 'msg_boot_1', sessionId: session.sessionId, role: 'assistant', content: 'working', status: 'completed', createdAtMs: 1_001 },
                  ],
                },
              });
            }
            if (getPhase === 'pre-abort-slow') {
              await new Promise<void>(resolve => {
                releasePreAbortGet = resolve;
              });
              return Response.json({
                ok: true,
                data: {
                  session: { ...session, state: 'running' },
                  messages: [
                    { messageId: 'u_boot', sessionId: session.sessionId, role: 'user', content: 'boot', status: 'completed', createdAtMs: 1_000 },
                    { messageId: 'msg_boot_1', sessionId: session.sessionId, role: 'assistant', content: 'working', status: 'completed', createdAtMs: 1_001 },
                    { messageId: 'u_fast_2', sessionId: session.sessionId, role: 'user', content: 'Quick question', status: 'completed', createdAtMs: futureTs - 200 },
                    { messageId: 'msg_fast_2', sessionId: session.sessionId, role: 'assistant', content: 'Fast SSE reply', status: 'completed', createdAtMs: futureTs - 100 },
                    { messageId: 'msg_abort_3', sessionId: session.sessionId, role: 'assistant', content: '', status: 'streaming', createdAtMs: futureTs },
                  ],
                },
              });
            }
            // Fresh post-abort GET
            return Response.json({
              ok: true,
              data: {
                session: { ...session, state: 'cancelled' },
                messages: [
                  { messageId: 'u_boot', sessionId: session.sessionId, role: 'user', content: 'boot', status: 'completed', createdAtMs: 1_000 },
                  { messageId: 'msg_boot_1', sessionId: session.sessionId, role: 'assistant', content: 'working', status: 'completed', createdAtMs: 1_001 },
                  { messageId: 'u_fast_2', sessionId: session.sessionId, role: 'user', content: 'Quick question', status: 'completed', createdAtMs: futureTs - 200 },
                  { messageId: 'msg_fast_2', sessionId: session.sessionId, role: 'assistant', content: 'Fast SSE reply', status: 'completed', createdAtMs: futureTs - 100 },
                  { messageId: 'msg_abort_3', sessionId: session.sessionId, role: 'assistant', content: '', status: 'aborted', createdAtMs: futureTs },
                ],
              },
            });
          }
        }
        return new Response('not found', { status: 404 });
      }),
    );

    await connectDesktopLocalAgentHandshake({ port: 43212, nonce: 'n3' });
    const unsub = subscribeLocalSessionChat(session.sessionId, () => {});
    await vi.waitFor(() => expect(getProjectedLocalChat(session.sessionId)?.state).toBe('running'));

    // 1. Complete boot turn via SSE, then trigger partial snapshot update via listDesktopLocalSessions().
    //    MUST NOT resurrect stale bootstrap activeTurn!
    getPhase = 'boot-done';
    pushEvent({ type: 'turn.completed', sessionId: session.sessionId, turnId: 'turn_boot_1', messageId: 'msg_boot_1' });
    await vi.waitFor(() => expect(getProjectedLocalChat(session.sessionId)?.state).toBe('idle'));
    await listDesktopLocalSessions();
    expect(getProjectedLocalChat(session.sessionId)?.state).toBe('idle');

    // 2. HTTP 403 on missing media file MUST NOT revoke the daemon connection!
    const missingBlob = await fetchDesktopLocalMediaBlobUrl('missing.png');
    expect(missingBlob).toBeNull();
    expect(isDesktopLocalAgentAvailable()).toBe(true);

    // 3. SSE-before-RPC-response race: applyOptimisticTurnStart MUST preserve streamed content and terminal idle state!
    const fastRes = await startLocalTurn(session.sessionId, {
      requestId: 'req_fast',
      text: 'Quick question',
      engine: 'codex',
      model: 'gpt-5.3-codex',
    });
    expect(fastRes.conversation.state).toBe('idle');
    expect(fastRes.conversation.messages.some(m => m.role === 'assistant' && m.text === 'Fast SSE reply')).toBe(true);

    // 4. Stale pre-abort GET coalescing: stopLocalChat uses forceFresh and ignores older streaming GET!
    getPhase = 'pre-abort-slow';
    const slowGetPromise = reconcileLocalSession(session.sessionId);
    const stopped = await stopLocalChat(session.sessionId);
    expect(stopped.conversation.state).toBe('cancelled');
    releasePreAbortGet?.();
    await slowGetPromise;
    expect(getProjectedLocalChat(session.sessionId)?.state).toBe('cancelled');

    unsub();
  });

  it('keeps user.createdAt strictly before assistant/artifact timestamps and dispatches motion:account-changed on Cloud MCP connect', async () => {
    const session = makeSession({ sessionId: 'las_ts_order_1' });
    let accountChangedCount = 0;
    const onAccountChanged = () => {
      accountChangedCount += 1;
    };
    const unsubscribeAccountChanged = subscribeStudioWindowEvent('motion:account-changed', onAccountChanged);

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/v1/handshake')) {
          return Response.json({ ok: true, sessionToken: 'tok_ts' });
        }
        if (url.endsWith('/v1/events')) {
          return new Response(new ReadableStream({ start() {} }), {
            status: 200,
            headers: { 'content-type': 'text/event-stream' },
          });
        }
        if (url.endsWith('/v1/rpc')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as { capability: string };
          if (body.capability === 'localAgent.bootstrap') {
            return Response.json({ ok: true, data: makeSnapshot({ sessions: [session] }) });
          }
          if (body.capability === 'localAgent.cloudMcp.connect') {
            return Response.json({
              ok: true,
              data: {
                connected: true,
                endpoint: 'https://apps.open-design.ai/mcp',
                accountId: 'acc_1',
                workspaceId: 'ws_1',
                expiresAtMs: Date.now() + 3600_000,
                scope: 'mcp',
                toolCount: 12,
                lastError: null,
              },
            });
          }
        }
        return new Response('not found', { status: 404 });
      }),
    );

    try {
      await connectDesktopLocalAgentHandshake({ port: 43215, nonce: 'n5' });
      const status = await connectDesktopCloudMcp();
      expect(status.connected).toBe(true);
      expect(accountChangedCount).toBe(1);

      // Even if a daemon message has an inverted timestamp (assistant < user), projection clamps artifact >= user + 1
      const projected = localSessionDetailToSuperAgentChat({
        session,
        messages: [
          { messageId: 'u1', sessionId: session.sessionId, role: 'user', content: 'Turn 1 ideas', status: 'completed', createdAtMs: 1_000 },
          { messageId: 'a1', sessionId: session.sessionId, role: 'assistant', content: 'Here are 3 ideas', status: 'completed', createdAtMs: 5_000 },
          { messageId: 'u2', sessionId: session.sessionId, role: 'user', content: '1', status: 'completed', createdAtMs: 10_000 },
          {
            messageId: 'a2',
            sessionId: session.sessionId,
            role: 'assistant',
            content: 'Building idea 1',
            artifacts: [
              {
                id: 'studio:design:proj_new_year',
                kind: 'studio',
                title: 'DESIGN Studio',
                studio: 'design',
                projectId: 'proj_new_year',
                studioUrl: 'https://apps.open-design.ai/design/proj_new_year',
              },
            ],
            status: 'streaming',
            createdAtMs: 9_950,
          },
        ],
      });
      const turn2User = projected.messages.find(m => m.id === 'u2')!;
      const turn2Asst = projected.messages.find(m => m.id === 'a2')!;
      const designArt = projected.artifacts[0]!;
      expect(turn2Asst.createdAt).toBeGreaterThan(turn2User.createdAt);
      expect(designArt.createdAt).toBeGreaterThan(turn2User.createdAt);
    } finally {
      unsubscribeAccountChanged();
    }
  });
});
