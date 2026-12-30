import { apiUrl } from '../../shared/api-paths.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Hono } from 'hono';
import type { AuthEnv } from '../../src/auth/middleware.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import { createPhase1CallHandler } from '../../src/entrypoints/api.ts';
import { createProjectsRouter } from '../../src/routes/projects.ts';
import {
  chatReferencesMotionProject,
  extractActiveAgentTurnState,
  messageReferencesMotionProject,
  type ActiveProjectAgentTurn,
} from '../../src/services/agent-turns.ts';
import {
  assertNoActiveAgentTurn,
  handleStudioError,
  type DisklessStudioDeps,
  type StudioVariables,
} from '../../src/studio/context.ts';
import { createStudioFileMutationsRoutes } from '../../src/studio/routes/file-mutations.ts';
import { createStudioFilesRoutes } from '../../src/studio/routes/files.ts';

const PROJECT_ID = '846c44a6-8942-4c33-ba0f-074a778b577a';

function makeAuth(authMethod: AuthContext['authMethod'] = 'session_cookie'): AuthContext {
  return {
    workspaceId: 'ws-1',
    userId: 'user-1',
    role: 'owner',
    scopes: ['projects:read', 'projects:write', 'assets:read', 'assets:write'],
    authMode: 'oidc',
    authMethod,
  };
}

test('chatReferencesMotionProject and extractActiveAgentTurnState identify live Motion turns cleanly', () => {
  assert.equal(extractActiveAgentTurnState({ state: 'running' }), 'running');
  assert.equal(extractActiveAgentTurnState({ state: 'waiting' }), 'waiting');
  assert.equal(extractActiveAgentTurnState({ state: 'idle' }), null);
  assert.equal(extractActiveAgentTurnState({ state: 'failed' }), null);
  assert.equal(extractActiveAgentTurnState({ state: 'cancelled' }), null);

  assert.equal(
    chatReferencesMotionProject(
      { artifacts: [{ kind: 'motion-project', projectId: PROJECT_ID }] },
      PROJECT_ID,
    ),
    true,
  );
  assert.equal(
    chatReferencesMotionProject(
      { artifacts: [{ kind: 'game-project', projectId: PROJECT_ID }] },
      PROJECT_ID,
    ),
    false,
  );
  assert.equal(
    chatReferencesMotionProject(
      { externalHandoff: { studio: 'motion', projectId: PROJECT_ID } },
      PROJECT_ID,
    ),
    true,
  );
  assert.equal(
    messageReferencesMotionProject(
      { role: 'user', attachments: [{ kind: 'motion-project', id: PROJECT_ID }] },
      PROJECT_ID,
    ),
    true,
  );
  assert.equal(
    messageReferencesMotionProject(
      { role: 'user', attachments: [{ kind: 'motion-project', id: 'other-id' }] },
      PROJECT_ID,
    ),
    false,
  );
});

test('only an authorized cloud web user can resolve their conversation for an accessible Motion project', async () => {
  let currentAuth = makeAuth();
  let lookups = 0;
  const app = createProjectsRouter({
    workspace: {
      async getProject(_auth: AuthContext, id: string, options: { allowTrashed: boolean }) {
        assert.equal(options.allowTrashed, false);
        if (id !== PROJECT_ID) throw new CloudError('PROJECT_NOT_FOUND', 'Missing', { status: 404, applied: false });
        return { id };
      },
    } as never,
    files: {} as never, history: {} as never, assetNames: {} as never, workRounds: {} as never,
    resolveAuth: () => currentAuth,
    findMotionProjectChat: async (auth, projectId) => {
      ++lookups;
      assert.equal(auth.workspaceId, 'ws-1');
      assert.equal(projectId, PROJECT_ID);
      return auth.userId === 'user-1' ? 'film' : null;
    },
  });
  const path = apiUrl(`projects/${PROJECT_ID}/agent-chat`);
  const before = Date.now();
  const match = await app.request(path);
  assert.equal(match.headers.get('cache-control'), 'private, no-store');
  const { verifiedAt, ...linked } = await match.json();
  assert.ok(verifiedAt >= before && verifiedAt <= Date.now());
  assert.deepEqual(linked, { projectId: PROJECT_ID, chatId: 'film' });
  currentAuth = { ...makeAuth(), userId: 'user-2' };
  const unlinked = await (await app.request(path)).json();
  assert.equal(unlinked.projectId, PROJECT_ID);
  assert.equal(unlinked.chatId, null);
  assert.equal((await app.request(apiUrl('projects/gone/agent-chat'))).status, 404);
  for (const method of ['pat', 'oauth_bearer', 'pilot_turn'] as const) {
    currentAuth = makeAuth(method);
    assert.equal((await app.request(path)).status, 403);
  }
  assert.equal(lookups, 2);
});

