const WORKFLOW_CHANNEL_PACKS = [
  'quick-hero',
  'all-channel',
  'storefront',
  'short-video',
  'social-seed',
  'launch-x',
] as const;

export type WorkflowChannelPack = (typeof WORKFLOW_CHANNEL_PACKS)[number];

export function isWorkflowChannelPack(value: unknown): value is WorkflowChannelPack {
  return WORKFLOW_CHANNEL_PACKS.some(pack => pack === value);
}
