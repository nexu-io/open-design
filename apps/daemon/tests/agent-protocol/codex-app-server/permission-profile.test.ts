import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachCodexAppServerSession,
  type CodexAppServerSessionOptions,
} from '../../../src/agent-protocol/codex-app-server/session.js';
import {
  CODEX_PERMISSION_PROFILE_ENV_VAR,
  codexPermissionProfile,
} from '../../../src/runtimes/defs/codex.js';

/**
 * Issue #9712 — Codex permission profiles on the app-server transport.
 *
 * Every assertion here reads the JSON-RPC frame the session actually wrote to
 * the child's stdin, because that frame is the only thing codex can act on: a
 * helper returning the right string proves nothing about what the server was
 * asked for.
 *
 * Three properties have to hold for this change to be safe:
 *
 *   1. With the switch unset the wire is what it has always been — `sandbox`,
 *      no `permissions`, no experimental opt-in.
 *   2. With the switch set the thread carries `permissions` and NEVER `sandbox`
 *      beside it; codex rejects that combination with `-32600`.
 *   3. A server too old to read `permissions` gets no thread at all. The field
 *      is not `deny_unknown_fields`, so an old server would drop it silently
 *      and run under a boundary nobody chose.
 */
type JsonObject = Record<string, unknown>;

/** One decoded JSON-RPC frame as this session writes it to the child. */
type Frame = {
  jsonrpc?: string;
  id?: number;
  method?: string;
  params?: JsonObject;
  result?: unknown;
  error?: unknown;
};

class FakeChild extends EventEmitter {
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  written: string[] = [];
  killed = false;
  stdinEnded = 0;
  stdin = {
    write: (chunk: string, cb?: (err?: Error | null) => void) => {
      this.written.push(String(chunk));
      cb?.(null);
      return true;
    },
    end: () => {
      this.stdinEnded += 1;
    },
    destroyed: false,
  };
  kill(signal?: string) {
    this.killed = true;
    this.emit('killed', signal);
    return true;
  }
  /** Feed one raw line from the agent's stdout. */
  say(obj: unknown) {
    this.stdout.emit('data', `${JSON.stringify(obj)}\n`);
  }
  frames(): Frame[] {
    return this.written
      .join('')
      .split('\n')
      .filter(Boolean)
      // The frames under test were written by this session from its own
      // literals, so the shape is known; the assertions read `params` fields.
      .map((line) => JSON.parse(line) as Frame);
  }
  sent(method: string): Frame | undefined {
    return this.frames().find((f) => f.method === method);
  }
  /** The frame that opens the thread, whichever method this turn used. */
  thread(): Frame | undefined {
    return this.sent('thread/start') ?? this.sent('thread/resume');
  }
}

function paramsOf(frame: Frame | undefined): JsonObject {
  if (!frame?.params) throw new Error(`frame was never sent: ${frame?.method ?? '<none>'}`);
  return frame.params;
}

function harness(overrides: Partial<CodexAppServerSessionOptions> = {}) {
  const child = new FakeChild();
  const agentEvents: JsonObject[] = [];
  const session = attachCodexAppServerSession({
    child,
    prompt: 'hello codex',
    cwd: '/workspace',
    model: 'gpt-5.4-mini',
    reasoning: 'high',
    serviceTier: null,
    sandboxMode: 'workspace-write',
    resumeSessionId: null,
    onAgentEvent: (ev) => agentEvents.push(ev),
    ...overrides,
  });
  return { child, agentEvents, session };
}

/**
 * Answer `initialize` with a raw result object, so a case can send NO
 * `userAgent` at all. A default parameter would turn an explicit `undefined`
 * back into the supported version and hide exactly the case it is meant to
 * pin: a server whose version this session cannot read.
 */
function answerInitialize(child: FakeChild, result: JsonObject = { userAgent: 'codex/0.149.1' }) {
  child.say({ jsonrpc: '2.0', id: child.sent('initialize')?.id, result });
}