test('OPEND-6424: /motion-api/project/status exposes activeAgentTurn and PATCH rename enforces soft lock across active -> terminal states', async () => {
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-motion-1', state: 'running' };
  let title = 'V7 Motion';
  let renameCalls = 0;

  const workspace = {
    async getCatalog() {
      return { activeId: PROJECT_ID, projects: [{ id: PROJECT_ID, title }], sessions: [] };
    },
    async getProject() {
      return {
        id: PROJECT_ID,
        title,
        sessionId: 'sess-1',
        revision: 'rev-7',
        currentVersionId: 'ver-7',
        currentVersionNumber: 7,
        currentHistorySeq: 7,
      };
    },
    async renameProject(_auth: AuthContext, _id: string, input: { title: string }) {
      renameCalls += 1;
      title = input.title;
      return { project: { id: PROJECT_ID, title }, replayed: false };
    },
  };

  let currentAuth = makeAuth('session_cookie');
  const app = createProjectsRouter({
    workspace: workspace as never,
    files: {} as never,
    history: {} as never,
    assetNames: {} as never,
    workRounds: {} as never,
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? activeTurn : null),
    resolveAuth: () => currentAuth,
  });

  // 1. Status reflects activeAgentTurn while Super Agent is running.
  const statusWhileRunning = await app.request(`/motion-api/project/status?view=summary&projectId=${PROJECT_ID}`);
  assert.equal(statusWhileRunning.status, 200);
  assert.deepEqual((await statusWhileRunning.json()).activeAgentTurn, { chatId: 'chat-motion-1', state: 'running' });

  // 2. Browser rename is rejected with 409 PROJECT_AGENT_ACTIVE while running.
  const blockedRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Window B Attempt', expectedTitle: 'V7 Motion' }),
  });
  assert.equal(blockedRename.status, 409);
  const blockedBody = await blockedRename.json();
  assert.equal(blockedBody.code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(blockedBody.applied, false);
  assert.equal(renameCalls, 0);
  assert.equal(title, 'V7 Motion');

  // 2b. Browser trash & version restore are also blocked with 409 PROJECT_AGENT_ACTIVE.
  const blockedTrash = await app.request(`/motion-api/projects/${PROJECT_ID}/trash`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(blockedTrash.status, 409);
  assert.equal((await blockedTrash.json()).code, 'PROJECT_AGENT_ACTIVE');

  const blockedRestore = await app.request(`/motion-api/projects/${PROJECT_ID}/versions/ver-1/restore`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(blockedRestore.status, 409);
  assert.equal((await blockedRestore.json()).code, 'PROJECT_AGENT_ACTIVE');

  // 3. Pilot's own turn auth is never locked out by the browser soft lock.
  currentAuth = makeAuth('pilot_turn');
  const pilotRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Agent V8 Title' }),
  });
  assert.equal(pilotRename.status, 200);
  assert.equal(title, 'Agent V8 Title');
  assert.equal(renameCalls, 1);

  // 4. Once the Super Agent turn ends (idle / failed / cancelled -> null), browser rename succeeds immediately.
  currentAuth = makeAuth('session_cookie');
  activeTurn = null;
  const statusAfterEnd = await app.request(`/motion-api/project/status?view=summary&projectId=${PROJECT_ID}`);
  assert.equal(statusAfterEnd.status, 200);
  assert.equal((await statusAfterEnd.json()).activeAgentTurn, null);

  const unlockedRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Window B Post-Run', expectedTitle: 'Agent V8 Title' }),
  });
  assert.equal(unlockedRename.status, 200);
  assert.equal(title, 'Window B Post-Run');
  assert.equal(renameCalls, 2);
});

