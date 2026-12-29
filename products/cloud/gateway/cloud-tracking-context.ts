import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import type {
  CloudTrackingBridgeActor,
  CloudTrackingBridgeHooks,
} from '../shared/cloud-tracking-bridge.ts';

interface RequestTrackingScope {
  readonly actor: CloudTrackingBridgeActor;
  readonly dir: string;
}

const requestTrackingStorage = new AsyncLocalStorage<RequestTrackingScope>();
const actorByDir = new Map<string, CloudTrackingBridgeActor>();
let installedHooks: CloudTrackingBridgeHooks | null = null;

function normalizeDirKey(dir: string): string {
  return path.resolve(dir);
}

export function installCloudTrackingBridgeHooks(hooks: CloudTrackingBridgeHooks | null): void {
  installedHooks = hooks;
}

export function rememberCloudTrackingActorForDir(dir: string, actor: CloudTrackingBridgeActor): void {
  actorByDir.set(normalizeDirKey(dir), actor);
  if (actorByDir.size > 4096) {
    const oldest = actorByDir.keys().next().value;
    if (oldest !== undefined) actorByDir.delete(oldest);
  }
}

export function runWithCloudTrackingActor<T>(
  actor: CloudTrackingBridgeActor | undefined,
  dir: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!actor) return fn();
  const normalized = normalizeDirKey(dir);
  // Keep request-scoped external MCP, Pilot-turn and channel-turn override actors out of the
  // directory cache so detached browser requests and background turns keep clean user identity.
  if (
    actor.caller !== 'external_client'
    && actor.caller !== 'own_agent'
    && !actor.chatId
    && !actor.turnId
    && !actor.studio
    && !actor.suppressTurnFinished
  ) {
    rememberCloudTrackingActorForDir(normalized, actor);
  }
  return requestTrackingStorage.run({ actor, dir: normalized }, fn);
}

export function clearCloudTrackingActorCacheForTests(): void {
  actorByDir.clear();
}

export function getCloudTrackingBridge(
  dir?: string,
): { readonly hooks: CloudTrackingBridgeHooks; readonly actor: CloudTrackingBridgeActor } | null {
  if (!installedHooks) return null;
  const scoped = requestTrackingStorage.getStore();
  if (scoped) {
    return { hooks: installedHooks, actor: scoped.actor };
  }
  if (dir) {
    const normalized = normalizeDirKey(dir);
    // Match exact dir or parent workspace dir (e.g. `<storeDir>/games` -> `<storeDir>`).
    const direct = actorByDir.get(normalized);
    if (direct) return { hooks: installedHooks, actor: direct };
    const parent = actorByDir.get(path.dirname(normalized));
    if (parent) return { hooks: installedHooks, actor: parent };
  }
  return null;
}
