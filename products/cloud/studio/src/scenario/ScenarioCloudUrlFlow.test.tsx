// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { I18nProvider } from '../i18n/I18n';
import { findScenario } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { bindChatAccount } from '../motion/chatOwner';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ScenarioHub } from './ScenarioHub';
import { ScenarioStudioView } from './ScenarioStudioView';
import { clearAdsStudioSeed, peekAdsStudioSeed } from './adsStudioSeed';

vi.mock('./scenarioClient', async () => {
  const actual = await vi.importActual<typeof import('./scenarioClient')>('./scenarioClient');
  return {
    ...actual,
    scenarioClient: {
      ...actual.scenarioClient,
      list: vi.fn().mockResolvedValue({ runs: [], nextOffset: null }),
    },
  };
});

function makeRun(brief: Record<string, string | string[]> = {}, id = '11111111-1111-4111-8111-111111111111'): ScenarioRun {
  const scenario = findScenario('black-friday')!;
  return {
    schemaVersion: 1,
    id,
    scenarioId: 'black-friday',
    title: 'Promo Kit',
    locale: 'zh-CN',
    revision: 1,
    createdAt: 1,
    updatedAt: 1,
    archivedAt: null,
    activeStepId: 'brief',
    brief,
    steps: Object.fromEntries(
      scenario.steps.map(step => [
        step.id,
        { stepId: step.id, status: 'todo', iterations: [], activeIterationId: null, bindings: {}, draft: {}, links: {} },
      ]),
    ),
    pool: [],
  };
}

