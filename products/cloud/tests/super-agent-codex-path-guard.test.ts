import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { evaluateCodexAutoApproval } from '../gateway/super-agent-codex.ts';

const fakePosixUserPath = (user: string, ...segments: string[]) => path.posix.join('/', 'Users', user, ...segments);

test('Codex auto-approval rejects every parent traversal token and preserves workspace-relative paths', async () => {
  const tmpBase = await mkdtemp(path.join(os.tmpdir(), 'om-auto-path-test-'));
  try {
    const workspaceRoot = path.join(tmpBase, 'workspace');
    const chatWorkDir = path.join(workspaceRoot, 'super-agent', 'work', 'chat-1');
    const repoRoot = path.join(tmpBase, 'openmotion-repo');
    await mkdir(chatWorkDir, { recursive: true });
    const ctx = { workspaceRoot, chatWorkDir, repoRoot, homeDir: fakePosixUserPath('alice') };
    const traversalCommands = [
      'cat ./../x',
      'cat foo/../../x',
      'cat ./../../etc/passwd',
      'cat .\\..\\x',
      'cat %2e%2e%2fx',
      'cat "../x"',
    ];
    for (const command of traversalCommands) {
      const decision = evaluateCodexAutoApproval('command', { command }, ctx);
      assert.equal(
        decision.allowed,
        false,
        `expected blocked traversal command: ${command}`,
      );
    }
    assert.equal(evaluateCodexAutoApproval('command', { command: 'cat ./src/a.ts' }, ctx).allowed, true);
    const parentListing = evaluateCodexAutoApproval(
      'command',
      { command: 'ls ../' },
      { ...ctx, workspaceRoot: chatWorkDir, chatWorkDir },
    );
    assert.equal(parentListing.allowed, false);
  } finally {
    await rm(tmpBase, { recursive: true, force: true });
  }
});
