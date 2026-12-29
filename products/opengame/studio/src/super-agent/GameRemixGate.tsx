// The account step in front of AI drawing in the remix panel (a hero, or a whole theme). Both use the Super
// Agent's own cards and rules for AI media: sign in first, then a plan that includes AI media, and a top-up
// card when the service refuses for the balance.
import { lazy, Suspense } from 'react';
import { ensureActiveLocaleNamespaces } from '../i18n/messages';
import { heroDrawSetup, type HeroDrawModel } from '../motion/game/heroDrawing';
import { gatewayRequest } from '../motion/gatewayClient';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { SuperAgentActionCard } from '../../../shared/super-agent';
import { AccountHandoffCard } from './AccountHandoffCard';

// Loaded on demand like the conversation's own timeline, so its media strings stay out of this route's first bundle.
const GateActionCard = lazy(() => Promise.all([
  import('./ExecutionTimeline'),
  ensureActiveLocaleNamespaces(['assets']).catch(() => {}),
]).then(([module]) => ({ default: module.GateActionCard })));

export type RemixGate = Extract<SuperAgentActionCard['kind'], 'sign_in' | 'upgrade_free' | 'upgrade_go' | 'top_up'>;
export const REMIX_GATE_ENTRY = {
  sign_in: 'agent_media_signed_out', upgrade_free: 'agent_media_upgrade_free', upgrade_go: 'agent_media_upgrade_go', top_up: 'agent_media_balance_low',
} as const;

/**
 * What stands between the player and an AI drawing, and the image model to draw with when nothing does.
 * DEV ONLY: `?remixSignedOut=1` / `?remixPlan=free` preview the account steps without changing the account.
 */
export async function remixDrawGate(): Promise<{ gate: RemixGate | null; model?: HeroDrawModel }> {
  const forced = import.meta.env.DEV && typeof location !== 'undefined' ? new URLSearchParams(location.search) : null;
  const setup = await heroDrawSetup();
  const account = forced?.has('remixSignedOut') ? 'sign-in' : forced?.get('remixPlan') ? 'upgrade' : setup.account;
  if (account === 'sign-in') return { gate: 'sign_in' };
  if (account === 'upgrade') {
    const plan = forced?.get('remixPlan') ?? (await gatewayRequest<AccountSummary>('settings/account').catch(() => null))?.plan;
    return { gate: (plan ?? '').toLowerCase() === 'go' ? 'upgrade_go' : 'upgrade_free' };
  }
  return { gate: null, model: setup.model };
}

/** The Super Agent's own card for one gate: same copy, same sign-in / plans / top-up flow, same tracking. */
export function RemixGateCard({ gate, cardId, handoffKey, onResume, onOpenSettings, onOpenAccount, copy }: {
  gate: RemixGate;
  /** Stable per surface, e.g. `game-remix-theme-sign_in`. */
  cardId: string;
  /** Unique per attempt, so a second attempt gets a fresh hand-off. */
  handoffKey: string;
  onResume: () => void;
  onOpenSettings?: (card: SuperAgentActionCard, target: 'account' | 'api_key') => void;
  onOpenAccount?: () => void;
  /** First-view title / description for the sign-in and upgrade cards, so the card speaks to its own scene. */
  copy?: { title?: string; description?: string };
}) {
  if (gate === 'top_up') {
    return (
      <Suspense fallback={null}>
        <GateActionCard card={{ id: cardId, kind: gate, entry: REMIX_GATE_ENTRY[gate], provider: 'account' }} handoffKey={handoffKey} onResume={onResume} />
      </Suspense>
    );
  }
  return (
    <AccountHandoffCard
      card={{ id: cardId, kind: gate, entry: REMIX_GATE_ENTRY[gate] }}
      handoffKey={handoffKey}
      onResume={onResume}
      onOpenSettings={(card, target) => (onOpenSettings ? onOpenSettings(card, target) : onOpenAccount?.())}
      copy={copy}
    />
  );
}
