import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindDesignTool } from '../src/auth/tools.js';
import { createMcpRegistry, type McpEndpoint } from '../src/mcp/registry.js';

const subject = {
  authUserId: 'user', appUserId: 'actor', workspaceId: 'team', workspaceMemberId: 'member',
  credentialId: 'original', credentialRevision: '1', projectId: 'design',
};
const input = {
  requestId: 'd911f2c3-2eda-4a70-849d-e77a0d05d0e2', expectedRevision: '17', path: 'index.html', content: 'text',
};

function fixture() {
  const current = {
    revoked: false, read: true, readTool: true, write: true, outage: false, member: 'member',
    resolutions: 0, checks: 0, calls: 0,
  };
  const bindTool: McpEndpoint['bindTool'] = (binding, resolveCredential) => bindDesignTool({
    resolveCredential,
    authority: {
      async membership() {
        return {
          appUserId: 'actor', workspaceId: 'team', workspaceMemberId: current.member,
          membershipVersion: String(++current.checks), workspaceType: 'team', role: 'member', effectiveWriteAccess: 'writable',
        };
      },
      async preflight() { assert.fail('Unexpected billing'); },
    },
    resources: {
      async project() { return { mode: 'editable', visibility: 'private', ownerMemberId: 'member' }; },
      async commentAuthor() { return null; },
    },
  }, binding);
  const registry = createMcpRegistry({
    subject: { ...subject }, bindTool,
    async resolveCredential(id, workspace, kind) {
      assert.deepEqual([id, workspace, kind], ['original', 'team', 'mcp']);
      current.resolutions++;
      if (current.outage) throw new Error('authority failure');
      if (current.revoked) return null;
      return {
        ...subject, credentialKind: 'mcp',
        allowsTool: (source, tool, req) => source === 'mcp' && req.expectedMemberId === subject.workspaceMemberId &&
          req.workspaceId === subject.workspaceId && 'projectId' in req && req.projectId === subject.projectId &&
          (req.action === 'project.write' ? tool === 'design_write_entry'
            : req.action === 'project.read' && tool === 'design_read_entry' && current.readTool),
        allows: req => req.action === 'project.read' ? current.read : current.write,
      };
    },
    handlers: {
      async design_read_entry() {
        return { projectId: 'design', versionId: 'v', revision: '17', path: 'index.html', content: 'text' };
      },
      async design_write_entry(binding, args, grant) {
        current.calls++;
        assert.deepEqual(binding, {
          ...subject, source: 'mcp', credentialKind: 'mcp', action: 'project.write', tool: 'design_write_entry',
        });
        assert.equal(grant.request.action, 'project.write');
        assert.equal(grant.context.membershipVersion, String(current.checks));
        assert.deepEqual(args, input);
        return { projectId: 'design', requestId: args.requestId, versionId: 'v2', revision: '18', idempotentReplay: false };
      },
    },
  });
  return { registry, current };
}

test('list filters absent handlers and denied tools, surfaces outages and never grants execution', async () => {
  const { current, registry } = fixture();
  assert.deepEqual(await registry.list(), ['design_read_entry', 'design_write_entry']);
  const before = current.checks;
  const args = { ...input };
  const call = registry.call('design_write_entry', args);
  args.content = 'mutated while awaiting authorization';
  assert.equal((await call).revision, '18');
  assert.ok(current.checks > before);
  current.write = false;
  assert.deepEqual(await registry.list(), ['design_read_entry']);
  await assert.rejects(registry.call('design_write_entry', input), { code: 'INSUFFICIENT_SCOPE' });
  current.write = true;
  current.read = false;
  assert.deepEqual(await registry.list(), []);
  await assert.rejects(registry.call('design_write_entry', input), { code: 'INSUFFICIENT_SCOPE' });
  current.read = true;
  current.member = 'rejoined';
  await assert.rejects(registry.call('design_write_entry', input), { code: 'WORKSPACE_FORBIDDEN' });
  current.revoked = true;
  await assert.rejects(registry.call('design_write_entry', input), { code: 'UNAUTHORIZED' });
  current.outage = true;
  await assert.rejects(registry.list(), /authority failure/);
  assert.equal(current.calls, 1);
});

test('unknown, inherited and unregistered names and read selectors cannot dispatch', async () => {
  const { registry, current } = fixture();
  for (const name of ['constructor', '__proto__', 'design_get_state', 'other']) {
    await assert.rejects(registry.call(name as 'design_get_state', {}));
  }
  for (const args of [null, [], 'text', { versionId: 'v' }, { path: 'x' }, { projectId: 'other' }]) {
    await assert.rejects(registry.call('design_read_entry', args), { code: 'INVALID_ARGUMENT' });
  }
  assert.equal(current.checks, 0);
});

test('write accepts only canonical request IDs, revisions, relative entry paths and bounded Unicode text', async () => {
  const { registry, current } = fixture();
  for (const patch of [
    ...['credentialId', 'workspaceId', 'source', 'shelfRevision', 'delete', 'blob', 'projectId'].map(k => ({ [k]: true })),
    ...['bad', input.requestId.toUpperCase(), input.requestId.replace('4a70', '1a70'),
      input.requestId.replace('849d', '749d')].map(requestId => ({ requestId })),
    ...[1, '01', '-1', '1e3', '', '9223372036854775808'].map(expectedRevision => ({ expectedRevision })),
    ...['', 'a.png', '/a.md', 'a//b.md', 'x/./a.md', '../a.md', 'x\\a.md', 'a\nb.md', 'x\u0085.md',
      'https://test/a.md', 'data:x.md', 'C:/a.md', '\ud800.md'].map(path => ({ path })),
    ...['', '\0', '\udc00', '\ud800', 42].map(content => ({ content })),
  ]) {
    await assert.rejects(registry.call('design_write_entry', { ...input, ...patch }), { code: 'INVALID_ARGUMENT' });
  }
  await assert.rejects(registry.call('design_write_entry', { ...input, content: '😀'.repeat(65536) + 'a' }),
    { code: 'PAYLOAD_TOO_LARGE' });
  assert.equal(current.checks, 0);
  assert.equal(current.calls, 0);
});

test('each write resolves fresh credentials and checks both tool scopes after discovery', async () => {
  const { registry, current } = fixture();
  assert.deepEqual(await registry.list(), ['design_read_entry', 'design_write_entry']);
  assert.equal(current.checks, 2);
  // The binder may revalidate the PAT after waiting for membership authorization.
  assert.ok(current.resolutions >= current.checks);

  const beforeWrite = current.resolutions;
  await registry.call('design_write_entry', input);
  assert.ok(current.resolutions > beforeWrite);
  assert.equal(current.checks, 3);

  current.readTool = false;
  const beforeDeniedWrite = current.resolutions;
  await assert.rejects(registry.call('design_write_entry', input), { code: 'INSUFFICIENT_SCOPE' });
  assert.ok(current.resolutions > beforeDeniedWrite);
  assert.deepEqual(await registry.list(), []);
  assert.equal(current.calls, 1);
});