test('OPEND-6424: Studio file PUT rejects browser writes with 409 PROJECT_AGENT_ACTIVE while allowing pilot_turn', async () => {
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-motion-1', state: 'running' };
  let commitCalls = 0;
  let currentAuth = makeAuth('session_cookie');

  const deps: DisklessStudioDeps = {
    db: {} as never,
    storage: {} as never,
    workspace: {} as never,
    files: {
      async commitChanges() {
        commitCalls += 1;
        return {
          versionsByPath: { 'index.html': '"sha256:abc"' },
          revision: 'rev-8',
          versionId: 'ver-8',
          writeToken: 'wt-1',
        };
      },
    } as never,
    history: {} as never,
    assetNames: {} as never,
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? activeTurn : null),
    resolveAuth: () => currentAuth,
  };

  const app = new Hono<{ Variables: StudioVariables }>();
  app.onError((err, c) => handleStudioError(c, err));
  app.route('/', createStudioFilesRoutes(deps));
  app.route('/', createStudioFileMutationsRoutes(deps));

  const blocked = await app.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:prev"', 'Content-Type': 'text/plain' },
    body: '<html>stale</html>',
  });
  assert.equal(blocked.status, 409);
  const body = await blocked.json();
  assert.equal(body.code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(commitCalls, 0);

  // Browser Studio text-edits/batch writes are also blocked with 409 PROJECT_AGENT_ACTIVE.
  const blockedTextBatch = await app.request(`/api/projects/${PROJECT_ID}/text-edits/batch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ edits: [] }),
  });
  assert.equal(blockedTextBatch.status, 409);
  assert.equal((await blockedTextBatch.json()).code, 'PROJECT_AGENT_ACTIVE');

  // Programmatic (non-pilot_turn) semantic file-mutation routes (`getSemanticEditAuth`) are also blocked.
  currentAuth = makeAuth('pat');
  const blockedMutation = await app.request(`/api/projects/${PROJECT_ID}/file-mutations/patch-element-batches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batches: [] }),
  });
  assert.equal(blockedMutation.status, 409);
  assert.equal((await blockedMutation.json()).code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(commitCalls, 0);
  currentAuth = makeAuth('session_cookie');

  // Pilot turn writes pass through; browser writes pass once turn ends.
  currentAuth = makeAuth('pilot_turn');
  const pilotPut = await app.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:prev"', 'Content-Type': 'text/plain' },
    body: '<html>pilot</html>',
  });
  assert.equal(pilotPut.status, 200);
  assert.equal(commitCalls, 1);

  currentAuth = makeAuth('session_cookie');
  activeTurn = null;
  const unlockedPut = await app.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:abc"', 'Content-Type': 'text/plain' },
    body: '<html>user</html>',
  });
  assert.equal(unlockedPut.status, 200);
  assert.equal(commitCalls, 2);
});

/**
 * Builds the phase-1 bridge with the production handler and stubbed auth/dispatch, so the tests
 * exercise the real route logic (alias normalization, guard and dispatch) over HTTP.
 */
function createPhase1BridgeApp(options: {
  getCurrentAuth: () => AuthContext;
  resolveActiveAgentTurn?: (auth: AuthContext, projectId: string) => Promise<ActiveProjectAgentTurn | null>;
  activeProjectId?: string;
}) {
  const dispatched: Array<{ name: string; args: unknown }> = [];
  const handler = createPhase1CallHandler({
    getAuth: (c) => c.get('auth'),
    resolveActiveProjectId: async () => options.activeProjectId ?? '',
    ...(options.resolveActiveAgentTurn ? { resolveActiveAgentTurn: options.resolveActiveAgentTurn } : {}),
    dispatch: async (toolName, toolArgs) => {
      dispatched.push({ name: toolName, args: toolArgs });
      return { content: [{ type: 'text', text: JSON.stringify({ ok: true, tool: toolName }) }] };
    },
  });
  const app = new Hono<AuthEnv>();
  app.onError((error, c) => {
    if (error instanceof CloudError) return c.json(error.toJSON(), error.status as 400);
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });
  app.post('/motion-api/phase1/call', async (c) => {
    c.set('auth', options.getCurrentAuth());
    return (await handler(c)) as unknown as Response;
  });
  const call = (name: string, args: Record<string, unknown>) =>
    app.request('/motion-api/phase1/call', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, arguments: args }),
    });
  return { call, dispatched };
}

