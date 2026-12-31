import { classifyMonetizationGateError } from '../../../shared/monetization-gate';
import { PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import type { SuperAgentEngine, SuperAgentMessage } from '../../../shared/super-agent';
import { trackV2ElementClicked } from '../motion/trackingV2';

export type FallbackCloudModel = { id: string; label: string };
export type TurnRecoveryMode = 'retry' | 'continue';

export function resolveFallbackCloudModel({
  runtimeId,
  chatState,
  chatModel,
  selectedModel,
  models,
}: {
  runtimeId?: string;
  chatState?: string;
  chatModel?: string;
  selectedModel: string;
  models?: readonly { id: string; label?: string; default?: boolean }[];
}): FallbackCloudModel | undefined {
  if (runtimeId !== PILOT_RUNTIME_ID || chatState !== 'failed') return undefined;
  const list = models ?? [];
  const currentModel = chatModel || (selectedModel !== 'default' ? selectedModel : undefined);
  const candidate = list.find(item => item.default && item.id !== currentModel)
    ?? list.find(item => item.id !== currentModel);
  return candidate ? { id: candidate.id, label: candidate.label || candidate.id } : undefined;
}

export function resolveTurnRecoveryMode(
  lastTurn?: { assistantItems: readonly SuperAgentMessage[]; workItems: readonly unknown[]; artifacts: readonly unknown[] },
): TurnRecoveryMode {
  const hasVisibleAssistant = Boolean(lastTurn?.assistantItems.some(
    item => Boolean(item.text.trim() || item.choiceCard || item.artifactIds?.length),
  ));
  return lastTurn && (hasVisibleAssistant || lastTurn.workItems.length > 0 || lastTurn.artifacts.length > 0)
    ? 'continue'
    : 'retry';
}

export function trackRetryTaskClick(studioId?: 'game' | 'motion' | 'design' | 'tv' | 'marketing' | 'super_agent' | 'odi'): void {
  trackV2ElementClicked(
    { page: 'chat', area: 'chat_action_card', element: 'retry_task' },
    studioId ? { studio: studioId } : undefined,
  );
}

export function isQuotaOrRateLimitedTurnError(
  rawError: string,
  errorCode?: string,
): 'quota' | 'rate_limited' | null {
  const normalizedCode = (errorCode ?? '').trim().toLowerCase();
  if (normalizedCode === 'payment_required' || normalizedCode === 'http_402') {
    return 'quota';
  }
  const classified = classifyMonetizationGateError({ code: errorCode, message: rawError }, { provider: 'opendesign' });
  if (classified?.kind === 'balance') {
    return 'quota';
  }
  const lower = rawError.toLowerCase();
  if (errorCode === 'RATE_LIMITED' || lower.includes('rate_limited') || lower.includes('rate limit')) {
    return 'rate_limited';
  }
  return null;
}

export function buildResendTurnOptions(
  lastUser: SuperAgentMessage,
  engine?: SuperAgentEngine,
  model?: string,
) {
  return {
    ...(lastUser.segments?.length ? { segments: lastUser.segments } : {}),
    ...(lastUser.contextTags?.length ? { contextTags: lastUser.contextTags } : {}),
    ...(lastUser.hiddenInstructions?.trim() ? { hiddenInstructions: lastUser.hiddenInstructions } : {}),
    ...(lastUser.mode ? { mode: lastUser.mode } : {}),
    overrideAttachments: lastUser.attachments ?? [],
    keepDraftAttachments: true,
    ...(lastUser.interactionTrack ? { interactionTrack: lastUser.interactionTrack } : {}),
    ...(lastUser.supportsChoiceCard !== undefined ? { supportsChoiceCard: lastUser.supportsChoiceCard } : {}),
    ...(engine ? { engine } : {}),
    ...(model ? { model } : {}),
  };
}

export function resolveCreateModel(turnModel: string, overrideModel?: string): string | undefined {
  const candidate = overrideModel ?? turnModel;
  return candidate && candidate !== 'default' ? candidate : undefined;
}

export function resetGuestPilotSelectionModel<T extends { runtimeId?: string; model: string }>(
  previous: T,
  threadId?: string,
): T {
  return previous.runtimeId === PILOT_RUNTIME_ID && !threadId && previous.model !== 'default'
    ? { ...previous, model: 'default' }
    : previous;
}

export function applySendModelSelection<T extends { runtimeId?: string; engine: SuperAgentEngine; model: string; reasoning: string }>({
  engineOverride,
  modelOverride,
  currentEngine,
  currentRuntimeId,
  lastCloudModel,
  onMarkUserPicked,
  onPersistCloudModel,
  setSelection,
}: {
  engineOverride?: SuperAgentEngine;
  modelOverride?: string;
  currentEngine: SuperAgentEngine;
  currentRuntimeId?: string;
  lastCloudModel?: string | null;
  onMarkUserPicked: () => void;
  onPersistCloudModel: (model: string) => void;
  setSelection: (updater: (prev: T) => T) => void;
}): void {
  if (engineOverride && engineOverride !== currentEngine) {
    onMarkUserPicked();
    setSelection(prev => ({ ...prev, engine: engineOverride, model: modelOverride ?? 'default', reasoning: 'default' }));
  } else if (modelOverride && modelOverride !== 'default') {
    onMarkUserPicked();
    if (currentRuntimeId === PILOT_RUNTIME_ID && modelOverride !== lastCloudModel) onPersistCloudModel(modelOverride);
    setSelection(prev => (prev.model === modelOverride ? prev : { ...prev, model: modelOverride }));
  }
}
