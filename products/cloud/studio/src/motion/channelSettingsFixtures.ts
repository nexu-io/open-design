import type { ChannelSummary } from '../../../shared/channels';

export function makeChannel(overrides: Partial<ChannelSummary> = {}): ChannelSummary {
  return {
    id: 'ch_feishu_1',
    workspaceId: 'ws_1',
    ownerId: 'user_1',
    platform: 'feishu',
    name: 'Feishu Workspace Bot',
    enabled: true,
    transport: 'feishu_ws',
    config: {
      domain: 'feishu',
      accessPolicy: 'pairing',
      allowedSenders: [],
      groupRequireMention: true,
      paidGenerationPolicy: 'auto',
      allowWebDeploy: true,
      requireDeployApproval: false,
    },
    credentials: {
      configuredFields: ['appId', 'appSecret'],
      hints: { appId: 'cli_a1***99', appSecret: 'sec_***42' },
    },
    hasWebhookSecret: false,
    webhookUrl: '',
    botIdentity: {
      botId: 'bot_1',
      botName: 'Odi Feishu Bot',
      teamName: 'OpenDesign Cloud',
    },
    status: 'connected',
    lastError: null,
    lastConnectedAt: '2026-04-01T10:00:00.000Z',
    lastEventAt: '2026-04-01T10:05:00.000Z',
    createdAt: '2026-04-01T09:00:00.000Z',
    updatedAt: '2026-04-01T10:05:00.000Z',
    ...overrides,
  };
}