test('OPEND-6424: /motion-api/phase1/call normalizes legacy motion_* aliases before the soft-lock guard', async () => {
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-motion-1', state: 'running' };
  let currentAuth = makeAuth('session_cookie');
  const { call, dispatched } = createPhase1BridgeApp({
    getCurrentAuth: () => currentAuth,
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? activeTurn : null),
  });

  // A legacy `motion_*` alias must not bypass the lock that the canonical name enforces.
  for (const toolName of ['motion_edit_project', 'openmotion_edit_project']) {
    const blocked = await call(toolName, { projectId: PROJECT_ID, instruction: 'stale window' });
    assert.equal(blocked.status, 409, toolName);
    const body = await blocked.json();
    assert.equal(body.code, 'PROJECT_AGENT_ACTIVE', toolName);
    assert.equal(body.applied, false, toolName);
    assert.deepEqual(body.details.activeAgentTurn, { chatId: 'chat-motion-1', state: 'running' }, toolName);
  }
  const blockedAliasManage = await call('motion_manage_project', { projectId: PROJECT_ID, action: 'rename' });
  assert.equal(blockedAliasManage.status, 409);
  assert.equal((await blockedAliasManage.json()).code, 'PROJECT_AGENT_ACTIVE');
  assert.equal(dispatched.length, 0, 'blocked writes must never reach the tool dispatcher');

  // Read tools normalize through the same path and are not blocked by the soft lock.
  const readWhileActive = await call('motion_get_project', { projectId: PROJECT_ID });
  assert.equal(readWhileActive.status, 200);
  assert.deepEqual(dispatched.map((entry) => entry.name), ['openmotion_get_project']);

  // Canonical writes pass once the turn ends, still dispatched under the canonical name.
  activeTurn = null;
  const unlocked = await call('motion_edit_project', { projectId: PROJECT_ID });
  assert.equal(unlocked.status, 200);
  assert.deepEqual(dispatched.map((entry) => entry.name), ['openmotion_get_project', 'openmotion_edit_project']);

  // Pilot's own turn auth keeps writing while it holds the turn.
  activeTurn = { chatId: 'chat-motion-1', state: 'running' };
  currentAuth = makeAuth('pilot_turn');
  const pilotWrite = await call('motion_edit_project', { projectId: PROJECT_ID });
  assert.equal(pilotWrite.status, 200);
  assert.equal(dispatched.at(-1)?.name, 'openmotion_edit_project');
});

test('OPEND-6424: /phase1/call write guard falls back to the catalog active project for aliased writes', async () => {
  const { call, dispatched } = createPhase1BridgeApp({
    getCurrentAuth: () => makeAuth('session_cookie'),
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? { chatId: 'chat-1', state: 'waiting' } : null),
    activeProjectId: PROJECT_ID,
  });

  const blocked = await call('motion_restore_version', { versionId: 'ver-1' });
  assert.equal(blocked.status, 409);
  const body = await blocked.json();
  assert.equal(body.code, 'PROJECT_AGENT_ACTIVE');
  assert.deepEqual(body.details.activeAgentTurn, { chatId: 'chat-1', state: 'waiting' });
  assert.equal(dispatched.length, 0);
});

