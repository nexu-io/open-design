// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { ensureLocaleNamespaces, I18nProvider } from '../i18n/I18n';
import * as accountSettings from '../motion/AccountSettings';
import { setHostedSubscriptionAccount } from '../motion/accountOffer';
import { closeMonetizationGate, getMonetizationGateSnapshot } from '../motion/monetization/monetizationGateBus';
import * as trackingV2 from '../motion/trackingV2';
import { estimateTvQuoteCostUsd, formatTvQuoteUsd, TV_QUOTE_CREDITS_PER_USD, TvStageQuoteCard } from './TvStageQuoteCard';
import { resetTvQuoteConfirmationCacheForTest, type TvStageQuoteCardData } from './tvStageQuote';

const QUOTE_ID = 'c'.repeat(128);

function makeCard(overrides: Partial<TvStageQuoteCardData> = {}): TvStageQuoteCardData {
  return {
    id: QUOTE_ID,
    quoteId: QUOTE_ID,
    projectId: 'proj-tv-1',
    canvasId: 'canvas-tv-1',
    expectedRevision: '15',
    batchId: 'stage-casting',
    stage: 'casting',
    baselineCost: '2352',
    retakeCap: '470',
    retakeCapPercent: 20,
    nodeIds: ['char_luli', 'char_suyao'],
    pricedNodeIds: ['char_luli', 'char_suyao'],
    canConfirmInChat: true,
    alreadyExecutedInChat: false,
    canvasArtifactId: 'art-tv-1',
    canvasWorkspaceId: 'ws-tv-1',
    ...overrides,
  };
}

