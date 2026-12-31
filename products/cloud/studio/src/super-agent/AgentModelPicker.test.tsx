// @vitest-environment happy-dom
import * as accounts from '../motion/AccountSettings';
import * as campaign from '../motion/campaignAttribution';
import * as yearEnd from '../motion/yearEndTracking';
import * as tracking from '../motion/trackingV2';
import { captureGuestComposerEvents } from '../motion/guestComposerTrackingTestUtils';
import { readWorkspacePage } from '../motion/workspacePageRouting';
import { resolveV2PageArrival } from '../router/routeRegistry';
import { V2RouteContext } from '../router/V2RouteContext';
import { closeMonetizationGate, getMonetizationGateSnapshot } from '../motion/monetization/monetizationGateBus';
import * as upgradeRouting from '../motion/upgradeRouting';
import * as modelPickerMenu from '../motion/ModelPickerMenu';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { AgentModelPicker } from './AgentModelPicker';
import { DESKTOP_LOCAL_RUNTIME_ID } from '../local-agent/desktopLocalAgentRuntime';
import { PILOT_AGENT_ID, PILOT_RUNTIME_ID, type AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import { I18nProvider } from '../i18n/I18n';
import type { AgentPreviewModel } from '../../../shared/agent-runtimes';
import type { LocalAgent } from '../../../shared/local-agents';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
afterEach(() => { act(() => root?.unmount()); document.body.innerHTML = ''; setCachedCloudDisklessMode(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const agent = (id: string, label: string): LocalAgent => ({ id, label, bin: id, icon: id, website: 'https://example.invalid', installed: true, auth: 'signed-in', checkedAt: 'now', models: [] });
const choices = [
  { id: 'pi', label: 'Pi', agent: agent('pi', 'Pi'), ready: true },
  { id: 'gemini', label: 'Gemini CLI', agent: agent('gemini', 'Gemini CLI'), ready: true },
];

function ControlledPicker(props: React.ComponentProps<typeof AgentModelPicker>) {
  const [open, setOpen] = React.useState(props.open);
  return <AgentModelPicker {...props} open={open} onOpenChange={setOpen} />;
}

async function mount(props: {
  controlled?: boolean;
  compact?: boolean;
  studioId?: 'super_agent' | 'game' | 'motion' | 'design';
  onGuestPick?: (entryId: string) => void;
  locked?: AgentPreviewModel['minPlan'] | AgentPreviewModel[];
  noRunnableAgent?: boolean;
  open?: boolean;
  offline?: boolean;
  emptyGrant?: boolean;
  mediaToolsExpected?: boolean;
  runtimesLoading?: boolean;
  onRefreshRuntimes?: () => void;
  selection?: { runtimeId?: string; engine: string; model: string; reasoning: string };
  onChangeSelection?: (next: unknown) => void;
  models?: LocalAgent['models'];
}, reuse = false) {
  const Picker = props.controlled ? ControlledPicker : AgentModelPicker;
  const available = props.models ? [{ ...choices[0], agent: { ...choices[0].agent, models: props.models } }] : choices;
  const pilot = { ...available[0].agent, previewModels: Array.isArray(props.locked) ? props.locked : props.locked
    ? [{ provider: 'p', id: 'b', label: 'Beta', minPlan: props.locked }] : [] };
  if (!reuse) { const host = document.createElement('div'); document.body.append(host); root = createRoot(host); }
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <Picker
        open={props.open ?? true}
        onOpenChange={() => {}}
        selection={(props.selection ?? { engine: 'pi', model: 'default', reasoning: 'default' }) as never}
        activeAgent={props.selection ? undefined : pilot}
        studioId={props.studioId}
        onGuestPick={props.onGuestPick}
        activeRuntime={props.locked || props.emptyGrant ? {
          emptyModelGrant: props.emptyGrant ? true : undefined,
          id: 'service:pilot', kind: 'remote-service', name: 'Cloud', status: props.offline ? 'offline' : 'online', agents: [pilot], runnableAgentIds: [],
        } : undefined}
        compact={props.compact}
        noRunnableAgent={props.noRunnableAgent}
        runtimeOnline={!props.offline}
        runtimesLoading={props.runtimesLoading}
        onRefreshRuntimes={props.onRefreshRuntimes}
        engineChoices={props.offline ? available.map(choice => ({ ...choice, ready: false })) : available}
        browsingEngine="pi"
        inspectingEngine={null}
        onBrowseEngine={() => {}}
        onChangeSelection={props.onChangeSelection ?? (() => {})}
        onOpenAgentSettings={() => {}}
        mediaToolsExpected={props.mediaToolsExpected}
      />
    </I18nProvider>,
  ));
}

it('reflects Agent availability in the compact trigger and keeps the connection action visible', async () => {
  await mount({ compact: true, open: false });
  const trigger = document.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!;
  expect(trigger.querySelector('.om-sa-status-dot[data-ready]')).toBeTruthy();
  expect(trigger.getAttribute('aria-label')).toContain('Pi');
  await mount({ compact: true, open: false, offline: true }, true);
  expect(trigger.querySelector('.om-sa-status-dot[data-ready]')).toBeNull();
  expect(trigger.getAttribute('aria-label')).toContain('Unavailable');
  await mount({ compact: true, open: false, noRunnableAgent: true }, true);
  expect(trigger.hasAttribute('data-compact')).toBe(false);
  expect(trigger.textContent).toBe('Connect Agent');
});

it('names the engine the switch button actually offers for Agents without media tools', async () => {
  const onChangeSelection = vi.fn();
  await mount({ onChangeSelection });
  const note = document.querySelector('[data-agent-capability="no-media-tools"]');
  expect(note?.textContent).toContain('Switch to Gemini CLI to create media.');
  expect(note?.textContent).not.toContain('Codex');
  await act(async () => (document.querySelector('[data-agent-capability-action="switch"]') as HTMLButtonElement).click());
  expect(onChangeSelection).toHaveBeenCalledWith(expect.objectContaining({ engine: 'gemini', model: 'default' }));
});

it('hides the media hint when the conversation runs without media tools', async () => {
  await mount({ mediaToolsExpected: false });
  expect(document.querySelector('[data-agent-capability="no-media-tools"]')).toBeNull();
});

it('shows cloud model availability while Pilot is unavailable without offering a local connection or leaking antigravity', async () => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  const onRefreshRuntimes = vi.fn();
  await mount({
    offline: true,
    onRefreshRuntimes,
    selection: { engine: 'antigravity', model: 'default', reasoning: 'default' },
  });
  const trigger = document.querySelector('.om-sa-model-trigger');
  expect(trigger?.textContent).toContain('Cloud models');
  expect(trigger?.textContent).not.toContain('antigravity');
  expect(document.body.textContent).toContain('Cloud models are temporarily unavailable.');
  expect(document.body.textContent).not.toMatch(/Connect Agent|Connected Computers|Manage Local Agents/);

  const retryButton = document.querySelector<HTMLButtonElement>('.om-sa-model-empty-cta');
  expect(retryButton?.textContent).toContain('Retry');
  await act(async () => retryButton!.click());
  expect(onRefreshRuntimes).toHaveBeenCalledTimes(1);
});

it('shows a loading state in cloud mode instead of unavailable or antigravity while runtimes are still loading', async () => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  await mount({
    offline: true,
    runtimesLoading: true,
    selection: { engine: 'antigravity', model: 'default', reasoning: 'default' },
  });
  const trigger = document.querySelector('.om-sa-model-trigger');
  expect(trigger?.textContent).toContain('Loading cloud models…');
  expect(trigger?.textContent).not.toContain('antigravity');
  expect(document.body.textContent).not.toContain('Cloud models are temporarily unavailable.');
  expect(document.querySelector('.om-sa-model-loading')).toBeTruthy();
});

