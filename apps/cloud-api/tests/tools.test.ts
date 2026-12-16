import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DesignAuthContext } from '../src/auth/design-auth-context.js';
import { bindDesignTool, type DesignToolBinding, type DesignToolHost } from '../src/auth/tools.js';
import type { QueryResultRow, TransactionalDb } from '../src/db/types.js';
import type { WriteDeps } from '../src/write/index.js';

const binding = {
  credentialKind: 'mcp', credentialId: 'origin', credentialRevision: 'r1',
  source: 'mcp', tool: 'edit', authUserId: 'user', appUserId: 'actor', workspaceId: 'team',
  workspaceMemberId: 'member', projectId: 'design', action: 'project.write',
} as const;

function setup() {
  const current: { -readonly [K in keyof DesignAuthContext]: DesignAuthContext[K] } = {
    appUserId: binding.appUserId, workspaceId: binding.workspaceId, workspaceMemberId: binding.workspaceMemberId,
    workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable', membershipVersion: null,
  };
  const project = {
    ownerMemberId: 'member', mode: 'editable' as const, visibility: 'team' as 'private' | 'team',
  };
  const state = { kind: 'mcp' as 'mcp' | 'session', revoked: false, allowed: true, source: 'mcp', tool: 'edit', actor: 'actor', read: true };
  const host: DesignToolHost = {
    async resolveCredential(credentialId, workspaceId, kind) {
      assert.equal(kind, state.source === 'builtin' ? 'session' : 'mcp');
      assert.equal(credentialId, binding.credentialId);
      if (workspaceId !== binding.workspaceId) return null;
      if (state.revoked) return null;
      return {
        credentialKind: state.kind, credentialId, credentialRevision: binding.credentialRevision,
        authUserId: binding.authUserId, appUserId: state.actor, workspaceId: binding.workspaceId,
        allowsTool: (source, tool) => source === state.source && tool === state.tool,
        allows: req => state.allowed && 'projectId' in req && req.projectId === binding.projectId &&
          (req.action !== 'project.read' || state.read),
      };
    },
    authority: {
      async membership() { return current; },
      async preflight() { assert.fail('No billing preflight on a project tool'); },
    },
    resources: {
      async project() { return project; },
      async commentAuthor() { return 'author'; },
    },
  };
  return { current, project, state, bind: (b: DesignToolBinding = binding) => bindDesignTool(host, b) };
}

const forbidden = async () => assert.fail('Denied operation reached the host callback');

test('tool visibility is not permission to run, mount, or switch the original actor', async () => {
  const { bind, state, current } = setup();
  const edit = bind();
  assert.equal(await edit.visible(), true);
  assert.equal(await edit.run(async g => g.request.action), 'project.write');
  assert.equal(await edit.mount('rw', async (_, mode) => mode), 'rw');
  state.allowed = false;
  await assert.rejects(edit.run(forbidden), { code: 'INSUFFICIENT_SCOPE' });
  state.allowed = true;
  state.actor = 'different';
  await assert.rejects(edit.mount('rw', forbidden), { code: 'UNAUTHORIZED' });
  state.actor = 'actor';
  current.workspaceMemberId = 'rejoined';
  await assert.rejects(edit.run(forbidden), { code: 'WORKSPACE_FORBIDDEN' });
  state.revoked = true;
  assert.equal(await edit.visible(), false);
});

