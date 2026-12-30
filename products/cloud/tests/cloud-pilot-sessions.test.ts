import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { SessionConfig } from '@powerformer-internal/pilot-sdk';
import { setMotionProjectLookup } from '../gateway/cloud/motion-projects.ts';
import { createPilotClient } from '../gateway/cloud/pilot/client.ts';
import { PILOT_MESSAGES, runPilotTurn } from '../gateway/cloud/pilot/run.ts';
import { buildPilotInstructions, PILOT_INSTRUCTIONS_MAX_BYTES, PILOT_INSTRUCTIONS_VERSION } from '../gateway/cloud/pilot/instructions.ts';
import {
  configuredPilotSkills,
  createPilotSessions,
  DEFAULT_PILOT_SKILLS_RESOURCE_ID,
  PILOT_SESSION_RESTARTED_NOTICE,
  pilotMcpUrl,
  pilotSkillsKey,
  PilotSessionError,
  type PilotSessionGame,
  type PilotSessionsClient,
  type PilotSessionsDeps,
  type PilotTurn,
} from '../gateway/cloud/pilot/sessions.ts';
import { resolveCloudTurnClarification } from '../gateway/cloud/pilot/input.ts';
import { setBundledPilotSkills } from '../shared/pilot-bundled-skills.ts';
import { RuntimeEnv } from '../shared/runtime-env.ts';
import { projectMountPath } from '../shared/agent-projects.ts';
import { memoryChatProjectStore } from '../gateway/chat-project-bindings.ts';
import type { ChatProjectStore } from '../src/contracts/agent-chat-projects.ts';
import type { SuperAgentChat, SuperAgentMessage } from '../shared/super-agent.ts';

class SdkLikeError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

type ProjectInput = { shelfProjectId: string; name: string; access: 'rw' | 'ro'; remount?: boolean };
type MountConfig = SessionConfig & { projects?: ProjectInput[] };
type CreateCall = { requestId: string; config: MountConfig; recorded?: string; threadIdAtCall?: string };

function mounted(input: ProjectInput) {
  const path = projectMountPath(input.name, input.access);
  return {
    name: input.name, shelfProjectId: input.shelfProjectId, path, mountPath: path.slice(0, -1),
    access: input.access, mode: input.access, writable: input.access === 'rw',
  };
}

/** A Pilot stand-in that deduplicates session creation by request ID, as Pilot does. */
function fakePilot() {
  const sessions = new Map<string, { id: string; config: MountConfig; mounts?: ProjectInput[] }>();
  const calls: CreateCall[] = [];
  const mountCalls: { sessionId: string; input: ProjectInput }[] = [];
  const failures: (string | Error)[] = [];
  const mountFailures: string[] = [];
  const find = (sessionId: string) => [...sessions.values()].find(entry => entry.id === sessionId);
  let chat: SuperAgentChat | undefined;
  const client = {
    createSession(config: MountConfig, requestId?: string) {
      const id = requestId!;
      return {
        requestId: id,
        execute: async (signal?: AbortSignal) => {
          calls.push({ requestId: id, config, recorded: chat?.remote?.session?.pendingRequestId, threadIdAtCall: chat?.threadId });
          const failure = failures.shift();
          if (failure instanceof Error) throw failure;
          if (failure === 'hang') {
            await new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new SdkLikeError('aborted'))));
          }
          if (failure === 'lost') {
            // Pilot created the session but the answer never arrived.
            if (!sessions.has(id)) sessions.set(id, { id: `session-${sessions.size + 1}`, config });
            throw new SdkLikeError('result_uncertain');
          }
          if (failure) throw new SdkLikeError(failure);
          const existing = sessions.get(id);
          if (existing && JSON.stringify(existing.config) !== JSON.stringify(config)) throw new SdkLikeError('request_conflict');
          if (!existing) sessions.set(id, { id: `session-${sessions.size + 1}`, config });
          return { sessionId: sessions.get(id)!.id };
        },
      };
    },
    async getSession(sessionId: string) {
      const session = find(sessionId);
      if (!session) throw new SdkLikeError('not_found');
      const projects = [...(session.config.projects ?? []), ...(session.mounts ?? [])];
      return { sessionId, createdBy: null, state: 'idle' as const, reason: null, queuedInput: false, mounts: projects.map(mounted), skills: [] };
    },
    async mountProject(sessionId: string, input: ProjectInput) {
      mountCalls.push({ sessionId, input });
      const failure = mountFailures.shift();
      if (failure) throw new SdkLikeError(failure);
      const session = find(sessionId);
      if (!session) throw new SdkLikeError('not_found');
      const { remount: _remount, ...mount } = input;
      session.mounts = [...(session.mounts ?? []).filter(item => item.name !== mount.name), mount];
      return mounted(mount);
    },
    sendInput() { throw new Error('not used'); },
    cancel() { throw new Error('not used'); },
    updateSettings() { throw new Error('not used'); },
    getInput() { throw new Error('not used'); },
    waitForInput() { throw new Error('not used'); },
    events() { throw new Error('not used'); },
    readHistory() { throw new Error('not used'); },
  } satisfies PilotSessionsClient;
  return { client, calls, mountCalls, failures, mountFailures, sessions, watch(value: SuperAgentChat) { chat = value; } };
}

function message(id: string, role: SuperAgentMessage['role'], text: string, gameId?: string): SuperAgentMessage {
  return {
    id,
    role,
    text,
    createdAt: 1,
    ...(gameId ? { attachments: [{ id: gameId, kind: 'game-project', title: 'Game' }] } : {}),
  };
}

function newChat(): SuperAgentChat {
  return {
    id: 'chat-1',
    title: 'Chat',
    engine: 'pilot',
    model: 'vela/claude-haiku-5.5',
    permissionMode: 'default',
    createdAt: 1,
    updatedAt: 1,
    state: 'running',
    messages: [],
    artifacts: [],
    approvals: [],
  } as SuperAgentChat;
}

/** Adds a user message to the conversation and returns the turn that starts with it. */
function userTurn(chat: SuperAgentChat, id: string, text: string, gameId?: string): PilotTurn {
  chat.messages.push(message(id, 'user', text, gameId));
  return { chat, turnUserMessageId: id };
}

const OWN_GAMES = new Set(['game-a', 'game-b']);

function setup(overrides: Partial<PilotSessionsDeps> = {}) {
  const pilot = fakePilot();
  const chat = newChat();
  pilot.watch(chat);
  const persisted: string[] = [];
  const logs: { message: string; detail: Record<string, unknown> }[] = [];
  const projects: ChatProjectStore = overrides.projects ?? memoryChatProjectStore();
  const sessions = createPilotSessions({
    workspaceDir: '/unused',
    projects,
    persist: async turn => { persisted.push(JSON.stringify(turn.chat.remote ?? null)); },
    client: () => pilot.client,
    locateGame: async (gameId): Promise<PilotSessionGame> => {
      if (!OWN_GAMES.has(gameId)) throw Object.assign(new Error('Game not found'), { status: 404 });
      return { gameId };
    },
    log: (message, detail) => logs.push({ message, detail }),
    ...overrides,
  });
  return { pilot, chat, sessions, persisted, logs, projects };
}

/** A session as returned, with the project records' timestamps left out. */
function plain(session: { projects: { addedAt: number }[] }) {
  return { ...session, projects: session.projects.map(({ addedAt: _addedAt, ...project }) => project) };
}

/** Session dependencies for another session manager on the same Pilot and conversation. */
function sessionDeps(fixture: ReturnType<typeof setup>): PilotSessionsDeps {
  return {
    workspaceDir: '/unused',
    projects: fixture.projects,
    persist: async () => {},
    client: () => fixture.pilot.client,
    locateGame: async gameId => ({ gameId }),
    log: (message, detail) => fixture.logs.push({ message, detail }),
  };
}

async function rejectsWith(promise: Promise<unknown>, code: string) {
  await assert.rejects(promise, (error: unknown) => {
    assert.ok(error instanceof PilotSessionError);
    assert.equal(error.code, code);
    return true;
  });
}