it('uses model artwork in the composer and the cloud list regardless of the routing provider', async () => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  const families = [
    ['anthropic/claude-sonnet-5', 'claude'],
    ['zhipu/glm-5.4', 'glm'],
    ['openai/hy4', 'hunyuan'],
    ['openai/mimo-v2.6-pro', 'mimo'],
    ['openai/muse-spark-1.2', 'muse'],
    ['openai/step-5', 'stepfun'],
    ['openai/gpt-5.3-codex', 'codex'],
    ['deepseek/deepseek-v4.1-flash-1214', 'deepseek'],
  ];
  await mount({
    compact: true,
    mediaToolsExpected: false,
    selection: { engine: 'pi', model: families[0][0], reasoning: 'default' },
    models: families.map(([id]) => ({ id, label: id, source: 'alias' })),
  });
  expect(document.querySelector('.om-sa-model-trigger .om-provider-avatar')?.getAttribute('data-provider')).toBe('claude');
  const rows = [...document.querySelectorAll('.om-sa-model-list [role=option]')];
  for (const [id, brand] of families) {
    const row = rows.find(option => option.textContent === id);
    expect(row?.querySelector('.om-provider-avatar')?.getAttribute('data-provider')).toBe(brand);
  }
});

it('keeps trackpad scrolling over model search from reaching the page while allowing zoom', async () => {
  await mount({ models: [{ id: 'alpha', label: 'Alpha', source: 'alias' }] });
  const search = document.querySelector<HTMLInputElement>('.om-sa-model-search input')!;
  search.focus();
  // happy-dom's WheelEvent omits the MouseEvent modifier keys.
  const wheel = (ctrlKey: boolean) => Object.defineProperty(
    new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: -2 }), 'ctrlKey', { value: ctrlKey },
  );
  expect(search.dispatchEvent(wheel(false))).toBe(false);
  expect(search.dispatchEvent(wheel(true))).toBe(true);
});

