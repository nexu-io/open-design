// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import type { ScenarioRun, ScenarioRunSummary } from '../../../shared/scenario-runs';
import { findScenario } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { clearAdsStudioSeed, peekAdsStudioSeed, setAdsStudioSeed } from './adsStudioSeed';
import { ScenarioHub } from './ScenarioHub';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { clearScenarioListCache, prefetchScenarioHub } from './scenarioClient';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { clearAuthPendingDraft, readAuthPendingDraft } from '../motion/authRecoveryStore';
import { subscribeEntitlementModal } from '../motion/entitlementModalBus';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../motion/WorkspaceChromeContext';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const PHASE1_CALL_URL = apiUrl('phase1/call');

function makeRun(overrides: Partial<ScenarioRun> = {}): ScenarioRun {
  const scenario = findScenario('black-friday')!;
  const steps: ScenarioRun['steps'] = {};
  for (const step of scenario.steps) {
    steps[step.id] = {
      stepId: step.id,
      status: step.type === 'brief' ? 'in-progress' : 'todo',
      iterations: [],
      activeIterationId: null,
      bindings: {},
      draft: {},
      links: {},
    };
  }
  const now = Date.now();
  return {
    schemaVersion: 1,
    id: RUN_ID,
    scenarioId: 'black-friday',
    title: 'Seed DS-01 Daily Synbiotic',
    locale: 'en',
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    revision: 2,
    brief: { productName: 'Seed DS-01 Daily Synbiotic', pageUrl: 'https://seed.com/daily-synbiotic' },
    activeStepId: 'brief',
    steps,
    pool: [],
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  clearScenarioListCache();
  clearAdsStudioSeed();
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  window.history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  vi.restoreAllMocks();
});