describe('OpenAds relaxed URL-first launch flow', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    clearAdsStudioSeed();
    originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ games: [], runs: [] }), { status: 200 }));
  });

  afterEach(async () => {
    vi.useRealTimers();
    globalThis.fetch = originalFetch;
    await act(async () => {
      root.unmount();
    });
    container.remove();
    clearAdsStudioSeed();
  });

  it('routes non-keyword D2C product URLs from ScenarioHub to the commerce kit instead of design-full-chain', async () => {
    const opened: string[] = [];
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioHub
            active
            category="campaign"
            onOpenScenario={id => opened.push(id)}
          />
        </I18nProvider>,
      );
    });

    const input = container.querySelector('.om-sume-composer-input, .om-fr-input, textarea[placeholder*="URL"], input[placeholder*="URL"]') as HTMLTextAreaElement | HTMLInputElement | null;
    expect(input).toBeTruthy();

    await act(async () => {
      const proto = input instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
      setter?.call(input, 'https://allbirds.com/pages/wool-runner');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const submitBtn = container.querySelector('.om-fr-hero-command-cta') as HTMLButtonElement | null;
    expect(submitBtn).toBeTruthy();

    await act(async () => {
      submitBtn!.click();
    });

    expect(opened).toEqual(['black-friday']);
    const seed = peekAdsStudioSeed('black-friday');
    expect(seed?.url).toBe('https://allbirds.com/pages/wool-runner');
  });

  it('allows one-click generation in ScenarioStudioView with only a product URL and no productName or idea', async () => {
    const scenario = findScenario('black-friday')!;
    const run = makeRun({ pageUrl: 'https://brand.example.com/p/serum', productSource: 'link-only' });
    const startedIdeas: Array<string | undefined> = [];
    const bind = (userId: string) => bindChatAccount({
      state: 'signed-in', userId, activeWorkspace: { id: 'shared' },
    } as Parameters<typeof bindChatAccount>[0]);
    let owner: string | undefined;

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioStudioView
            scenario={scenario}
            run={run}
            poolItems={[]}
            api={{
              ensureRun: async () => run,
              mutate: async () => ({ run }) as any,
              refresh: async () => {},
            }}
            toast={{ showToast: vi.fn() } as any}
            onAddPoolItems={async () => []}
            onRemovePoolItem={async () => {}}
            onOpenDesignProject={() => {}}
            onOpenMotionProject={async () => true}
            onCopyAgentPrompt={async () => true}
            onRunInSuperAgent={async (idea, submission) => {
              owner = submission?.binding.owner?.user;
              startedIdeas.push(idea);
              return { chatId: 'chat-url-1', runId: run.id };
            }}
            onExportBundle={async () => null}
            exportingBundle={false}
            onOpenMcp={() => {}}
          />
        </I18nProvider>,
      );
    });

    const cta = container.querySelector('.om-ads-demo-link') as HTMLButtonElement | null;
    expect(cta).toBeTruthy();

    setCachedCloudDisklessMode(true);
    try {
      bind('first');
      await act(async () => {
        cta!.click();
        bind('second');
      });
      expect(startedIdeas).toHaveLength(1);
      expect(owner).toBe('first');
    } finally {
      bindChatAccount(null);
      setCachedCloudDisklessMode(null);
    }
  });

  it('auto-applies a newly pasted valid URL on an empty draft and launches immediately', async () => {
    const scenario = findScenario('black-friday')!;
    const run = makeRun({}, '11111111-1111-4111-8111-111111111113');
    const mutate = vi.fn().mockImplementation(async (_op, _cmd, payload) => {
      if (payload?.brief) Object.assign(run.brief, payload.brief);
      return { run };
    });
    const onRunInSuperAgent = vi.fn().mockResolvedValue({ chatId: 'chat-url-auto', runId: run.id });

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioStudioView
            scenario={scenario}
            run={run}
            poolItems={[]}
            api={{
              ensureRun: async () => run,
              mutate: mutate as any,
              refresh: async () => {},
            }}
            toast={{ showToast: vi.fn() } as any}
            onAddPoolItems={async () => []}
            onRemovePoolItem={async () => {}}
            onOpenDesignProject={() => {}}
            onOpenMotionProject={async () => true}
            onCopyAgentPrompt={async () => true}
            onRunInSuperAgent={onRunInSuperAgent}
            onExportBundle={async () => null}
            exportingBundle={false}
            onOpenMcp={() => {}}
          />
        </I18nProvider>,
      );
    });

    const urlInput = container.querySelector<HTMLInputElement>('[aria-label="Product URL"]');
    expect(urlInput).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(urlInput, 'https://allbirds.com/pages/wool-runner');
      urlInput!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const cta = container.querySelector('.om-ads-demo-link') as HTMLButtonElement | null;
    expect(cta).toBeTruthy();
    await act(async () => {
      cta!.click();
    });

    expect(onRunInSuperAgent).toHaveBeenCalledTimes(1);
    expect(run.brief.pageUrl).toBe('https://allbirds.com/pages/wool-runner');
  });

  it('still blocks generation when URL, photos, productName, and idea are all empty', async () => {
    const scenario = findScenario('black-friday')!;
    const run = makeRun({}, '11111111-1111-4111-8111-111111111112');
    const showToast = vi.fn();
    const onRunInSuperAgent = vi.fn();

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioStudioView
            scenario={scenario}
            run={run}
            poolItems={[]}
            api={{
              ensureRun: async () => run,
              mutate: async () => ({ run }) as any,
              refresh: async () => {},
            }}
            toast={{ showToast } as any}
            onAddPoolItems={async () => []}
            onRemovePoolItem={async () => {}}
            onOpenDesignProject={() => {}}
            onOpenMotionProject={async () => true}
            onCopyAgentPrompt={async () => true}
            onRunInSuperAgent={onRunInSuperAgent}
            onExportBundle={async () => null}
            exportingBundle={false}
            onOpenMcp={() => {}}
          />
        </I18nProvider>,
      );
    });

    const cta = container.querySelector('.om-ads-demo-link') as HTMLButtonElement | null;
    expect(cta).toBeTruthy();

    await act(async () => {
      cta!.click();
    });

    expect(onRunInSuperAgent).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalled();
  });
});