function answerThread(child: FakeChild, result: JsonObject = {}) {
  child.say({
    jsonrpc: '2.0',
    id: child.thread()?.id,
    result: { thread: { id: 'th-1', cwd: '/workspace' }, ...result },
  });
}

function permissionEvents(agentEvents: JsonObject[]): JsonObject[] {
  return agentEvents.filter((e) => e.name === 'codex_permission_profile');
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('codex permission profile (issue #9712)', () => {
  describe('operator switch', () => {
    it('selects nothing unless the variable names a profile', () => {
      expect(codexPermissionProfile({})).toBeNull();
      expect(codexPermissionProfile({ [CODEX_PERMISSION_PROFILE_ENV_VAR]: '' })).toBeNull();
      expect(codexPermissionProfile({ [CODEX_PERMISSION_PROFILE_ENV_VAR]: '   ' })).toBeNull();
      // `default` is the daemon's synthetic "user did not choose" sentinel for
      // every codex option; an operator typing it means the same thing here.
      expect(codexPermissionProfile({ [CODEX_PERMISSION_PROFILE_ENV_VAR]: 'default' })).toBeNull();
    });

    it('passes a named or built-in profile id through verbatim', () => {
      expect(codexPermissionProfile({ [CODEX_PERMISSION_PROFILE_ENV_VAR]: 'project-edit' }))
        .toBe('project-edit');
      expect(codexPermissionProfile({ [CODEX_PERMISSION_PROFILE_ENV_VAR]: '  :read-only  ' }))
        .toBe(':read-only');
    });
  });

  describe('default run — no switch', () => {
    it('still sends the legacy sandbox field and no permissions field', () => {
      const { child } = harness();
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/start'));
      expect(params.sandbox).toBe('workspace-write');
      expect('permissions' in params).toBe(false);
    });

    it('does not opt into the experimental API surface', () => {
      const { child } = harness();
      expect(paramsOf(child.sent('initialize')).capabilities).toEqual({
        experimentalApi: false,
        requestAttestation: false,
      });
    });

    it('stays on sandbox even when the response reports an active profile', () => {
      const { child, agentEvents } = harness();
      answerInitialize(child);
      answerThread(child, {
        sandbox: { type: 'workspaceWrite' },
        activePermissionProfile: { id: ':workspace' },
      });
      // A run that did not ask for a profile has nothing to reconcile, and the
      // diagnostic channel must stay quiet for it.
      expect(permissionEvents(agentEvents)).toEqual([]);
    });

    it('reports no error and opens the thread on an old server', () => {
      const { child, agentEvents } = harness();
      answerInitialize(child, { userAgent: 'codex/0.100.0' });
      expect(child.sent('thread/start')).toBeDefined();
      expect(agentEvents.some((e) => e.type === 'error')).toBe(false);
    });
  });

  describe('profile run — switch set', () => {
    it('sends permissions instead of sandbox on thread/start', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child } = harness();
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/start'));
      expect(params.permissions).toBe('project-edit');
      // The upstream handler answers `-32600` when both fields arrive.
      expect('sandbox' in params).toBe(false);
    });

    it('sends permissions instead of sandbox on thread/resume', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, ':read-only');
      const { child } = harness({ resumeSessionId: 'th-prev' });
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/resume'));
      expect(params.threadId).toBe('th-prev');
      expect(params.permissions).toBe(':read-only');
      expect('sandbox' in params).toBe(false);
    });

    it('drops the resolved sandbox mode entirely, including danger-full-access', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child } = harness({ sandboxMode: 'danger-full-access' });
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/start'));
      expect('sandbox' in params).toBe(false);
      expect(params.permissions).toBe('project-edit');
    });

    it('opts into experimentalApi, which the permissions field requires', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child } = harness();
      expect(paramsOf(child.sent('initialize')).capabilities).toEqual({
        experimentalApi: true,
        requestAttestation: false,
      });
    });

    it('keeps the approval policy and cwd the thread has always carried', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child } = harness();
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/start'));
      expect(params.cwd).toBe('/workspace');
      expect(params.approvalPolicy).toBe('never');
    });
  });

  describe('explicit run selection', () => {
    it('lets the run selection override the process environment', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'process-env-profile');
      const { child } = harness({ permissionProfile: 'saved-profile' });
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/start'));
      expect(params.permissions).toBe('saved-profile');
      expect('sandbox' in params).toBe(false);
    });

    it('lets an explicit null mask the process environment', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'process-env-profile');
      const { child } = harness({ permissionProfile: null });
      answerInitialize(child);
      const params = paramsOf(child.sent('thread/start'));
      expect(params.sandbox).toBe('workspace-write');
      expect('permissions' in params).toBe(false);
    });
  });

  describe('server version floor', () => {
    // rust-v0.131.0 is the first release whose `permissions` deserializer
    // accepts a bare string; below it the field is object-only or absent.
    const versionCases: Array<[unknown, boolean]> = [
      ['codex/0.131.0', true],
      ['codex/0.133.0', true],
      ['codex/0.149.1', true],
      ['codex/1.0.0', true],
      ['codex/0.130.9', false],
      ['codex/0.128.0', false],
      ['codex/0.95.0', false],
      ['codex/0.130.0-alpha.1', false],
      ['codex/unknown', false],
      ['', false],
      [undefined, false],
    ];
    it.each(versionCases)('sends a profile to %s: %s', (userAgent, supported) => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child, agentEvents } = harness();
      answerInitialize(child, { userAgent });
      if (supported) {
        expect(paramsOf(child.sent('thread/start')).permissions).toBe('project-edit');
        return;
      }
      // Fail closed. `ThreadStartParams` has no `deny_unknown_fields`, so an
      // old server would ignore the field and run under its own sandbox.
      expect(child.sent('thread/start')).toBeUndefined();
      expect(child.sent('thread/resume')).toBeUndefined();
      expect(child.sent('turn/start')).toBeUndefined();
      expect(child.stdinEnded).toBe(1);
      const error = agentEvents.find((e) => e.type === 'error');
      expect(String(error?.message)).toContain(CODEX_PERMISSION_PROFILE_ENV_VAR);
    });

    it('never falls back to the sandbox field on an old server', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child } = harness();
      answerInitialize(child, { userAgent: 'codex/0.120.0' });
      expect(child.frames().some((f) => f.method?.startsWith('thread/'))).toBe(false);
    });
  });

  describe('effective permission state', () => {
    it('reports the profile codex actually enforced on the diagnostic channel', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child, agentEvents } = harness();
      answerInitialize(child);
      answerThread(child, {
        sandbox: { type: 'workspaceWrite', networkAccess: false },
        activePermissionProfile: { id: 'project-edit', extends: ':workspace' },
      });
      expect(permissionEvents(agentEvents)).toEqual([{
        type: 'diagnostic',
        name: 'codex_permission_profile',
        requested: 'project-edit',
        sandboxType: 'workspaceWrite',
        activeProfile: 'project-edit',
        activeProfileExtends: ':workspace',
      }]);
    });

    it('surfaces a requirement-forced fallback instead of hiding it', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child, agentEvents } = harness();
      answerInitialize(child);
      // Managed requirements can replace the requested profile; codex clears
      // the active-profile metadata when it does.
      answerThread(child, {
        sandbox: { type: 'readOnly' },
        activePermissionProfile: null,
      });
      expect(permissionEvents(agentEvents)).toEqual([{
        type: 'diagnostic',
        name: 'codex_permission_profile',
        requested: 'project-edit',
        sandboxType: 'readOnly',
      }]);
    });

    it('forwards no filesystem paths from the effective policy', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child, agentEvents } = harness();
      answerInitialize(child);
      answerThread(child, {
        sandbox: { type: 'workspaceWrite', writableRoots: ['/Users/me/secret-repo'] },
        activePermissionProfile: { id: 'project-edit' },
      });
      expect(JSON.stringify(permissionEvents(agentEvents))).not.toContain('secret-repo');
    });

    it('still starts the turn after reporting', () => {
      vi.stubEnv(CODEX_PERMISSION_PROFILE_ENV_VAR, 'project-edit');
      const { child } = harness();
      answerInitialize(child);
      answerThread(child, { sandbox: { type: 'workspaceWrite' } });
      expect(paramsOf(child.sent('turn/start')).threadId).toBe('th-1');
    });
  });

  describe('fatal thread-open rejection', () => {
    it('ends the session when thread/start rejects the profile with -32600', () => {
      const { child, agentEvents } = harness({ permissionProfile: 'project-edit' });
      answerInitialize(child);
      // A profile the server cannot honour comes back as `-32600`. Reporting it
      // is not enough: without a shutdown the app-server keeps listening on an
      // open stdin, no turn ever starts, and the run sits in `running` forever.
      child.say({
        jsonrpc: '2.0',
        id: child.sent('thread/start')?.id,
        error: { code: -32600, message: 'unknown permission profile: project-edit' },
      });
      const error = agentEvents.find((e) => e.type === 'error');
      expect(String(error?.message)).toContain('thread/start');
      expect(String(error?.message)).toContain('-32600');
      expect(child.sent('turn/start')).toBeUndefined();
      expect(child.stdinEnded).toBe(1);
    });
  });
});

