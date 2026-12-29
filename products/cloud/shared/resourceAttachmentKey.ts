import type { SuperAgentResourceAttachment } from './super-agent.ts';

export function resourceAttachmentKey(
  item: Pick<SuperAgentResourceAttachment, 'kind' | 'id' | 'versionId' | 'runId'>,
): string {
  return `${item.kind}:${item.id}:${item.versionId ?? (item.kind === 'workflow' ? item.runId : undefined) ?? ''}`;
}
