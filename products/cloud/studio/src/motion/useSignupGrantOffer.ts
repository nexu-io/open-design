import { useEffect, useState } from 'react';
import { parseSignupGrantOffer, type SignupGrantOffer } from '../../../shared/signup-grant';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { gatewayRequest } from './gatewayClient';

type Subscriber = {
  setOffer: (offer: SignupGrantOffer | undefined) => void;
  setLeader: (leader: boolean) => void;
};

const subscribers = new Set<Subscriber>();
let latest: SignupGrantOffer | undefined;

export function useSignupGrantOffer(enabled: boolean) {
  const [offer, setOffer] = useState<SignupGrantOffer>();
  const [leader, setLeader] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const subscriber = { setOffer, setLeader };
    subscribers.add(subscriber);
    setOffer(latest);
    setLeader(subscribers.size === 1);
    return () => {
      subscribers.delete(subscriber);
      const next = subscribers.values().next().value;
      if (next) next.setLeader(true);
      else latest = undefined;
    };
  }, [enabled]);

  useVisibilityPolling(async signal => {
    try {
      const response = await gatewayRequest<unknown>('account/signup-grant-usage', 'GET', undefined, {
        suppressAuthRecovery: true, signal,
      });
      if (!signal.aborted) latest = parseSignupGrantOffer(response);
    } catch (error) {
      if (!signal.aborted) latest = undefined;
      throw error;
    } finally {
      if (!signal.aborted) for (const subscriber of subscribers) subscriber.setOffer(latest);
    }
  }, { enabled: enabled && leader, intervalMs: 60_000 });
  return enabled ? offer : undefined;
}