/**
 * A rejection that leaves no turn to complete must end the run. `request`'s
 * default error path only emits an agent event, and the app-server — unlike
 * `codex exec` — keeps listening on an open stdin, so the run would stay
 * `running` forever with nothing that can finish it. Each case feeds the real
 * JSON-RPC error the server would send and watches for the stdin EOF.
 */
describe('rejections that leave no turn to complete', () => {
  it('ends the run when the retried resume rejects after thread/unarchive', () => {
    const { child, agentEvents, session } = harness({
      resumeSessionId: 'th-prev',
      resumeSessionOwned: true,
      manageThreadVisibility: true,
    });
    answerInitialize(child);
    // Turn end archives every OD-owned thread, so from turn two on this
    // rejection — and the retried resume after unarchive — is the common path.
    const firstResume = child.frames().filter((f) => f.method === 'thread/resume')[0];
    child.say({
      jsonrpc: '2.0',
      id: firstResume?.id,
      error: { code: -32000, message: 'thread th-prev is archived' },
    });
    child.say({ jsonrpc: '2.0', id: child.sent('thread/unarchive')?.id, result: {} });
    const resumes = child.frames().filter((f) => f.method === 'thread/resume');
    expect(resumes).toHaveLength(2);
    child.say({
      jsonrpc: '2.0',
      id: resumes[1]?.id,
      error: { code: -32600, message: 'no rollout found for thread th-prev' },
    });
    // The retry's rejection must be terminal, not another unarchive attempt.
    expect(child.frames().filter((f) => f.method === 'thread/resume')).toHaveLength(2);
    expect(child.frames().filter((f) => f.method === 'thread/unarchive')).toHaveLength(1);
    expect(child.sent('turn/start')).toBeUndefined();
    const error = agentEvents.find((e) => e.type === 'error');
    expect(String(error?.message)).toContain('thread/resume');
    expect(String(error?.message)).toContain('-32600');
    expect(child.stdinEnded).toBe(1);
    expect(session.completedSuccessfully()).toBe(false);
  });

  it('ends the run when turn/start is rejected', () => {
    const { child, agentEvents, session } = harness();
    answerInitialize(child);
    answerThread(child);
    child.say({
      jsonrpc: '2.0',
      id: child.sent('turn/start')?.id,
      error: { code: -32602, message: 'unsupported service tier' },
    });
    const error = agentEvents.find((e) => e.type === 'error');
    expect(String(error?.message)).toContain('turn/start');
    expect(String(error?.message)).toContain('-32602');
    expect(child.stdinEnded).toBe(1);
    expect(session.completedSuccessfully()).toBe(false);
  });
});