it('pins bookmarked cloud models once, searches the full list, and removes empty group labels', async () => {
  vi.stubGlobal('__OM_SOURCE_PRODUCT__', 'opengame');
  setCachedCloudDisklessMode(true);
  localStorage.setItem('om.superAgent.favoriteModels.v1', JSON.stringify([{ engine: 'pi', model: 'beta' }]));
  try {
    await mount({ mediaToolsExpected: false, models: [
      { id: 'alpha', label: 'Alpha', source: 'alias' },
      { id: 'beta', label: 'Beta', source: 'alias' },
    ] });
    const models = () => [...document.querySelectorAll('.om-sa-model-list [role=option]')].map(row => row.textContent);
    const labels = () => [...document.querySelectorAll('.om-sa-model-section-label')].map(label => label.textContent);
    expect(document.querySelector('.om-sa-model-rail')).toBeNull();
    expect(models()).toEqual(['Beta', 'Alpha']);
    expect(labels()).toEqual(['Favorites', 'All']);

    const search = document.querySelector<HTMLInputElement>('.om-sa-model-search input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'alpha');
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(models()).toEqual(['Alpha']);
    expect(labels()).toEqual([]);
    await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-model-search-clear')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Remove from favorites"]')!.click());
    expect(models()).toEqual(['Alpha', 'Beta']);
    expect(labels()).toEqual([]);
    expect(localStorage.getItem('om.superAgent.favoriteModels.v1')).toBe('[]');
  } finally {
    localStorage.removeItem('om.superAgent.favoriteModels.v1');
  }
});

it('renders the model picker popover with the opaque floating-surface override class (OPEND-6659)', async () => {
  await mount({ mediaToolsExpected: false, models: [{ id: 'alpha', label: 'Alpha', source: 'alias' }] });
  const popup = document.querySelector<HTMLElement>('.om-sa-model-popover');
  expect(popup).toBeTruthy();
  expect(popup?.classList.contains('hf-od-floating-surface')).toBe(true);
  const modelPickerCss = readFileSync(path.resolve(__dirname, 'agentModelPicker.css'), 'utf8');
  expect(modelPickerCss).toMatch(
    /:root\[data-motion-ui\]\s+\.hf-od-floating-surface\.om-sa-model-popover[\s\S]*?background:\s*var\(--motion-floating-surface\)[\s\S]*?backdrop-filter:\s*none/,
  );
  const modelSearchCss = readFileSync(path.resolve(__dirname, 'modelPickerSearch.css'), 'utf8');
  const searchBaseBlock = modelSearchCss.match(/\.om-sa-model-search\s*\{([^}]*)\}/)?.[1] ?? '';
  expect(searchBaseBlock).toContain('border: 0');
  expect(searchBaseBlock).toContain('border-radius: var(--motion-radius-md)');
  const searchFocusBlock = modelSearchCss.match(/\.om-sa-model-search:focus-within\s*\{([^}]*)\}/)?.[1] ?? '';
  expect(searchFocusBlock).not.toContain('--motion-accent');
  expect(searchFocusBlock).not.toContain('border-');
});

