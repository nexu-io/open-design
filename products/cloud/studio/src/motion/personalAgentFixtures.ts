import type { PersonalAgentStateSnapshot } from '../../../shared/personal-agent';

export function makeSnapshot(): PersonalAgentStateSnapshot {
  const now = '2026-04-01T10:00:00.000Z';
  return {
    profile: {
      name: 'Odi',
      persona: 'Proactive creative collaborator.',
      activeWorkerChatId: 'chat_active_1',
      proactivePushEnabled: true,
      paused: false,
      compactedDigest: null,
      compactedThroughMessageId: null,
      compactedMessageCount: 0,
      compactionCount: 0,
      lastCompactedAt: null,
      updatedAt: now,
    },
    messages: [
      {
        id: 'msg_1',
        role: 'assistant',
        text: 'Welcome to Odi cloud workspace.',
        source: { kind: 'web' },
        proactive: false,
        createdAt: now,
      },
    ],
    memories: [
      {
        id: 'mem_1',
        scope: 'user_profile',
        key: 'style',
        content: 'Prefer concise updates',
        origin: 'auto',
        updatedAt: now,
      },
    ],
    memoryDigest: 'Prefer concise updates',
    limits: {
      userProfileMaxChars: 1200,
      workingMemoryMaxChars: 2400,
      userProfileUsedChars: 22,
      workingMemoryUsedChars: 0,
    },
    sessions: [
      {
        chatId: 'chat_active_1',
        title: 'Launch Campaign Poster',
        state: 'running',
        pendingApprovalCount: 1,
        artifactCount: 0,
        messageCount: 1,
        previewText: 'Waiting for approval',
        updatedAt: now,
      },
    ],
    activities: [
      {
        id: 'act_1',
        kind: 'session',
        chatId: 'chat_active_1',
        title: 'Launch Campaign Poster',
        summary: 'Approve brand asset generation',
        status: 'waiting',
        createdAt: now,
        updatedAt: now,
      },
    ],
    schedules: [],
    briefs: [
      {
        id: 'brief_1',
        kind: 'approval',
        badge: 'Needs approval',
        title: 'Approve Launch Campaign Poster',
        body: 'Ready to run the next rendering pass.',
        chatId: 'chat_active_1',
        actionLabel: 'Open task',
        actionKind: 'open',
      },
    ],
    workspaceSummary: {
      activeSessions: 1,
      runningSessions: 1,
      totalArtifacts: 0,
      pendingApprovals: 1,
      activeSchedules: 0,
      unreadProactiveCount: 0,
    },
    contextStatus: {
      totalMessages: 1,
      archivedMessages: 0,
      activeWindowMessages: 1,
      uncompactedMessages: 1,
      compactedThroughMessageId: null,
      compactedMessageCount: 0,
      compactionCount: 0,
      lastCompactedAt: null,
      hasMoreOlderMessages: false,
      estimatedActiveTokens: 32,
      latestCompaction: null,
    },
  };
}