test('unknown operations and absent, mismatched or incomplete credential scopes fail closed', async () => {
  const { bind, state } = setup();
  for (const mismatch of [
    { projectId: 'other' }, { workspaceId: 'elsewhere' }, { tool: 'publish' },
    { source: 'builtin' }, { credentialRevision: 'expired' }, { action: 'billing.manage' }, { source: 'unknown' },
    { action: 'comment.manage', commentId: '' }, { workspaceMemberId: '' },
  ]) {
    assert.equal(await bind({ ...binding, ...mismatch } as DesignToolBinding).visible(), false);
  }
  state.read = false;
  await assert.rejects(bind().mount('rw', forbidden), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(bind().mount('other' as 'ro', forbidden), { code: 'INSUFFICIENT_SCOPE' });
});

test('credentials with the same id in another namespace never authorize a tool', async () => {
  const { bind, state } = setup();
  const mcp = bind();
  assert.equal(await mcp.visible(), true);
  state.kind = 'session';
  await assert.rejects(mcp.run(forbidden), { code: 'UNAUTHORIZED' });
  state.source = 'builtin';
  const builtin = bind({ ...binding, source: 'builtin', credentialKind: 'session' });
  assert.equal(await builtin.visible(), true);
  state.kind = 'mcp';
  await assert.rejects(builtin.mount('rw', forbidden), { code: 'UNAUTHORIZED' });
  assert.equal(await bind({ ...binding, source: 'builtin' } as unknown as DesignToolBinding).visible(), false);
});

test('built-in attachments cannot promote a peer project to writable or reuse a stale preview', async () => {
  const { bind, state, project, current } = setup();
  state.source = 'builtin';
  state.kind = 'session';
  project.ownerMemberId = 'peer';
  const peer = { ...binding, source: 'builtin', credentialKind: 'session' } as const;
  const read = bind({ ...peer, action: 'project.read' });
  const preview = bind({ ...peer, action: 'project.preview' });
  assert.equal(await read.mount('ro', async (_, mode) => mode), 'ro');
  await assert.rejects(read.mount('rw', forbidden), { code: 'INSUFFICIENT_SCOPE' });
  await assert.rejects(bind(peer).mount('rw', forbidden), { code: 'FORBIDDEN' });
  await assert.rejects(preview.mount('ro', forbidden), { code: 'INSUFFICIENT_SCOPE' });
  assert.equal(await preview.preview(async g => g.request.action), 'project.preview');
  assert.equal(await bind({ ...peer, action: 'project.comment' }).visible(), true);
  assert.equal(await bind({ ...peer, action: 'comment.manage', commentId: 'note' }).visible(), false);
  current.effectiveWriteAccess = 'read_only';
  assert.equal(await bind({ ...peer, action: 'project.comment' }).visible(), false);
  assert.equal(await bind({ ...peer, action: 'project.export' }).visible(), true);
  project.visibility = 'private';
  await assert.rejects(preview.preview(forbidden), { code: 'PROJECT_NOT_FOUND' });
});

test('finalization uses domain 3 with pinned project IDs, checking live membership before receipt replay', async () => {
  const { bind, state } = setup();
  const edit = bind();
  const receipt = { shelfRevision: '7', requestId: 'turn-1', workspaceId: 'team', projectId: 'design' };
  let transactions = 0;
  const db: TransactionalDb = {
    async query<R extends QueryResultRow>(sql: string, params?: readonly unknown[]) {
      assert.equal(params?.[0], binding.projectId);
      const row = sql.includes('design_project_versions')
        ? { version_id: 'v7', shelf_revision: '7' }
        : { project_id: 'design', workspace_id: 'team', owner_member_id: 'member',
          visibility: 'private', project_mode: 'editable' };
      return { rows: [row as unknown as R], rowCount: 1 };
    },
    async withTransaction(fn) { transactions++; return fn(db); },
  };
  const deps: Omit<WriteDeps, 'authorize'> = { db, shelf: { commit: forbidden, listFiles: forbidden } };
  await assert.rejects(edit.writeback(deps, { ...receipt, projectId: 'other' }), { code: 'INSUFFICIENT_SCOPE' });
  const replay = await edit.writeback(deps, receipt);
  assert.equal(replay.versionId, 'v7');
  assert.equal(replay.idempotentReplay, true);
  state.revoked = true;
  await assert.rejects(edit.writeback(deps, receipt), { code: 'UNAUTHORIZED' });
  assert.equal(transactions, 1);
});
