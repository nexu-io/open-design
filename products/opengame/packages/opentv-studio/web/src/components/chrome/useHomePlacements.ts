import { useEffect, useState, useMemo } from 'react';
import { API_ENV } from '@shared/api-environment';
import { visibleInterval } from '../../utils/visibleInterval';
import { localPreferences } from '../../store/preferences';
import { fetchHomePlacements } from '../../api/transport';
import { selectPlacements, type Placement } from '../../api/homePlacements';
import type { Locale } from '../../i18n/locale';

const preferences = localPreferences();
// Keep the same deadlines across remounts when browser storage is unavailable.
const remembered = new Map<string, number>();

function key(item: Placement) {
  return ['opentv', API_ENV, 'placements', item.id, item.start].join(':');
}

function suppressedUntil(item: Placement | undefined, now: number) {
  if (!item) return;
  const id = key(item);
  let until = remembered.get(id) ?? 0;
  try {
    const stored = Number(preferences.get(id));
    if (Number.isFinite(stored)) until = Math.max(until, stored);
  } catch (error) { console.warn('Campaign preference unavailable', error); }
  return until > now ? Math.min(until, item.end) : undefined;
}

function remember(item: Placement, until: number) {
  const deadline = Math.min(until, item.end);
  const now = Date.now();
  for (const [id, expiry] of remembered) {
    if (expiry <= now) remembered.delete(id);
  }
  remembered.set(key(item), deadline);
  try { preferences.set(key(item), String(deadline)); }
  catch (error) { console.warn('Could not persist campaign dismissal', error); }
}

export function useHomePlacements(enabled: boolean, locale: Locale, canOpen: boolean) {
  const [snapshot, setSnapshot] = useState<{ locale: Locale; data: unknown }>();
  const [open, setOpen] = useState('');
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    if (!enabled) return;
    let request: AbortController | undefined;
    const stop = visibleInterval(() => {
      // Re-evaluate cached offers immediately on wake, even when offline.
      setClock(new Date());
      request?.abort();
      const controller = new AbortController();
      request = controller;
      void fetchHomePlacements(locale, controller.signal).then(data => {
        if (controller.signal.aborted || data === undefined) return;
        setSnapshot({ locale, data });
        setClock(new Date());
      }).catch(error => {
        if (!controller.signal.aborted) console.warn('Campaign unavailable', error);
      });
    }, 5 * 60_000);
    return () => { request?.abort(); stop(); };
  }, [enabled, locale]);
  const { banner, modal, nextChangeAt, now } = useMemo(() => {
    // The cached clock may predate an expiry when returning to Home.
    const now = Math.max(clock.getTime(), Date.now());
    const content = enabled && snapshot?.locale === locale ? snapshot.data : null;
    return { ...selectPlacements(content, now), now };
  }, [enabled, locale, snapshot, clock]);
  const modalKey = modal && key(modal);
  const bannerUntil = suppressedUntil(banner, now);
  const modalUntil = suppressedUntil(modal, now);
  const next = Math.min(nextChangeAt ?? Infinity, bannerUntil ?? Infinity, modalUntil ?? Infinity);
  useEffect(() => {
    if (!modal || !canOpen) {
      setOpen('');
      return;
    }
    if (document.hidden || modalUntil !== undefined) return;
    const midnight = new Date();
    midnight.setHours(24, 0, 0, 0);
    remember(modal, midnight.getTime());
    setOpen(key(modal));
  }, [modal, canOpen, modalUntil]);
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const delay = Math.min(2_147_483_647, Math.max(0, next - Date.now()));
    const timer = window.setTimeout(() => {
      if (!document.hidden) setClock(new Date());
    }, delay);
    return () => window.clearTimeout(timer);
  }, [next, now]);
  return {
    banner: bannerUntil === undefined ? banner : undefined,
    modal: canOpen && open === modalKey ? modal : undefined,
    close: () => setOpen(''),
    dismiss: () => {
      if (!banner) return;
      remember(banner, Date.now() + 86_400_000);
      setClock(new Date());
    },
  };
}