test('OPEND-6424: write guards fail closed with a retryable 503 when the active-turn lookup throws', async () => {
  const resolverError = new Error('connection terminated unexpectedly');
  const throwingResolver = async () => {
    throw resolverError;
  };

  // a) Direct guard: a resolver failure becomes a structured, retryable 503 instead of an unlocked write.
  const directDeps: DisklessStudioDeps = {
    db: {} as never,
    storage: {} as never,
    workspace: {} as never,
    files: {} as never,
    history: {} as never,
    assetNames: {} as never,
    resolveActiveAgentTurn: throwingResolver,
  };
  await assert.rejects(
    () => assertNoActiveAgentTurn(directDeps, makeAuth('session_cookie'), PROJECT_ID),
    (error: unknown) => {
      assert.ok(error instanceof CloudError, 'expected a CloudError');
      assert.equal(error.code, 'AGENT_TURN_CHECK_UNAVAILABLE');
      assert.equal(error.status, 503);
      assert.equal(error.retryable, true);
      return true;
    },
  );

  // b) Studio browser file writes and semantic (`getSemanticEditAuth`) writes both return 503 and commit nothing.
  let commitCalls = 0;
  let currentAuth = makeAuth('session_cookie');
  const studioDeps: DisklessStudioDeps = {
    db: {} as never,
    storage: {} as never,
    workspace: {} as never,
    files: {
      async commitChanges() {
        commitCalls += 1;
        return {
          versionsByPath: { 'index.html': '"sha256:abc"' },
          revision: 'rev-8',
          versionId: 'ver-8',
          writeToken: 'wt-1',
        };
      },
    } as never,
    history: {} as never,
    assetNames: {} as never,
    resolveActiveAgentTurn: throwingResolver,
    resolveAuth: () => currentAuth,
  };
  const studioApp = new Hono<{ Variables: StudioVariables }>();
  studioApp.onError((error, c) => handleStudioError(c, error));
  studioApp.route('/', createStudioFilesRoutes(studioDeps));
  studioApp.route('/', createStudioFileMutationsRoutes(studioDeps));

  const unavailablePut = await studioApp.request(`/api/projects/${PROJECT_ID}/files/index.html`, {
    method: 'PUT',
    headers: { 'If-Match': '"sha256:prev"', 'Content-Type': 'text/plain' },
    body: '<html>stale</html>',
  });
  assert.equal(unavailablePut.status, 503);
  const unavailablePutBody = await unavailablePut.json();
  assert.equal(unavailablePutBody.code, 'AGENT_TURN_CHECK_UNAVAILABLE');
  assert.equal(unavailablePutBody.retryable, true);
  assert.equal(unavailablePutBody.applied, false);

  currentAuth = makeAuth('pat');
  const unavailableMutation = await studioApp.request(`/api/projects/${PROJECT_ID}/file-mutations/patch-element-batches`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ batches: [] }),
  });
  assert.equal(unavailableMutation.status, 503);
  assert.equal((await unavailableMutation.json()).code, 'AGENT_TURN_CHECK_UNAVAILABLE');
  assert.equal(commitCalls, 0, 'an unverifiable lock must never commit project files');

  // c) The phase-1 bridge write guard returns the same retryable 503 and never dispatches the write.
  const { call, dispatched } = createPhase1BridgeApp({
    getCurrentAuth: () => makeAuth('session_cookie'),
    resolveActiveAgentTurn: throwingResolver,
  });
  for (const toolName of ['motion_edit_project', 'openmotion_edit_project']) {
    const unavailableWrite = await call(toolName, { projectId: PROJECT_ID });
    assert.equal(unavailableWrite.status, 503, toolName);
    const body = await unavailableWrite.json();
    assert.equal(body.code, 'AGENT_TURN_CHECK_UNAVAILABLE', toolName);
    assert.equal(body.retryable, true, toolName);
  }
  assert.equal(dispatched.length, 0);
});

