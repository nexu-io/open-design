// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { safeLocalStorage } from '../utils/safeStorage';
import { apiUrl } from '../../../shared/api-paths';
import { DEFAULT_PERSONAL_AGENT_PERSONA } from '../../../shared/personal-agent';
import { makeSnapshot } from './personalAgentFixtures';
import { I18nProvider } from '../i18n/I18n';
import {
  dispatchCloudSignOutAccountChanged,
  setCachedCloudDisklessMode,
  setCloudAuthHint,
} from '../utils/cloudRuntime';
import {
  markHostedAccountSignedOut,
  resetAccountSummaryCacheForTest,
  syncHostedAccountAfterSignIn,
} from './AccountSettings';
import { closeMonetizationGate, getMonetizationGateSnapshot } from './monetization/monetizationGateBus';
import { setNativeValue, jsonResponse, flushMicrotasks } from './personalAgent.test-utils';
import { PersonalAgentPanel } from './PersonalAgentPanel';
import { clearPrivateSwrCache, dispatchPrivateAccountChanged, setPrivateSwrIdentity } from './swrCache';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from './trackingV2';
import {
  initBrowserObservability,
  resetBrowserObservabilityForTests,
  type SentryBrowserSdkLike,
} from '../../../packages/observability/browser';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

type RecordedFetchCall = {
  url: string;
  method: string;
  rawBody: BodyInit | null | undefined;
  body: Record<string, unknown> | undefined;
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  closeMonetizationGate();
  container.remove();
  document.head
    .querySelectorAll('meta[name="openmotion-runtime"], meta[name="openmotion-auth"]')
    .forEach((el) => el.remove());
  setCachedCloudDisklessMode(null);
  setCloudAuthHint(null);
  resetAccountSummaryCacheForTest();
  clearPrivateSwrCache();
  resetTrackingV2ForTests();
  vi.restoreAllMocks();
});

