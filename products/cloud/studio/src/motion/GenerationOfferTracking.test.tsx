// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { validProperties, uuid } from '../../../tracking/core';
import { studioEvents } from '../../../tracking/events';
import { AccountSettings } from './AccountSettingsPanel';
import { gatewayRequest } from './gatewayClient';
import { loadReportingTransport } from './reporting';
import { trackMotion } from './tracking';

vi.mock('./gatewayClient', () => ({ gatewayRequest: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (text: string) => text }) }));

it('attributes settings impressions and handoffs to the section and counts each card once per visit', async () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const visits = new Set<string>();
  const entries = new Set<string>();
  vi.useFakeTimers();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: Partial<IntersectionObserverEntry>[]) => void) {}
    observe(target: Element) { this.callback([{ target, isIntersecting: true, intersectionRatio: 0.5 }]); }
    disconnect() {}
  });
  const gateway = vi.mocked(gatewayRequest);
  let signedIn = false;
  gateway.mockImplementation(async path => path.endsWith('/subscription') ? { opened: true }
    : signedIn ? { state: 'signed-in', plan: 'free' } : { state: 'signed-out' });
  await loadReportingTransport();
  try {
    for (const section of ['account', 'subscription', 'account'] as const) {
      signedIn = false;
      const events = vi.mocked(trackMotion);
      events.mockClear();
      const render = () => act(async () => root.render(<AccountSettings key={section}
        subscription={section === 'subscription'} openProviders={() => {}} />));
      await render();
      let sectionVisit: string | undefined;
      for (const kind of ['sign_in'] as const) {
        const button = container.querySelector<HTMLButtonElement>(`[data-generation-offer="${kind}"] button`)!;
        const fields = { page_name: 'settings', area: 'account', settings_section: section, offer_kind: kind };
        act(() => vi.advanceTimersByTime(999));
        expect(events.mock.calls).toEqual([]);
        act(() => vi.advanceTimersByTime(1));
        await render();
        act(() => vi.advanceTimersByTime(1000));
        expect(events.mock.calls).toEqual([['surface_view', { ...fields, element: 'card', offer_visit_id: expect.stringMatching(uuid) }]]);
        const visit = (events.mock.calls[0][1] as { offer_visit_id: string }).offer_visit_id;
        if (sectionVisit) expect(visit).toBe(sectionVisit);
        else { expect(visits.has(visit)).toBe(false); visits.add(visit); sectionVisit = visit; }
        for (let i = 0; i < 2; i++) {
          await act(async () => button.click());
          const [event, payload] = events.mock.calls[i + 1];
          expect(event).toBe('ui_click');
          expect(payload).toEqual({ ...fields, hook_id: 'settings_signin', element: 'sign_in', offer_visit_id: visit, entry_id: expect.stringMatching(uuid) });
          const entryId = (payload as { entry_id: string }).entry_id;
          expect(entries.has(entryId)).toBe(false);
          entries.add(entryId);
          expect(gateway).toHaveBeenCalledWith('settings/account/login', 'POST', { entryId, hookId: 'settings_signin' });
        }
        expect(events.mock.calls).toHaveLength(3);
        for (const [event, payload] of events.mock.calls) expect(validProperties(studioEvents, event, payload)).toBe(true);
        expect(validProperties(studioEvents, 'surface_view', { ...events.mock.calls[0][1], settings_section: 'private text' })).toBe(false);
        events.mockClear();
      }
      // Signed-in Free account no longer mounts the retired settings SubscriptionGuide(upgrade) card.
      signedIn = true;
      await act(async () => window.dispatchEvent(new Event('motion:account-changed')));
      expect(container.querySelector('[data-generation-offer="upgrade"]')).toBeNull();
    }
  } finally {
    await act(async () => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
