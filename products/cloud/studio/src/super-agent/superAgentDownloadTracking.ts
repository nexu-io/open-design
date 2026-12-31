import type { SuperAgentArtifact } from '../../../shared/super-agent';
import { sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract';
import type { V2Area, V2Element, V2WorkType } from '../../../tracking/v2/enums';
import { trackV2ElementClicked } from '../motion/trackingV2';

function resolveSuperAgentArtifactWorkType(artifact: SuperAgentArtifact | undefined): V2WorkType {
  switch (artifact?.kind) {
    case 'design-project':
      if (artifact.scenario === 'deck') return 'ppt';
      if (artifact.scenario === 'website' || artifact.scenario === 'web-clone') return 'website';
      if (artifact.scenario === 'poster' || artifact.scenario === 'document') return 'design';
      return 'prototype';
    case 'asset-image':
    case 'brand-kit':
      return 'design';
    case 'web':
      return 'website';
    case 'motion-project':
    case 'motion-export':
    case 'asset-video':
      return 'motion';
    case 'game-project':
      return 'game';
    default:
      return 'other';
  }
}

export function trackSuperAgentDownloadClick(
  artifact: SuperAgentArtifact | undefined,
  options: {
    area?: V2Area;
    element?: V2Element;
    optionValue?: string;
    workId?: string;
    workType?: V2WorkType;
  } = {},
): void {
  const workId = sanitizeV2EntityId(options.workId ?? artifact?.projectId ?? artifact?.assetId);
  const optionValue = sanitizeSnakeEnum(options.optionValue ?? artifact?.kind);
  const element = options.element
    ?? (artifact?.kind === 'motion-export' ? 'download_export' : 'download_resource');
  trackV2ElementClicked(
    {
      page: 'chat',
      area: options.area ?? 'chat_action_card',
      element,
      ...(optionValue ? { option_value: optionValue } : {}),
      ...(workId ? { work_id: workId } : {}),
    },
    {
      studio: 'super_agent',
      workType: options.workType ?? resolveSuperAgentArtifactWorkType(artifact),
    },
  );
}

export function trackSuperAgentWorkspaceFileDownload(): void {
  trackV2ElementClicked(
    {
      page: 'chat',
      area: 'chat_action_card',
      element: 'download_resource',
      option_value: 'workspace_file',
    },
    { studio: 'super_agent', workType: 'other' },
  );
}

export async function runTrackedSupportingMediaDownload(input: {
  artifact: SuperAgentArtifact;
  url: string;
  fallbackFilename: string;
  area: V2Area;
  optionValue?: string;
  workType?: V2WorkType;
  triggerDownload: (url: string, fallbackFilename: string) => Promise<string>;
  setBusy: (busy: boolean) => void;
  onNotify?: (message: string, tone?: 'info' | 'error') => void;
  t: (key: string, params?: Record<string, string | number>) => string;
}): Promise<void> {
  trackSuperAgentDownloadClick(input.artifact, {
    area: input.area,
    element: 'download_resource',
    optionValue: input.optionValue,
    workType: input.workType,
  });
  input.setBusy(true);
  try {
    const filename = await input.triggerDownload(input.url, input.fallbackFilename);
    input.onNotify?.(input.t('Downloaded {name}', { name: filename }), 'info');
  } catch (error) {
    input.onNotify?.(error instanceof Error ? error.message : input.t('Download failed'), 'error');
  } finally {
    input.setBusy(false);
  }
}