it('shows the Year-End upgrade bar during the campaign and hides it for Ultra subscribers', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.parse('2026-12-15T12:00:00+08:00'));
  try {
    setCachedCloudDisklessMode(true);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'free' })));
    await mount({});
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const bar = document.querySelector<HTMLAnchorElement>('.om-sa-model-yearend-bar');
    expect(bar).not.toBeNull();
    expect(bar?.getAttribute('target')).toBe('_blank');
    expect(bar?.getAttribute('rel')).toBe('noopener noreferrer');

    act(() => root.unmount());
    document.body.innerHTML = '';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'ultra' })));
    await mount({});
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('.om-sa-model-yearend-bar')).toBeNull();
  } finally {
    setCachedCloudDisklessMode(false);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([
  ['/agent', 'home'],
  ['/agent/chat-1', 'chat'],
] as const)('attributes the guest upgrade bar view and click on %s to %s', async (pathname, page) => {
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(true);
  setCachedCloudDisklessMode(true);
  const events = captureGuestComposerEvents();
  const arrival = resolveV2PageArrival(readWorkspacePage('', '', pathname), {
    pathname, templatesPage: false, standaloneMcp: false,
  });
  expect(arrival?.page).toBe(page);
  function GuestPicker() {
    const [open, setOpen] = React.useState(false);
    return <AgentModelPicker
      open={open} onOpenChange={setOpen} onGuestPick={vi.fn()} studioId="super_agent"
      selection={{ engine: 'pi', model: 'default', reasoning: 'default' }}
      activeAgent={choices[0].agent} activeRuntime={undefined} runtimeOnline engineChoices={choices}
      browsingEngine="pi" inspectingEngine={null} onBrowseEngine={vi.fn()} onChangeSelection={vi.fn()} onOpenAgentSettings={vi.fn()}
    />;
  }
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <V2RouteContext.Provider value={{ arrival, suppressed: false }}><GuestPicker /></V2RouteContext.Provider>
    </I18nProvider>,
  ));
  expect(await events()).toEqual([]);
  await act(async () => document.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!.click());
  const bar = document.querySelector<HTMLAnchorElement>('a.om-sa-model-yearend-bar')!;
  bar.addEventListener('click', event => event.preventDefault());
  await act(async () => bar.click());
  const packets = await events();
  const placement = { page, area: 'composer', element: 'upgrade', hook_id: 'pricing_cta', entry_id: expect.any(String) };
  expect(packets).toMatchObject([
    { event_name: 'element_viewed', properties: placement },
    { event_name: 'element_clicked', properties: { ...placement, nav_target: 'pricing', entry_id: packets[0]?.properties.entry_id } },
  ]);
});

it.each(['super_agent', 'game', 'motion', 'design'] as const)('routes locked rows in %s without changing selection', async studioId => {
  const track = vi.spyOn(tracking, 'trackV2ElementClicked').mockImplementation(() => undefined);
  const promo = vi.spyOn(campaign, 'useBlackFridayActive');
  const openPlansSpy = vi.spyOn(upgradeRouting, 'openPlansDialogWith').mockResolvedValue(undefined);
  const onChangeSelection = vi.fn();
  const alpha = { id: 'p/a', label: 'Alpha' };
  const beta = { id: 'p/b', label: 'Beta' };
  for (const active of [false, true]) {
    promo.mockReturnValue(active);
    for (const tier of ['guest', 'free', 'go', 'plus'] as const) {
      closeMonetizationGate();
      openPlansSpy.mockClear();
      const onGuestPick = tier === 'guest' ? vi.fn() : undefined;
      const locked = tier === 'plus' ? 'pro' : tier === 'go' ? 'plus' : 'go';
      await mount({ studioId, onChangeSelection, onGuestPick, locked, models: onGuestPick ? [beta, alpha] : [alpha] }, Boolean(document.querySelector('.om-sa-model-trigger')));
      const rows = document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row [role="option"]');
      expect(rows).toHaveLength(2);
      expect(rows[0].textContent).toContain('Alpha');
      expect(rows[1].textContent?.toLowerCase()).toContain(locked);
      expect(document.querySelector('.om-sa-model-yearend-bar')?.textContent).toContain('Upgrade plan for this model');
      await act(async () => rows[1].click());
      expect(track).toHaveBeenCalledWith(expect.objectContaining({
        area: 'entitlement_gate', hook_id: 'model_switcher_gate', element: onGuestPick ? 'sign_in' : 'upgrade',
      }), { studio: studioId });
      if (onGuestPick) {
        await act(async () => rows[0].click());
        expect(onGuestPick).toHaveBeenCalledTimes(2);
        expect(getMonetizationGateSnapshot()).toBeNull();
        expect(openPlansSpy).not.toHaveBeenCalled();
      } else {
        expect(getMonetizationGateSnapshot()).toBeNull();
        expect(openPlansSpy).toHaveBeenCalledWith(expect.objectContaining({ studioId, hookId: 'model_picker_upgrade' }));
      }
      expect(onChangeSelection).not.toHaveBeenCalled();
    }
  }
  closeMonetizationGate();
});

