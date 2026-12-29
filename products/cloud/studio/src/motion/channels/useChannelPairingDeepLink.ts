import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChannelSummary } from '../../../../shared/channels';

export type PairingDeepLink = {
  channelId: string | null;
  pairingCode: string | null;
};

function readPairingDeepLinkFromLocation(): PairingDeepLink {
  if (typeof window === 'undefined' || !window.location?.search) {
    return { channelId: null, pairingCode: null };
  }
  const params = new URLSearchParams(window.location.search);
  const rawChannelId = params.get('channelId')?.trim() || null;
  const rawPairingCode = params.get('pairingCode')?.trim().toUpperCase() || null;
  if (!rawChannelId && !rawPairingCode) {
    return { channelId: null, pairingCode: null };
  }
  return {
    channelId: rawChannelId,
    pairingCode: rawPairingCode,
  };
}

function stripPairingDeepLinkQuery(): void {
  if (typeof window === 'undefined' || !window.history?.replaceState || !window.location) return;
  try {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('channelId') && !url.searchParams.has('pairingCode')) return;
    url.searchParams.delete('channelId');
    url.searchParams.delete('pairingCode');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // fail-open: URL cleanup is cosmetic.
  }
}

export function useChannelPairingDeepLink(params: {
  channels: readonly ChannelSummary[];
  loading: boolean;
  authRequired: boolean;
  view: 'channels' | 'personal-agent';
  activeWorkspaceId?: string | null;
  onAutoOpenPairings: (channelId: string) => void;
}) {
  const { channels, loading, authRequired, view, activeWorkspaceId, onAutoOpenPairings } = params;
  const [deepLink, setDeepLink] = useState<PairingDeepLink>(() => readPairingDeepLinkFromLocation());
  const autoOpenedChannelRef = useRef<string | null>(null);
  const onAutoOpenRef = useRef(onAutoOpenPairings);
  onAutoOpenRef.current = onAutoOpenPairings;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncFromLocation = () => {
      const next = readPairingDeepLinkFromLocation();
      autoOpenedChannelRef.current = null;
      setDeepLink((prev) =>
        prev.channelId === next.channelId && prev.pairingCode === next.pairingCode ? prev : next,
      );
    };
    window.addEventListener('popstate', syncFromLocation);
    return () => window.removeEventListener('popstate', syncFromLocation);
  }, []);

  useEffect(() => {
    autoOpenedChannelRef.current = null;
    const next = readPairingDeepLinkFromLocation();
    setDeepLink((prev) =>
      prev.channelId === next.channelId && prev.pairingCode === next.pairingCode ? prev : next,
    );
  }, [activeWorkspaceId]);

  const hasDeepLink = Boolean(deepLink.channelId || deepLink.pairingCode);
  const matchedChannel = deepLink.channelId
    ? channels.find((item) => item.id === deepLink.channelId) ?? null
    : null;

  useEffect(() => {
    if (view !== 'channels' || authRequired || loading || !matchedChannel) return;
    if (autoOpenedChannelRef.current === matchedChannel.id) return;
    autoOpenedChannelRef.current = matchedChannel.id;
    onAutoOpenRef.current(matchedChannel.id);
  }, [authRequired, loading, matchedChannel, view]);

  const dismissDeepLink = useCallback(() => {
    setDeepLink({ channelId: null, pairingCode: null });
    autoOpenedChannelRef.current = null;
    stripPairingDeepLinkQuery();
  }, []);

  const clearIfMatched = useCallback((channelId: string, pairingCode?: string | null) => {
    setDeepLink((prev) => {
      if (!prev.channelId && !prev.pairingCode) return prev;
      const channelMatches = !prev.channelId || prev.channelId === channelId;
      const codeMatches = !prev.pairingCode || !pairingCode || prev.pairingCode === pairingCode.toUpperCase();
      if (!channelMatches || !codeMatches) return prev;
      stripPairingDeepLinkQuery();
      return { channelId: null, pairingCode: null };
    });
  }, []);

  return {
    deepLink,
    hasDeepLink,
    matchedChannel,
    dismissDeepLink,
    clearIfMatched,
  };
}
