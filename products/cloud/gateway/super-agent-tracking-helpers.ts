import type { CloudTrackingBridgeActor } from '../shared/cloud-tracking-bridge.ts';
import { canonicalV2TurnId } from '../tracking/v2/contract.ts';
import { getCloudTrackingBridge, runWithCloudTrackingActor } from './cloud-tracking-context.ts';

interface SuperAgentTurnActorSource {
  readonly chat: { readonly id: string; readonly refShareId?: string };
  readonly v2Actor?: CloudTrackingBridgeActor;
  readonly v2TurnId?: string;
  readonly v2TraceId?: string;
  readonly pilotRequestId?: string;
  readonly turnUserMessageId?: string;
}

export function resolveSuperAgentTurnId(active: SuperAgentTurnActorSource): string | undefined {
  return (
    active.v2TurnId ||
    (active.pilotRequestId ? canonicalV2TurnId(active.pilotRequestId) : undefined) ||
    active.turnUserMessageId
  );
}

export function buildSuperAgentTurnTrackingActor(
  active: SuperAgentTurnActorSource,
  baseActor?: CloudTrackingBridgeActor,
): CloudTrackingBridgeActor | undefined {
  const resolvedBase = active.v2Actor ?? baseActor;
  if (!resolvedBase) return undefined;
  const turnId = resolveSuperAgentTurnId(active);
  return {
    ...resolvedBase,
    caller: 'own_agent',
    chatId: active.chat.id,
    ...(active.chat.refShareId ? { refShareId: active.chat.refShareId } : {}),
    ...(turnId ? { turnId } : {}),
    traceId: active.v2TraceId ?? turnId ?? resolvedBase.traceId ?? active.chat.id,
  };
}

export function runWithSuperAgentTurnTrackingActor<T>(
  active: SuperAgentTurnActorSource,
  storeDirectory: string,
  fn: () => Promise<T>,
): Promise<T> {
  const bridge = getCloudTrackingBridge(storeDirectory);
  const turnActor = buildSuperAgentTurnTrackingActor(active, bridge?.actor);
  return runWithCloudTrackingActor(turnActor, storeDirectory, fn);
}
