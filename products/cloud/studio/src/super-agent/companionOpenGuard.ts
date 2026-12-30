import type { LocalAgent } from '../../../shared/local-agents';
import type { Translate } from '../i18n/I18n';
import { resolveFableAgentSelection, type FableAgentSelectionMatch } from '../motion/model-hubs/fableAgentSelection';

export interface ComposerScopeSnapshot {
  key: string | number;
  active: boolean;
}

/**
 * Snapshot the active composer scope and routed chat before an async companion lookup
 * so stale responses cannot hijack navigation after a user switches routes or sends a handoff.
 */
export function createCompanionOpenGuard(params: {
  composerScopeRef: { readonly current: ComposerScopeSnapshot };
  routedChatIdRef: { readonly current: string | null };
  requestedTargetRef: { readonly current: string | null };
  targetKey: string;
  replace: boolean;
}): () => boolean {
  const { composerScopeRef, routedChatIdRef, requestedTargetRef, targetKey, replace } = params;
  const scopeKeyAtStart = composerScopeRef.current.key;
  const chatIdAtStart = routedChatIdRef.current;
  return () =>
    !composerScopeRef.current.active
    || composerScopeRef.current.key !== scopeKeyAtStart
    || routedChatIdRef.current !== chatIdAtStart
    || (replace && requestedTargetRef.current !== targetKey);
}

export function resolveExternalSelectionOutcome(params: {
  preferredSelection?: FableAgentSelectionMatch | null;
  targetLabel?: string;
  agents: LocalAgent[];
  agentDirReady: boolean;
  t: Translate;
}):
  | { status: 'pending' }
  | { status: 'missing'; message: string }
  | { status: 'apply'; engine: LocalAgent['id']; model: string; message: string } {
  const { preferredSelection, targetLabel, agents, agentDirReady, t } = params;
  const resolved = preferredSelection ?? resolveFableAgentSelection(agents);
  const target = targetLabel ?? 'Claude Fable 5.2';
  if (!resolved) {
    if (!agentDirReady) return { status: 'pending' };
    return { status: 'missing', message: t('Choose or configure {target} in the model picker below.', { target }) };
  }
  return {
    status: 'apply',
    engine: resolved.engine,
    model: resolved.model,
    message: resolved.exactFable
      ? t('Switched model to {model}', { model: resolved.label })
      : t('Switched to {agent} for {target}', { agent: resolved.label, target }),
  };
}