it.each([true, false])('marks the compact trigger unavailable for empty grants with previews=%s', async hasPreview => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'free' })));
  setCachedCloudDisklessMode(true);
  await mount({ compact: true, emptyGrant: true, models: [], locked: hasPreview ? 'plus' : undefined });
  const trigger = document.querySelector<HTMLButtonElement>('.om-sa-model-trigger')!;
  expect(trigger.querySelector('.om-sa-status-dot[data-ready]')).toBeNull();
  expect(trigger.getAttribute('aria-label')).toContain('Unavailable');
  expect(Boolean(document.querySelector('[data-locked]'))).toBe(hasPreview);
});

it.each([true, false])('offers an upgrade for empty grants with previews=%s', async hasPreview => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ state: 'signed-in', plan: 'free' })));
  vi.spyOn(tracking, 'trackV2ElementClicked').mockImplementation(() => undefined);
  setCachedCloudDisklessMode(true);
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(false);
  await mount({ emptyGrant: true, models: [], locked: hasPreview ? 'plus' : undefined, onRefreshRuntimes: vi.fn() });
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  const text = document.body.textContent;
  expect(text).not.toMatch(/temporarily unavailable|Retry/);
  expect(text).toContain('Upgrade');
  expect(Boolean(document.querySelector('[data-locked]'))).toBe(hasPreview);
  expect(text?.includes('No cloud models on your current plan.')).toBe(!hasPreview);
  const button = document.querySelector<HTMLButtonElement>(hasPreview ? '.om-sa-model-yearend-bar' : '.om-sa-model-empty-cta');
  await act(async () => button!.click());
  expect(getMonetizationGateSnapshot()).toMatchObject({ hookId: 'model_picker_upgrade', requiredPlan: hasPreview ? 'plus' : undefined });
  closeMonetizationGate();
});

it('hides Year-End and locked upgrade footer bars for team non-owners while keeping them for team owners', async () => {
  const promo = vi.spyOn(campaign, 'useBlackFridayActive');
  try {
    setCachedCloudDisklessMode(true);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      state: 'signed-in',
      plan: 'free',
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'editor', workspaceType: 'team' },
    })));
    for (const active of [true, false]) {
      promo.mockReturnValue(active);
      await mount({ locked: 'plus' });
      await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
      expect(document.querySelector('.om-sa-model-yearend-bar')).toBeNull();
      act(() => root.unmount());
      document.body.innerHTML = '';
    }

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      state: 'signed-in',
      plan: 'free',
      activeWorkspace: { id: 'ws-team', slug: 'acme', name: 'Acme Design Team', role: 'owner', workspaceType: 'team' },
    })));
    promo.mockReturnValue(true);
    await mount({ locked: 'plus' });
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(document.querySelector('.om-sa-model-yearend-bar')).not.toBeNull();
  } finally {
    setCachedCloudDisklessMode(false);
    vi.unstubAllGlobals();
  }
});