describe('AdsHubCampaignMenu', () => {
  it('omits New campaign kit from AdsHubCampaignMenu and respects startBlank seed when mounting a blank ScenarioWorkspace', async () => {
    const existingRun = makeRun();
    const summary: ScenarioRunSummary = {
      id: RUN_ID,
      scenarioId: 'black-friday',
      title: 'Seed DS-01 Daily Synbiotic',
      createdAt: existingRun.createdAt,
      updatedAt: existingRun.updatedAt,
      archivedAt: null,
      revision: 2,
      activeStepId: 'brief',
      poolCount: 1,
      doneSteps: 1,
      pendingJobs: 0,
    };

    const scenarioCommands: string[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === PHASE1_CALL_URL) {
        const body = init?.body ? JSON.parse(String(init.body)) as { arguments?: { scenario?: { command?: string } } } : {};
        const command = body.arguments?.scenario?.command;
        if (command) scenarioCommands.push(command);
        if (command === 'list') return jsonResponse({ runs: [summary], nextOffset: null });
        if (command === 'get') return jsonResponse({ run: existingRun });
        return jsonResponse({ runs: [], run: existingRun });
      }
      return jsonResponse({ models: [], status: { providers: [] } });
    });

    const onOpenScenario = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioHub
            category={null}
            active
            isMarketingRoute
            onCategory={vi.fn()}
            onOpenScenario={onOpenScenario}
            onExplore={vi.fn()}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    const switcher = container.querySelector<HTMLButtonElement>('[data-hub-campaign-switcher]')!;
    expect(switcher).toBeTruthy();
    await act(async () => {
      switcher.click();
      await Promise.resolve();
    });

    expect(document.querySelector('.om-ads-campaign-action')).toBeNull();

    setAdsStudioSeed({ targetScenarioId: 'black-friday', startBlank: true });
    expect(peekAdsStudioSeed('black-friday')?.startBlank).toBe(true);

    scenarioCommands.length = 0;
    const onRoute = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioWorkspace
            scenarioId="black-friday"
            runId={null}
            stepId={null}
            mode="studio"
            active
            onRoute={onRoute}
            onExplore={vi.fn()}
            onOpenHub={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn().mockResolvedValue(true)}
            onOpenModelHub={vi.fn()}
            onOpenBlackFriday={vi.fn()}
            onOpenTemplateLibrary={vi.fn()}
            onOpenStudioScene={vi.fn()}
            onOpenProviders={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    expect(scenarioCommands).not.toContain('get');
    expect(onRoute).not.toHaveBeenCalledWith(expect.objectContaining({ run: RUN_ID }), expect.anything());
    expect(container.querySelector('[data-run-id]')?.getAttribute('data-run-id')).toBe('');
    expect(container.textContent).not.toContain('Seed DS-01 Daily Synbiotic');
    expect(container.textContent).not.toContain('Brief pre-filled');

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioWorkspace
            scenarioId="black-friday"
            runId={RUN_ID}
            stepId={null}
            mode="studio"
            active
            onRoute={onRoute}
            onExplore={vi.fn()}
            onOpenHub={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn().mockResolvedValue(true)}
            onOpenModelHub={vi.fn()}
            onOpenBlackFriday={vi.fn()}
            onOpenTemplateLibrary={vi.fn()}
            onOpenStudioScene={vi.fn()}
            onOpenProviders={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    expect(container.querySelector('[data-run-id]')?.getAttribute('data-run-id')).toBe(RUN_ID);
  });

  it('opens a historical run from AdsHubCampaignMenu directly on the deliverables showcase instead of the setup modal', async () => {
    const existingRun = makeRun();
    const summary: ScenarioRunSummary = {
      id: RUN_ID,
      scenarioId: 'black-friday',
      title: 'Seed DS-01 Daily Synbiotic',
      createdAt: existingRun.createdAt,
      updatedAt: existingRun.updatedAt,
      archivedAt: null,
      revision: 2,
      activeStepId: 'brief',
      poolCount: 1,
      doneSteps: 1,
      pendingJobs: 0,
    };

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === PHASE1_CALL_URL) {
        const body = init?.body ? JSON.parse(String(init.body)) as { arguments?: { scenario?: { command?: string } } } : {};
        const command = body.arguments?.scenario?.command;
        if (command === 'list') return jsonResponse({ runs: [summary], nextOffset: null });
        if (command === 'get') return jsonResponse({ run: existingRun });
        return jsonResponse({ runs: [], run: existingRun });
      }
      return jsonResponse({ models: [], status: { providers: [] } });
    });

    const onOpenScenario = vi.fn();
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioHub
            category={null}
            active
            isMarketingRoute
            onCategory={vi.fn()}
            onOpenScenario={onOpenScenario}
            onExplore={vi.fn()}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    const switcher = container.querySelector<HTMLButtonElement>('[data-hub-campaign-switcher]')!;
    await act(async () => {
      switcher.click();
      await Promise.resolve();
    });

    expect(document.querySelector('.om-sume-campaign-glyph')).toBeNull();

    const historyItem = document.querySelector<HTMLElement>('.om-sume-campaign-item')!;
    expect(historyItem).toBeTruthy();
    act(() => historyItem.click());
    expect(onOpenScenario).toHaveBeenLastCalledWith('black-friday', RUN_ID);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioWorkspace
            scenarioId="black-friday"
            runId={RUN_ID}
            stepId={null}
            mode="studio"
            active
            onRoute={vi.fn()}
            onExplore={vi.fn()}
            onOpenHub={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn().mockResolvedValue(true)}
            onOpenModelHub={vi.fn()}
            onOpenBlackFriday={vi.fn()}
            onOpenTemplateLibrary={vi.fn()}
            onOpenStudioScene={vi.fn()}
            onOpenProviders={vi.fn()}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 50));
    });

    const studioShell = container.querySelector('[data-studio-view="black-friday"]')!;
    expect(studioShell.getAttribute('data-stage')).toBe('board');
    const workspace = container.querySelector('.om-ads-workspace')!;
    expect(workspace.getAttribute('data-layout')).toBe('showcase');
    expect(container.querySelector('[data-toggle-setup-drawer]')).toBeNull();
    expect(container.querySelector('[data-run-loop-panel]')?.textContent).toContain('Seed DS-01 Daily Synbiotic');
    expect(container.querySelector('[data-omnichannel-landing-grid]')).toBeTruthy();
    expect(container.querySelectorAll('.om-ads-channel-badge').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('.om-ads-size-badge').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('[data-refine-in-studio]').length).toBeGreaterThan(0);
  });

  it('intercepts cloud guests clicking Generate kit without calling openInSuperAgent or phase1/call and preserves draft (OPEND-8436)', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ runs: [], nextOffset: null }));
    vi.stubGlobal('fetch', fetchMock);
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    window.history.replaceState(null, '', '/studios/ads');

    const modalRequests: Array<{ mode?: string; hookId?: string; returnTo?: string; preferPopup?: boolean }> = [];
    const unsubscribe = subscribeEntitlementModal(req => modalRequests.push(req));
    const openInSuperAgent = vi.fn();
    const chrome = { guestMode: true, openInSuperAgent } as unknown as WorkspaceChrome;

    try {
      prefetchScenarioHub();
      expect(fetchMock).not.toHaveBeenCalled();

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <WorkspaceChromeContext.Provider value={chrome}>
              <ScenarioHub
                category={null}
                active
                isMarketingRoute
                onCategory={vi.fn()}
                onOpenScenario={vi.fn()}
              />
            </WorkspaceChromeContext.Provider>
          </I18nProvider>,
        );
        await Promise.resolve();
      });

      const input = container.querySelector<HTMLTextAreaElement>('textarea.om-sume-composer-input')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(input, '无线降噪耳机电商推广');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const submitBtn = container.querySelector<HTMLButtonElement>('button.om-sume-submit-btn')!;
      expect(submitBtn).toBeTruthy();
      await act(async () => { submitBtn.click(); });

      expect(openInSuperAgent).not.toHaveBeenCalled();
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes('phase1/call'))).toBe(false);
      expect(modalRequests).toHaveLength(1);
      expect(modalRequests[0]).toMatchObject({ mode: 'guest', hookId: 'studio_generate', preferPopup: true });
      expect(input.value).toBe('无线降噪耳机电商推广');
      expect(readAuthPendingDraft()?.instruction).toBe('无线降噪耳机电商推广');
    } finally {
      unsubscribe();
      clearAuthPendingDraft();
      setCloudAuthHint(null);
      setCachedCloudDisklessMode(null);
      vi.unstubAllGlobals();
    }
  });
});