describe('PersonalAgentPanel pure-cloud UI and locale forwarding', () => {
  it('shows one avatar on the latest reply across turns and grouped messages', async () => {
    const snapshot = makeSnapshot();
    const first = snapshot.messages[0]!;
    snapshot.messages.push(
      { ...first, id: 'question', role: 'user', text: 'What is next?' },
      { ...first, id: 'answer', text: 'Review the draft.' },
      { ...first, id: 'followup', text: 'One more thing.' },
      { ...first, id: 'pending', role: 'user', text: 'A saved request' },
    );
    const turn = Promise.withResolvers<Response>();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes(apiUrl('personal-agent/turns')) ? turn.promise : jsonResponse(snapshot),
    ));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    const slots = container.querySelectorAll('.om-pa-msg-avatar-slot');
    expect(Array.from(slots, slot => slot.childElementCount)).toEqual([0, 0, 1]);
    expect(container.querySelector('[data-message-id="followup"] .om-pa-mini-icon')).not.toBeNull();

    const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
    await act(async () => setNativeValue(editor, 'Continue'));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-send-circle')!.click());
    const icons = () => container.querySelectorAll('.om-pa-msg-avatar-slot .om-pa-mini-icon');
    expect(icons()).toHaveLength(1);
    expect(icons()[0]!.closest('.om-pa-typing-row')).not.toBeNull();

    snapshot.messages.push(
      { ...first, id: 'next-question', role: 'user', text: 'Continue' },
      { ...first, id: 'next-answer', text: 'Here is the update.' },
    );
    await act(async () => turn.resolve(jsonResponse({ state: snapshot })));
    await flushMicrotasks();
    expect(icons()).toHaveLength(1);
    expect(icons()[0]!.closest('[data-message-id]')?.getAttribute('data-message-id')).toBe('next-answer');
  });

  it('dismisses a nested popup before the drawer', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(makeSnapshot())));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button')!.click());
    await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab')[2]!.click());
    const filter = container.querySelector<HTMLElement>('.om-pa-archive-search-controls [role="combobox"]')!;
    const escape = () => { filter.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); };
    filter.setAttribute('data-popup-open', '');
    await act(async () => escape());
    expect(filter.isConnected).toBe(true);
    filter.removeAttribute('data-popup-open');
    await act(async () => escape());
    expect(filter.isConnected).toBe(false);
  });

  it.each([
    [{ projectKind: 'design' }, '前往设计工作室'],
    [{ latestProjectKind: 'game' }, '前往游戏工作室'],
    [{ intent: 'video' }, '前往 Motion 工作室'],
    [{}, '打开任务对话'],
  ] as const)('labels the task destination for %o', async (metadata, label) => {
    const snapshot = makeSnapshot();
    Object.assign(snapshot.sessions[0]!, metadata);
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-pa-status-pill-open')?.textContent).toContain(label);
  });

  it.each([
    ['idle', 0, 'Ready', 'idle'],
    ['running', 0, 'Working…', 'working'],
    ['waiting', 0, 'Waiting', 'waiting'],
    ['waiting', 1, 'Waiting for approval', 'waiting'],
    ['failed', 0, 'Failed', 'concerned'],
  ] as const)('keeps the task title in the composer when Odi is %s with %i approvals', async (state, pending, status, expression) => {
    const snapshot = makeSnapshot();
    const session = snapshot.sessions[0]!;
    session.state = state;
    session.pendingApprovalCount = pending;
    snapshot.workspaceSummary.pendingApprovals = pending;
    snapshot.workspaceSummary.runningSessions = Number(state === 'running');
    snapshot.activities = [];
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-pa-identity-meta')?.textContent).toBe(status);
    expect(container.querySelector('.om-pa-topbar .om-pa-expression')?.getAttribute('data-state')).toBe(expression);
    expect(container.querySelector('.om-pa-status-pill-title')?.textContent).toBe(session.title);
  });

  it('selects a material for the current avatar and latest reply without overriding live expressions', async () => {
    const snapshot = makeSnapshot();
    snapshot.sessions[0]!.state = 'idle';
    snapshot.sessions[0]!.pendingApprovalCount = 0;
    snapshot.workspaceSummary.pendingApprovals = 0;
    snapshot.workspaceSummary.runningSessions = 0;
    snapshot.activities = [];
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    const avatar = container.querySelector<HTMLButtonElement>('.om-pa-topbar .om-pa-dot-orb')!;
    const face = avatar.querySelector('svg')!;
    const open = async () => {
      await act(async () => avatar.click());
      await flushMicrotasks();
      const choices = Array.from(document.querySelectorAll<HTMLButtonElement>('.om-pa-material-choice'));
      expect(choices).toHaveLength(7);
      expect(document.querySelector('.om-pa-material-wheel')?.textContent).toBe('');
      expect(choices.map(choice => choice.getAttribute('aria-label'))).toEqual([
        'Gummy', 'Frosted glass', 'Knit', 'Silver foil', 'Green knit', 'Liquid silver', 'Plush',
      ]);
      expect(choices.map(choice => choice.querySelector('svg')?.dataset.material)).toEqual([
        'gummy', 'frosted', 'knit', 'foil', 'original', 'liquid', 'fur',
      ]);
      return choices;
    };
    try {
      const choices = await open();
      expect(face.dataset.state).toBe('idle');
      expect(choices[4].getAttribute('aria-pressed')).toBe('true');
      await act(async () => choices[1].click());
      expect(avatar.getAttribute('aria-expanded')).toBe('false');
      expect(face.dataset.material).toBe('frosted');
      expect(safeLocalStorage()?.getItem('motion.odi.material')).toBe('frosted');
      expect(container.querySelector('.om-pa-mini-icon svg')?.getAttribute('data-material')).toBe('frosted');
      const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
      await act(async () => editor.focus());
      expect(face.dataset.state).toBe('listening');
      await act(async () => setNativeValue(editor, 'Hello'));
      expect(face.dataset.state).toBe('typing');
      expect(face.dataset.material).toBe('frosted');
      expect(avatar.querySelector('svg')).toBe(face);
      const again = await open();
      expect(again[1].getAttribute('aria-pressed')).toBe('true');
      await act(async () => again[1].click());
      expect(face.dataset.material).toBe('frosted');
      const green = (await open())[4];
      await act(async () => green.click());
      expect(face.dataset.material).toBe('original');
      expect(container.querySelector('.om-pa-mini-icon svg')?.getAttribute('data-material')).toBe('original');
      expect(safeLocalStorage()?.getItem('motion.odi.material')).toBeNull();
    } finally {
      safeLocalStorage()?.removeItem('motion.odi.material');
    }
  });

  it.each([
    ['completed', 'happy', 2000],
    ['failed', 'concerned', 2133],
  ] as const)('keeps a saved finish for the full %s reaction', async (status, mood, duration) => {
    vi.useFakeTimers();
    const snapshot = makeSnapshot();
    snapshot.sessions[0]!.pendingApprovalCount = 0;
    snapshot.workspaceSummary.pendingApprovals = 0;
    snapshot.activities[0]!.status = 'in_progress';
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));
    safeLocalStorage()?.setItem('motion.odi.material', 'fur');
    try {
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} /></I18nProvider>);
      });
      await flushMicrotasks();
      const face = container.querySelector<SVGSVGElement>('.om-pa-topbar .om-pa-expression')!;
      expect(face.dataset.state).toBe('working');
      expect(face.dataset.material).toBe('fur');

      snapshot.activities[0]!.status = status;
      snapshot.sessions[0]!.state = 'idle';
      snapshot.workspaceSummary.runningSessions = 0;
      // Let the regular active-task poll deliver the completion.
      await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
      await flushMicrotasks();
      expect(face.dataset.state).toBe(mood);
      expect(face.querySelector('animate')?.getAttribute('dur')).toBe(duration + 'ms');
      await act(async () => { await vi.advanceTimersByTimeAsync(duration - 1); });
      expect(face.dataset.state).toBe(mood);
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(face.dataset.state).toBe('idle');
      expect(face.dataset.material).toBe('fur');
    } finally {
      safeLocalStorage()?.removeItem('motion.odi.material');
    }
  });

  it('keeps channel management in the header and only command and mention shortcuts in the composer', async () => {
    const onOpenChannels = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(makeSnapshot())));
    await act(async () => {
      root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel channels={[]} onOpenChannels={onOpenChannels} /></I18nProvider>);
    });
    await flushMicrotasks();
    const shortcuts = container.querySelectorAll('.om-pa-composer-left button');
    expect(Array.from(shortcuts, button => button.textContent)).toEqual(['/', '@']);
    await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-top-ch-btn')!.click());
    expect(onOpenChannels).toHaveBeenCalledOnce();
  });

  it('offers continuation only for other tasks and moves the action when focus changes', async () => {
    const snapshot = makeSnapshot();
    const current = snapshot.messages[0]!;
    current.actions = [{ id: 'focus-1', chatId: 'chat_active_1', kind: 'focus', label: 'Continue here' }];
    snapshot.messages.push({
      ...current, id: 'msg_other', text: 'Other task',
      actions: [
        { id: 'focus-2', chatId: 'other', kind: 'focus', label: 'Continue here' },
        { id: 'open-2', chatId: 'other', kind: 'open', label: 'View task' },
      ],
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes('/sessions/other/action') && JSON.parse(String(init?.body)).action === 'focus') {
        snapshot.profile.activeWorkerChatId = 'other';
      }
      return jsonResponse(snapshot);
    }));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    const row = (id: string) => container.querySelector(`[data-message-id="${id}"] .om-pa-action-row`);
    expect(row(current.id)).toBeNull();
    const resume = row('msg_other')!.querySelector<HTMLButtonElement>('button')!;
    expect(resume.textContent).toBe('继续此任务');
    await act(async () => resume.click());
    await flushMicrotasks();
    expect(row(current.id)?.textContent).toBe('继续此任务');
    expect(row('msg_other')?.textContent).toBe('查看任务');
  });

  it('names the destination and only deletes a saved memory after confirmation', async () => {
    const snapshot = makeSnapshot();
    snapshot.sessions[0]!.intent = 'design';
    const deletes: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'DELETE') {
        deletes.push(String(input));
        return jsonResponse({ ...snapshot, memories: [] });
      }
      return jsonResponse(snapshot);
    }));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-pa-status-pill-open')?.textContent).toContain('前往设计工作室');
    await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button')!.click());
    await act(async () => container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab')[2]!.click());
    const remove = container.querySelector<HTMLButtonElement>('.om-pa-memory-item button')!;
    const action = (label: string) => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-slot="modal-footer"] button'))
      .find(button => button.textContent === label)!;
    await act(async () => remove.click());
    expect(document.querySelector('[data-slot="modal-panel"]')?.textContent).toContain(snapshot.memories[0]!.content);
    await act(async () => action('取消').click());
    expect(deletes).toHaveLength(0);
    await act(async () => remove.click());
    await act(async () => action('删除').click());
    await flushMicrotasks();
    expect(deletes).toHaveLength(1);
    expect(deletes[0]).toContain('/personal-agent/memories/mem_1');
    expect(container.querySelector('.om-pa-memory-item')).toBeNull();
  });

  it('renders cloud-only UI without LLM API key inputs or legacy channel copy, and forwards locale on chat and all mutating endpoints', async () => {
    const calls: RecordedFetchCall[] = [];
    const snapshot = makeSnapshot();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const body =
          typeof init?.body === 'string' && init.body.length > 0
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url, method, rawBody: init?.body, body });

        if (url.includes(apiUrl('personal-agent/turns')) && method === 'POST') {
          return jsonResponse({
            reply: {
              id: 'msg_2',
              role: 'assistant',
              text: 'Received your cloud prompt.',
              source: { kind: 'web' },
              proactive: false,
              createdAt: '2026-04-01T10:01:00.000Z',
            },
            state: snapshot,
          });
        }
        return jsonResponse(snapshot);
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    // 1. Initial GET sends locale in query string and NO request body.
    const initialGet = calls.find((c) => c.method === 'GET' && c.url.includes(apiUrl('personal-agent')));
    expect(initialGet).toBeDefined();
    expect(initialGet!.url).toContain('locale=zh-CN');
    expect(initialGet!.rawBody).toBeUndefined();

    // Cloud hygiene: no upstream LLM API key inputs, no WeChat/QQ/Telegram copy.
    const fullText = container.textContent ?? '';
    expect(fullText.toLowerCase()).not.toContain('wechat');
    expect(fullText.toLowerCase()).not.toContain('telegram');
    expect(fullText).not.toMatch(/\bQQ\b/i);
    expect(container.querySelector('input[name*="apiKey" i], input[placeholder*="sk-" i]')).toBeNull();

    // 2. Chat turn -> POST /motion-api/personal-agent/turns forwards locale.
    const composer = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea');
    expect(composer).not.toBeNull();
    await act(async () => {
      setNativeValue(composer!, 'Draft a launch poster');
    });
    const sendBtn = container.querySelector<HTMLButtonElement>('button.om-pa-send-circle');
    expect(sendBtn).not.toBeNull();
    await act(async () => {
      sendBtn!.click();
    });
    await flushMicrotasks();

    const turnCall = calls.find((c) => c.method === 'POST' && c.url.includes('/personal-agent/turns'));
    expect(turnCall).toBeDefined();
    expect(turnCall!.body).toMatchObject({ text: 'Draft a launch poster', locale: 'zh-CN' });

    // 3. Open settings modal -> Memory tab -> verify export auto-redaction notice + PUT memories forwards locale.
    const settingsBtn = container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button');
    expect(settingsBtn).not.toBeNull();
    await act(async () => {
      settingsBtn!.click();
    });
    await flushMicrotasks();
    const memoryTab = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'))[2];
    expect(memoryTab).toBeDefined();
    await act(async () => {
      memoryTab!.click();
    });
    await flushMicrotasks();

    expect(container.querySelector('.om-pa-archive-redact-note')).not.toBeNull();

    const addMemBtn = container.querySelector<HTMLButtonElement>('.om-pa-drawer-card .om-pa-drawer-subhead button');
    expect(addMemBtn).not.toBeNull();
    await act(async () => {
      addMemBtn!.click();
    });

    const memInputs = container.querySelectorAll<HTMLInputElement>('.om-pa-memory-form input.om-pa-field-input');
    expect(memInputs.length).toBe(2);
    await act(async () => {
      setNativeValue(memInputs[0]!, 'tone');
      setNativeValue(memInputs[1]!, 'Concise Chinese');
    });
    const memForm = container.querySelector<HTMLFormElement>('.om-pa-memory-form');
    await act(async () => {
      memForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushMicrotasks();

    const memCall = calls.find((c) => c.method === 'PUT' && c.url.includes('/personal-agent/memories'));
    expect(memCall).toBeDefined();
    expect(memCall!.body).toMatchObject({ key: 'tone', content: 'Concise Chinese', locale: 'zh-CN' });

    // 4. Drawer -> Customize tab -> toggle Proactive updates -> PATCH profile forwards locale.
    const drawerTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'));
    const customizeTab = drawerTabs[4];
    expect(customizeTab).toBeDefined();
    await act(async () => {
      customizeTab!.click();
    });
    await flushMicrotasks();

    const pauseSwitch = container.querySelector<HTMLButtonElement>('.om-pa-setting-card [role="switch"]');
    expect(pauseSwitch).not.toBeNull();
    await act(async () => {
      pauseSwitch!.click();
    });
    await flushMicrotasks();

    const profileCall = calls.find((c) => c.method === 'PATCH' && c.url.includes('/personal-agent/profile'));
    expect(profileCall).toBeDefined();
    expect(profileCall!.body).toMatchObject({ proactivePushEnabled: false, locale: 'zh-CN' });
    expect(profileCall!.body).not.toHaveProperty('paused');

    // 5. Drawer -> Activity tab -> approve session action -> POST sessions/:chatId/action forwards locale.
    const activityTab = drawerTabs[0];
    await act(async () => {
      activityTab!.click();
    });
    await flushMicrotasks();

    const approveActionBtn = container.querySelector<HTMLButtonElement>(
      '.om-pa-activity-urgent button[data-tone="primary"]',
    );
    expect(approveActionBtn).not.toBeNull();
    await act(async () => {
      approveActionBtn!.click();
    });
    await flushMicrotasks();

    const sessionActionCall = calls.find(
      (c) => c.method === 'POST' && c.url.includes('/personal-agent/sessions/chat_active_1/action'),
    );
    expect(sessionActionCall).toBeDefined();
    expect(sessionActionCall!.body).toMatchObject({ action: 'approve', locale: 'zh-CN' });

    // 6. Switch to Follow up (schedules) tab inside the Odi modal -> verify cloud Phase 2 read-only notice & POST schedules forwards locale.
    const schedulesTab = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'))[3];
    expect(schedulesTab).toBeDefined();
    await act(async () => {
      schedulesTab!.click();
    });
    await flushMicrotasks();

    // Cloud Phase 2 read-only automation notice is rendered.
    expect(container.querySelector('.om-pa-cloud-notice')).not.toBeNull();

    const newFollowupBtn = container.querySelector<HTMLButtonElement>('.om-pa-banner-cta');
    expect(newFollowupBtn).not.toBeNull();
    await act(async () => {
      newFollowupBtn!.click();
    });
    const schedTitle = container.querySelector<HTMLInputElement>('.om-pa-sched-sheet input.om-pa-field-input');
    const schedPrompt = container.querySelector<HTMLTextAreaElement>('.om-pa-sched-sheet textarea.om-pa-sched-textarea');
    expect(schedTitle).not.toBeNull();
    expect(schedPrompt).not.toBeNull();
    await act(async () => {
      setNativeValue(schedTitle!, 'Daily status check');
      setNativeValue(schedPrompt!, 'Summarize active tasks');
    });
    const schedForm = container.querySelector<HTMLFormElement>('.om-pa-sched-sheet');
    await act(async () => {
      schedForm!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await flushMicrotasks();

    const scheduleCall = calls.find((c) => c.method === 'POST' && c.url.includes('/personal-agent/schedules'));
    expect(scheduleCall).toBeDefined();
    expect(scheduleCall!.body).toMatchObject({ title: 'Daily status check', locale: 'zh-CN' });
  });

  it('does not classify upstream billing/LLM 401 errors as expired user session (OPEND-8732)', async () => {
    const { classifyAuthHttpError } = await import('./authRecoveryStore');
    expect(classifyAuthHttpError(401, {
      code: 'UNAUTHORIZED',
      errorCode: 'auth_required',
      error: 'Billing preflight rejected',
      details: { billingGate: 'amr_preflight', errorCode: 'BILLING_SERVICE_UNAUTHENTICATED' },
    })).toBeNull();
    expect(classifyAuthHttpError(401, {
      code: 'UNAUTHORIZED',
      errorCode: 'auth_required',
      error: 'Invalid internal token',
      details: { errorCode: 'CLOUD_MODEL_AUTH_FAILED' },
    })).toBeNull();
    expect(classifyAuthHttpError(401, {
      code: 'UNAUTHORIZED',
      errorCode: 'auth_required',
      error: 'Authentication required',
    })).toMatchObject({ kind: 'auth_required', status: 401 });
  });

  it('localizes recommended schedules, stock Odi persona, and platform labels in zh-CN while preserving custom persona', async () => {
    const stockSnap = makeSnapshot();
    stockSnap.profile.persona = DEFAULT_PERSONAL_AGENT_PERSONA;
    stockSnap.schedules = [
      {
        id: 'sched_preset_1',
        presetId: 'daily_creative_brief',
        title: 'Daily creative digest',
        description: 'Summarize active Work Agent progress, outputs, and pending approvals each morning.',
        prompt: 'Summarize my active Work Agent sessions.',
        kind: 'briefing',
        cadence: 'daily',
        scheduleLabel: 'Every day · 09:00',
        status: 'active',
        runCount: 0,
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(stockSnap), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PersonalAgentPanel />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    // Open Follow up (schedules) tab inside Odi modal -> check active preset schedule & suggested presets in zh-CN.
    const openModalBtn = container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button');
    expect(openModalBtn).not.toBeNull();
    await act(async () => {
      openModalBtn!.click();
    });
    await flushMicrotasks();
    const modalTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'));
    await act(async () => {
      modalTabs[3]!.click();
    });
    await flushMicrotasks();

    // Active tab shows localized preset title & schedule label.
    expect(container.textContent).toContain('每日创意简报');
    expect(container.textContent).toContain('每天 · 09:00');
    expect(container.textContent).not.toContain('Daily creative digest');
    expect(container.textContent).not.toContain('Every day · 09:00');

    // Switch to Suggested tab -> all 4 presets localized.
    const suggestedTab = container.querySelector<HTMLButtonElement>('.om-pa-filter-pill');
    await act(async () => {
      suggestedTab!.click();
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('每日创意简报');
    expect(container.textContent).toContain('每周创意灵感');
    expect(container.textContent).toContain('未完成草稿跟进');
    expect(container.textContent).toContain('审批与发布提醒');
    expect(container.textContent).toContain('每周一 · 10:00');
    expect(container.textContent).toContain('每天 · 18:00');
    expect(container.textContent).not.toContain('Weekly creative sparks');
    expect(container.textContent).not.toContain('Unfinished draft follow-up');
    expect(container.textContent).not.toContain('Approval & publish watch');
    expect(container.textContent).not.toContain('Every Monday · 10:00');

    // Switch to Customize tab inside the open modal -> stock persona & Feishu / Lark label render in zh-CN.
    const drawerTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'));
    await act(async () => {
      drawerTabs[4]!.click();
    });
    await flushMicrotasks();

    const personaProse = container.querySelector('.om-pa-persona-prose')?.textContent ?? '';
    expect(personaProse).toContain('我是 Odi');
    expect(personaProse).toContain('飞书 / Lark');
    expect(personaProse).toContain('TV Studio');
    expect(personaProse).toContain('独立 AI 素材');
    expect(personaProse).not.toContain('Motion 工作室与音频');
    expect(personaProse).not.toContain("I'm Odi, the Personal AI Creative Agent");
    expect(container.textContent).toContain('飞书 / Lark');
    expect(container.textContent).not.toContain('Feishu / Lark');
  });

  it('guards stock persona no-op save, preserves custom persona and custom schedules, and supports zh-CN activity search', async () => {
    const calls: RecordedFetchCall[] = [];
    const snap = makeSnapshot();
    snap.profile.persona = DEFAULT_PERSONAL_AGENT_PERSONA;
    snap.schedules = [
      {
        id: 'sched_preset_1',
        presetId: 'daily_creative_brief',
        title: 'Daily creative digest',
        description: 'Summarize active Work Agent progress, outputs, and pending approvals each morning.',
        prompt: 'Summarize my active Work Agent sessions.',
        kind: 'briefing',
        cadence: 'daily',
        scheduleLabel: 'Every day · 09:00',
        status: 'active',
        runCount: 0,
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'sched_custom_1',
        title: 'Weekly creative sparks',
        description: 'Custom user note that must stay untouched.',
        prompt: 'Custom user prompt',
        kind: 'briefing',
        cadence: 'daily',
        scheduleLabel: 'Every Monday · 10:00',
        status: 'active',
        runCount: 0,
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z',
      },
    ];
    snap.activities = [
      {
        id: 'act_sched_preset',
        kind: 'schedule',
        title: 'Scheduled: Daily creative digest',
        summary: 'Every day · 09:00',
        status: 'completed',
        createdAt: '2026-04-01T10:00:00.000Z',
        updatedAt: '2026-04-01T10:00:00.000Z',
      },
      {
        id: 'act_sched_custom',
        kind: 'schedule',
        title: 'Scheduled: Weekly creative sparks',
        summary: 'Every Monday · 10:00',
        status: 'completed',
        createdAt: '2026-04-01T09:50:00.000Z',
        updatedAt: '2026-04-01T09:50:00.000Z',
      },
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        const method = (init?.method ?? 'GET').toUpperCase();
        const rawBody = init?.body;
        let body: Record<string, unknown> | undefined;
        if (typeof rawBody === 'string' && rawBody.trim()) {
          body = JSON.parse(rawBody) as Record<string, unknown>;
        }
        calls.push({ url, method, rawBody, body });
        return new Response(JSON.stringify(snap), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PersonalAgentPanel />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    // 1. Open Customize drawer, click edit persona, save WITHOUT changing -> must NOT PATCH profile.
    const settingsBtn = container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button');
    await act(async () => {
      settingsBtn!.click();
    });
    await flushMicrotasks();
    const drawerTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'));
    await act(async () => {
      drawerTabs[4]!.click();
    });
    await flushMicrotasks();

    const editPersonaBtn = container.querySelector<HTMLButtonElement>('.om-pa-persona-card button[aria-label]');
    await act(async () => {
      editPersonaBtn!.click();
    });
    await flushMicrotasks();
    const savePersonaBtn = container.querySelector<HTMLButtonElement>('.om-pa-persona-editor .om-pa-save-btn');
    await act(async () => {
      savePersonaBtn!.click();
    });
    await flushMicrotasks();
    expect(calls.some((c) => c.method === 'PATCH' && c.url.includes('/personal-agent/profile'))).toBe(false);

    // 2. Switch to Activity tab -> preset schedule translated, custom same-title schedule preserved, zh search matches.
    await act(async () => {
      drawerTabs[0]!.click();
    });
    await flushMicrotasks();
    expect(container.textContent).toContain('已添加定时跟进：每日创意简报');
    expect(container.textContent).toContain('已添加定时跟进：Weekly creative sparks');
    expect(container.textContent).not.toContain('每周创意灵感');

    const activitySearch = container.querySelector<HTMLInputElement>('[data-panel-search-input]');
    expect(activitySearch).not.toBeNull();
    await act(async () => {
      setNativeValue(activitySearch!, '每日创意简报');
    });
    await flushMicrotasks();
    expect(container.textContent).toContain('已添加定时跟进：每日创意简报');
    expect(container.textContent).not.toContain('Weekly creative sparks');

    // 3. Re-render with custom persona -> must preserve custom text verbatim in zh-CN.
    snap.profile.persona = 'Custom director persona in English.';
    await act(async () => {
      root.unmount();
      root = createRoot(container);
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PersonalAgentPanel />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button')!.click();
    });
    await flushMicrotasks();
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'))[4]!.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-pa-persona-prose')?.textContent).toBe('Custom director persona in English.');
  });

  it('previews the first visit without losing history or hiding new replies', async () => {
    const originalUrl = window.location.href;
    const snapshot = makeSnapshot();
    snapshot.sessions = [];
    snapshot.activities = [];
    snapshot.workspaceSummary.pendingApprovals = 0;
    snapshot.workspaceSummary.runningSessions = 0;
    const previous = snapshot.messages[0]!;
    const connect = vi.fn();
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes(apiUrl('personal-agent/turns'))) {
        snapshot.messages.push({ ...previous, id: 'new-reply', text: 'New reply' });
        return jsonResponse({ state: snapshot });
      }
      return jsonResponse(snapshot);
    }));
    const open = async (path: string) => {
      window.history.replaceState(null, '', path);
      await act(async () => {
        root.render(<I18nProvider initialLocale="en"><PersonalAgentPanel key={path} onConnectPlatform={connect} /></I18nProvider>);
      });
      await flushMicrotasks();
    };
    try {
      await open('/odi?preview=odi-first-visit');
      expect(container.querySelector('.om-pa-empty')).not.toBeNull();
      const greeting = container.querySelector<HTMLButtonElement>('.om-pa-empty-identity button')!;
      expect(greeting.getAttribute('aria-label')).toBe('Choose a material for Odi');
      const wave = greeting.querySelector<SVGSVGElement>('.om-pa-greeting')!;
      const track = wave.querySelector('animate')!;
      expect(wave.querySelector('animate')?.getAttribute('dur')).toBe('2600ms');
      expect(wave.querySelector('animate')?.getAttribute('repeatCount')).toBe('1');
      const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
      await act(async () => greeting.click());
      expect(greeting.getAttribute('aria-expanded')).toBe('true');
      const center = document.querySelector<HTMLButtonElement>('.om-pa-material-current')!;
      await act(async () => center.click());
      expect(greeting.getAttribute('aria-expanded')).toBe('false');
      expect(greeting.querySelector('.om-pa-greeting')).toBe(wave);
      expect(wave.querySelector('animate')).toBe(track);
      await act(async () => container.querySelector<HTMLButtonElement>('.om-pa-im-platform-btn')!.click());
      expect(connect).toHaveBeenCalledOnce();
      await act(async () => editor.focus());
      expect(wave.dataset.state).toBe('listening');
      await act(async () => setNativeValue(editor, 'Hello'));
      expect(wave.dataset.state).toBe('typing');
      await act(async () => { editor.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
      await flushMicrotasks();
      expect(container.querySelector('[data-message-id="new-reply"]')).not.toBeNull();
      expect(container.querySelector('.om-pa-greeting')).toBeNull();
      expect(container.querySelector('.om-pa-topbar .om-pa-sprig')).not.toBeNull();
      expect(container.querySelector(`[data-message-id="${previous.id}"]`)).toBeNull();

      await open('/odi');
      expect(container.querySelector(`[data-message-id="${previous.id}"]`)).not.toBeNull();
      expect(container.querySelector('[data-message-id="new-reply"]')).not.toBeNull();
    } finally {
      window.history.replaceState(null, '', originalUrl);
    }
  });

  it('shows error toast for upstream service 401 on turn send without flipping to authRequired', async () => {
    const snapshot = makeSnapshot();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes(apiUrl('personal-agent/turns')) && method === 'POST') {
          return jsonResponse(
            {
              code: 'UNAUTHORIZED',
              errorCode: 'auth_required',
              error: 'Billing preflight rejected',
              details: { billingGate: 'amr_preflight', errorCode: 'BILLING_SERVICE_UNAUTHENTICATED' },
            },
            401,
          );
        }
        return jsonResponse(snapshot);
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const composer = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea');
    expect(composer).not.toBeNull();
    await act(async () => {
      setNativeValue(composer!, 'Trigger billing 401');
    });
    const sendBtn = container.querySelector<HTMLButtonElement>('button.om-pa-send-circle');
    expect(sendBtn).not.toBeNull();
    await act(async () => {
      sendBtn!.click();
    });
    await flushMicrotasks();

    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    expect(container.querySelector('.om-pa-identity-meta')?.textContent).not.toContain('Sign in required');
    const toastAlert = document.querySelector('[role="alert"]');
    expect(toastAlert).not.toBeNull();
    expect(toastAlert?.textContent).toContain('Action not completed. Please try again.');
  });

  it('flips to authRequired on genuine user session 401 when sending a turn', async () => {
    const snapshot = makeSnapshot();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.includes(apiUrl('personal-agent/turns')) && method === 'POST') {
          return jsonResponse(
            {
              code: 'UNAUTHORIZED',
              errorCode: 'auth_required',
              error: 'Authentication required',
            },
            401,
          );
        }
        return jsonResponse(snapshot);
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const composer = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea');
    expect(composer).not.toBeNull();
    await act(async () => {
      setNativeValue(composer!, 'Trigger session 401');
    });
    const sendBtn = container.querySelector<HTMLButtonElement>('button.om-pa-send-circle');
    expect(sendBtn).not.toBeNull();
    await act(async () => {
      sendBtn!.click();
    });
    await flushMicrotasks();

    expect(container.querySelector('.om-pa-identity-meta')?.textContent).toContain('Sign in required');
  });

  it('fills the displayed example with plain Tab only and sends the draft with Enter', async () => {
    const snapshot = makeSnapshot();
    snapshot.messages = [];
    const turns: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes(apiUrl('personal-agent/turns'))) {
        turns.push(JSON.parse(String(init?.body)).text);
        return jsonResponse({ state: snapshot });
      }
      return jsonResponse(snapshot);
    }));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
    const press = async (key: string, options: KeyboardEventInit = {}) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options });
      await act(async () => { editor.dispatchEvent(event); });
      return event.defaultPrevented;
    };
    expect(editor.placeholder).toContain('Tab 填入');
    const example = editor.placeholder.slice('例如：'.length, -'（Tab 填入）'.length);
    await press('Enter');
    expect(await press('Tab', { shiftKey: true })).toBe(false);
    expect(await press('Tab', { isComposing: true })).toBe(false);
    expect(editor.value).toBe('');
    expect(await press('Tab')).toBe(true);
    expect(editor.value).toBe(example);
    expect(await press('Tab')).toBe(false);
    expect(turns).toEqual([]);
    await press('Enter');
    expect(turns).toEqual([example]);
  });

  it.each([
    [402, 'BILLING_INSUFFICIENT_CREDITS', 'insufficient_balance'],
    [422, 'BILLING_DAILY_LIMIT_EXCEEDED', 'quota_exceeded'],
    [503, 'BILLING_UPSTREAM_ERROR', null],
  ] as const)('restores the draft and handles a %i billing response', async (status, errorCode, reason) => {
    const snapshot = makeSnapshot();
    let retried = false;
    if (status === 402) snapshot.messages = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).includes(apiUrl('personal-agent/turns'))) {
        if (retried) return jsonResponse({ state: snapshot });
        return jsonResponse({
          code: status === 503 ? 'SERVICE_UNAVAILABLE' : 'QUOTA_EXCEEDED',
          error: 'Billing preflight rejected',
          details: { billingGate: 'amr_preflight', errorCode },
        }, status);
      }
      return jsonResponse(snapshot);
    }));
    await act(async () => {
      root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>);
    });
    await flushMicrotasks();
    const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
    await act(async () => { setNativeValue(editor, 'Make a poster'); });
    await act(async () => { container.querySelector<HTMLButtonElement>('.om-pa-send-circle')!.click(); });
    await flushMicrotasks();
    expect(editor.value).toBe('Make a poster');
    expect(getMonetizationGateSnapshot()).toBeNull();
    const log = container.querySelector('[role="log"]')!;
    const topUp = log.querySelector<HTMLAnchorElement>('a.om-pa-link-chip');
    if (reason === 'insufficient_balance') {
      expect(log.textContent).toContain('积分不足，这条消息还没发出去。');
      expect(log.textContent).toContain('已为你保留草稿，充值后可以重新发送。');
      expect(topUp?.dataset.tone).toBe('primary');
      expect(topUp?.textContent).toContain('去充值');
      expect(topUp?.href).toMatch(/billing=recharge|\/r[?]/);
      expect(document.querySelector('[role="alert"]')).toBeNull();
      retried = true;
      await act(async () => { container.querySelector<HTMLButtonElement>('.om-pa-send-circle')!.click(); });
      await flushMicrotasks();
      expect(editor.value).toBe('');
      expect(log.textContent).not.toContain('积分不足');
      expect(log.querySelector('a.om-pa-link-chip')).toBeNull();
    } else if (reason === 'quota_exceeded') {
      expect(log.textContent).toContain('今日额度已用完');
      expect(topUp).toBeNull();
      expect(document.querySelector('[role="alert"]')).toBeNull();
    } else {
      expect(topUp).toBeNull();
      expect(document.querySelector('[role="alert"]')).not.toBeNull();
    }
  });

  it('hides the Proactive updates toggle in cloud-diskless mode (OPEND-8912)', async () => {
    setCachedCloudDisklessMode(true);
    const snapshot = makeSnapshot();
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse(snapshot)));

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const openSettingsBtn = container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button');
    expect(openSettingsBtn).not.toBeNull();
    await act(async () => {
      openSettingsBtn!.click();
    });
    await flushMicrotasks();

    const drawerTabs = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'));
    await act(async () => {
      drawerTabs[4]!.click();
    });
    await flushMicrotasks();

    expect(container.querySelector('.om-pa-setting-card [role="switch"]')).toBeNull();
    expect(container.textContent).not.toContain('Proactive updates');
  });

  it('lets guests draft locally and gates channel and send actions (OPEND-8908)', async () => {
    const calls: RecordedFetchCall[] = [];
    const onSignIn = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        calls.push({ url, method, rawBody: init?.body, body: undefined });
        return jsonResponse(
          {
            code: 'UNAUTHORIZED',
            errorCode: 'auth_required',
            error: 'Authentication required',
          },
          401,
        );
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} onSignIn={onSignIn} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    const editor = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
    const send = container.querySelector<HTMLButtonElement>('.om-pa-send-circle')!;
    expect(editor.disabled).toBe(false);
    expect(send.disabled).toBe(true);
    expect(send.getAttribute('aria-label')).toBe('Send');
    await act(async () => { setNativeValue(editor, 'Make a poster'); });
    expect(onSignIn).not.toHaveBeenCalled();
    await act(async () => { container.querySelector<HTMLButtonElement>('.om-pa-im-platform-btn')!.click(); });
    expect(onSignIn).toHaveBeenCalledTimes(1);
    await act(async () => { send.click(); });
    expect(onSignIn).toHaveBeenCalledTimes(2);
    expect(editor.value).toBe('Make a poster');
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(0);
  });

  it('suppresses command palette after a 401 session expiry restores a slash draft and prevents extra POSTs', async () => {
    const calls: RecordedFetchCall[] = [];
    const snapshot = makeSnapshot();
    const onSignIn = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        calls.push({ url, method, rawBody: init?.body, body: undefined });
        if (url.includes(apiUrl('personal-agent/turns')) && method === 'POST') {
          return jsonResponse(
            {
              code: 'UNAUTHORIZED',
              errorCode: 'auth_required',
              error: 'Authentication required',
            },
            401,
          );
        }
        return jsonResponse(snapshot);
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} onSignIn={onSignIn} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const composer = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!;
    await act(async () => {
      setNativeValue(composer, '/new');
      composer.setSelectionRange(4, 4);
      composer.dispatchEvent(new Event('click', { bubbles: true }));
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-pa-slash-menu')).not.toBeNull();

    // Submit /new via send button -> backend returns 401 and restores /new into composerText.
    const sendBtn = container.querySelector<HTMLButtonElement>('button.om-pa-send-circle')!;
    await act(async () => {
      sendBtn.click();
    });
    await flushMicrotasks();

    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    expect(composer.disabled).toBe(false);
    expect(composer.value).toBe('/new');
    expect(container.querySelector('.om-pa-slash-menu')).toBeNull();

    // Clicking send again routes to sign-in instead of firing another POST.
    await act(async () => {
      sendBtn.click();
    });
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
  });

  it('keeps legacy paused profiles resumable in both local and cloud-diskless modes', async () => {
    const calls: RecordedFetchCall[] = [];
    const pausedSnapshot = makeSnapshot();
    pausedSnapshot.profile.paused = true;
    pausedSnapshot.profile.proactivePushEnabled = true;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        const body =
          typeof init?.body === 'string' && init.body.length > 0
            ? (JSON.parse(init.body) as Record<string, unknown>)
            : undefined;
        calls.push({ url, method, rawBody: init?.body, body });
        return jsonResponse({
          ...pausedSnapshot,
          profile: {
            ...pausedSnapshot.profile,
            paused: body?.paused === false ? false : pausedSnapshot.profile.paused,
            proactivePushEnabled:
              typeof body?.proactivePushEnabled === 'boolean'
                ? body.proactivePushEnabled
                : pausedSnapshot.profile.proactivePushEnabled,
          },
        });
      }),
    );

    // 1. Non-cloud mode: toggle reflects OFF when paused: true, enabling clears paused: false.
    setCachedCloudDisklessMode(false);
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button')!.click();
    });
    await flushMicrotasks();
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'))[4]!.click();
    });
    await flushMicrotasks();

    const toggle = container.querySelector<HTMLButtonElement>('.om-pa-setting-card [role="switch"]');
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
    await act(async () => {
      toggle!.click();
    });
    await flushMicrotasks();

    const togglePatch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/personal-agent/profile'));
    expect(togglePatch?.body).toMatchObject({ proactivePushEnabled: true, paused: false });

    // 2. Cloud-diskless mode (toggle hidden): explicit Resume button clears paused: false.
    calls.length = 0;
    await act(async () => {
      root.unmount();
    });
    setCachedCloudDisklessMode(true);
    await act(async () => {
      root = createRoot(container);
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button')!.click();
    });
    await flushMicrotasks();
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-drawer-tab'))[4]!.click();
    });
    await flushMicrotasks();

    const resumeBtn = container.querySelector<HTMLButtonElement>('[data-paused-card="true"] .om-pa-action-btn');
    expect(resumeBtn?.textContent).toContain('Resume');
    await act(async () => {
      resumeBtn!.click();
    });
    await flushMicrotasks();

    const resumePatch = calls.find((c) => c.method === 'PATCH' && c.url.includes('/personal-agent/profile'));
    expect(resumePatch?.body).toMatchObject({ paused: false });
  });

  it('makes zero /motion-api/personal-agent calls for cloud guests, prevents composer hydration flicker, and clears timers on sign-out or unmount', async () => {
    vi.useFakeTimers();
    const mountMeta = (name: string, content: string) =>
      document.head.append(Object.assign(document.createElement('meta'), { name, content }));
    mountMeta('openmotion-runtime', 'cloud-diskless');
    mountMeta('openmotion-auth', 'guest');

    const calls: RecordedFetchCall[] = [];
    const snapshot = makeSnapshot();
    let signedIn = false;
    const odiCalls = () => calls.filter((c) => c.url.includes(apiUrl('personal-agent')));

    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, method: (init?.method ?? 'GET').toUpperCase(), rawBody: init?.body, body: undefined });
      if (url.includes(apiUrl('account/summary'))) {
        return jsonResponse(signedIn ? {
          authenticated: true, authMode: 'oidc',
          user: { id: 'user_1', email: 'odi@example.test', displayName: 'Odi User' },
          activeWorkspace: { id: 'ws_1', slug: 'ws-1', name: 'Workspace', role: 'owner' },
        } : { authenticated: false, authMode: 'oidc' });
      }
      if (!signedIn) return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
      return jsonResponse(snapshot);
    }));

    // Guest drafts are local and must not start polling.
    await act(async () => { root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>); });
    const composer = () => container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea');
    expect(composer()?.disabled).toBe(false);
    expect(composer()?.placeholder).toMatch(/Tab 填入|Tab to fill/);
    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); dispatchPrivateAccountChanged(false); await vi.advanceTimersByTimeAsync(10_000); });
    expect(odiCalls()).toHaveLength(0);

    // Sign-in starts one initial load.
    signedIn = true;
    await act(async () => { expect((await syncHostedAccountAfterSignIn())?.state).toBe('signed-in'); dispatchPrivateAccountChanged(false); });
    await flushMicrotasks();
    expect(odiCalls()).toHaveLength(1);
    expect(composer()?.disabled).toBe(false);

    // 3. Explicit sign-out -> stops polling and makes 0 extra calls.
    signedIn = false;
    const afterSignInCount = odiCalls().length;
    await act(async () => { markHostedAccountSignedOut(); dispatchCloudSignOutAccountChanged(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(odiCalls()).toHaveLength(afterSignInCount);
    expect(composer()?.disabled).toBe(false);

    // 4. Re-sign-in then unmount (leaving /odi) -> clears polling timers cleanly.
    signedIn = true;
    await act(async () => { await syncHostedAccountAfterSignIn(); dispatchPrivateAccountChanged(false); });
    await flushMicrotasks();
    const beforeUnmount = odiCalls().length;
    await act(async () => { root.unmount(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(odiCalls()).toHaveLength(beforeUnmount);
  });

  it('defers /motion-api/personal-agent fetches and locks composer placeholder while cloud auth is hydrating', async () => {
    document.head.append(
      Object.assign(document.createElement('meta'), { name: 'openmotion-runtime', content: 'cloud-diskless' }),
      Object.assign(document.createElement('meta'), { name: 'openmotion-auth', content: 'unknown' }),
    );
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      calls.push(String(input));
      return jsonResponse({ code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' }, 401);
    }));

    await act(async () => { root.render(<I18nProvider initialLocale="zh-CN"><PersonalAgentPanel channels={[]} /></I18nProvider>); });
    await flushMicrotasks();
    const composer = container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea');
    expect(calls.filter((u) => u.includes(apiUrl('personal-agent')))).toHaveLength(0);
    expect(composer?.disabled).toBe(true);
    expect(composer?.placeholder).not.toMatch(/按回车填入|Enter to fill/);

    await act(async () => { setCloudAuthHint('guest'); });
    await flushMicrotasks();
    expect(calls.filter((u) => u.includes(apiUrl('personal-agent')))).toHaveLength(0);
    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    expect(composer?.disabled).toBe(false);
  });

  it('auto-recovers via polling after a transient initial 503 failure while keeping unauthenticated 401 responses non-polling', async () => {
    vi.useFakeTimers();
    const snapshot = makeSnapshot();
    let mode: 'transient-503' | 'guest-401' = 'transient-503';
    let requestCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        requestCount += 1;
        if (mode === 'guest-401') {
          return jsonResponse(
            { code: 'UNAUTHORIZED', errorCode: 'auth_required', error: 'Authentication required' },
            401,
          );
        }
        if (requestCount === 1) {
          return jsonResponse({ error: 'Temporary upstream failure' }, 503);
        }
        return jsonResponse(snapshot);
      }),
    );

    // 1. Transient 503 on initial load shows error, then recovers automatically on the 6s poll.
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    expect(requestCount).toBe(1);
    expect(container.querySelector('.om-pa-error-bar')?.textContent).toContain('Temporary upstream failure');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    await flushMicrotasks();
    expect(requestCount).toBe(2);
    expect(container.querySelector('.om-pa-error-bar')).toBeNull();
    expect(container.textContent).toContain('Welcome to Odi cloud workspace.');

    // 2. Unauthenticated 401 on initial load switches to authRequired and must NOT poll.
    mode = 'guest-401';
    requestCount = 0;
    await act(async () => {
      root.unmount();
      root = createRoot(container);
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    expect(requestCount).toBe(1);
    expect(container.querySelector('.om-pa-error-bar')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000);
    });
    await flushMicrotasks();
    expect(requestCount).toBe(1);
  });

  it('tracks Tracking v2 odi_signin guest gate view and paired click', async () => {
    const trackedEvents: Array<Record<string, unknown>> = [];
    configureTrackingV2({
      protocol: 'v2',
      enabled: true,
      env: 'test',
      appVersion: '1.0.0',
      appCommit: 'abcdef1',
    });

    const onSignIn = vi.fn();
    setCachedCloudDisklessMode(true);
    setCloudAuthHint('guest');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? 'GET').toUpperCase();
        if (url.endsWith(apiUrl('tracking')) && method === 'POST') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
          trackedEvents.push(...(parsed.events ?? []));
          return jsonResponse({ ok: true });
        }
        return jsonResponse({});
      }),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} onSignIn={onSignIn} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    await act(async () => setNativeValue(container.querySelector<HTMLTextAreaElement>('.om-pa-composer textarea')!, 'Draft'));
    const signInBtn = container.querySelector<HTMLButtonElement>('.om-pa-send-circle')!;
    await act(async () => { signInBtn.click(); });
    expect(await flushTrackingV2()).toBe('accepted');
    expect(onSignIn).toHaveBeenCalledTimes(1);

    const gateViewed = trackedEvents.filter(
      (e) => e.event_name === 'element_viewed' && (e.properties as Record<string, unknown>)?.hook_id === 'odi_signin',
    );
    const gateClicked = trackedEvents.filter(
      (e) => e.event_name === 'element_clicked' && (e.properties as Record<string, unknown>)?.hook_id === 'odi_signin',
    );
    expect(gateViewed).toHaveLength(1);
    expect(gateClicked).toHaveLength(1);
    expect(gateViewed[0]).toMatchObject({
      studio: 'odi',
      work_type: 'none',
      properties: {
        page: 'chat',
        scene: 'odi',
        area: 'odi_chat',
        element: 'sign_in',
        hook_id: 'odi_signin',
      },
    });
    expect(gateClicked[0]).toMatchObject({
      studio: 'odi',
      work_type: 'none',
      properties: {
        page: 'chat',
        scene: 'odi',
        area: 'odi_chat',
        element: 'sign_in',
        hook_id: 'odi_signin',
        entry_id: (gateViewed[0]!.properties as Record<string, unknown>).entry_id,
      },
    });
  });

  it('tracks Tracking v2 Odi channel, approval, and artifact download actions', async () => {
    const trackedEvents: Array<Record<string, unknown>> = [];
    configureTrackingV2({
      protocol: 'v2',
      enabled: true,
      env: 'test',
      appVersion: '1.0.0',
      appCommit: 'abcdef1',
    });

    const snapshot = makeSnapshot();
    snapshot.messages = [
      {
        id: 'msg_rich',
        role: 'assistant',
        text: 'Generated launch poster and awaiting approval.',
        source: { kind: 'web' },
        proactive: false,
        createdAt: '2026-04-01T10:00:00.000Z',
        artifacts: [
          {
            id: 'art_1',
            kind: 'asset-image',
            title: 'poster.png',
            previewUrl: apiUrl('assets/asset_1/versions/ver_1/file'),
            downloadUrl: `${apiUrl('assets/asset_1/versions/ver_1/file')}?download=1`,
            url: apiUrl('assets/asset_1/versions/ver_1/file'),
          },
        ],
        actions: [
          { id: 'act_approve', kind: 'approve', label: 'Approve', chatId: 'chat_active_1', targetId: 'appr_1' },
          { id: 'act_reject', kind: 'reject', label: 'Reject', chatId: 'chat_active_1', targetId: 'appr_2' },
        ],
      },
    ];
    const onOpenChannels = vi.fn();
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? 'GET').toUpperCase();
      if (url.endsWith(apiUrl('tracking')) && method === 'POST') {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { events?: Array<Record<string, unknown>> };
        trackedEvents.push(...(parsed.events ?? []));
        return jsonResponse({ ok: true });
      }
      if (url.includes(apiUrl('personal-agent'))) {
        return jsonResponse(snapshot);
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <PersonalAgentPanel channels={[]} onOpenChannels={onOpenChannels} />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();

    const connectChannelsBtn = container.querySelector<HTMLButtonElement>('.om-pa-top-ch-btn')!;
    await act(async () => { connectChannelsBtn.click(); });
    expect(onOpenChannels).toHaveBeenCalledTimes(1);

    const actionButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.om-pa-action-row button'));
    const approveBtn = actionButtons.find((b) => b.textContent?.includes('Approve'))!;
    const rejectBtn = actionButtons.find((b) => b.textContent?.includes('Reject'))!;
    await act(async () => { approveBtn.click(); });
    await flushMicrotasks();
    await act(async () => { rejectBtn.click(); });
    await flushMicrotasks();

    const downloadLink = container.querySelector<HTMLAnchorElement>('.om-pa-artifacts a[download]')!;
    await act(async () => {
      downloadLink.addEventListener('click', (e) => e.preventDefault(), { once: true });
      downloadLink.click();
    });

    expect(await flushTrackingV2()).toBe('accepted');
    const clicks = trackedEvents
      .filter((e) => e.event_name === 'element_clicked')
      .map((e) => ({ studio: e.studio, ...(e.properties as Record<string, unknown>) }));
    expect(clicks).toEqual([
      { studio: 'odi', page: 'chat', scene: 'odi', area: 'odi_chat', element: 'odi_open_channels', option_value: 'channels' },
      { studio: 'odi', page: 'chat', scene: 'odi', area: 'odi_chat', element: 'odi_approval_confirm' },
      { studio: 'odi', page: 'chat', scene: 'odi', area: 'odi_chat', element: 'odi_approval_reject' },
      { studio: 'odi', page: 'chat', scene: 'odi', area: 'odi_chat', element: 'odi_artifact_download' },
    ]);
  });

  it('clears stale Odi state and reloads fresh workspace data immediately on workspace switch (OPEND-9153)', async () => {
    let activeWorkspaceId = 'ws_alpha';
    const snapAlpha = makeSnapshot();
    snapAlpha.profile.name = 'Alpha Odi';
    snapAlpha.messages = [
      {
        id: 'm_alpha_1',
        role: 'assistant',
        text: 'Alpha workspace greeting from Odi.',
        source: { kind: 'web' },
        proactive: false,
        createdAt: '2026-04-01T10:00:00.000Z',
      },
    ];
    const snapBeta = makeSnapshot();
    snapBeta.profile.name = 'Beta Odi';
    snapBeta.messages = [
      {
        id: 'm_beta_1',
        role: 'assistant',
        text: 'Beta workspace clean slate.',
        source: { kind: 'web' },
        proactive: false,
        createdAt: '2026-04-01T10:05:00.000Z',
      },
    ];

    setPrivateSwrIdentity({ userId: 'user_1', workspaceId: 'ws_alpha' });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(activeWorkspaceId === 'ws_alpha' ? snapAlpha : snapBeta)),
    );

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <PersonalAgentPanel />
        </I18nProvider>,
      );
    });
    await flushMicrotasks();
    expect(container.textContent).toContain('Alpha workspace greeting from Odi.');

    // Open drawer in ws_alpha, then switch workspace -> drawer closes and Beta Odi loads cleanly
    const drawerTrigger = container.querySelector<HTMLButtonElement>('.om-pa-drawer-trigger-wrap button');
    await act(async () => {
      drawerTrigger?.click();
    });
    await flushMicrotasks();
    expect(container.querySelector('.om-pa-drawer-tab')).not.toBeNull();

    activeWorkspaceId = 'ws_beta';
    await act(async () => {
      setPrivateSwrIdentity({ userId: 'user_1', workspaceId: 'ws_beta' });
      dispatchPrivateAccountChanged(false);
    });
    await flushMicrotasks();

    expect(container.textContent).toContain('Beta workspace clean slate.');
    expect(container.textContent).not.toContain('Alpha workspace greeting from Odi.');
    expect(container.querySelector('.om-pa-drawer-tab')).toBeNull();
    setPrivateSwrIdentity(null);
  });

  it('records Odi UX performance distributions for first render and turn response without polling noise', async () => {
    resetBrowserObservabilityForTests();
    const distribution = vi.fn();
    const sdk: SentryBrowserSdkLike = {
      init: vi.fn() as unknown as SentryBrowserSdkLike['init'],
      browserTracingIntegration: vi.fn(() => ({ name: 'BrowserTracing' })) as unknown as SentryBrowserSdkLike['browserTracingIntegration'],
      captureException: vi.fn(() => 'evt-1'),
      captureReactException: vi.fn(() => 'react-evt-1'),
      reactErrorHandler: vi.fn(() => vi.fn()),
      setUser: vi.fn(),
      setTag: vi.fn(),
      setContext: vi.fn(),
      addBreadcrumb: vi.fn(),
      flush: vi.fn(async () => true),
      metrics: {
        count: vi.fn(),
        gauge: vi.fn(),
        distribution,
      },
    };
    initBrowserObservability({
      sdk,
      config: { dsn: 'https://publickey@sentry.example.invalid/42', environment: 'test', tracesSampleRate: 0 },
    });

    try {
      const snapshot = makeSnapshot();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          const method = (init?.method ?? 'GET').toUpperCase();
          if (url.includes(apiUrl('personal-agent/turns')) && method === 'POST') {
            return jsonResponse({
              userMessage: {
                id: 'u_perf_1',
                role: 'user',
                text: 'Check status',
                source: { kind: 'web' },
                proactive: false,
                createdAt: '2026-04-01T10:01:00.000Z',
              },
              assistantMessage: {
                id: 'a_perf_1',
                role: 'assistant',
                text: 'All clear.',
                source: { kind: 'web' },
                proactive: false,
                createdAt: '2026-04-01T10:01:01.000Z',
              },
              state: snapshot,
            });
          }
          return jsonResponse(snapshot);
        }),
      );

      await act(async () => {
        root.render(
          <I18nProvider initialLocale="en">
            <PersonalAgentPanel />
          </I18nProvider>,
        );
      });
      await flushMicrotasks();

      const firstRenderCalls = distribution.mock.calls.filter(([name]) => name === 'odi.first_render_ms');
      expect(firstRenderCalls).toHaveLength(1);
      expect(firstRenderCalls[0]![1]).toBeGreaterThanOrEqual(0);
      expect(firstRenderCalls[0]![2]).toEqual({
        unit: 'millisecond',
        attributes: { outcome: 'ok', is_guest: false },
      });

      const textarea = container.querySelector<HTMLTextAreaElement>('textarea')!;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
        setter.call(textarea, 'Check status');
        textarea.dispatchEvent(new Event('input', { bubbles: true }));
      });
      const sendBtn = container.querySelector<HTMLButtonElement>('button.om-pa-send-circle')!;
      await act(async () => {
        sendBtn.click();
      });
      await flushMicrotasks();

      const turnCalls = distribution.mock.calls.filter(([name]) => name === 'odi.turn_response_ms');
      expect(turnCalls).toHaveLength(1);
      expect(turnCalls[0]![1]).toBeGreaterThanOrEqual(0);
      expect(turnCalls[0]![2]).toEqual({
        unit: 'millisecond',
        attributes: { outcome: 'ok', dispatched_async: false },
      });
    } finally {
      resetBrowserObservabilityForTests();
    }
  });

});