describe('TvStageQuoteCard (OPEND-8429)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    resetTvQuoteConfirmationCacheForTest();
    closeMonetizationGate();
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    window.sessionStorage.removeItem(`tv:receipt:ws-tv-1:proj-tv-1:${QUOTE_ID}`);
    container.remove();
    vi.restoreAllMocks();
    setHostedSubscriptionAccount(null);
    resetTvQuoteConfirmationCacheForTest();
    closeMonetizationGate();
  });

  it('warns about repeat charges for overlapping nodes before confirmation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));
    const card = makeCard({ activeNodeIds: ['char_luli'], completedNodeIds: ['char_suyao'] });
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><TvStageQuoteCard card={card} isLatest /></I18nProvider>);
    });
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain('bill them again');
    expect(alert?.querySelector('svg[aria-hidden="true"]')).toBeTruthy();
    expect(fetchSpy.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
  });

  it('uses the actual retake cap, not a percentage, and never infers a missing cap from a clipped preview', async () => {
    const render = async (retakeCap: string) => {
      await act(async () => {
        root.render(<I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard({ retakeCap, canConfirmInChat: false })} isLatest />
        </I18nProvider>);
      });
      return container.querySelector('.om-sa-tv-cost')?.textContent;
    };
    expect(await render('365')).toContain('Retakes may cost up to $0.04 extra.');
    for (const cap of ['0', '', 'invalid']) {
      const summary = await render(cap);
      expect(summary).toContain('Estimate: $0.24');
      expect(summary).not.toMatch(/retake|%/i);
    }
  });

  it('keeps the refreshed quote through timeline updates and only runs the new price on explicit approval', async () => {
    const freshId = 'e'.repeat(128);
    const confirmCalls: string[] = [];
    let freshBatch = '';
    const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/quotes/' + freshId) && confirmCalls.length) {
        return json({ quote_id: freshId, batch_id: freshBatch, project_id: 'proj-tv-1', baseline_cost: '4600' });
      }
      if (init?.method === 'GET' && url.includes('/quotes/')) return new Response('', { status: 404 });
      if (url.endsWith('/canvases/canvas-tv-1')) return json({ revision: '19', graph: { nodes: [
        { id: 'char_luli', type: 'image', data: { status: 'idle' } },
        { id: 'char_suyao', type: 'image', data: { status: 'idle' } },
      ] } });
      if (init?.method === 'POST' && url.endsWith('/quote-confirmations')) {
        freshBatch = JSON.parse(String(init.body)).batchId;
        return json({
          ...JSON.parse(String(init.body)), quoteId: freshId, baselineCost: '4600', retakeCap: '788',
          pricedNodeIds: ['char_luli', 'char_suyao'], totalCanvasNodeCount: 6, remainingUnfinishedNodeCount: 0,
        });
      }
      if (init?.method === 'POST' && url.endsWith('/confirm')) {
        confirmCalls.push(url);
        return json({ executedRunId: 'run-42' });
      }
      return new Response('', { status: 404 });
    });
    const renderTurn = () => act(async () => {
      root.render(<I18nProvider initialLocale="en">
        <TvStageQuoteCard card={makeCard()} isLatest onContinueTvWorkflow={vi.fn()} />
      </I18nProvider>);
    });
    const button = (label: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.includes(label));
    await renderTurn();
    expect(button('Refresh quote')).toBeDefined();
    expect(button('Confirm & run')).toBeUndefined();
    await act(async () => { button('Refresh quote')!.click(); });
    await renderTurn();
    expect(container.textContent).toContain('$0.46');
    expect(container.textContent).toContain('$0.08 extra');
    expect(container.textContent).not.toContain('$0.24');
    expect(container.textContent).not.toContain('Other nodes will wait');
    expect(confirmCalls).toEqual([]);
    await act(async () => { button('Confirm & run')!.click(); });
    await renderTurn();
    expect(confirmCalls).toEqual([`/api/opentv/projects/proj-tv-1/quote-confirmations/${freshId}/confirm`]);
    expect(container.textContent).toContain('Quote confirmed');
    expect(button('Confirm & run')).toBeUndefined();
    expect(button('Continue remaining nodes')).toBeUndefined();

    await act(async () => root.unmount());
    resetTvQuoteConfirmationCacheForTest();
    root = createRoot(container);
    await renderTurn();
    expect(container.querySelector('summary')?.textContent).toContain('$0.46');
    expect(container.querySelector('[data-tv-quote-state="confirmed"]')).toBeTruthy();
    expect(button('Confirm & run')).toBeUndefined();
    expect(button('Continue remaining nodes')).toBeUndefined();
    expect(confirmCalls).toHaveLength(1);
  });

  it('never asks for confirmation on a quote already covered at parse time', async () => {
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><TvStageQuoteCard card={makeCard({
        canConfirmInChat: false, allCovered: true, activeNodeIds: ['char_luli'], completedNodeIds: ['char_suyao'],
      })} /></I18nProvider>);
    });
    expect(container.querySelector('[data-tv-quote-state="covered"]')).toBeTruthy();
    expect(container.textContent).not.toMatch(/Confirm & run|Open canvas to confirm|Overlap warning/);
  });

  it('confirms a TV stage quote against same-origin /confirm and focuses confirmed nodes on canvas', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (init?.method === 'GET' && url.includes(`/api/opentv/quotes/${QUOTE_ID}`)) {
        return new Response('', { status: 404 });
      }
      if (init?.method === 'POST' && url.includes(`/api/opentv/projects/proj-tv-1/quote-confirmations/${QUOTE_ID}/confirm`)) {
        return new Response(JSON.stringify({ executedRunId: 'run-42' }), { status: 200 });
      }
      return new Response('', { status: 500 });
    });

    const onFocus = vi.fn();
    const onNotify = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard
            card={makeCard()}
            isLatest
            onFocusTvCanvasNodes={onFocus}
            onNotify={onNotify}
          />
        </I18nProvider>,
      );
    });

    const confirmBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Confirm & run'),
    );
    expect(confirmBtn).toBeTruthy();

    await act(async () => {
      confirmBtn!.click();
      confirmBtn!.click();
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      `/api/opentv/projects/proj-tv-1/quote-confirmations/${QUOTE_ID}/confirm`,
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
      }),
    );
    expect(fetchSpy.mock.calls.filter(([url]) => String(url).endsWith('/confirm'))).toHaveLength(1);
    expect(onFocus).toHaveBeenCalledWith({
      projectId: 'proj-tv-1',
      canvasId: 'canvas-tv-1',
      nodeIds: ['char_luli', 'char_suyao'],
      artifactId: 'art-tv-1',
    });
    expect(container.querySelector('.om-sa-tv-quote')?.getAttribute('data-tv-quote-state')).toBe('confirmed');
    expect(container.textContent).toContain('Quote confirmed');
  });

  it('syncs already-confirmed status on mount via GET /api/opentv/quotes/:quoteId', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ quote_id: QUOTE_ID }), { status: 200 }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard()} isLatest />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-tv-quote')?.getAttribute('data-tv-quote-state')).toBe('confirmed');
    expect(container.textContent).not.toContain('Confirm & run');
  });

  it('syncs confirmed status for non-latest historical quote cards and caches the confirmed result', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ quote_id: QUOTE_ID }), { status: 200 }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard()} isLatest={false} />
        </I18nProvider>,
      );
    });

    const quoteStatusCalls = () =>
      fetchSpy.mock.calls.filter(([url]) => String(url).includes(`/api/opentv/quotes/${QUOTE_ID}`));

    expect(container.querySelector('.om-sa-tv-quote')?.getAttribute('data-tv-quote-state')).toBe('confirmed');
    expect(container.textContent).not.toContain('Confirm & run');
    expect(quoteStatusCalls()).toHaveLength(1);

    // Remounting the same historical card reuses cached confirmation without re-fetching.
    await act(async () => {
      root.unmount();
    });
    root = createRoot(container);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard()} isLatest={false} />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-tv-quote')?.getAttribute('data-tv-quote-state')).toBe('confirmed');
    expect(quoteStatusCalls()).toHaveLength(1);
  });

  it('fails closed on truncated subset quotes without posting /confirm', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    const onFocus = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard
            card={makeCard({ canConfirmInChat: false })}
            isLatest
            onFocusTvCanvasNodes={onFocus}
          />
        </I18nProvider>,
      );
    });

    const openBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Open canvas to confirm'),
    );
    expect(openBtn).toBeTruthy();
    await act(async () => {
      openBtn!.click();
    });
    expect(onFocus).toHaveBeenCalledTimes(1);
    const opentvCalls = fetchSpy.mock.calls.filter(([url]) => String(url).includes('/api/opentv/'));
    expect(opentvCalls).toHaveLength(0);
  });

  it('shows conflict error on 409 REVISION_CONFLICT and offers 1-click refresh quote button', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
      if (init?.method === 'GET') return new Response('', { status: 404 });
      return new Response(JSON.stringify({ error: 'REVISION_CONFLICT' }), { status: 409 });
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard()} isLatest />
        </I18nProvider>,
      );
    });

    const confirmBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Confirm & run'),
    );
    await act(async () => {
      confirmBtn!.click();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain('expired');
    // OPEND-8758: 409 conflict replaces the primary action with a live 1-click "Refresh quote" button.
    const refreshBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Refresh quote'),
    );
    expect(refreshBtn).toBeDefined();
    expect((refreshBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it('converts TV quote baseline credits to USD using 10,000 credits per USD', () => {
    expect(TV_QUOTE_CREDITS_PER_USD).toBe(10_000);
    expect(estimateTvQuoteCostUsd('10000')).toBe(1);
    expect(estimateTvQuoteCostUsd('2352')).toBeCloseTo(0.2352, 6);
    expect(estimateTvQuoteCostUsd('0')).toBe(0);
    expect(formatTvQuoteUsd('0')).toBe('$0.00');
    expect(formatTvQuoteUsd('181660')).toBe('$18.17');
    expect(formatTvQuoteUsd('36332')).toBe('$3.63');
    expect(formatTvQuoteUsd('40')).toBe('<$0.01');
  });

  it('keeps the original TV quote card when available balance covers the estimated credits', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    vi.spyOn(accountSettings, 'useAccountSummary').mockReturnValue({
      account: { state: 'signed-in', plan: 'plus', balance: '1.00', consoleUrl: 'https://open-design.ai' },
      error: false,
      refresh: vi.fn(async () => undefined),
      setAccount: vi.fn(),
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard({ baselineCost: '2352' })} isLatest />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('.om-sa-tv-quote')).toBeTruthy();
    expect(container.querySelector('[data-tv-quote-e07="true"]')).toBeNull();
    expect(container.textContent).toContain('Confirm & run');
  });

  it('replaces the TV quote card with E07 when balance is lower than estimated credits and tracks studio=tv with placement IDs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    const viewSpy = vi.spyOn(trackingV2, 'trackV2ElementViewed');
    const clickSpy = vi.spyOn(trackingV2, 'trackV2ElementClicked');
    vi.spyOn(accountSettings, 'useAccountSummary').mockReturnValue({
      account: { state: 'signed-in', plan: 'go', balance: '0.02', consoleUrl: 'https://open-design.ai' },
      error: false,
      refresh: vi.fn(async () => undefined),
      setAccount: vi.fn(),
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard({ baselineCost: '2352' })} isLatest />
        </I18nProvider>,
      );
    });

    const e07Card = container.querySelector('.om-sa-action-card.om-sa-action-card-structured[data-paid="true"]');
    expect(e07Card).toBeTruthy();
    expect(container.querySelector('.om-sa-tv-quote')).toBeNull();
    expect(e07Card!.textContent).toContain('Credits required to continue');
    expect(e07Card!.textContent).toContain('Credits required');
    expect(e07Card!.textContent).toContain('$0.02');

    expect(viewSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'gate',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'tv' },
    );

    const links = [...e07Card!.querySelectorAll<HTMLAnchorElement>('a')];
    const morePlansLink = links.find((a) => a.getAttribute('data-cta') === 'more_plans');
    const topUpLink = links.find((a) => a.getAttribute('data-cta') === 'top_up_credits');
    expect(morePlansLink).toBeTruthy();
    expect(topUpLink).toBeTruthy();
    expect(morePlansLink!.href).toContain('od_placement_id=cloud_web__balance_gate__tv__all__e07_more_plans');
    expect(topUpLink!.href).toContain('od_placement_id=cloud_web__balance_gate__tv__all__e07_topup');

    await act(async () => {
      topUpLink!.addEventListener('click', (e) => e.preventDefault(), { once: true });
      topUpLink!.click();
    });
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'recharge',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'tv' },
    );

    await act(async () => {
      morePlansLink!.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    });
    expect(clickSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        page: 'chat',
        area: 'entitlement_gate',
        element: 'upgrade',
        hook_id: 'insufficient_balance_gate',
      }),
      { studio: 'tv' },
    );
  });

  it('switches to E07 on 402 confirm failure and restores the original quote card when balance recovers after top-up polling', async () => {
    vi.useFakeTimers();
    try {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        if (init?.method === 'GET') return new Response('', { status: 404 });
        return new Response(JSON.stringify({ error: 'INSUFFICIENT_BALANCE' }), { status: 402 });
      });

      let currentAccount: accountSettings.CloudAccountSummary = {
        state: 'signed-in',
        plan: 'plus',
        balance: '0.50',
        consoleUrl: 'https://open-design.ai',
      };
      const refreshMock = vi.fn(async () => {
        currentAccount = { ...currentAccount, balance: '5.00' };
        return currentAccount;
      });
      vi.spyOn(accountSettings, 'useAccountSummary').mockImplementation(() => ({
        account: currentAccount,
        error: false,
        refresh: refreshMock,
        setAccount: vi.fn(),
      }));

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <TvStageQuoteCard card={makeCard({ baselineCost: '2352' })} isLatest />
          </I18nProvider>,
        );
      });

      const confirmBtn = [...container.querySelectorAll('button')].find((b) =>
        b.textContent?.includes('Confirm & run'),
      );
      expect(confirmBtn).toBeTruthy();

      await act(async () => {
        confirmBtn!.click();
      });

      expect(getMonetizationGateSnapshot()).toBeNull();
      expect(container.querySelector('[data-tv-quote-e07="true"]')).toBeTruthy();
      expect(container.querySelector('.om-sa-tv-quote')).toBeNull();

      const topUpLink = [...container.querySelectorAll<HTMLAnchorElement>('a')].find((a) =>
        a.textContent?.includes('Top up credits'),
      );
      expect(topUpLink).toBeTruthy();
      await act(async () => {
        topUpLink!.addEventListener('click', (e) => e.preventDefault(), { once: true });
        topUpLink!.click();
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(5_000);
      });

      expect(refreshMock).toHaveBeenCalledWith(true);
      expect(container.querySelector('[data-tv-quote-e07="true"]')).toBeNull();
      expect(container.querySelector('.om-sa-tv-quote')).toBeTruthy();
      expect(container.textContent).toContain('Confirm & run');
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows team non-owner contact-owner notice and Check balance button instead of checkout CTAs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));
    let currentAccount: accountSettings.CloudAccountSummary = {
      state: 'signed-in',
      plan: 'pro',
      balance: '0.01',
      consoleUrl: 'https://open-design.ai',
      activeWorkspace: {
        id: 'ws_team_tv',
        slug: 'alpha-tv',
        name: 'Alpha TV',
        role: 'editor',
        workspaceType: 'team',
      },
    };
    const refreshMock = vi.fn(async () => {
      currentAccount = { ...currentAccount, balance: '10.00' };
      return currentAccount;
    });
    vi.spyOn(accountSettings, 'useAccountSummary').mockImplementation(() => ({
      account: currentAccount,
      error: false,
      refresh: refreshMock,
      setAccount: vi.fn(),
    }));

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard card={makeCard({ baselineCost: '2352' })} isLatest />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('[data-testid="tv-quote-contact-owner"]')?.textContent).toContain('Alpha TV');
    expect(container.querySelectorAll('a')).toHaveLength(0);
    const checkBtn = container.querySelector<HTMLButtonElement>('[data-testid="tv-quote-check-balance"]');
    expect(checkBtn).toBeTruthy();

    await act(async () => {
      checkBtn!.click();
    });

    expect(refreshMock).toHaveBeenCalledWith(true);
  });

  it('keeps named deliverables in a confirmed quote and only continues a partial stage on user request', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ quote_id: QUOTE_ID }), { status: 200 }),
    );
    const onContinue = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <TvStageQuoteCard
            card={makeCard({
              stage: undefined,
              nodeId: 'n-char-linye',
              nodeIds: undefined,
              pricedNodeIds: ['n-char-linye'],
              pricedNodeLabels: { 'n-char-linye': '主角三视图 · 侦探林夜' },
              totalCanvasNodeCount: 10,
              baselineCost: '0',
            })}
            isLatest
            onContinueTvWorkflow={onContinue}
          />
        </I18nProvider>,
      );
    });

    expect(container.querySelector('summary')?.textContent).toContain('Quote confirmed');
    expect(container.querySelector('.om-sa-tv-items')?.textContent).toBe('主角三视图 · 侦探林夜');
    expect(container.textContent).toContain('Estimate: $0.00');
    expect(onContinue).not.toHaveBeenCalled();

    const continueBtn = [...container.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Continue remaining nodes'),
    );
    expect(continueBtn).toBeTruthy();

    await act(async () => {
      continueBtn!.click();
    });
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onContinue.mock.calls[0]?.[0]).toContain('remaining unfinished nodes');
  });

  it('states base estimate plus separate retake reserve accurately in en and zh-CN without claiming baseline includes buffer', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 404 }));

    const partialCard = makeCard({
      baselineCost: '364',
      retakeCap: '72',
      retakeCapPercent: 20,
      nodeIds: ['c1', 'c2'],
      pricedNodeIds: ['c1', 'c2'],
      totalCanvasNodeCount: 10,
    });

    await act(async () => {
      root.render(
        <I18nProvider key="en" initialLocale="en">
          <TvStageQuoteCard card={partialCard} isLatest />
        </I18nProvider>,
      );
    });
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$0.04');
    expect(container.textContent).toContain('Retakes may cost up to $0.01 extra.');
    expect(container.textContent).not.toContain('includes up to');

    await ensureLocaleNamespaces('zh-CN', ['super-agent']);
    await act(async () => {
      root.render(
        <I18nProvider key="zh-CN" initialLocale="zh-CN">
          <TvStageQuoteCard card={partialCard} isLatest />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$0.04');
    expect(container.textContent).toContain('重拍另计，最多 $0.01');
    expect(container.textContent).not.toContain('积分');
    expect(container.textContent).not.toContain('含最高');

    expect(container.textContent).toContain('后续生成需另行确认');
    const remainingFinalCard = makeCard({
      baselineCost: '364',
      retakeCap: '72',
      retakeCapPercent: 20,
      nodeIds: ['c1', 'c2'],
      pricedNodeIds: ['c1', 'c2'],
      totalCanvasNodeCount: 10,
      remainingUnfinishedNodeCount: 0,
    });
    await act(async () => {
      root.render(
        <I18nProvider key="zh-CN-remaining" initialLocale="zh-CN">
          <TvStageQuoteCard card={remainingFinalCard} isLatest />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$0.04');
    expect(container.textContent).toContain('重拍另计，最多 $0.01');
    expect(container.textContent).not.toContain('积分');
    expect(container.textContent).not.toContain('含最高');

    expect(container.textContent).not.toContain('后续生成需另行确认');
    const zeroRetakeCard = makeCard({
      baselineCost: '0',
      retakeCap: '0',
      retakeCapPercent: 20,
      nodeIds: undefined,
      nodeId: undefined,
      pricedNodeIds: ['s1'],
      totalCanvasNodeCount: undefined,
    });
    await act(async () => {
      root.render(
        <I18nProvider key="zh-CN-zero" initialLocale="zh-CN">
          <TvStageQuoteCard card={zeroRetakeCard} isLatest />
        </I18nProvider>,
      );
      await Promise.resolve();
    });
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$0.00');
    expect(container.textContent).not.toContain('积分');
    expect(container.textContent).not.toContain('重拍');
  });

  it('keeps paused quotes recoverable and adjustment drafts free of payment or chat sends', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));
    const adjust = vi.fn();
    const send = vi.fn();
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <TvStageQuoteCard card={makeCard({ pricedNodeLabels: { char_luli: 'Luli', char_suyao: 'Suyao' } })} isLatest onAdjustTvQuote={adjust} onContinueTvWorkflow={send} />
    </I18nProvider>));
    const click = (name: string) => act(async () => {
      [...container.querySelectorAll('button')].find(b => b.textContent?.includes(name))!.click();
    });
    await click('Adjust plan');
    await click('Quote only');
    expect(adjust.mock.calls[1][0]).toContain('Luli');
    await click('Generate later');
    expect(container.querySelector('[data-tv-quote-state="paused"]')).toBeTruthy();
    expect(container.querySelector('[data-primary]')).toBeNull();
    await click('Review quote');
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$0.24');
    expect(adjust).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
    expect(fetchSpy.mock.calls.filter(([url, init]) => String(url).includes('/opentv/') && init?.method === 'POST')).toEqual([]);
  });

  it('never offers an unverified quote for payment, even while a failed status check is retried', async () => {
    let checks = 0;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async url => {
      if (!String(url).includes('/quotes/')) return new Response('', { status: 404 });
      return ++checks === 1 ? new Response('', { status: 503 }) : Response.json({ quote_id: QUOTE_ID });
    });
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <TvStageQuoteCard card={makeCard()} isLatest />
    </I18nProvider>));
    expect(container.querySelector('[data-primary]')).toBeNull();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-sa-approval-actions button')!.click());
    expect(container.querySelector('[data-tv-quote-state="confirmed"]')).toBeTruthy();
    expect(fetchSpy.mock.calls.filter(([url, init]) => String(url).includes('/opentv/') && init?.method === 'POST')).toEqual([]);
  });

  it('OPEND-9230: prefers direct USD fields and renders text-only & mixed token-billing notices without misleading $0.00', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('', { status: 404 }));

    // 1. Direct USD fields on standard batch
    await act(async () => root.render(
      <I18nProvider key="usd-direct" initialLocale="zh-CN">
        <TvStageQuoteCard
          card={makeCard({ baselineCost: '181660', baselineCostUsd: 18.166, retakeCap: '36332', retakeCapUsd: 3.6332 })}
          isLatest
        />
      </I18nProvider>,
    ));
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$18.17');
    expect(container.textContent).toContain('重拍另计，最多 $3.63');

    // 2. Pure text-node batch (even with fullEstimateUsd: 0): never displays $0.00; clarifies actual token usage
    await act(async () => root.render(
      <I18nProvider key="text-only-zh" initialLocale="zh-CN">
        <TvStageQuoteCard
          card={makeCard({
            baselineCost: '0',
            baselineCostUsd: 0,
            fullEstimate: '0',
            fullEstimateUsd: 0,
            retakeCap: '0',
            retakeCapUsd: 0,
            usageBilledTextNodeCount: 2,
            pricedNodeIds: ['txt_1', 'txt_2'],
          })}
          isLatest
        />
      </I18nProvider>,
    ));
    expect(container.textContent).toContain('按实际 token 用量计费');
    expect(container.querySelector('[data-primary]')?.textContent?.trim()).toBe('确认并生成');
    expect(container.textContent).not.toContain('$0.00');

    // 3. Mixed media + text batch: displays USD total + separate text token note
    await act(async () => root.render(
      <I18nProvider key="mixed-en" initialLocale="en">
        <TvStageQuoteCard
          card={makeCard({
            baselineCost: '12000',
            baselineCostUsd: 1.2,
            retakeCap: '2400',
            retakeCapUsd: 0.24,
            usageBilledTextNodeCount: 1,
            pricedNodeIds: ['img_1', 'txt_1'],
          })}
          isLatest
        />
      </I18nProvider>,
    ));
    expect(container.querySelector('[data-primary]')?.textContent).toContain('$1.20');
    expect(container.textContent).toContain('Includes 1 text node(s) billed separately by actual token usage.');
  });
});
