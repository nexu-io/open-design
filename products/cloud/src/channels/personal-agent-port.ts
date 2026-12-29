import type { ManagedSessionDetail, ManagedSessionSummary } from '../../shared/personal-agent.ts';
import type { ChannelPlatform } from '../../shared/channels.ts';
import type { ChannelArtifactSummary, ChannelOwner, ChannelSuperAgentTurnResult, ChannelUploadedAttachment } from './types.ts';

export type PersonalAgentProgressEvent = { step: string; note?: string; phase: 'thinking' | 'tool' | 'worker' };
export type PersonalAgentChannelTurnResult = {
  title?: string; text: string; links: Array<{ label: string; url: string }>;
  artifacts?: ReadonlyArray<ChannelArtifactSummary>; actions: Array<{ id: string; chatId: string; targetId?: string; label: string; kind: string }>;
  activeWorkerChatId?: string | null; dispatchedBackground?: boolean; workerResult?: ChannelSuperAgentTurnResult; command?: string;
};
export type PersonalAgentChannelPort = {
  getAssistantName?: (owner: ChannelOwner) => Promise<string>;
  handleChannelTurn: (owner: ChannelOwner, input: {
    channelId: string; channelName: string; platform: ChannelPlatform; senderId: string; senderName?: string;
    text: string; command?: string; commandArgs?: string; paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
    allowWebDeploy: boolean; requireDeployApproval: boolean; defaultModel?: string; attachments?: ChannelUploadedAttachment[];
    dryRun?: boolean; waitForResult?: boolean; signal?: AbortSignal; onProgress?: (event: PersonalAgentProgressEvent) => Promise<void> | void;
    onAsyncResult?: (result: PersonalAgentChannelTurnResult) => Promise<void> | void;
  }) => Promise<PersonalAgentChannelTurnResult>;

};
export type PersonalAgentSessionsPort = {
  listSessions: (owner: ChannelOwner) => Promise<ManagedSessionSummary[]>;
  inspectSession: (owner: ChannelOwner, chatId: string) => Promise<ManagedSessionDetail | null>;
  searchSessions: (owner: ChannelOwner, query: string) => Promise<ManagedSessionSummary[]>;
  createAndRunSession: (owner: ChannelOwner, input: { title: string; text: string; hiddenInstructions?: string; requestId: string; model?: string; paidGenerationPolicy?: 'auto' | 'ask' | 'forbid'; channelId?: string; attachments?: ChannelUploadedAttachment[] }) => Promise<ChannelSuperAgentTurnResult>;
  sendToSession: (owner: ChannelOwner, input: { chatId: string; title?: string; text: string; hiddenInstructions?: string; requestId: string; model?: string; paidGenerationPolicy?: 'auto' | 'ask' | 'forbid'; channelId?: string; attachments?: ChannelUploadedAttachment[] }) => Promise<ChannelSuperAgentTurnResult>;
  startAsyncSession: (owner: ChannelOwner, input: { chatId?: string; title: string; text: string; hiddenInstructions?: string; requestId: string; model?: string; paidGenerationPolicy?: 'auto' | 'ask' | 'forbid'; channelId?: string; attachments?: ChannelUploadedAttachment[] }, onSettled: (result: ChannelSuperAgentTurnResult) => Promise<void>, onProgress?: (event: PersonalAgentProgressEvent) => Promise<void> | void) => Promise<{ chatId: string; state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' }>;
  stopSession: (owner: ChannelOwner, chatId: string) => Promise<void>;
  answerSessionApproval: (owner: ChannelOwner, chatId: string, approvalId: string, accepted: boolean) => Promise<ChannelSuperAgentTurnResult>;
  renameSession: (owner: ChannelOwner, chatId: string, title: string) => Promise<boolean>;
};
