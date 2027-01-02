// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiUrl } from '../../../shared/api-paths';
import { buildCloudIntegrationInfo } from '../../../shared/integration';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { findScenario } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import { clearIntegrationInfoCache } from '../motion/useIntegrationInfo';
import { WorkspaceChromeContext, type WorkspaceChrome } from '../motion/WorkspaceChromeContext';
import { safeLocalStorage } from '../utils/safeStorage';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { chatHydration, hydrationCases } from '../motion/chatHydrationTestHarness';
import { readAgentTask } from './useScenarioAgentTask';
import { clearAdsStudioSeed } from './adsStudioSeed';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { clearScenarioListCache } from './scenarioClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const RUN_ID = '11111111-1111-4111-8111-111111111111';

function makeRun(brief: ScenarioRun['brief'] = { productName: 'Holiday Weekender Tote' }): ScenarioRun {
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
    title: 'Holiday tote campaign',
    locale: 'en',
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    revision: 1,
    brief,
    activeStepId: 'brief',
    steps,
    pool: [],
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
  safeLocalStorage()?.removeItem('om-studio-agent-task:' + RUN_ID);
  clearScenarioListCache();
  clearAdsStudioSeed();
  clearIntegrationInfoCache();
  setCachedCloudDisklessMode(null);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  setCachedCloudDisklessMode(null);
  clearIntegrationInfoCache();
  vi.restoreAllMocks();
});

describe('ScenarioWorkspace cloud Agent handoff guard', () => {
  it('fails closed while integration is loading or fails to load', async () => {
    const run = makeRun();
    setCachedCloudDisklessMode(true);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/integration')) {
        return new Promise<Response>(() => {});
      }
      if (url === apiUrl('phase1/call')) {
        return jsonResponse({ runs: [], run });
      }
      return jsonResponse({ models: [], status: { providers: [] } });
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioWorkspace
            scenarioId="black-friday"
            runId={run.id}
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
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    const blockedBanner = container.querySelector('[data-agent-blocked="true"]');
    expect(blockedBanner).not.toBeNull();
    const skipBtn = container.querySelector('.om-ads-demo-link') as HTMLButtonElement | null;
    expect(skipBtn?.disabled).toBe(true);

    // Also fail closed when integration endpoint fails even without cloud-diskless meta.
    vi.restoreAllMocks();
    clearIntegrationInfoCache();
    setCachedCloudDisklessMode(false);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async input => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/integration')) {
        return jsonResponse({ error: 'offline' }, 503);
      }
      if (url === apiUrl('phase1/call')) {
        return jsonResponse({ runs: [], run });
      }
      return jsonResponse({ models: [], status: { providers: [] } });
    });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioWorkspace
            scenarioId="black-friday"
            runId={run.id}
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
      await new Promise(resolve => setTimeout(resolve, 30));
    });

    expect(container.querySelector('[data-agent-blocked="true"]')).not.toBeNull();
    const skipBtn2 = container.querySelector('.om-ads-demo-link') as HTMLButtonElement | null;
    expect(skipBtn2?.disabled).toBe(true);
  });

  it('launches Cloud Super Agent directly from a URL-only run without querying local settings/agents', () => launchFromUrl());

  it.each(hydrationCases)('launches a URL workflow during $stage hydration ($change)', launchFromUrl);

  async function launchFromUrl(testCase?: typeof hydrationCases[number]) {
    const run = makeRun({ pageUrl: 'https://brand.example.com/p/serum', productSource: 'link-only' });
    setCachedCloudDisklessMode(true);
    const hydration = testCase && chatHydration(testCase);
    const cloudIntegration = buildCloudIntegrationInfo({
      publicOrigin: 'https://app.example.com',
      version: '1.0.0',
      authMode: 'oidc',
      tools: [],
    });
    const chatCreatePayloads: Array<Record<string, unknown>> = [];
    let queriedLocalAgents = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/integration')) {
        return jsonResponse(cloudIntegration);
      }
      if (url.startsWith(apiUrl('account/summary'))) {
        return hydration ? hydration.read() : jsonResponse({ authenticated: true, user: { id: 'first' }, activeWorkspace: { id: 'shared' } });
      }
      if (url.includes('settings/agents')) {
        queriedLocalAgents = true;
        return jsonResponse({ agents: [], default: null });
      }
      if (url.endsWith('/super-agent/chats') && init?.method === 'POST') {
        chatCreatePayloads.push(JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>);
        const success = () => jsonResponse({
          turnStarted: true,
          conversation: { id: 'cloud-chat-1', state: 'running', messages: [] },
        });
        return hydration ? hydration.post(init, success) : success();
      }
      if (url.includes('/super-agent/chats/cloud-chat-1')) {
        return jsonResponse({ conversation: { id: 'cloud-chat-1', state: 'running', messages: [] } });
      }
      if (url === apiUrl('phase1/call')) {
        return jsonResponse({ runs: [], run });
      }
      return jsonResponse({ models: [], status: { providers: [] } });
    });

    const chrome = {
      openInSuperAgent: vi.fn(),
      openSuperAgentChat: vi.fn(),
    } as unknown as WorkspaceChrome;

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <WorkspaceChromeContext.Provider value={chrome}>
            <ScenarioWorkspace
              scenarioId="black-friday"
              runId={run.id}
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
          </WorkspaceChromeContext.Provider>
        </I18nProvider>,
      );
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    expect(container.querySelector('[data-agent-blocked="true"]')).toBeNull();
    const launchBtn = container.querySelector('.om-ads-demo-link') as HTMLButtonElement | null;
    expect(launchBtn).not.toBeNull();
    expect(launchBtn?.disabled).toBe(false);

    await act(async () => {
      launchBtn!.click();
      await new Promise(resolve => setTimeout(resolve, 40));
    });

    await hydration?.finish();
    expect(queriedLocalAgents).toBe(false);
    expect(chatCreatePayloads).toHaveLength(1);
    const turn = chatCreatePayloads[0].turn as { text?: string; attachments?: Array<Record<string, unknown>> };
    expect(turn?.text).toContain('https://brand.example.com/p/serum');
    expect(turn?.attachments).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'workflow', id: 'black-friday', runId: RUN_ID }),
      ]),
    );
    expect(readAgentTask(run.id)?.chatId).toBe(!testCase || testCase.change === 'same' ? 'cloud-chat-1' : undefined);
    expect(document.body.textContent).not.toContain('The active workspace changed.');
    if (hydration?.rejected) {
      expect(launchBtn?.disabled).toBe(false);
      expect(container.innerHTML).toContain(run.brief.pageUrl);
    }
  }
});