test('OPEND-6424: /phase1/call guards project-writing openmotion_assets_use actions', async () => {
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-motion-1', state: 'running' };
  let currentAuth = makeAuth('session_cookie');
  const { call, dispatched } = createPhase1BridgeApp({
    getCurrentAuth: () => currentAuth,
    resolveActiveAgentTurn: async (_auth, projectId) => (projectId === PROJECT_ID ? activeTurn : null),
  });

  // `import_to_project` and `install_component` commit project files, so they obey the lock under both the
  // canonical `openmotion_assets_use` name and the legacy `motion_assets_use` / `openmotion_assets` names.
  const projectWritingCalls: Array<[string, Record<string, unknown>, string]> = [
    ['openmotion_assets_use', { action: 'import_to_project', assetId: 'asset-1', versionId: 'ver-1' }, 'import_to_project'],
    ['motion_assets_use', { action: 'import_to_project', assetId: 'asset-1', versionId: 'ver-1' }, 'legacy import_to_project'],
    ['openmotion_assets', { action: 'import_to_project', assetId: 'asset-1', versionId: 'ver-1' }, 'compat import_to_project'],
    ['openmotion_assets_use', { action: 'install_component', name: 'hero-title' }, 'install_component'],
    ['openmotion_assets', { action: 'install_component', name: 'hero-title' }, 'compat install_component'],
  ];
  for (const [toolName, args, label] of projectWritingCalls) {
    const blocked = await call(toolName, { ...args, projectId: PROJECT_ID, requestId: 'req-assets-1' });
    assert.equal(blocked.status, 409, label);
    const body = await blocked.json();
    assert.equal(body.code, 'PROJECT_AGENT_ACTIVE', label);
    assert.equal(body.applied, false, label);
    assert.deepEqual(body.details.activeAgentTurn, { chatId: 'chat-motion-1', state: 'running' }, label);
  }
  assert.equal(dispatched.length, 0, 'blocked asset writes must never reach the tool dispatcher');

  // Asset actions that do not write project files stay available while the Super Agent holds the turn.
  for (const action of ['list', 'read', 'status']) {
    const allowed = await call('openmotion_assets_use', { action, assetId: 'asset-1', versionId: 'ver-1' });
    assert.equal(allowed.status, 200, action);
  }
  assert.deepEqual(dispatched.map((entry) => entry.name), [
    'openmotion_assets_use',
    'openmotion_assets_use',
    'openmotion_assets_use',
  ]);

  // Pilot's own turn auth keeps importing into the project while it holds the turn.
  currentAuth = makeAuth('pilot_turn');
  const pilotImport = await call('openmotion_assets_use', {
    action: 'import_to_project',
    projectId: PROJECT_ID,
    assetId: 'asset-1',
    versionId: 'ver-1',
  });
  assert.equal(pilotImport.status, 200);
  assert.equal(dispatched.at(-1)?.name, 'openmotion_assets_use');

  // Once the turn ends, the same browser import reaches the dispatcher again.
  activeTurn = null;
  currentAuth = makeAuth('session_cookie');
  const unlocked = await call('openmotion_assets_use', {
    action: 'import_to_project',
    projectId: PROJECT_ID,
    assetId: 'asset-1',
    versionId: 'ver-1',
  });
  assert.equal(unlocked.status, 200);
});

test('OPEND-6424: asset write actions use the catalog active project and fail closed when unverifiable', async () => {
  // Without an explicit projectId the guard resolves the caller's active project, so the lock still applies.
  const { call, dispatched } = createPhase1BridgeApp({
    getCurrentAuth: () => makeAuth('session_cookie'),
    resolveActiveAgentTurn: async (_auth, projectId) =>
      projectId === PROJECT_ID ? { chatId: 'chat-assets-1', state: 'waiting' } : null,
    activeProjectId: PROJECT_ID,
  });
  for (const action of ['import_to_project', 'install_component']) {
    const blocked = await call('openmotion_assets_use', { action, assetId: 'asset-1', versionId: 'ver-1', name: 'hero-title' });
    assert.equal(blocked.status, 409, action);
    const body = await blocked.json();
    assert.equal(body.code, 'PROJECT_AGENT_ACTIVE', action);
    assert.deepEqual(body.details.activeAgentTurn, { chatId: 'chat-assets-1', state: 'waiting' }, action);
  }
  assert.equal(dispatched.length, 0);

  // An unverifiable lookup fails closed with a retryable 503 instead of letting the import through.
  const failing = createPhase1BridgeApp({
    getCurrentAuth: () => makeAuth('session_cookie'),
    resolveActiveAgentTurn: async () => {
      throw new Error('connection terminated unexpectedly');
    },
  });
  for (const action of ['import_to_project', 'install_component']) {
    const unavailable = await failing.call('openmotion_assets_use', {
      action,
      projectId: PROJECT_ID,
      assetId: 'asset-1',
      versionId: 'ver-1',
      name: 'hero-title',
    });
    assert.equal(unavailable.status, 503, action);
    const body = await unavailable.json();
    assert.equal(body.code, 'AGENT_TURN_CHECK_UNAVAILABLE', action);
    assert.equal(body.retryable, true, action);
    assert.equal(body.applied, false, action);
  }
  assert.equal(failing.dispatched.length, 0);
});

