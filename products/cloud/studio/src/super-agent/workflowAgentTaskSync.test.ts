// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { bindWorkflowRunAgentTask, syncWorkflowAgentTaskFromChat } from './workflowAgentTaskSync';

const KEY_PREFIX = 'om-studio-agent-task:';

afterEach(() => {
  writeStorage('local', `${KEY_PREFIX}run-link-1`, null);
  writeStorage('local', `${KEY_PREFIX}run-bind-1`, null);
});

describe('workflowAgentTaskSync', () => {
  it('syncs linked workflow chat snapshots for pure-link launches', () => {
    syncWorkflowAgentTaskFromChat({
      id: 'chat-link-1',
      state: 'running',
      messages: [{ attachments: [{ kind: 'workflow', runId: 'run-link-1' }] }],
    });
    expect(JSON.parse(readStorage('local', `${KEY_PREFIX}run-link-1`) ?? 'null')).toEqual({
      chatId: 'chat-link-1',
      runId: 'run-link-1',
      state: 'running',
    });

    syncWorkflowAgentTaskFromChat({
      id: 'chat-link-1',
      state: 'idle',
      messages: [{ attachments: [{ kind: 'workflow', runId: 'run-link-1' }] }],
    });
    expect(JSON.parse(readStorage('local', `${KEY_PREFIX}run-link-1`) ?? 'null')).toEqual({
      chatId: 'chat-link-1',
      runId: 'run-link-1',
      state: 'idle',
    });
  });

  it('binds workflow run attachment when launching a chat', () => {
    bindWorkflowRunAgentTask(
      [{ kind: 'workflow', runId: 'run-bind-1' }],
      'chat-bind-1',
      'running',
    );
    expect(JSON.parse(readStorage('local', `${KEY_PREFIX}run-bind-1`) ?? 'null')).toEqual({
      chatId: 'chat-bind-1',
      runId: 'run-bind-1',
      state: 'running',
    });
  });
});
