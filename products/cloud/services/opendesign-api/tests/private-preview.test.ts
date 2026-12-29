import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { EncryptJWT, jwtDecrypt } from 'jose';
import { test } from 'node:test';
import { DesignAccessError, type DesignAuthority } from '../src/auth/design-authorize.js';
import { createPrivatePreview } from '../src/auth/private-preview.js';
import type { Session } from '../src/auth/session.js';
import type { Queryable, QueryResultRow } from '../src/db/types.js';

const viewer: Session = {
  id: 'session-opaque-id', authUserId: 'auth-subject', appUserId: 'viewer-identity', credentialRevision: 'original',
  activeWorkspaceId: 'another-tab', email: '', name: null, avatarUrl: null,
};
const target = { workspaceId: 'selected-team', projectId: 'design-id', versionId: 'previous', path: 'assets/a b.png' };
const key = () => randomBytes(32).toString('base64url');

function setup(secret = key()) {
  const state = {
    now: 1800000000123, active: true, member: 'viewer-member', removed: false,
    membershipChecks: 0, lookups: 0, available: true, session: { ...viewer },
    snapshot: {
      ownerMemberId: 'another-author', visibility: 'team', mode: 'editable', shelfProjectId: 'shelf-identity',
      revision: '9', blobSha256: 'ab'.repeat(32), sizeBytes: 419,
    },
  };
  const db: Queryable = {
    async query<R extends QueryResultRow>(sql: string, params?: readonly unknown[]) {
      state.lookups++;
      let rows: unknown[];
      if (sql.includes('FROM design_auth_sessions')) {
        assert.match(sql, /revoked_at IS NULL AND expires_at > NOW\(\)/);
        assert.deepEqual(params, [viewer.id]);
        rows = state.active ? [state.session] : [];
      } else {
        assert.match(sql, /v.project_id = p.project_id/);
        assert.match(sql, /p.deleted_at IS NULL/);
        assert.match(sql, /jsonb_array_elements\(v.files_manifest\)/);
        assert.deepEqual(params, [target.workspaceId, target.projectId, target.versionId, target.path]);
        rows = state.available ? [state.snapshot] : [];
      }
      return { rows: rows as R[], rowCount: rows.length };
    },
  };
  const authority: DesignAuthority = {
    async membership(actor, workspaceId) {
      state.membershipChecks++;
      assert.equal(actor.appUserId, viewer.appUserId);
      assert.equal(workspaceId, target.workspaceId);
      assert.equal(actor.allows({ action: 'project.write', workspaceId, projectId: target.projectId }), false);
      if (state.removed) throw new DesignAccessError('WORKSPACE_FORBIDDEN', 'Removed');
      return {
        workspaceId, appUserId: actor.appUserId, workspaceMemberId: state.member,
        workspaceType: 'team', role: 'member', effectiveWriteAccess: 'read_only', membershipVersion: null,
      };
    },
    async preflight() { assert.fail('Preview cannot incur a charge'); },
  };
  const preview = createPrivatePreview({ db, authority, secret, now: () => state.now });
  return { preview, state };
}

test('opaque tickets retrieve only the issued file and recheck the viewer on every read without cookies', async () => {
  const { preview, state } = setup();
  const { token, expiresAt } = await preview.issue(viewer, target);
  assert.ok(expiresAt > state.now && expiresAt <= state.now + 120000);
  const expected = { projectId: 'shelf-identity', path: target.path, sizeBytes: 419, revision: '9' };
  for (const field of [viewer.id, viewer.appUserId, target.path, target.workspaceId, target.projectId]) {
    assert.ok(!token.includes(field));
  }
  assert.deepEqual(await preview.verify(token), expected);
  assert.deepEqual(await preview.verify(token, target), expected);
  assert.equal(state.membershipChecks, 3);
  state.now = expiresAt;
  await assert.rejects(preview.verify(token), { code: 'UNAUTHORIZED' });
  assert.equal(state.membershipChecks, 3);
});