it('keeps guest previews locked when the local session still appears signed in', async () => {
  const openPricingSpy = vi.spyOn(modelPickerMenu, 'openModelPickerPricing').mockReturnValue('https://console.example.invalid');
  const onChangeSelection = vi.fn();
  const models = [{ id: 'p/a', label: 'Alpha' }, { id: 'p/b', label: 'Beta' }];
  await mount({ locked: 'plus', models, onChangeSelection });
  await searchModels('Beta');
  const rows = document.querySelectorAll<HTMLButtonElement>('.om-sa-model-row [role="option"]');
  expect(rows).toHaveLength(1);
  expect(rows[0].closest('[data-locked]')).not.toBeNull();
  await act(async () => rows[0].click());
  expect(onChangeSelection).not.toHaveBeenCalled();
  expect(getMonetizationGateSnapshot()).toBeNull();
  expect(openPricingSpy).toHaveBeenCalledWith(expect.objectContaining({ recommendedPlan: 'plus' }));
  closeMonetizationGate();
});

it('marks only granted chats covered by the current active signup grant', async () => {
  const summary = vi.spyOn(accounts, 'useAccountSummary');
  const models = [{ id: 'p/a', label: 'Alpha' }, { id: 'p/image', label: 'Image' }];
  const usage = {
    enabled: true, defaultImageModelId: null, status: 'active' as const, balanceUsd: '1', expiresAt: null,
    models: [
      { publicModelId: 'first', modelId: 'a', requestKind: 'chat_completions' as const },
      { publicModelId: 'second', modelId: 'image', requestKind: 'image_generations' as const },
      { publicModelId: 'third', modelId: 'b', requestKind: 'chat_completions' as const },
    ],
  };
  const trialRows = () => [...document.querySelectorAll('.om-sa-model-row')]
    .filter(row => row.textContent?.includes('Free trial for new users')).map(row => row.querySelector('strong')?.textContent);
  const renderGrant = async (grant?: accounts.CloudAccountSummary['signupGrantUsage'], error = false) => {
    summary.mockReturnValue({
      account: { state: 'signed-in', plan: 'free', signupGrantUsage: grant },
      error, refresh: vi.fn(), setAccount: vi.fn(),
    } as ReturnType<typeof accounts.useAccountSummary>);
    await mount({ locked: 'go', models }, Boolean(document.querySelector('.om-sa-model-trigger')));
    return trialRows();
  };
  expect(await renderGrant(usage)).toEqual(['Alpha']);
  expect(await renderGrant()).toEqual([]);
  expect(await renderGrant({ ...usage, status: 'exhausted' })).toEqual([]);
  expect(await renderGrant({ ...usage, expiresAt: '2000-01-01T00:00:00Z' })).toEqual([]);
  expect(await renderGrant({ ...usage, models: [] })).toEqual([]);
  expect(await renderGrant(usage, true)).toEqual([]);
});

const mixedPreviews = [
  { provider: 'p', id: 'claude-haiku', label: 'Haiku', minPlan: 'go' as const },
  { provider: 'p', id: 'claude-opus-5.6', label: 'Opus', minPlan: 'pro' as const },
  { provider: 'p', id: 'claude-opus-5.5', label: 'Opus Classic', minPlan: 'pro' as const },
];
const footer = () => document.querySelector<HTMLElement>('.om-sa-model-yearend-bar');
async function searchModels(query: string) {
  const input = document.querySelector<HTMLInputElement>('.om-sa-model-search input')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, query);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('matches the footer to visible locked rows as the search changes', async () => {
  const openPricingSpy = vi.spyOn(modelPickerMenu, 'openModelPickerPricing').mockReturnValue('https://console.example.invalid');
  const onChangeSelection = vi.fn();
  await mount({ locked: mixedPreviews, onChangeSelection });
  for (const [query, recommendedPlan] of [['claude-opus-5.6', 'pro'], ['Haiku', 'plus'], ['opus', 'pro']]) {
    await searchModels(query);
    for (const action of [footer(), document.querySelector<HTMLElement>('[data-locked] [role="option"]')]) {
      openPricingSpy.mockClear();
      closeMonetizationGate();
      await act(async () => action!.click());
      expect(getMonetizationGateSnapshot()).toBeNull();
      expect(openPricingSpy).toHaveBeenCalledWith(expect.objectContaining({ recommendedPlan }));
    }
  }
  closeMonetizationGate();
  expect(onChangeSelection).not.toHaveBeenCalled();
});

