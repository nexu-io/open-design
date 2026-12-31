// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PILOT_RUNTIME_ID } from '../../../shared/agent-runtimes';
import { buildSuperAgentHandoff } from '../../../shared/capability-hub';
import { findScenario } from '../../../shared/scenarios';
import { I18nProvider } from '../i18n/I18n';
import {
  closeMonetizationGate,
  getMonetizationGateSnapshot,
} from '../motion/monetization/monetizationGateBus';
import { MonetizationGateModal } from '../motion/monetization/MonetizationGateModal';
import { queueSuperAgentHandoff } from '../motion/superAgentHandoff';
import { buildAdsHeroHandoffPayload } from '../scenario/adsHeroHandoff';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Marketing Studio Super Agent handoff monetization gate', () => {
  let container: HTMLDivElement;
  let root: Root;
  let originalFetch: typeof globalThis.fetch;

  beforeEach(() => {
    closeMonetizationGate();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    originalFetch = globalThis.fetch;
  });

  afterEach(async () => {
    closeMonetizationGate();
    globalThis.fetch = originalFetch;
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it('keeps studioId ads on design-full-chain autoSend 403 refusal in SuperAgentWorkspace', async () => {
    const handoff = buildAdsHeroHandoffPayload({
      scenarioDef: findScenario('design-full-chain'),
      ensuredRun: null,
      visiblePrompt: 'https://shop.example.com/launch Launch kit for X & website',
      chatTitle: 'Launch kit',
      activeChannelLabel: 'X / Website',
      activeChannelTrigger: 'X / Website',
      activeChannelSub: 'Product launch',
      channelAspect: '16:9',
      activeStyleId: 'auto',
      activeStyleLabel: 'Auto',
      activeStyleSub: 'Auto style',
      heroStyleTemplate: null,
      urlPart: 'https://shop.example.com/launch',
      uploadedPhoto: null,
      locale: 'en',
      requestToken: 'design-chain-1',
      t: text => text,
    });

    expect(handoff.mode).toBe('design');
    expect(handoff.sourceStudio).toBe('ads');

    const agent = {
      id: 'codex',
      label: 'Codex',
      icon: 'codex',
      installed: true,
      auth: 'signed-in',
      models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/settings/account')) return Response.json({ state: 'signed-in', plan: 'free' });
      if (url.includes('/settings/agents')) {
        return Response.json({ agents: [agent] });
      }
      if (url.includes('/agent-runtimes')) {
        return Response.json({
          deploymentMode: 'cloud',
          defaultRuntimeId: PILOT_RUNTIME_ID,
          localDirectAvailable: false,
          runtimes: [{ id: PILOT_RUNTIME_ID, kind: 'cloud', status: 'online', name: 'Cloud', agents: [agent], runnableAgentIds: ['codex'] }],
        });
      }
      if (url.includes('/super-agent/chats') && init?.method === 'POST') {
        return Response.json({ error: 'Plus plan required', code: 'plan_required' }, { status: 403 });
      }
      return Response.json({ conversations: [], items: [], projects: [], runs: [] });
    }) as typeof fetch;

    queueSuperAgentHandoff(handoff);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
          <MonetizationGateModal />
        </I18nProvider>,
      );
    });

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    await vi.waitFor(() => {
      expect(getMonetizationGateSnapshot()).toMatchObject({
        kind: 'plan',
        pageName: 'creative_studio',
        studioId: 'ads',
      });
    });

    const planDialog = document.querySelector('[data-testid="plan-gate-dialog"]');
    expect(planDialog?.textContent).toContain('全渠道营销海报');
    expect(planDialog?.textContent).not.toContain('游戏美术');
  });

  it('keeps studioId ads for workbench design-full-chain workflow handoffs even without sourceStudio or ads-hub requestId', async () => {
    const scenario = findScenario('design-full-chain');
    const handoff = buildSuperAgentHandoff(
      {
        kind: 'workflow',
        id: scenario.id,
        title: scenario.title,
        subtitle: scenario.subtitle,
        category: scenario.category,
        runId: 'run-workbench-1',
      },
      {
        prompt: 'Create a launch kit for our new product',
        hiddenInstructions: 'Build full channel deliverables',
        locale: 'en',
        autoSend: true,
        newChat: true,
      },
    );

    expect(handoff.mode).toBe('design');
    expect(handoff.sourceStudio).toBeUndefined();
    expect(handoff.attachments?.some(item => item.kind === 'workflow')).toBe(true);

    const agent = {
      id: 'codex',
      label: 'Codex',
      icon: 'codex',
      installed: true,
      auth: 'signed-in',
      models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/settings/account')) return Response.json({ state: 'signed-in', plan: 'free' });
      if (url.includes('/settings/agents')) {
        return Response.json({ agents: [agent] });
      }
      if (url.includes('/agent-runtimes')) {
        return Response.json({
          deploymentMode: 'cloud',
          defaultRuntimeId: PILOT_RUNTIME_ID,
          localDirectAvailable: false,
          runtimes: [{ id: PILOT_RUNTIME_ID, kind: 'cloud', status: 'online', name: 'Cloud', agents: [agent], runnableAgentIds: ['codex'] }],
        });
      }
      if (url.includes('/super-agent/chats') && init?.method === 'POST') {
        return Response.json({ error: 'Plus plan required', code: 'plan_required' }, { status: 403 });
      }
      return Response.json({ conversations: [], items: [], projects: [], runs: [] });
    }) as typeof fetch;

    queueSuperAgentHandoff(handoff);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
          <MonetizationGateModal />
        </I18nProvider>,
      );
    });

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    await vi.waitFor(() => {
      expect(getMonetizationGateSnapshot()).toMatchObject({
        kind: 'plan',
        pageName: 'creative_studio',
        studioId: 'ads',
      });
    });

    const planDialog = document.querySelector('[data-testid="plan-gate-dialog"]');
    expect(planDialog?.textContent).toContain('全渠道营销海报');
    expect(planDialog?.textContent).not.toContain('游戏美术');
  });

  it('keeps studioId motion for motion-full-chain workflow handoffs instead of falling back to ads', async () => {
    const scenario = findScenario('motion-full-chain');
    const handoff = buildSuperAgentHandoff(
      {
        kind: 'workflow',
        id: scenario.id,
        title: scenario.title,
        subtitle: scenario.subtitle,
        category: scenario.category,
        runId: 'run-motion-1',
      },
      {
        prompt: 'Create a launch film',
        hiddenInstructions: 'Build motion film',
        locale: 'en',
        autoSend: true,
        newChat: true,
      },
    );

    const agent = {
      id: 'codex',
      label: 'Codex',
      icon: 'codex',
      installed: true,
      auth: 'signed-in',
      models: [{ id: 'gpt-5', label: 'GPT-5', reasoning: ['low', 'medium', 'high'] }],
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/settings/account')) return Response.json({ state: 'signed-in', plan: 'free' });
      if (url.includes('/settings/agents')) {
        return Response.json({ agents: [agent] });
      }
      if (url.includes('/agent-runtimes')) {
        return Response.json({
          deploymentMode: 'cloud',
          defaultRuntimeId: PILOT_RUNTIME_ID,
          localDirectAvailable: false,
          runtimes: [{ id: PILOT_RUNTIME_ID, kind: 'cloud', status: 'online', name: 'Cloud', agents: [agent], runnableAgentIds: ['codex'] }],
        });
      }
      if (url.includes('/super-agent/chats') && init?.method === 'POST') {
        return Response.json({ error: 'Plus plan required', code: 'plan_required' }, { status: 403 });
      }
      return Response.json({ conversations: [], items: [], projects: [], runs: [] });
    }) as typeof fetch;

    queueSuperAgentHandoff(handoff);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SuperAgentWorkspace
            active
            chatId={null}
            onChatIdChange={vi.fn()}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onOpenAsset={vi.fn()}
            onOpenBrandKit={vi.fn()}
            onOpenAgentSettings={vi.fn()}
            onOpenMcp={vi.fn()}
          />
          <MonetizationGateModal />
        </I18nProvider>,
      );
    });

    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });
    await act(async () => {
      await new Promise(resolve => setTimeout(resolve, 20));
    });

    await vi.waitFor(() => {
      expect(getMonetizationGateSnapshot()).toMatchObject({
        kind: 'plan',
        pageName: 'creative_studio',
        studioId: 'motion',
      });
    });
  });
});