test('no lookup on tampering, target substitution, wrong secret or public share tokens', async () => {
  const { preview, state } = setup();
  const { token } = await preview.issue(viewer, target);
  const lookups = state.lookups;
  for (const invalid of ['public-token', '', 'x'.repeat(8193), token + '=', token.slice(0, -1),
    token.slice(0, -3) + (token.at(-3) === 'A' ? 'B' : 'A') + token.slice(-2)]) {
    await assert.rejects(preview.verify(invalid), { code: 'UNAUTHORIZED' });
  }
  for (const field of Object.keys(target)) {
    await assert.rejects(preview.verify(token, { ...target, [field]: 'different' }), { code: 'UNAUTHORIZED' });
  }
  assert.equal(state.lookups, lookups);
  await assert.rejects(setup().preview.verify(token), { code: 'UNAUTHORIZED' });
  assert.throws(() => setup('short'));
});

test('revocation, session rotation, account replacement and member rejoin invalidate prior tickets', async () => {
  const { preview, state } = setup();
  const { token } = await preview.issue(viewer, target);
  state.active = false;
  await assert.rejects(preview.issue(viewer, target), { code: 'UNAUTHORIZED' });
  await assert.rejects(preview.verify(token), { code: 'UNAUTHORIZED' });
  state.active = true;
  for (const field of ['authUserId', 'appUserId', 'credentialRevision']) {
    state.session = { ...viewer, [field]: 'replaced' };
    await assert.rejects(preview.verify(token), { code: 'UNAUTHORIZED' });
  }
  state.session = { ...viewer };
  state.removed = true;
  await assert.rejects(preview.verify(token), { code: 'WORKSPACE_FORBIDDEN' });
  state.removed = false;
  state.member = 'new-membership';
  await assert.rejects(preview.issue(viewer, target, 'viewer-member'), { code: 'WORKSPACE_FORBIDDEN' });
  const fresh = await preview.issue(viewer, target, state.member);
  assert.equal((await preview.verify(fresh.token)).path, target.path);
  await assert.rejects(preview.verify(token), { code: 'WORKSPACE_FORBIDDEN' });
});

test('project scope, snapshot identity and exact manifest entry remain mandatory on every use', async () => {
  const { preview, state } = setup();
  for (const path of ['../private', '/root', 'a//b', 'a\\b', 'a/./b']) {
    await assert.rejects(preview.issue(viewer, { ...target, path }), { code: 'INVALID_ARGUMENT' });
  }
  const { token } = await preview.issue(viewer, target);
  const initial = { ...state.snapshot };
  for (const change of [{ revision: '10' }, { shelfProjectId: 'other' }, { sizeBytes: 418 }, { blobSha256: 'changed' }]) {
    state.snapshot = { ...initial, ...change };
    await assert.rejects(preview.verify(token), { code: 'UNAUTHORIZED' });
  }
  state.snapshot = { ...initial, visibility: 'private' };
  await assert.rejects(preview.issue(viewer, target), { code: 'PROJECT_NOT_FOUND' });
  await assert.rejects(preview.verify(token), { code: 'PROJECT_NOT_FOUND' });
  state.available = false;
  await assert.rejects(preview.verify(token), { code: 'PROJECT_NOT_FOUND' });
});

test('pre-migration preview tickets remain bound to the same digest after cleanup', async () => {
  const secret = key();
  const { preview, state } = setup(secret);
  const digest = state.snapshot.blobSha256;
  const legacy = '"sha256:' + digest.toUpperCase() + '"';
  state.snapshot.blobSha256 = legacy;
  const { token } = await preview.issue(viewer, target);
  const audience = 'design-private-preview-v1';
  const encryptionKey = createHash('sha256').update(audience).update('\0').update(secret).digest();
  const { payload, protectedHeader } = await jwtDecrypt(token, encryptionKey, { currentDate: new Date(state.now) });
  assert.equal(payload.blobSha256, digest);
  const oldToken = await new EncryptJWT({ ...payload, blobSha256: legacy })
    .setProtectedHeader(protectedHeader).encrypt(encryptionKey);
  assert.equal((await preview.verify(token, target)).path, target.path);
  state.snapshot.blobSha256 = digest;
  assert.equal((await preview.verify(oldToken, target)).path, target.path);
  state.snapshot.blobSha256 = 'cd'.repeat(32);
  await assert.rejects(preview.verify(oldToken, target), { code: 'UNAUTHORIZED' });
});