describe('Pilot session management', () => {
  it('does not ask Pilot for a session when the request ID could not be stored (OPEND-6664)', async () => {
    const saveFailed = Object.assign(new Error('The conversation could not be saved.'), { code: 'CONVERSATION_SAVE_FAILED' });
    const { pilot, chat, sessions } = setup({ record: async () => { throw saveFailed; } });
    await assert.rejects(sessions.ensureSession(userTurn(chat, 'm1', 'Make a snake game', 'game-a')), saveFailed);
    assert.equal(pilot.calls.length, 0);
  });

  it('creates a session on the first turn and reuses it on the next', async () => {
    const { pilot, chat, sessions, logs } = setup();
    const first = await sessions.ensureSession(userTurn(chat, 'm1', 'Make a snake game', 'game-a'));
    assert.deepEqual(plain(first), { sessionId: 'session-1', fresh: true, game: { gameId: 'game-a' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }] });
    assert.equal(chat.threadId, 'session-1');
    assert.deepEqual(chat.remote?.session, {
      seq: 1, gameId: 'game-a', modelProvider: 'vela', modelId: 'claude-haiku-5.5', instructionsVersion: PILOT_INSTRUCTIONS_VERSION, mounts: [],
    });
    assert.equal(pilot.calls[0].requestId, 'og-chat:chat-1:1');
    assert.equal(pilot.calls[0].config.modelProvider, 'vela');
    assert.equal(pilot.calls[0].config.modelId, 'claude-haiku-5.5');
    assert.doesNotMatch(pilot.calls[0].config.instructions, /game-a/);

    const second = await sessions.ensureSession(userTurn(chat, 'm2', 'Make it faster'));
    assert.deepEqual(plain(second), { sessionId: 'session-1', fresh: false, game: { gameId: 'game-a' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }] });
    assert.equal(pilot.calls.length, 1);
    assert.equal(pilot.sessions.size, 1);
    assert.deepEqual(logs.map(item => [item.message, item.detail.reason, item.detail.seq]), [['Pilot session created', 'first', 1]]);
    assert.ok(!JSON.stringify(logs).includes('ticket'));
  });

  it('records the create request in the conversation before calling Pilot', async () => {
    const { pilot, chat, sessions, persisted } = setup();
    await sessions.ensureSession(userTurn(chat, 'm1', 'Hi'));
    assert.equal(pilot.calls[0].recorded, 'og-chat:chat-1:1');
    assert.equal(pilot.calls[0].threadIdAtCall, undefined);
    assert.match(persisted[0], /"pendingRequestId":"og-chat:chat-1:1"/);
    assert.doesNotMatch(persisted.at(-1)!, /pendingRequestId/);
  });

  it('retries a create with an uncertain result using the same request, without a second session', async () => {
    const { pilot, chat, sessions } = setup();
    pilot.failures.push('lost');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'game-a')), 'pilot_unavailable');
    assert.equal(chat.threadId, undefined);
    assert.equal(chat.remote?.session?.pendingRequestId, 'og-chat:chat-1:1');

    const retried = await sessions.ensureSession(userTurn(chat, 'm2', 'Hi again'));
    assert.equal(pilot.calls[1].requestId, 'og-chat:chat-1:1');
    assert.equal(retried.sessionId, 'session-1');
    assert.equal(retried.fresh, true);
    assert.equal(pilot.sessions.size, 1);
    assert.equal(chat.remote?.session?.pendingRequestId, undefined);
  });

  it('gives up creating after the deadline and keeps the request for the next turn', async () => {
    const { pilot, chat, sessions } = setup({ deadlineMs: 20 });
    pilot.failures.push('hang');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'pilot_unavailable');
    assert.equal(chat.remote?.session?.pendingRequestId, 'og-chat:chat-1:1');
    assert.equal(chat.threadId, undefined);
  });

  it('mounts every Shelf project of the conversation and resends an uncertain create with the same mounts', async () => {
    const shelf: Record<string, string> = { 'game-a': 'shelf-a', 'game-b': 'shelf-b' };
    const { pilot, chat, sessions, projects } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: shelf[gameId] }) });
    await projects.add(chat.id, { studio: 'game', projectId: 'game-b', shelfProjectId: 'shelf-b', access: 'ro' });
    pilot.failures.push('lost');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a')), 'pilot_unavailable');
    const retry = await sessions.ensureSession(userTurn(chat, 'm2', 'Retry'));
    assert.equal(retry.sessionId, 'session-1');
    const expected = [
      { shelfProjectId: 'shelf-b', name: 'game-b', access: 'ro' },
      { shelfProjectId: 'shelf-a', name: 'game-a', access: 'rw' },
    ];
    assert.deepEqual(pilot.calls.map(call => [call.requestId, call.config.projects]), [
      ['og-chat:chat-1:1', expected],
      ['og-chat:chat-1:1', expected],
    ]);
    assert.equal('project' in pilot.calls[0].config, false);
    assert.deepEqual(chat.remote?.session?.mounts, [
      { projectId: 'game-b', shelfProjectId: 'shelf-b', access: 'ro' },
      { projectId: 'game-a', shelfProjectId: 'shelf-a', access: 'rw' },
    ]);
  });

  it('mounts projects the conversation takes on into the running session instead of starting a new one', async () => {
    const shelf: Record<string, string> = { 'game-a': 'shelf-a', 'game-b': 'shelf-b' };
    const { pilot, chat, sessions, projects } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: shelf[gameId] }) });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
    await projects.add(chat.id, { studio: 'game', projectId: 'game-c', shelfProjectId: 'shelf-c', access: 'ro' });

    const switched = await sessions.ensureSession(userTurn(chat, 'm2', 'Now this one', 'game-b'));
    assert.equal(switched.sessionId, 'session-1');
    assert.equal(switched.fresh, false);
    assert.deepEqual(switched.game, { gameId: 'game-b', shelfProjectId: 'shelf-b' });
    assert.deepEqual(pilot.mountCalls, [
      { sessionId: 'session-1', input: { shelfProjectId: 'shelf-c', name: 'game-c', access: 'ro' } },
      { sessionId: 'session-1', input: { shelfProjectId: 'shelf-b', name: 'game-b', access: 'rw' } },
    ]);
    assert.equal(pilot.calls.length, 1);
    assert.equal(chat.remote?.session?.gameId, 'game-b');
    assert.equal(chat.remote?.session?.shelfProjectId, 'shelf-b');
    assert.deepEqual(chat.remote?.session?.mounts?.map(mount => mount.projectId), ['game-a', 'game-c', 'game-b']);

    await sessions.ensureSession(userTurn(chat, 'm3', 'Back to the first', 'game-a'));
    assert.equal(pilot.mountCalls.length, 2);
    assert.equal(chat.remote?.session?.gameId, 'game-a');
  });

  it('mounts the attachments project of a conversation without a game read-only, again on each turn, and keeps it in a new session (OPEND-6562)', async () => {
    const { pilot, chat, sessions, projects } = setup();
    const first = await sessions.ensureSession(userTurn(chat, 'm1', 'What is in this picture?'));
    assert.equal(first.game, undefined);
    await sessions.mountAttachments(userTurn(chat, 'm1b', ''), first, 'shelf-chat');
    assert.deepEqual(pilot.mountCalls, [{ sessionId: 'session-1', input: { shelfProjectId: 'shelf-chat', name: '_attachments', access: 'ro' } }]);
    assert.deepEqual(chat.remote?.session?.mounts, [{ projectId: '_attachments', shelfProjectId: 'shelf-chat', access: 'ro' }]);
    assert.deepEqual(await projects.list(chat.id), [], 'the attachments project is not one of the conversation\'s projects');

    // A later turn keeps the session and mounts the project again, so the read-only mount shows the new files.
    const second = await sessions.ensureSession(userTurn(chat, 'm2', 'And this one?'));
    assert.equal(second.sessionId, 'session-1');
    await sessions.mountAttachments(userTurn(chat, 'm2b', ''), second, 'shelf-chat');
    assert.deepEqual(pilot.mountCalls[1].input, { shelfProjectId: 'shelf-chat', name: '_attachments', access: 'ro', remount: true });
    assert.equal(chat.remote?.session?.mounts?.length, 1);

    // A new session of the conversation mounts it from the start.
    chat.threadId = undefined;
    const third = await sessions.ensureSession(userTurn(chat, 'm3', 'Start over'));
    assert.equal(third.sessionId, 'session-2');
    assert.deepEqual(pilot.calls.at(-1)?.config.projects, [{ shelfProjectId: 'shelf-chat', name: '_attachments', access: 'ro' }]);
  });

  it('mounts the attachments project again over a mount the record lost, and reports a mount Pilot refuses (OPEND-6562)', async () => {
    const { pilot, chat, sessions } = setup();
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Look'));
    pilot.mountFailures.push('mount_conflict');
    await sessions.mountAttachments(userTurn(chat, 'm1b', ''), session, 'shelf-chat');
    assert.deepEqual(pilot.mountCalls.map(call => call.input.remount ?? false), [false, true]);
    assert.deepEqual(chat.remote?.session?.mounts, [{ projectId: '_attachments', shelfProjectId: 'shelf-chat', access: 'ro' }]);

    pilot.mountFailures.push('unavailable');
    await rejectsWith(sessions.mountAttachments(userTurn(chat, 'm2', ''), session, 'shelf-chat'), 'pilot_unavailable');

    // not_found while Pilot still has the session (a project it cannot find) keeps the session.
    pilot.mountFailures.push('not_found');
    await rejectsWith(sessions.mountAttachments(userTurn(chat, 'm3', ''), session, 'shelf-chat'), 'pilot_unavailable');

    // Pilot no longer has the session: the caller is told so, to start a new one.
    pilot.sessions.clear();
    await rejectsWith(sessions.mountAttachments(userTurn(chat, 'm4', ''), session, 'shelf-chat'), 'session_missing');
  });

  it('remounts a warm writable game slot without force and degrades cleanly on dirty conflicts (OPEND-8585)', async () => {
    const { pilot, chat, sessions } = setup({
      locateGame: async gameId => ({ gameId, shelfProjectId: `shelf-${gameId}` }),
    });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Play', 'game-a'));
    const mount = { projectId: 'game-a', shelfProjectId: 'shelf-game-a', access: 'rw' as const };
    await sessions.remountProject!(userTurn(chat, 'm2', 'Attach'), session, mount);
    assert.deepEqual(pilot.mountCalls[0], {
      sessionId: 'session-1',
      input: { shelfProjectId: 'shelf-game-a', name: 'game-a', access: 'rw', remount: true },
    });
    assert.equal('force' in pilot.mountCalls[0].input, false, 'remountProject must never pass force');

    // Dirty slot refusal (409 mount_conflict / open_write_handles) or transient unavailable must be non-fatal.
    pilot.mountFailures.push('mount_conflict', 'open_write_handles', 'unavailable');
    await sessions.remountProject!(userTurn(chat, 'm3', 'Dirty 1'), session, mount);
    await sessions.remountProject!(userTurn(chat, 'm4', 'Dirty 2'), session, mount);
    await sessions.remountProject!(userTurn(chat, 'm5', 'Transient'), session, mount);
    assert.equal(pilot.mountCalls.length, 4);
    assert.ok(pilot.mountCalls.every(call => !('force' in call.input)));

    // Missing session still throws session_missing so runPilotTurn rebuilds it cleanly.
    pilot.sessions.clear();
    await rejectsWith(sessions.remountProject!(userTurn(chat, 'm6', 'Gone'), session, mount), 'session_missing');
  });

  it('mounts every project read-only for a person who can no longer write, keeping the table as recorded (OPEND-6489)', async () => {
    const { pilot, chat, sessions, projects } = setup({
      locateGame: async gameId => ({ gameId, shelfProjectId: `shelf-${gameId}` }),
      canWrite: async () => false,
    });
    await projects.add(chat.id, { studio: 'game', projectId: 'game-b', shelfProjectId: 'shelf-game-b', access: 'rw' });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Look', 'game-a'));
    assert.deepEqual(pilot.calls[0].config.projects, [
      { shelfProjectId: 'shelf-game-b', name: 'game-b', access: 'ro' },
      { shelfProjectId: 'shelf-game-a', name: 'game-a', access: 'ro' },
    ]);
    assert.deepEqual(session.projects.map(project => project.access), ['ro', 'ro']);
    assert.deepEqual((await projects.list(chat.id)).map(project => project.access), ['rw', 'rw']);
  });

  it('replaces the session when the person loses or regains write access, since a mount cannot change (OPEND-6489)', async () => {
    let writable = true;
    const { pilot, chat, sessions } = setup({
      locateGame: async gameId => ({ gameId, shelfProjectId: `shelf-${gameId}` }),
      canWrite: async () => writable,
    });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
    writable = false;
    const readOnly = await sessions.ensureSession(userTurn(chat, 'm2', 'Again'));
    assert.equal(readOnly.sessionId, 'session-2');
    assert.equal(readOnly.fresh, true);
    assert.deepEqual(chat.remote?.session?.mounts, [{ projectId: 'game-a', shelfProjectId: 'shelf-game-a', access: 'ro' }]);
    const kept = await sessions.ensureSession(userTurn(chat, 'm3', 'Still looking'));
    assert.equal(kept.sessionId, 'session-2');
    writable = true;
    const restored = await sessions.ensureSession(userTurn(chat, 'm4', 'Edit again'));
    assert.equal(restored.sessionId, 'session-3');
    assert.deepEqual(pilot.calls.at(-1)?.config.projects, [{ shelfProjectId: 'shelf-game-a', name: 'game-a', access: 'rw' }]);
    assert.deepEqual(pilot.mountCalls, []);
  });

  it('does not start a session when write access cannot be checked', async () => {
    const { pilot, chat, sessions } = setup({ canWrite: async () => { throw new Error('database down'); } });
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a')), 'pilot_unavailable');
    assert.equal(pilot.calls.length, 0);
  });

  it('records a game the Agent created and mounted during a turn instead of mounting it again (OPEND-6489)', async () => {
    const { pilot, chat, sessions, projects } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: `shelf-${gameId}` }) });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Make a new game', 'game-a'));
    // What `createGame` does from the MCP process: records the game, then mounts it into the running session.
    await projects.add(chat.id, { studio: 'game', projectId: 'game-new', shelfProjectId: 'shelf-new', access: 'rw' });
    await pilot.client.mountProject('session-1', { shelfProjectId: 'shelf-new', name: 'game-new', access: 'rw' });

    const next = await sessions.ensureSession(userTurn(chat, 'm2', 'Tweak it'));
    assert.equal(next.sessionId, 'session-1');
    assert.equal(next.fresh, false);
    assert.equal(pilot.mountCalls.length, 1, 'the game is not mounted a second time');
    assert.deepEqual(chat.remote?.session?.mounts, [
      { projectId: 'game-a', shelfProjectId: 'shelf-game-a', access: 'rw' },
      { projectId: 'game-new', shelfProjectId: 'shelf-new', access: 'rw' },
    ]);
    await sessions.ensureSession(userTurn(chat, 'm3', 'Again'));
    assert.equal(pilot.mountCalls.length, 1);
  });

  it('mounts a game once it has a Shelf project', async () => {
    const shelf: Record<string, string | undefined> = { 'game-a': undefined };
    const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, ...(shelf[gameId] ? { shelfProjectId: shelf[gameId] } : {}) }) });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
    assert.deepEqual(chat.remote?.session?.mounts, []);
    shelf['game-a'] = 'shelf-a';
    const session = await sessions.ensureSession(userTurn(chat, 'm2', 'Again'));
    assert.equal(session.fresh, false);
    assert.deepEqual(session.projects.map(project => project.shelfProjectId), ['shelf-a']);
    assert.deepEqual(pilot.mountCalls.map(call => call.input), [{ shelfProjectId: 'shelf-a', name: 'game-a', access: 'rw' }]);
  });

  it('keeps the session when a mid-session mount fails and retries the mount on the next turn', async () => {
    const shelf: Record<string, string> = { 'game-a': 'shelf-a', 'game-b': 'shelf-b' };
    const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: shelf[gameId] }) });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
    pilot.mountFailures.push('internal');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm2', 'Other', 'game-b')), 'pilot_unavailable');
    assert.equal(chat.threadId, 'session-1');
    assert.deepEqual(chat.remote?.session?.mounts?.map(mount => mount.projectId), ['game-a']);

    const retried = await sessions.ensureSession(userTurn(chat, 'm3', 'Other', 'game-b'));
    assert.equal(retried.sessionId, 'session-1');
    assert.deepEqual(chat.remote?.session?.mounts?.map(mount => mount.projectId), ['game-a', 'game-b']);
  });

  it('remounts every project in a new session when Pilot lost the mounts it reported', async () => {
    const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: `shelf-${gameId}` }) });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
    pilot.sessions.get('og-chat:chat-1:1')!.config.projects = [];
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm2', 'Again')), 'project_binding_unverified');
    assert.equal(chat.threadId, undefined);
    const rebuilt = await sessions.ensureSession(userTurn(chat, 'm3', 'Again'));
    assert.equal(rebuilt.sessionId, 'session-2');
    assert.deepEqual(pilot.calls.at(-1)!.config.projects, [{ shelfProjectId: 'shelf-game-a', name: 'game-a', access: 'rw' }]);
  });

  it('confirms project binding from #1630 status.mounts and legacy status.project while rejecting mismatched, read-only, or empty mounts (OPEND-6605)', async () => {
    // 1. #1630 status.mounts with matching writable project mount passes
    {
      const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-a' }) });
      const origGetSession = pilot.client.getSession.bind(pilot.client);
      pilot.client.getSession = async sessionId => {
        const base = await origGetSession(sessionId);
        return { ...base, mounts: [mounted({ name: 'game-a', shelfProjectId: 'shelf-a', access: 'rw' })] };
      };
      const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
      assert.equal(session.sessionId, 'session-1');
    }

    // 2. Legacy status.project.shelfProjectId (without status.mounts) passes for a single writable project
    {
      const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-a' }) });
      pilot.client.getSession = async sessionId => ({
        sessionId,
        createdBy: null,
        state: 'idle' as const,
        reason: null,
        queuedInput: false,
        skills: [],
        project: { shelfProjectId: 'shelf-a' },
      } as unknown as Awaited<ReturnType<PilotSessionsClient['getSession']>>);
      const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
      assert.equal(session.sessionId, 'session-1');
    }

    // 3. Rejects status.mounts containing only another project or mismatched shelfProjectId or wrong access (ro instead of rw)
    for (const badMounts of [
      [mounted({ name: 'game-b', shelfProjectId: 'shelf-b', access: 'rw' })],
      [mounted({ name: 'game-a', shelfProjectId: 'shelf-wrong', access: 'rw' })],
      [mounted({ name: 'game-a', shelfProjectId: 'shelf-a', access: 'ro' })],
      [],
    ]) {
      const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-a' }) });
      pilot.client.getSession = async sessionId => ({
        sessionId,
        createdBy: null,
        state: 'idle' as const,
        reason: null,
        queuedInput: false,
        mounts: badMounts,
        skills: [],
      });
      await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a')), 'project_binding_unverified');
      assert.equal(chat.threadId, undefined);
    }

    // 4. Rejects legacy status.project with wrong shelfProjectId or when read-only mount is expected
    {
      const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-a' }) });
      pilot.client.getSession = async sessionId => ({
        sessionId,
        createdBy: null,
        state: 'idle' as const,
        reason: null,
        queuedInput: false,
        skills: [],
        project: { shelfProjectId: 'shelf-other' },
      } as unknown as Awaited<ReturnType<PilotSessionsClient['getSession']>>);
      await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a')), 'project_binding_unverified');
    }
    {
      const { pilot, chat, sessions } = setup({
        locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-a' }),
        canWrite: async () => false,
      });
      pilot.client.getSession = async sessionId => ({
        sessionId,
        createdBy: null,
        state: 'idle' as const,
        reason: null,
        queuedInput: false,
        skills: [],
        project: { shelfProjectId: 'shelf-a' },
      } as unknown as Awaited<ReturnType<PilotSessionsClient['getSession']>>);
      await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Look', 'game-a')), 'project_binding_unverified');
    }
  });

  it('takes the next session number once when Pilot reports a request conflict', async () => {
    const { pilot, chat, sessions } = setup();
    pilot.failures.push('request_conflict');
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Hi'));
    assert.deepEqual(pilot.calls.map(call => call.requestId), ['og-chat:chat-1:1', 'og-chat:chat-1:2']);
    assert.equal(session.sessionId, 'session-1');
    assert.equal(chat.remote?.session?.seq, 2);

    const other = setup();
    other.pilot.failures.push('request_conflict', 'request_conflict');
    await rejectsWith(other.sessions.ensureSession(userTurn(other.chat, 'm1', 'Hi')), 'pilot_unavailable');
    assert.equal(other.pilot.calls.length, 2);
  });

  it('reports a model Pilot no longer offers as unavailable and drops the pending request', async () => {
    const { pilot, chat, sessions } = setup();
    pilot.failures.push('unknown_model');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'model_unavailable');
    assert.equal(chat.remote?.session?.pendingRequestId, undefined);
    assert.equal(chat.threadId, undefined);
  });

  it('preserves explicit mount rejections without discarding the existing session', async () => {
    const { pilot, chat, sessions } = setup({ locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-' + gameId }) });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Edit', 'game-a'));
    pilot.mountFailures.push('rate_limited', 'model_not_entitled');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm2', 'Other', 'game-b')), 'rate_limited');
    await rejectsWith(sessions.mountAttachments(userTurn(chat, 'm3', ''), session, 'shelf-chat'), 'model_not_entitled');
    assert.equal(chat.threadId, session.sessionId);
  });

  for (const code of ['model_not_entitled', 'quota_exceeded', 'insufficient_balance'] as const) {
    it(`reports a create refusal with ${code} and persists the cleared pending request`, async () => {
      const { pilot, chat, sessions, persisted } = setup();
      pilot.failures.push(code);
      await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), code === 'insufficient_balance' ? 'quota_exceeded' : code);
      assert.equal(chat.remote?.session?.pendingRequestId, undefined);
      assert.equal(JSON.parse(persisted.at(-1)!).session.pendingRequestId, undefined);
      assert.equal(chat.threadId, undefined);
      await sessions.ensureSession(userTurn(chat, 'm2', 'Try again after recovery'));
      assert.deepEqual(pilot.calls.map(call => call.requestId), ['og-chat:chat-1:1', 'og-chat:chat-1:2']);
    });
  }

  it('uses the SDK throttle hint for guidance and keeps the same create ID for recovery', async () => {
    const { pilot, chat, sessions, persisted } = setup();
    const error = Object.assign(new SdkLikeError('result_uncertain'), {
      uncertain: true, rejectionCode: 'rate_limited', requestId: 'og-chat:chat-1:1',
    });
    pilot.failures.push(error);
    await assert.rejects(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), (failure: unknown) => {
      assert.ok(failure instanceof PilotSessionError);
      assert.equal(failure.code, 'rate_limited');
      assert.equal(failure.cause, error);
      return true;
    });
    assert.equal(JSON.parse(persisted.at(-1)!).session.pendingRequestId, error.requestId);
    await sessions.ensureSession(userTurn(chat, 'm2', 'Retry'));
    assert.deepEqual(pilot.calls.map(call => call.requestId), [error.requestId, error.requestId]);
  });

  it('keeps the original create ID if a replay is rejected after a lost receipt', async () => {
    const { pilot, chat, sessions, persisted } = setup();
    pilot.failures.push('lost', 'quota_exceeded');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'pilot_unavailable');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm2', 'Retry')), 'quota_exceeded');
    assert.equal(JSON.parse(persisted.at(-1)!).session.pendingRequestId, pilot.calls[0].requestId);
    await sessions.ensureSession(userTurn(chat, 'm3', 'Try again after recovery'));
    assert.equal(new Set(pilot.calls.map(call => call.requestId)).size, 1);
  });

  for (const scenario of ['rejected', 'lost then rejected', 'lost then throttled', 'verification rejected'] as const) {
    it(`handles a real SDK session request over HTTP when ${scenario}`, async t => {
      const requests: string[] = [];
      const routes: string[] = [];
      const server = createServer(async (req, res) => {
        let body = '';
        for await (const chunk of req) body += chunk;
        const route = `${req.method} ${req.url}`;
        routes.push(route);
        if (route === 'POST /v1/sessions') {
          requests.push(JSON.parse(body).requestId);
          if (requests.length === 1 && scenario.startsWith('lost')) return req.socket.destroy();
          if (scenario === 'verification rejected') return res.end(JSON.stringify({ sessionId: 's1' }));
        } else if (route !== 'GET /v1/sessions/s1' || scenario !== 'verification rejected') {
          res.writeHead(404);
          return res.end();
        }
        const throttled = scenario === 'lost then throttled';
        res.writeHead(throttled ? 429 : 402, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { code: throttled ? 'rate_limited' : 'quota_exceeded' } }));
      });
      t.after(() => { server.close(); server.closeAllConnections(); });
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const address = server.address();
      assert.ok(address && typeof address !== 'string');
      const client = createPilotClient({ PILOT_URLS: `http://127.0.0.1:${address.port}`, PILOT_TICKET: 'test' }, {
        baseDelayMs: 1, maxDelayMs: 2, maxAttempts: 2,
      });
      assert.ok(client);
      const { chat, sessions, persisted } = setup({
        client: () => client,
        locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-a' }),
      });
      const turn = userTurn(chat, 'm1', 'Hi', scenario === 'verification rejected' ? 'game-a' : undefined);
      const outcome = await runPilotTurn(turn, { requestId: 'turn', text: 'Hi' }, {
        sessions, persist: async () => {}, signal: new AbortController().signal,
      });
      assert.equal(outcome.state, 'failed');
      if (scenario === 'lost then throttled') {
        assert.equal(outcome.error, PILOT_MESSAGES.unavailable);
      } else {
        assert.equal(outcome.pilotFailure?.guidance, 'top_up');
      }
      const id = 'og-chat:chat-1:1';
      const expectedRoutes = ['POST /v1/sessions'];
      if (scenario.startsWith('lost')) expectedRoutes.push('POST /v1/sessions');
      if (scenario === 'verification rejected') expectedRoutes.push('GET /v1/sessions/s1');
      assert.deepEqual(routes, expectedRoutes);
      assert.deepEqual(requests, scenario.startsWith('lost') ? [id, id] : [id]);
      assert.equal(JSON.parse(persisted.at(-1)!).session.pendingRequestId, scenario === 'rejected' ? undefined : id);
    });
  }

  it('reports Skills Pilot cannot load as retryable and keeps the pending request', async () => {
    const { pilot, chat, sessions } = setup();
    pilot.failures.push('skill_publication_unavailable');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'skills_unavailable');
    assert.equal(chat.remote?.session?.pendingRequestId, 'og-chat:chat-1:1');
  });

  it('reports an account without access to the workspace', async () => {
    const { pilot, chat, sessions } = setup();
    pilot.failures.push('workspace_forbidden');
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'no_workspace_access');
  });

  it('refuses a conversation without a valid cloud model', async () => {
    const { pilot, chat, sessions } = setup();
    chat.model = 'default';
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'model_unavailable');
    assert.equal(pilot.calls.length, 0);
  });

  it('replaces a session Pilot no longer has and tells the user', async () => {
    const { pilot, chat, sessions, logs } = setup();
    await sessions.ensureSession(userTurn(chat, 'm1', 'Make a snake game', 'game-a'));
    chat.messages.push(message('a1', 'assistant', 'Done'));
    const turn = userTurn(chat, 'm2', 'Add a score');
    await sessions.ensureSession(turn);

    const rebuilt = await sessions.rebuildSession(turn);
    assert.deepEqual(plain(rebuilt), { sessionId: 'session-2', fresh: true, game: { gameId: 'game-a' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }] });
    assert.equal(chat.threadId, 'session-2');
    assert.equal(chat.remote?.session?.seq, 2);
    assert.equal(pilot.calls.at(-1)!.requestId, 'og-chat:chat-1:2');
    assert.equal(chat.messages.at(-1)!.text, PILOT_SESSION_RESTARTED_NOTICE);
    assert.equal(logs.at(-1)!.detail.reason, 'missing');

    const summary = await sessions.sessionSummary(turn);
    assert.match(summary, /Make a snake game/);
    assert.doesNotMatch(summary, /Add a score/);
    assert.doesNotMatch(summary, /session restarted/);
  });

  it('starts a new session after compaction clears the thread', async () => {
    const { chat, sessions, logs } = setup();
    await sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'game-a'));
    chat.threadId = undefined;
    const session = await sessions.ensureSession(userTurn(chat, 'm2', 'Continue'));
    assert.deepEqual(plain(session), { sessionId: 'session-2', fresh: true, game: { gameId: 'game-a' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }] });
    assert.equal(logs.at(-1)!.detail.reason, 'restarted');
  });

  it('keeps the session and records the new game when the turn works on another game', async () => {
    const { pilot, chat, sessions } = setup();
    await sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'game-a'));
    const switched = await sessions.ensureSession(userTurn(chat, 'm3', 'Now this one', 'game-b'));
    assert.deepEqual(plain(switched), { sessionId: 'session-1', fresh: false, game: { gameId: 'game-b' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }, { studio: 'game', projectId: 'game-b', access: 'rw' }] });
    assert.equal(chat.remote?.session?.gameId, 'game-b');
    assert.equal(pilot.calls.length, 1);
  });

  it('refuses a game that is not one of the workspace games without creating a session', async () => {
    const { pilot, chat, sessions } = setup();
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'someone-else')), 'game_not_found');
    assert.equal(pilot.calls.length, 0);
    assert.equal(chat.remote, undefined);
  });

  it('records an attached design project as writable and mounts its Shelf project (OPEND-6489)', async () => {
    const { pilot, chat, sessions, projects } = setup({
      locateDesign: async projectId => {
        if (projectId !== 'design-a') throw Object.assign(new Error('Design project not found'), { status: 404 });
        return 'shelf-design-a';
      },
    });
    chat.messages.push({ id: 'm1', role: 'user', text: 'Polish these slides', createdAt: 1, attachments: [{ id: 'design-a', kind: 'design-project', title: 'Deck' }] });
    const session = await sessions.ensureSession({ chat, turnUserMessageId: 'm1' });
    assert.equal(session.mediaTarget?.studio, 'design');
    assert.deepEqual(plain(session).projects, [{ studio: 'design', projectId: 'design-a', shelfProjectId: 'shelf-design-a', access: 'rw' }]);
    assert.deepEqual(pilot.calls[0].config.projects, [{ shelfProjectId: 'shelf-design-a', name: 'design-a', access: 'rw' }]);
    assert.deepEqual((await projects.list(chat.id)).map(item => [item.studio, item.projectId, item.access]), [['design', 'design-a', 'rw']]);
  });

  it('records an attached Motion project and the project of a Motion annotation as writable, without mounting them (OPEND-6673)', async () => {
    const { pilot, chat, sessions, projects } = setup();
    const attached = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const annotated = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    chat.messages.push({
      id: 'm1', role: 'user', text: 'Shorten the intro', createdAt: 1, attachments: [
        { id: attached, kind: 'motion-project', title: 'Promo cut' },
        { id: 'sel-1', kind: 'browser-annotation', title: 'Title card', annotation: { mode: 'motion-selection', pageUrl: '/editor', artifactKind: 'motion-project', projectId: annotated } },
        { id: 'sel-2', kind: 'browser-annotation', title: 'Old', annotation: { mode: 'motion-selection', pageUrl: '/editor', artifactKind: 'motion-project', projectId: 'project' } },
      ],
    });
    const session = await sessions.ensureSession({ chat, turnUserMessageId: 'm1' });
    assert.deepEqual(plain(session).projects, [
      { studio: 'motion', projectId: attached, access: 'rw' },
      { studio: 'motion', projectId: annotated, access: 'rw' },
    ]);
    assert.deepEqual(pilot.calls[0].config.projects ?? [], [], 'Motion projects live in the cloud workspace, not in the sandbox');
    assert.deepEqual((await projects.list(chat.id)).map(item => [item.studio, item.projectId]), [['motion', attached], ['motion', annotated]]);
  });

  it('resolves an Agent-created Motion selection on a reused session and rechecks visibility', async () => {
    const workspaceDir = '/selected-motion';
    const projectId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const { chat, sessions, projects } = setup({ workspaceDir });
    const first = await sessions.ensureSession(userTurn(chat, 'first', 'Make a video'));
    const lookups: string[] = [];
    setMotionProjectLookup(workspaceDir, async id => {
      lookups.push(id);
      return id === projectId ? { title: 'Promo' } : null;
    });
    try {
      for (const kind of ['motion-project', 'motion-export'] as const) {
        chat.activeArtifactId = kind;
        chat.artifacts.push({ id: kind, kind, projectId, title: 'Promo', createdAt: 1, updatedAt: 1 });
        const turn = userTurn(chat, kind, 'Edit this');
        if (kind === 'motion-export') chat.messages.at(-1)!.attachments = [{
          id: 'note', kind: 'browser-annotation', title: 'Old annotation',
          annotation: { mode: 'motion-selection', pageUrl: '/editor', artifactKind: 'motion-project', projectId: 'project' },
        }];
        const session = await sessions.ensureSession(turn);
        assert.equal(session.sessionId, first.sessionId);
        assert.deepEqual(session.projects.filter(p => p.studio === 'motion').map(p => [p.projectId, p.access]), [[projectId, 'rw']]);
      }
      await projects.add(chat.id, { studio: 'motion', projectId, access: 'ro' });
      const ro = await sessions.ensureSession(userTurn(chat, 'ro', 'Inspect'));
      assert.equal(ro.projects.find(p => p.projectId === projectId)?.access, 'ro');
      const other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const explicit = userTurn(chat, 'explicit', 'Edit the attachment');
      chat.messages.at(-1)!.attachments = [{ kind: 'motion-project', id: other, title: 'Other' }];
      assert.ok((await sessions.ensureSession(explicit)).projects.some(p => p.projectId === other));
      assert.deepEqual(lookups, [projectId, projectId, projectId], 'explicit attachments bypass ambient lookups');
      setMotionProjectLookup(workspaceDir, async () => null);
      const gone = await sessions.ensureSession(userTurn(chat, 'gone', 'Edit this'));
      assert.ok(!gone.projects.some(p => p.projectId === projectId));
    } finally {
      setMotionProjectLookup(workspaceDir, undefined);
    }
  });

  it('refuses an attached design project that is not in the workspace without creating a session', async () => {
    const { pilot, chat, sessions } = setup({ locateDesign: async () => { throw new Error('Design project not found'); } });
    chat.messages.push({ id: 'm1', role: 'user', text: 'Edit', createdAt: 1, attachments: [{ id: 'gone', kind: 'design-project', title: 'Deck' }] });
    await rejectsWith(sessions.ensureSession({ chat, turnUserMessageId: 'm1' }), 'project_not_found');
    assert.equal(pilot.calls.length, 0);
  });

  it('falls back to the latest game the conversation produced and ignores one that is gone', async () => {
    const { chat, sessions } = setup();
    chat.artifacts.push({ id: 'x', kind: 'game-project', title: 'Old', projectId: 'game-b', createdAt: 1, updatedAt: 1 });
    const bound = await sessions.ensureSession(userTurn(chat, 'm1', 'Hi'));
    assert.deepEqual(bound.game, { gameId: 'game-b' });

    const other = setup();
    other.chat.artifacts.push({ id: 'y', kind: 'game-project', title: 'Gone', projectId: 'deleted', createdAt: 1, updatedAt: 1 });
    const unbound = await other.sessions.ensureSession(userTurn(other.chat, 'm1', 'Hi'));
    assert.equal(unbound.game, undefined);
    assert.equal(other.chat.remote?.session?.gameId, undefined);
  });

  it('reports a missing Pilot configuration', async () => {
    const { chat, sessions } = setup({ client: () => null });
    await rejectsWith(sessions.ensureSession(userTurn(chat, 'm1', 'Hi')), 'not_configured');
    assert.throws(() => sessions.createPilotClient({ chat }), (error: unknown) => (error as PilotSessionError).code === 'not_configured');
  });

  it('summarizes nothing on the first turn', async () => {
    const { chat, sessions } = setup();
    assert.equal(await sessions.sessionSummary(userTurn(chat, 'm1', 'Hi')), '');
  });

  it('keeps the instructions within their size budget', () => {
    assert.ok(Buffer.byteLength(buildPilotInstructions()) < PILOT_INSTRUCTIONS_MAX_BYTES);
  });

  it('has the Agent generate assets into assets/ and fall back to code-drawn visuals', () => {
    const text = buildPilotInstructions();
    assert.match(text, /opendesign_discover/);
    assert.match(text, /opendesign_capability_run/);
    assert.match(text, /opendesign_job_read/);
    assert.match(text, /opendesign_job_write/);
    assert.match(text, /filename="assets\/\.\.\."/);
    assert.match(text, /explicit `studio` \(`"game"`, `"design"`, `"motion"`, or `"tv"`\) and `projectId`/);
    assert.match(text, /mounted directory/);
    assert.doesNotMatch(text, /openmotion_[a-z0-9_]+|opendesign_file_write|generate_media|list_media_models/i);
    assert.match(text, /Web Audio/);
  });

  it('tells the Agent where projects are mounted and how to create a game', () => {
    const text = buildPilotInstructions();
    assert.match(text, /read-write at \/workspace\/projects\/<projectId>\//);
    assert.match(text, /read-only at \/workspace\/refs\/<projectId>\//);
    assert.match(text, /\/workspace\/exports\//);
    assert.match(text, /<opendesign_turn_context>/);
    assert.match(text, /opendesign_project_write\(action="create", requestId=/);
    assert.doesNotMatch(text, /never create a new game|openmotion-game-context|\/workspace\/assets|\/workspace\/index\.html/);
  });

  it('keeps game validation out of the fallback instructions sent to a new session', async () => {
    const { pilot, chat, sessions } = setup();
    await sessions.ensureSession(userTurn(chat, 'm1', 'Make a promo video about racing games'));
    const text = pilot.calls[0].config.instructions;
    assert.equal(text, buildPilotInstructions());
    assert.doesNotMatch(text, /runSelfTests|selfTestReport|capture_cover/);
  });

  it('gives new sessions the configured Skills package and the OpenGame MCP endpoint', async () => {
    const skills = { resourceId: 'skills-resource', version: '1.4.0' };
    const { pilot, chat, sessions } = setup({ skills, mcpUrl: 'https://opengame.example/mcp' });
    await sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'game-a'));
    const config = pilot.calls[0].config;
    assert.deepEqual(config.skills, [skills]);
    assert.deepEqual(config.mcp, { url: 'https://opengame.example/mcp' });
    assert.equal(chat.remote?.session?.skillsVersion, '1.4.0');

    const unpinned = setup({ mcpUrl: 'https://opengame.example/mcp' });
    await unpinned.sessions.ensureSession(userTurn(unpinned.chat, 'm1', 'Hi', 'game-a'));
    const plain = unpinned.pilot.calls[0].config;
    assert.equal('skills' in plain, false);
    assert.deepEqual(plain.mcp, { url: 'https://opengame.example/mcp' });
    assert.equal('skillsVersion' in unpinned.chat.remote!.session!, false);
  });

  it('reads the Skills package and the MCP endpoint from the environment', () => {
    assert.equal(configuredPilotSkills(new RuntimeEnv({})), undefined);
    assert.equal(configuredPilotSkills(new RuntimeEnv({ APP_PILOT_SKILLS_RESOURCE_ID: 'other' })), undefined);
    assert.deepEqual(configuredPilotSkills(new RuntimeEnv({ APP_PILOT_SKILLS_VERSION: '1.4.0' })), {
      resourceId: DEFAULT_PILOT_SKILLS_RESOURCE_ID, version: '1.4.0',
    });
    assert.deepEqual(configuredPilotSkills(new RuntimeEnv({ APP_PILOT_SKILLS_VERSION: '2.0.0', APP_PILOT_SKILLS_RESOURCE_ID: 'other' })), {
      resourceId: 'other', version: '2.0.0',
    });
    assert.equal(pilotMcpUrl(new RuntimeEnv({ APP_PUBLIC_ORIGIN: 'https://opengame.example/app/' })), 'https://opengame.example/mcp');
    assert.equal(pilotMcpUrl(new RuntimeEnv({})), undefined);
    assert.equal(pilotMcpUrl(new RuntimeEnv({ APP_PUBLIC_ORIGIN: 'not a url' })), undefined);
  });

  it('defaults to code-bundled MCP skills when registered, honors Prism env/eval overrides, and rotates on digest change (OPEND-6926)', async () => {
    const shaA = 'a'.repeat(64);
    const shaB = 'b'.repeat(64);
    setBundledPilotSkills({ sha256: shaA });
    try {
      const originEnv = new RuntimeEnv({ APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai' });
      assert.deepEqual(configuredPilotSkills(originEnv), { source: 'mcp', sha256: shaA });
      assert.deepEqual(
        configuredPilotSkills(new RuntimeEnv({ APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai', APP_PILOT_SKILLS_VERSION: 'bundled' })),
        { source: 'mcp', sha256: shaA },
      );
      // Explicit env version pins Prism hotfix override over code-bundled skills.
      assert.deepEqual(
        configuredPilotSkills(new RuntimeEnv({ APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai', APP_PILOT_SKILLS_VERSION: '2.1.7' })),
        { resourceId: DEFAULT_PILOT_SKILLS_RESOURCE_ID, version: '2.1.7' },
      );
      // Without APP_PUBLIC_ORIGIN, MCP bundled mode stays inactive.
      assert.equal(configuredPilotSkills(new RuntimeEnv({})), undefined);

      // Session creation with bundled skills records canonical `mcp:<sha256>` key and rotates on new deploy digest.
      const allowEvalEnv = new RuntimeEnv({ APP_PUBLIC_ORIGIN: 'https://apps.open-design.ai', APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true' });
      const first = setup({
        skills: { source: 'mcp', sha256: shaA },
        mcpUrl: 'https://apps.open-design.ai/mcp',
        env: allowEvalEnv,
      });
      await first.sessions.ensureSession(userTurn(first.chat, 'm1', 'Make a game', 'game-a'));
      assert.deepEqual(first.pilot.calls[0].config.skills, [{ source: 'mcp', sha256: shaA }] as unknown);
      assert.equal(first.chat.remote?.session?.skillsVersion, pilotSkillsKey({ source: 'mcp', sha256: shaA }));

      // Same bundled digest reuses session.
      const same = createPilotSessions({ ...sessionDeps(first), skills: { source: 'mcp', sha256: shaA }, mcpUrl: 'https://apps.open-design.ai/mcp', env: allowEvalEnv });
      assert.equal((await same.ensureSession(userTurn(first.chat, 'm2', 'Add score'))).fresh, false);

      // Updated bundled digest rotates cleanly to a fresh session.
      const rotated = createPilotSessions({ ...sessionDeps(first), skills: { source: 'mcp', sha256: shaB }, mcpUrl: 'https://apps.open-design.ai/mcp', env: allowEvalEnv });
      const s2 = await rotated.ensureSession(userTurn(first.chat, 'm3', 'Polish audio'));
      assert.equal(s2.fresh, true);
      assert.equal(s2.sessionId, 'session-2');
      assert.deepEqual(first.pilot.calls[1].config.skills, [{ source: 'mcp', sha256: shaB }] as unknown);
      assert.equal(first.chat.remote?.session?.skillsVersion, `mcp:${shaB}`);

      // Per-chat evalSkillsVersion overrides bundled skills with Prism A/B candidate.
      first.chat.remote = { ...first.chat.remote, evalSkillsVersion: '2.2.0-exp1' };
      const s3 = await rotated.ensureSession(userTurn(first.chat, 'm4', 'Eval candidate'));
      assert.equal(s3.fresh, true);
      assert.deepEqual(first.pilot.calls[2].config.skills, [{ resourceId: DEFAULT_PILOT_SKILLS_RESOURCE_ID, version: '2.2.0-exp1' }]);

      // Explicit `evalMode` forbids Turn-1 clarification even without `evalSkillsVersion`.
      first.chat.remote = { evalMode: true };
      const turn = userTurn(first.chat, 'm5', 'Build something cool');
      first.chat.messages = [first.chat.messages.at(-1)!];
      assert.equal(
        resolveCloudTurnClarification(turn, {
          hasActiveOrReferencedProjects: false,
          hasAttachments: false,
          hasPublishSelection: false,
          supportsChoiceCard: true,
        }),
        'forbid',
      );
    } finally {
      setBundledPilotSkills(undefined);
    }
  });

  it('starts a new session when the Skills version changes and reuses it while it stays the same', async () => {
    const first = setup({ skills: { resourceId: 'r', version: '1.0.0' } });
    await first.sessions.ensureSession(userTurn(first.chat, 'm1', 'Hi', 'game-a'));
    const same = createPilotSessions({ ...sessionDeps(first), skills: { resourceId: 'r', version: '1.0.0' } });
    assert.equal((await same.ensureSession(userTurn(first.chat, 'm2', 'Again'))).fresh, false);

    const upgraded = createPilotSessions({ ...sessionDeps(first), skills: { resourceId: 'r', version: '1.1.0' } });
    const session = await upgraded.ensureSession(userTurn(first.chat, 'm3', 'Again'));
    assert.deepEqual(plain(session), { sessionId: 'session-2', fresh: true, game: { gameId: 'game-a' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }] });
    assert.equal(first.chat.remote?.session?.skillsVersion, '1.1.0');
    assert.equal(first.logs.at(-1)!.detail.reason, 'upgraded');

    const unpinned = createPilotSessions(sessionDeps(first));
    assert.equal((await unpinned.ensureSession(userTurn(first.chat, 'm4', 'Again'))).sessionId, 'session-3');
    assert.equal(first.chat.remote?.session?.skillsVersion, undefined);
  });

  it('applies per-conversation evalSkillsVersion A/B overrides while passing buildPilotInstructions fallback', async () => {
    const allowEnv = new RuntimeEnv({ APP_PILOT_ALLOW_EVAL_SKILL_OVERRIDE: 'true' });
    const denyEnv = new RuntimeEnv({});
    const baseSkills = { resourceId: 'prism-res-1', version: '2.0.0-stable' };
    const fixture = setup({ skills: baseSkills, env: allowEnv });
    fixture.chat.remote = { evalSkillsVersion: '2.1.0-cand1' };

    const first = await fixture.sessions.ensureSession(userTurn(fixture.chat, 'm1', 'Make a deck', 'game-a'));
    assert.equal(first.sessionId, 'session-1');
    assert.equal(first.fresh, true);
    assert.deepEqual(fixture.pilot.calls[0].config.skills, [{ resourceId: 'prism-res-1', version: '2.1.0-cand1' }]);
    assert.equal(fixture.pilot.calls[0].config.instructions, buildPilotInstructions());
    assert.equal(fixture.chat.remote?.session?.skillsVersion, '2.1.0-cand1');

    // Reuses the session while the effective evalSkillsVersion remains unchanged
    const second = await fixture.sessions.ensureSession(userTurn(fixture.chat, 'm2', 'Refine slide 2'));
    assert.equal(second.sessionId, 'session-1');
    assert.equal(second.fresh, false);

    // Switching evalSkillsVersion starts an upgraded session atomically
    fixture.chat.remote.evalSkillsVersion = '2.1.0-cand2';
    const switched = await fixture.sessions.ensureSession(userTurn(fixture.chat, 'm3', 'Compare candidate 2'));
    assert.equal(switched.sessionId, 'session-2');
    assert.equal(switched.fresh, true);
    assert.deepEqual(fixture.pilot.calls[1].config.skills, [{ resourceId: 'prism-res-1', version: '2.1.0-cand2' }]);
    assert.equal(fixture.chat.remote?.session?.skillsVersion, '2.1.0-cand2');
    assert.equal(fixture.logs.at(-1)!.detail.reason, 'upgraded');

    // When override flag is off, falls back to base APP_PILOT_SKILLS_VERSION and upgrades session accordingly
    const locked = createPilotSessions({ ...sessionDeps(fixture), skills: baseSkills, env: denyEnv });
    const reverted = await locked.ensureSession(userTurn(fixture.chat, 'm4', 'Back to stable'));
    assert.equal(reverted.sessionId, 'session-3');
    assert.deepEqual(fixture.pilot.calls[2].config.skills, [baseSkills]);
    assert.equal(fixture.chat.remote?.session?.skillsVersion, '2.0.0-stable');
  });

  it('starts a new session when the instructions version changes', async () => {
    const { pilot, chat, sessions, logs } = setup();
    await sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'game-a'));
    chat.remote!.session!.instructionsVersion = PILOT_INSTRUCTIONS_VERSION - 1;
    const session = await sessions.ensureSession(userTurn(chat, 'm2', 'Again'));
    assert.deepEqual(plain(session), { sessionId: 'session-2', fresh: true, game: { gameId: 'game-a' }, projects: [{ studio: 'game', projectId: 'game-a', access: 'rw' }] });
    assert.equal(chat.remote?.session?.instructionsVersion, PILOT_INSTRUCTIONS_VERSION);
    assert.equal(pilot.calls.length, 2);
    assert.equal(logs.at(-1)!.detail.reason, 'upgraded');
  });

  it('keeps reusing a session recorded before Skills versions were recorded while none is configured', async () => {
    const { pilot, chat, sessions } = setup();
    pilot.sessions.set('og-chat:chat-1:1', { id: 'legacy-session', config: {} as SessionConfig });
    chat.threadId = 'legacy-session';
    chat.remote = {
      session: { seq: 1, gameId: 'game-a', modelProvider: 'vela', modelId: 'claude-haiku-5.5', instructionsVersion: PILOT_INSTRUCTIONS_VERSION, mounts: [] },
    };
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Hi'));
    assert.equal(session.sessionId, 'legacy-session');
    assert.equal(session.fresh, false);
    assert.equal(pilot.calls.length, 0);
  });

  it('replaces a session recorded before mounts were recorded', async () => {
    const { pilot, chat, sessions, logs } = setup();
    chat.threadId = 'old-session';
    chat.remote = {
      session: { seq: 1, gameId: 'game-a', modelProvider: 'vela', modelId: 'claude-haiku-5.5', instructionsVersion: PILOT_INSTRUCTIONS_VERSION },
    };
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Hi'));
    assert.equal(session.fresh, true);
    assert.equal(pilot.calls[0].requestId, 'og-chat:chat-1:2');
    assert.equal(logs.at(-1)!.detail.reason, 'upgraded');
  });

  it('only binds games the workspace owns when using the game store', async () => {
    const workspaceDir = await mkdtemp(path.join(tmpdir(), 'pilot-sessions-'));
    try {
      await mkdir(path.join(workspaceDir, 'games', 'mine'), { recursive: true });
      await writeFile(path.join(workspaceDir, 'games', 'mine', 'game.json'), '{"title":"Mine"}');
      const pilot = fakePilot();
      const chat = newChat();
      const sessions = createPilotSessions({ workspaceDir, persist: async () => {}, client: () => pilot.client, log: () => {} });
      const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Hi', 'mine'));
      assert.deepEqual(session.game, { gameId: 'mine' });
      await rejectsWith(sessions.ensureSession(userTurn(chat, 'm2', 'Hi', 'not-mine')), 'game_not_found');
      await rejectsWith(sessions.ensureSession(userTurn(chat, 'm3', 'Hi', '../escape')), 'game_not_found');
    } finally {
      await rm(workspaceDir, { recursive: true, force: true });
    }
  });

  it('prefers the currently visible game artifact (chat.activeArtifactId) over stale session.gameId in dual-game chats (OPEND-6599)', async () => {
    const games = new Map([
      ['g1', { gameId: 'g1', shelfProjectId: 'shelf-g1' }],
      ['g2', { gameId: 'g2', shelfProjectId: 'shelf-g2' }],
    ]);
    const { chat, sessions } = setup({
      locateGame: async id => {
        const found = games.get(id);
        if (!found) throw Object.assign(new Error('not found'), { status: 404 });
        return found;
      },
    });
    chat.artifacts.push(
      { id: 'game:g1@4', kind: 'game-project', projectId: 'g1', title: 'Game One', createdAt: 1, updatedAt: 1 },
      { id: 'game:g2@2', kind: 'game-project', projectId: 'g2', title: 'Game Two', createdAt: 2, updatedAt: 2 },
    );

    // Turn 1 binds the session to g2.
    const first = await sessions.ensureSession(userTurn(chat, 'm-g2', 'Inspect Game Two', 'g2'));
    assert.deepEqual(first.game, { gameId: 'g2', shelfProjectId: 'shelf-g2' });

    // Author switches preview tab back to g1 and asks to update g1's cover.
    chat.activeArtifactId = 'game:g1@4';
    const second = await sessions.ensureSession(userTurn(chat, 'm-cover', 'Update the cover for Game One only'));
    assert.equal(second.sessionId, first.sessionId);
    assert.equal(second.fresh, false);
    assert.deepEqual(second.game, { gameId: 'g1', shelfProjectId: 'shelf-g1' });
    assert.equal(chat.remote?.session?.gameId, 'g1');
    assert.ok(second.projects.some(p => p.projectId === 'g1' && p.access === 'rw'));
    assert.ok(second.projects.some(p => p.projectId === 'g2' && p.access === 'rw'));
  });
});

describe('Pilot session outputs project (OPEND-6755)', () => {
  const outputsMount = { name: '_outputs', shelfProjectId: 'shelf-outputs', access: 'rw' as const };
  const shelfGame = async (gameId: string): Promise<PilotSessionGame> => ({ gameId, shelfProjectId: `shelf-${gameId}` });

  it('mounts the conversation outputs project writable when the conversation has no project to write', async () => {
    const created: string[] = [];
    const { pilot, chat, sessions } = setup({ outputsProject: async chatId => { created.push(chatId); return 'shelf-outputs'; } });
    const first = await sessions.ensureSession(userTurn(chat, 'm1', 'Draw a pixel tree'));
    assert.equal(first.outputs, 'rw');
    assert.deepEqual(pilot.calls[0].config.projects, [outputsMount]);
    assert.equal(chat.remote?.outputsShelfProjectId, 'shelf-outputs');
    assert.deepEqual(chat.remote?.session?.mounts, [{ projectId: '_outputs', shelfProjectId: 'shelf-outputs', access: 'rw' }]);

    // The next turn reuses the session and the recorded project without asking Shelf again.
    const second = await sessions.ensureSession(userTurn(chat, 'm2', 'Another one'));
    assert.equal(second.sessionId, first.sessionId);
    assert.equal(second.outputs, 'rw');
    assert.deepEqual(created, ['chat-1']);
    assert.equal(pilot.calls.length, 1);
  });

  it('mounts no outputs project beside a writable game', async () => {
    const { pilot, chat, sessions } = setup({ locateGame: shelfGame, outputsProject: async () => 'shelf-outputs' });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Make a game', 'game-a'));
    assert.equal(session.outputs, undefined);
    assert.deepEqual(pilot.calls[0].config.projects, [{ name: 'game-a', shelfProjectId: 'shelf-game-a', access: 'rw' }]);
    assert.equal(chat.remote?.outputsShelfProjectId, undefined);
  });

  it('mounts no outputs project for a person who can only read', async () => {
    const created: string[] = [];
    const { pilot, chat, sessions } = setup({ canWrite: async () => false, outputsProject: async chatId => { created.push(chatId); return 'shelf-outputs'; } });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Draw a tree'));
    assert.equal(session.outputs, undefined);
    assert.equal(pilot.calls[0].config.projects, undefined);
    assert.deepEqual(created, []);
  });

  it('shows a person who can only read what the Agent made earlier, read-only', async () => {
    const { pilot, chat, sessions } = setup({ canWrite: async () => false, outputsProject: async () => 'shelf-other' });
    chat.remote = { outputsShelfProjectId: 'shelf-outputs' };
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'What did you draw?'));
    assert.equal(session.outputs, 'ro');
    assert.deepEqual(pilot.calls[0].config.projects, [{ name: '_outputs', shelfProjectId: 'shelf-outputs', access: 'ro' }]);
  });

  it('gives up creating the outputs project at the turn deadline and goes on without it', async () => {
    const { pilot, chat, sessions, logs } = setup({ deadlineMs: 50, outputsProject: () => new Promise<string>(() => {}) });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Draw a tree'));
    assert.equal(session.outputs, undefined);
    assert.equal(pilot.calls[0].config.projects, undefined);
    assert.ok(logs.some(entry => entry.message === 'Could not create the conversation outputs project'));
  });

  it('starts a new session with the outputs project read-only once the conversation takes on a writable game', async () => {
    const { pilot, chat, sessions } = setup({ locateGame: shelfGame, outputsProject: async () => 'shelf-outputs' });
    const first = await sessions.ensureSession(userTurn(chat, 'm1', 'Draw a tree'));
    const second = await sessions.ensureSession(userTurn(chat, 'm2', 'Now make a game', 'game-a'));
    assert.notEqual(second.sessionId, first.sessionId);
    // The Agent can still read what it made earlier, but saves new files into the game.
    assert.equal(second.outputs, 'ro');
    assert.deepEqual(pilot.calls[1].config.projects, [
      { name: 'game-a', shelfProjectId: 'shelf-game-a', access: 'rw' },
      { name: '_outputs', shelfProjectId: 'shelf-outputs', access: 'ro' },
    ]);
    assert.equal(chat.remote?.outputsShelfProjectId, 'shelf-outputs');
    // The next turn keeps that session.
    const third = await sessions.ensureSession(userTurn(chat, 'm3', 'Tweak the game', 'game-a'));
    assert.equal(third.sessionId, second.sessionId);
    assert.equal(pilot.calls.length, 2);
  });

  it('mounts the outputs project into a running session that had none', async () => {
    let available = false;
    const { pilot, chat, sessions } = setup({
      outputsProject: async () => {
        if (!available) throw new Error('Shelf unavailable');
        return 'shelf-outputs';
      },
    });
    const first = await sessions.ensureSession(userTurn(chat, 'm1', 'Draw a tree'));
    assert.equal(first.outputs, undefined);
    available = true;
    const second = await sessions.ensureSession(userTurn(chat, 'm2', 'Again'));
    assert.equal(second.sessionId, first.sessionId);
    assert.equal(second.outputs, 'rw');
    assert.deepEqual(pilot.mountCalls.map(call => call.input), [outputsMount]);
    assert.deepEqual(chat.remote?.session?.mounts, [{ projectId: '_outputs', shelfProjectId: 'shelf-outputs', access: 'rw' }]);
  });

  it('goes on without the outputs mount when the project cannot be created', async () => {
    const { pilot, chat, sessions, logs } = setup({ outputsProject: async () => { throw new Error('Shelf unavailable'); } });
    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Draw a tree'));
    assert.equal(session.outputs, undefined);
    assert.equal(pilot.calls[0].config.projects, undefined);
    assert.ok(logs.some(entry => entry.message === 'Could not create the conversation outputs project'));
  });

  it('mounts the active Design Studio project from chat.activeArtifactId even without message attachments (OPEND-7996)', async () => {
    const { pilot, chat, sessions } = setup({
      locateDesign: async id => (id === 'design-soft-1' ? 'shelf-design-soft-1' : undefined),
      outputsProject: async () => 'shelf-outputs',
    });
    chat.artifacts.push({
      id: 'design:design-soft-1',
      kind: 'design-project',
      projectId: 'design-soft-1',
      title: 'Web Prototype Taste Soft',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 1,
    });
    chat.activeArtifactId = 'design:design-soft-1';

    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Update the heading text in index.html'));
    assert.equal(session.outputs, undefined);
    assert.deepEqual(pilot.calls[0].config.projects, [
      { name: 'design-soft-1', shelfProjectId: 'shelf-design-soft-1', access: 'rw' },
    ]);
    assert.ok(session.projects.some(p => p.studio === 'design' && p.projectId === 'design-soft-1' && p.access === 'rw'));
  });

  it('restarts an outputs-only session to mount a newly opened Design project writable and downgrade _outputs to read-only (OPEND-7996)', async () => {
    const { pilot, chat, sessions } = setup({
      locateDesign: async id => (id === 'design-soft-2' ? 'shelf-design-soft-2' : undefined),
      outputsProject: async () => 'shelf-outputs',
    });

    // Turn 1 starts before any Design project is opened -> only _outputs is mounted writable.
    const first = await sessions.ensureSession(userTurn(chat, 'm1', 'Hi there'));
    assert.equal(first.outputs, 'rw');
    assert.deepEqual(pilot.calls[0].config.projects, [outputsMount]);

    // User opens a Design project in the right pane and asks to edit it without re-attaching a chip.
    chat.artifacts.push({
      id: 'design:design-soft-2',
      kind: 'design-project',
      projectId: 'design-soft-2',
      title: 'Web Prototype Taste Soft',
      entry: 'index.html',
      createdAt: 2,
      updatedAt: 2,
    });
    chat.activeArtifactId = 'design:design-soft-2';

    const second = await sessions.ensureSession(userTurn(chat, 'm2', 'Edit index.html and save'));
    assert.notEqual(second.sessionId, first.sessionId);
    assert.equal(second.outputs, 'ro');
    assert.deepEqual(pilot.calls[1].config.projects, [
      { name: 'design-soft-2', shelfProjectId: 'shelf-design-soft-2', access: 'rw' },
      { name: '_outputs', shelfProjectId: 'shelf-outputs', access: 'ro' },
    ]);
  });

  it('mounts non-owned shared team Design projects read-only when locateDesign reports writable=false', async () => {
    const { pilot, chat, sessions } = setup({
      locateDesign: async id => (id === 'team-shared-ro' ? { shelfProjectId: 'shelf-team-ro', writable: false } : undefined),
    });
    chat.artifacts.push({
      id: 'design:team-shared-ro',
      kind: 'design-project',
      projectId: 'team-shared-ro',
      title: 'Owner Team Project',
      entry: 'index.html',
      createdAt: 1,
      updatedAt: 1,
    });
    chat.activeArtifactId = 'design:team-shared-ro';

    const session = await sessions.ensureSession(userTurn(chat, 'm1', 'Try editing owner team project'));
    assert.equal(session.mediaTarget, undefined);
    assert.deepEqual(pilot.calls[0].config.projects, [
      { name: 'team-shared-ro', shelfProjectId: 'shelf-team-ro', access: 'ro' },
    ]);
    assert.ok(session.projects.some(p => p.studio === 'design' && p.projectId === 'team-shared-ro' && p.access === 'ro'));

    const turn = userTurn(chat, 'm2', 'Use the attached project');
    chat.messages.at(-1)!.attachments = [{ kind: 'design-project', id: 'team-shared-ro', title: 'Owner Team Project' }];
    assert.equal((await sessions.ensureSession(turn)).mediaTarget, undefined);
  });

  it('mounts the target Design project referenced by a design-comment browser-annotation attachment', async () => {
    const { pilot, chat, sessions } = setup({
      locateDesign: async id => (id === 'design-annotated-1' ? { shelfProjectId: 'shelf-design-ann-1', writable: true } : undefined),
      outputsProject: async () => 'shelf-outputs',
    });
    chat.messages.push({
      id: 'm-ann-1',
      role: 'user',
      text: 'Apply this design review comment',
      createdAt: 1,
      attachments: [
        {
          id: 'cmt-att-1',
          kind: 'browser-annotation',
          title: 'Design Review Comment',
          annotation: {
            mode: 'design-comment',
            projectId: 'design-annotated-1',
            commentId: 'cmt-1',
            filePath: 'index.html',
            artifactId: 'design-annotated-1',
            artifactKind: 'design-project',
            comment: 'Change the title',
          },
        },
      ],
    });
    const turn: PilotTurn = { chat, turnUserMessageId: 'm-ann-1' };

    const session = await sessions.ensureSession(turn);
    assert.equal(session.outputs, undefined);
    assert.deepEqual(pilot.calls[0].config.projects, [
      { name: 'design-annotated-1', shelfProjectId: 'shelf-design-ann-1', access: 'rw' },
    ]);
    assert.ok(session.projects.some(p => p.studio === 'design' && p.projectId === 'design-annotated-1' && p.access === 'rw'));
    assert.equal(session.mediaTarget?.studio, 'design');
    assert.equal(session.mediaTarget?.projectId, 'design-annotated-1');
  });
});

it('Pilot media target requires a currently writable, unambiguous project binding', async () => {
  let writable = true;
  const { chat, sessions } = setup({
    canWrite: async () => writable,
    locateGame: async gameId => ({ gameId, shelfProjectId: 'shelf-' + gameId }),
    locateDesign: async () => 'shelf-design',
  });
  const first = await sessions.ensureSession(userTurn(chat, 'game', 'Make art', 'game-a'));
  assert.equal(first.mediaTarget?.studio, 'game');
  assert.equal((await sessions.ensureSession(userTurn(chat, 'history', 'Continue'))).mediaTarget, undefined);
  chat.activeArtifactId = 'design-card';
  chat.artifacts.push({ id: 'design-card', kind: 'design-project', projectId: 'design', title: 'D', createdAt: 1, updatedAt: 1 });
  const visible = await sessions.ensureSession(userTurn(chat, 'visible', 'Continue'));
  assert.equal(visible.mediaTarget, undefined);
  assert.equal((await sessions.ensureSession(userTurn(chat, 'conflict', 'Mixed', 'game-a'))).mediaTarget, undefined);
  chat.activeArtifactId = undefined;
  const mixed = userTurn(chat, 'attached', 'Mixed', 'game-a');
  chat.messages.at(-1)!.attachments!.push({ kind: 'design-project', id: 'design', title: 'D' });
  assert.equal((await sessions.ensureSession(mixed)).mediaTarget, undefined);
  writable = false;
  assert.equal((await sessions.ensureSession(userTurn(chat, 'viewer', 'Read', 'game-a'))).mediaTarget, undefined);
});

it('excludes TV turns from media routing even when a writable Design project is attached last', async () => {
  const { chat, sessions } = setup({ locateDesign: async () => 'shelf-design' });
  const tv = { kind: 'tv-project', id: 'tv-1', title: 'Drama' } as const;
  const single = userTurn(chat, 'tv', 'Create an episode');
  chat.messages.at(-1)!.attachments = [tv];
  assert.equal((await sessions.ensureSession(single)).mediaTarget, undefined);

  const mixed = userTurn(chat, 'mixed', 'Use the deck');
  chat.messages.at(-1)!.attachments = [tv, { kind: 'design-project', id: 'design', title: 'Deck' }];
  const session = await sessions.ensureSession(mixed);
  assert.ok(session.projects.some(p => p.studio === 'design' && p.access === 'rw'));
  assert.equal(session.mediaTarget, undefined);
});