test('OPEND-6424: read-only status projections stay fail-open when the active-turn lookup throws', async () => {
  let renameCalls = 0;
  const workspace = {
    async getCatalog() {
      return { activeId: PROJECT_ID, projects: [{ id: PROJECT_ID, title: 'V7 Motion' }], sessions: [] };
    },
    async getProject() {
      return {
        id: PROJECT_ID,
        title: 'V7 Motion',
        sessionId: 'sess-1',
        revision: 'rev-7',
        currentVersionId: 'ver-7',
        currentVersionNumber: 7,
        currentHistorySeq: 7,
      };
    },
    async renameProject(_auth: AuthContext, _id: string, input: { title: string }) {
      renameCalls += 1;
      return { project: { id: PROJECT_ID, title: input.title }, replayed: false };
    },
  };
  const app = createProjectsRouter({
    workspace: workspace as never,
    files: {} as never,
    history: {} as never,
    assetNames: {} as never,
    workRounds: {} as never,
    resolveActiveAgentTurn: async () => {
      throw new Error('connection terminated unexpectedly');
    },
    resolveAuth: () => makeAuth('session_cookie'),
  });

  const status = await app.request(`/motion-api/project/status?view=summary&projectId=${PROJECT_ID}`);
  assert.equal(status.status, 200);
  assert.equal((await status.json()).activeAgentTurn, null);

  // The same unverifiable lookup blocks the write path with a retryable 503, not a 200.
  const blockedRename = await app.request(`/motion-api/projects/${PROJECT_ID}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Window B Attempt', expectedTitle: 'V7 Motion' }),
  });
  assert.equal(blockedRename.status, 503);
  const blockedBody = await blockedRename.json();
  assert.equal(blockedBody.code, 'AGENT_TURN_CHECK_UNAVAILABLE');
  assert.equal(blockedBody.retryable, true);
  assert.equal(renameCalls, 0);
});

test('OPEND-6424: phase-1 caption writes guard the transcript project while reads and Pilot writes remain available', async () => {
  let currentAuth = makeAuth('pat');
  let activeTurn: ActiveProjectAgentTurn | null = { chatId: 'chat-captions', state: 'running' };
  let lookupUnavailable = false;
  const { call, dispatched } = createPhase1BridgeApp({
    getCurrentAuth: () => currentAuth,
    resolveActiveAgentTurn: async (_auth, projectId) => {
      if (lookupUnavailable) throw new Error('Turn lookup unavailable');
      return projectId === PROJECT_ID ? activeTurn : null;
    },
    activeProjectId: 'another-project',
  });
  for (const command of ['caption_add', 'caption_update', 'caption_toggle']) {
    for (const tool of ['openmotion_assets_use', 'motion_assets_use', 'openmotion_assets']) {
      const response = await call(tool, {
        action: 'transcript',
        transcript: { command, projectId: PROJECT_ID, compositionPath: 'index.html' },
      });
      assert.equal(response.status, 409, command);
      const body = await response.json();
      assert.equal(body.code, 'PROJECT_AGENT_ACTIVE');
      assert.equal(body.applied, false);
    }
  }
  assert.equal(dispatched.length, 0);
  const nested = { command: 'caption_add', projectId: PROJECT_ID, compositionPath: 'index.html' };
  const fallback = await call('openmotion_assets_use', {
    action: 'transcript', projectId: PROJECT_ID, transcript: { command: 'caption_toggle' },
  });
  assert.equal(fallback.status, 409);
  const other = await call('openmotion_assets_use', {
    action: 'transcript', projectId: PROJECT_ID, transcript: { ...nested, projectId: 'another-project' },
  });
  assert.equal(other.status, 200);
  for (const command of ['caption_tracks', 'caption_export']) {
    const response = await call('openmotion_assets_use', {
      action: 'transcript', transcript: { ...nested, command },
    });
    assert.equal(response.status, 200);
  }
  currentAuth = makeAuth('pilot_turn');
  assert.equal((await call('openmotion_assets_use', { action: 'transcript', transcript: nested })).status, 200);
  currentAuth = makeAuth('pat');
  lookupUnavailable = true;
  const unavailable = await call('openmotion_assets_use', { action: 'transcript', transcript: nested });
  assert.equal(unavailable.status, 503);
  const body = await unavailable.json();
  assert.equal(body.code, 'AGENT_TURN_CHECK_UNAVAILABLE');
  assert.equal(body.retryable, true);
  assert.equal(dispatched.length, 4);
  lookupUnavailable = false;
  activeTurn = null;
  assert.equal((await call('openmotion_assets_use', { action: 'transcript', transcript: nested })).status, 200);
});
