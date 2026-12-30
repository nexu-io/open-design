import assert from 'node:assert/strict';
import test from 'node:test';
import { createVelaCloudClient } from '../../src/services/vela-cloud-client.ts';
import type { GatewayCallContext } from '../../src/services/model-gateway.ts';

const options = {
  apiUrl: 'https://example.invalid',
  fetcher: fetch,
  timeoutMs: 4321,
  headers: (ctx: GatewayCallContext) => ({
    'x-internal-token': 'test-credential',
    'x-workspace-id': String(ctx.externalWorkspaceId),
    'x-member-id': String(ctx.amrWorkspaceMemberId),
  }),
};
const user = { workspaceId: 'local', externalWorkspaceId: 'wa', amrWorkspaceMemberId: 'ma', amrWorkspaceRole: 'member' } as const;

test('Vela clients isolate member credentials and disable paid submission retries', () => {
  const calls: unknown[] = [];
  const create = createVelaCloudClient(options, config => {
    assert.equal(config.auth.internalToken, 'test-credential');
    assert.equal(config.auth.kind, 'internal');
    assert.equal(config.idempotentRetries, false);
    assert.equal(config.timeouts.request, 4321);
    assert.equal(config.fetcher, fetch);
    calls.push(config.auth.headers);
    return {
      prepare: async input => ({ ...input, rule_version: '1' }),
      submitPrepared: async () => ({ taskId: 'task' }),
    };
  });
  const first = create(user);
  const second = create({ ...user, externalWorkspaceId: 'wb', amrWorkspaceMemberId: 'mb' });
  assert.notEqual(first, second);
  assert.deepEqual(calls, [
    { 'x-workspace-id': 'wa', 'x-member-id': 'ma' },
    { 'x-workspace-id': 'wb', 'x-member-id': 'mb' },
  ]);
});

test('Vela fails before creating a client without a member, role, workspace or token', () => {
  const fail = (): never => assert.fail('unexpected SDK call');
  const create = createVelaCloudClient(options, fail);
  for (const key of ['externalWorkspaceId', 'amrWorkspaceMemberId', 'amrWorkspaceRole']) {
    assert.throws(() => create({ ...user, [key]: null }), /authenticated workspace member/);
  }
  const noToken = createVelaCloudClient({ ...options, headers: () => ({}) }, fail);
  assert.throws(() => noToken(user), /authenticated workspace member/);
});

test('Vela rejects a package without prepared submission support', () => {
  const create = createVelaCloudClient(options, () => ({
    prepare: async input => ({ ...input, rule_version: '1' }),
  }));
  assert.throws(() => create(user), /must support prepare and submitPrepared/);
});