it.each([true, false])('opens pricing without a selected tier for mixed results (campaign %s)', async active => {
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(active);
  vi.spyOn(accounts, 'useAccountSummary').mockReturnValue({
    account: { state: 'signed-in', plan: 'free' }, error: false, refresh: vi.fn(), setAccount: vi.fn(),
  } as ReturnType<typeof accounts.useAccountSummary>);
  setCachedCloudDisklessMode(true);
  const onChangeSelection = vi.fn();
  const track = vi.spyOn(tracking, 'trackV2ElementClicked').mockImplementation(() => undefined);
  closeMonetizationGate();
  const reports = [
    vi.spyOn(yearEnd, 'reportYearEndView'), vi.spyOn(yearEnd, 'reportYearEndViewV2'),
    vi.spyOn(yearEnd, 'reportYearEndClick'), vi.spyOn(yearEnd, 'reportYearEndClickV2'),
  ];
  await mount({ locked: mixedPreviews, studioId: 'game', onChangeSelection });
  for (const query of ['', 'claude']) {
    await searchModels(query);
    track.mockClear();
    const link = footer() as HTMLAnchorElement;
    expect(link.target).toBe('_blank');
    expect(link.textContent).toContain('Upgrade plan for this model');
    link.addEventListener('click', event => event.preventDefault(), { once: true });
    await act(async () => link.click());
    expect(track).toHaveBeenCalledTimes(1);
    for (const report of reports) expect(report).not.toHaveBeenCalled();
    const url = new URL(link.href);
    expect(url.searchParams.get('studio_id')).toBe('game');
    expect(url.pathname).toBe('/auth/upgrade-handoff');
    expect(url.searchParams.get('targetPath')).toBe('/pricing');
    expect(url.searchParams.get('od_entry_source')).toBe('model_picker_upgrade');
    expect(track).toHaveBeenCalledWith(expect.objectContaining({ hook_id: 'model_switcher_gate', element: 'upgrade' }), { studio: 'game' });
    expect(url.href).not.toMatch(/requiredPlan|recommendedPlan|required_plan|recommended_plan/);
    expect(getMonetizationGateSnapshot()).toBeNull();
    expect(onChangeSelection).not.toHaveBeenCalled();
  }
});

it('hides the footer when a search only matches granted models or nothing', async () => {
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(true);
  await mount({ locked: mixedPreviews, models: [{ id: 'p/a', label: 'Alpha' }] });
  expect(footer()).not.toBeNull();
  for (const query of ['Alpha', 'unknown']) {
    await searchModels(query);
    expect(footer()).toBeNull();
  }
});

it('keeps guests on sign-in for both mixed and single-tier results', async () => {
  const onGuestPick = vi.fn();
  closeMonetizationGate();
  await mount({ locked: mixedPreviews, onGuestPick });
  for (const query of ['claude', 'opus']) {
    await searchModels(query);
    await act(async () => footer()!.click());
  }
  expect(onGuestPick).toHaveBeenCalledTimes(2);
  expect(getMonetizationGateSnapshot()).toBeNull();
});

it('reports one Year-End exposure and click for the actual campaign link', async () => {
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(true);
  setCachedCloudDisklessMode(true);
  vi.spyOn(accounts, 'useAccountSummary').mockReturnValue({
    account: { state: 'signed-in', plan: 'max' }, error: false, refresh: vi.fn(), setAccount: vi.fn(),
  } as ReturnType<typeof accounts.useAccountSummary>);
  const view = vi.spyOn(yearEnd, 'reportYearEndViewV2');
  const click = vi.spyOn(yearEnd, 'reportYearEndClickV2');
  const legacy = vi.spyOn(yearEnd, 'reportYearEndClick');
  await mount({ controlled: true, locked: [], models: [{ id: 'p/a', label: 'Alpha' }] });
  const link = footer()!;
  expect(link.textContent).toContain('60% off');
  link.addEventListener('click', event => event.preventDefault(), { once: true });
  await act(async () => link.click());
  // Run after the click's queued entry-ID rotation, with the popover already closed.
  await act(async () => { await new Promise(resolve => window.setTimeout(resolve, 0)); });
  expect(document.querySelector('.om-sa-model-trigger')?.getAttribute('aria-expanded')).toBe('false');
  expect(view).toHaveBeenCalledOnce();
  expect(click).toHaveBeenCalledOnce();
  expect(legacy).toHaveBeenCalledOnce();
});

it.each([mixedPreviews, mixedPreviews.slice(0, 1)].map(locked => ({ locked })))('hides offline previews and their footer ($locked.length rows)', async ({ locked }) => {
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(true);
  await mount({ locked, offline: true });
  expect(document.querySelector('[data-locked]')).toBeNull();
  expect(footer()).toBeNull();
});

it('hides the campaign and skips exposure when Pilot grants are unavailable', async () => {
  vi.spyOn(campaign, 'useBlackFridayActive').mockReturnValue(true);
  vi.spyOn(accounts, 'useAccountSummary').mockReturnValue({
    account: { state: 'signed-in', plan: 'free' }, error: false, refresh: vi.fn(), setAccount: vi.fn(),
  } as ReturnType<typeof accounts.useAccountSummary>);
  setCachedCloudDisklessMode(true);
  const view = vi.spyOn(yearEnd, 'reportYearEndView');
  const viewV2 = vi.spyOn(yearEnd, 'reportYearEndViewV2');
  await mount({ locked: [], offline: true, models: [] });
  expect(footer()).toBeNull();
  expect(view).not.toHaveBeenCalled();
  expect(viewV2).not.toHaveBeenCalled();
});

it('shows the desktop Local Agent runtime pill alongside Cloud Super Agent in cloud diskless mode', () => {
  setCachedCloudDisklessMode(true);
  const cloudRuntime: AgentRuntimeInfo = {
    id: PILOT_RUNTIME_ID,
    kind: 'remote-service',
    name: 'OpenDesign Cloud',
    status: 'online',
    agents: [
      {
        id: PILOT_AGENT_ID,
        label: 'Super Agent',
        bin: 'pilot',
        icon: 'opendesign',
        website: 'https://open-design.ai',
        installed: true,
        auth: 'signed-in',
        models: [{ id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4', source: 'cli' }],
      },
    ],
    runnableAgentIds: [PILOT_AGENT_ID],
  };
  const localRuntime: AgentRuntimeInfo = {
    id: DESKTOP_LOCAL_RUNTIME_ID,
    kind: 'local-direct',
    name: 'Local Agent',
    status: 'online',
    agents: [
      {
        id: 'claude',
        label: 'Claude Code',
        bin: 'claude',
        icon: 'claude',
        website: 'https://docs.anthropic.com/en/docs/claude-code',
        installed: true,
        auth: 'signed-in',
        models: [{ id: 'claude-sonnet-4-5', label: 'claude-sonnet-4-5', source: 'cli', default: true }],
      },
    ],
    runnableAgentIds: ['claude'],
  };

  const onChangeSelection = vi.fn();
  const host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root.render(
      <I18nProvider>
        <AgentModelPicker
          open
          onOpenChange={() => {}}
          selection={{ runtimeId: PILOT_RUNTIME_ID, engine: PILOT_AGENT_ID, model: 'anthropic/claude-sonnet-4', reasoning: 'default' }}
          activeRuntime={cloudRuntime}
          activeAgent={cloudRuntime.agents[0]}
          runtimes={[cloudRuntime, localRuntime]}
          runtimeOnline
          engineChoices={[{ id: PILOT_AGENT_ID, label: 'Super Agent', agent: cloudRuntime.agents[0], ready: true }]}
          browsingEngine={PILOT_AGENT_ID}
          inspectingEngine={null}
          onBrowseEngine={() => {}}
          onChangeSelection={onChangeSelection}
          onOpenAgentSettings={() => {}}
        />
      </I18nProvider>,
    );
  });

  const localPill = Array.from(document.querySelectorAll('button')).find(btn =>
    btn.textContent?.includes('Local Agent'),
  );
  expect(localPill).toBeTruthy();

  act(() => {
    localPill!.click();
  });

  expect(onChangeSelection).toHaveBeenCalledWith({
    runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
    engine: 'claude',
    model: 'default',
    reasoning: 'default',
  });
});
