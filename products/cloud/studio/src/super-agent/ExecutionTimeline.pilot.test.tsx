// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SuperAgentChat } from '../../../shared/super-agent';
import { I18nProvider } from '../i18n/I18n';
import { ExecutionTimeline } from './ExecutionTimeline';

vi.mock('../motion/gatewayClient', () => ({ gatewayRequest: vi.fn(async () => ({ state: 'signed-out', consoleUrl: '' })) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(async () => {
  if (root) {
    await act(async () => {
      root!.unmount();
    });
    root = null;
  }
  container?.remove();
  container = null;
});

const timelineCallbacks = {
  onOpenArtifactId: () => {},
  onPreviewAttachment: () => {},
  onCopyText: () => {},
  onApprove: () => {},
};

describe('Pilot execution timeline', () => {
  async function render(node: React.ReactNode) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root!.render(<I18nProvider initialLocale="en">{node}</I18nProvider>);
    });
  }

  it('shows the active Pilot step, follows only at the bottom and folds the persisted record', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'timer', title: 'Timer', model: 'default', reasoning: 'default', permissionMode: 'on-request',
      createdAt: now, updatedAt: now, artifacts: [], approvals: [], engine: 'pilot', intent: 'website', state: 'running',
      turnActivity: { phase: 'thinking', startedAt: now, updatedAt: now },
      messages: [{ id: 'u', role: 'user', text: 'Create a timer', createdAt: now }],
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const show = async () => act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline {...timelineCallbacks} chat={structuredClone(chat)} busy={chat.state === 'running'} sending={false} />
      </I18nProvider>,
    ));
    await show();
    const summary = () => container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    const thought = () => container!.querySelector<HTMLButtonElement>('.om-sa-reasoning-trigger')!;
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.om-sa-live-reply-phase')).toBeTruthy();
    expect(summary().textContent).toContain('Executing');
    expect(thought()).toBeNull();
    chat.turnActivity!.phase = 'connecting';
    chat.turnActivity!.label = 'private-provider/model';
    await show();
    expect(container.textContent).not.toContain('private-provider');
    chat.turnActivity!.phase = 'thinking';
    chat.messages.push({ id: 'r', role: 'reasoning', text: 'Plan', status: 'streaming', createdAt: now });
    await show();
    expect(thought()?.textContent).toBe('Thinking');
    expect(thought().getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('.om-sa-live-reply-phase')).toBeNull();
    await act(async () => thought().click());
    expect(summary().getAttribute('aria-expanded')).toBe('true');
    expect(thought().getAttribute('aria-expanded')).toBe('false');
    chat.messages[1]!.text += ' for';
    await show();
    expect(container.querySelector('.om-sa-reasoning-body')).toBeNull();
    await act(async () => thought().click());
    const body = container.querySelector<HTMLElement>('.om-sa-reasoning-body')!;
    expect(body.textContent).toBe('Plan for');
    expect(thought().getAttribute('aria-controls')).toBe(body.id);
    Object.defineProperties(body, { scrollHeight: { value: 480 }, clientHeight: { value: 96 } });
    chat.messages[1]!.text += ' the timer';
    await show();
    expect(body.scrollTop).toBeGreaterThanOrEqual(384);
    body.scrollTop = 10;
    body.dispatchEvent(new Event('scroll'));
    chat.messages[1]!.text += ' layout';
    await show();
    expect(body.scrollTop).toBe(10);
    chat.messages[1] = { ...chat.messages[1]!, status: 'completed', durationMs: 2100 };
    chat.messages.push({ id: 'note', role: 'assistant', phase: 'commentary', text: 'Build the dial', createdAt: now + 2100 },
      { id: 't', role: 'tool', text: 'read', createdAt: now + 2200,
        toolEvent: { callId: 'c', tool: 'read', label: 'Read', category: 'file_read', status: 'completed', summary: 'index.html', durationMs: 320, startedAt: now + 2200 } });
    await show();
    expect(thought().getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('.om-sa-reasoning-body')).toBeNull();
    const items = () => container!.querySelector('.om-sa-work-items')!;
    expect(items().textContent).toMatch(/2.1s.*Build the dial.*index.html.*320ms/);
    const previous = thought();
    await act(async () => previous.click());
    expect(container.querySelector('.om-sa-reasoning-body')?.textContent).toContain('Plan for the timer layout');
    chat.messages.push({ id: 't2', role: 'tool', text: 'read', createdAt: now + 2600,
      toolEvent: { callId: 'c2', tool: 'read', label: 'Read', category: 'file_read', status: 'running', startedAt: now + 2600 } });
    chat.turnActivity!.phase = 'tool';
    await show();
    expect(items().textContent).toMatch(/index.html.*Reading project files/);
    expect(items().querySelector('.om-sa-live-reply-phase')).toBeNull();
    chat.messages[4]!.toolEvent!.status = 'completed';
    chat.turnActivity!.phase = 'thinking';
    chat.messages.push({ id: 'n', role: 'assistant', phase: 'commentary', text: 'Check the dial', createdAt: now + 2700 });
    await show();
    expect(items().textContent).toContain('Check the dial');
    chat.messages.push({ id: 'r2', role: 'reasoning', text: 'Second thought', status: 'streaming', createdAt: now + 2800 });
    await show();
    expect(thought()).toBe(previous);
    expect(previous.getAttribute('aria-expanded')).toBe('true');
    expect(items().querySelectorAll('.om-sa-reasoning-trigger')).toHaveLength(2);
    expect(items().textContent).toMatch(/Plan for the timer layout.*Build the dial.*index.html.*Check the dial.*Second thought/);
    expect(items().querySelector('.om-sa-reasoning-body[data-live]')?.textContent).toBe('Second thought');
    await act(async () => previous.click());
    expect(items().querySelectorAll('.om-sa-reasoning-body')).toHaveLength(1);
    chat.turnActivity!.plan = [{ status: 'in_progress', content: 'Review spacing' }];
    await show();
    expect(items().textContent?.match(/Review spacing/g)).toHaveLength(1);
    chat.messages[6]!.status = 'completed';
    chat.messages[6]!.durationMs = 0;
    chat.messages[0]!.durationMs = 8000;
    chat.messages.push({ id: 'w', role: 'tool', text: 'write', createdAt: now + 2900,
      toolEvent: { callId: 'w', tool: 'write', label: 'Created index.html', category: 'file_write',
        fileOp: { action: 'create', path: 'index.html' }, status: 'completed', startedAt: now + 2900 } });
    chat.state = 'idle';
    chat.turnActivity = undefined;
    chat.messages.push({ id: 'a', role: 'assistant', text: 'Done', createdAt: now + 3000 });
    await show();
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    expect(summary().textContent).toContain('Completed');
    chat.messages.push({ id: 'followup', role: 'user', text: 'Change the title', createdAt: now + 9000 });
    await show();
    expect(summary().textContent).toMatch(/8 sec/);
    expect(container.textContent).toContain('Done');
    await act(async () => summary().click());
    expect(container.querySelectorAll('.om-sa-reasoning-trigger')).toHaveLength(2);
    expect(items().textContent).toMatch(/Finished thinking.*Wrote index.html/);
    await act(async () => thought().click());
    expect(container.querySelector('.om-sa-reasoning-body')?.textContent).toContain('Plan for the timer layout');
  });

  it('follows appended Pilot steps until the reader scrolls up and starts replay at the top', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'scroll', title: 'Timer', model: 'default', reasoning: 'default', permissionMode: 'on-request',
      createdAt: now, updatedAt: now, artifacts: [], approvals: [], engine: 'pilot', intent: 'website', state: 'running',
      messages: [{ id: 'u', role: 'user', text: 'Create a timer', createdAt: now }],
    };
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    const show = async () => act(async () => root!.render(
      <I18nProvider initialLocale="en">
        <ExecutionTimeline {...timelineCallbacks} chat={structuredClone(chat)} busy={chat.state === 'running'} sending={false} />
      </I18nProvider>,
    ));
    const append = () => {
      const id = String(chat.messages.length);
      chat.messages.push({ id, role: 'reasoning', text: id, status: 'completed', createdAt: now + Number(id) });
      return show();
    };
    await append();
    const items = () => container!.querySelector<HTMLDivElement>('.om-sa-work-items')!;
    const summary = () => container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    const list = items();
    let height = 480;
    Object.defineProperties(list, { scrollHeight: { get: () => height }, clientHeight: { value: 240 } });
    const scroll = (top: number) => {
      list.scrollTop = top;
      list.dispatchEvent(new Event('scroll'));
    };
    await append();
    expect(list.scrollTop).toBeGreaterThanOrEqual(240);
    scroll(40);
    height += 60;
    await append();
    expect(list.scrollTop).toBe(40);
    scroll(300);
    height += 60;
    await append();
    expect(list.scrollTop).toBeGreaterThanOrEqual(360);
    chat.state = 'idle';
    chat.messages.push({ id: 'a', role: 'assistant', text: 'Done', createdAt: now + 9000 });
    await show();
    expect(summary().getAttribute('aria-expanded')).toBe('false');
    await act(async () => summary().click());
    expect(items().scrollTop).toBe(0);
    expect(items().querySelectorAll('.om-sa-reasoning-row')).toHaveLength(4);
  });

  it('folds anonymous work in place without swallowing live thinking, progress, results or failures', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'actions', title: 'Check', model: 'default', permissionMode: 'auto', state: 'running',
      createdAt: now, updatedAt: now, artifacts: [], approvals: [], engine: 'pilot', intent: 'coding',
      messages: [{ id: 'u', role: 'user', text: 'Review the project', createdAt: now }],
    };
    const command = (id: string, status: 'running' | 'completed' | 'failed', label = 'Executed command') => ({
      id, role: 'tool' as const, text: 'bash', createdAt: now,
      toolEvent: { callId: id, tool: 'bash', category: 'command' as const, command: 'tool ' + id,
        startedAt: now, label, status, outputPreview: 'output-' + id },
    });
    const thought = { id: 'r', role: 'reasoning' as const, text: 'Next question', status: 'streaming' as const, createdAt: now };
    chat.messages.push(command('a', 'completed'), thought);
    const view = () => <ExecutionTimeline {...timelineCallbacks} chat={structuredClone(chat)} busy sending={false} />;
    await render(view());
    const update = () => act(async () => root!.render(<I18nProvider initialLocale="en">{view()}</I18nProvider>));
    const groups = () => container!.querySelectorAll<HTMLButtonElement>('[data-group-kind="commands"] > button');
    const first = groups()[0]!;
    expect(first?.textContent).toContain('Execution details');
    expect(container!.querySelector('.om-sa-reasoning-body[data-live]')?.textContent).toBe(thought.text);
    chat.messages[2] = { ...thought, status: 'completed' };
    chat.messages.push(command('b', 'running'));
    await update();
    expect(groups()[0]).toBe(first);
    expect(groups()).toHaveLength(1);
    expect(first.textContent).toContain('2');
    expect(first.querySelector('[data-status="running"]')).toBeTruthy();
    expect(container!.textContent).not.toMatch(/tool a|output-a|Next question/);
    await act(async () => first.click());
    const details = container!.querySelector('.om-sa-prep-group-items')!;
    expect(details.textContent).toMatch(/tool a.*Finished thinking.*tool b/);
    await act(async () => details.querySelector<HTMLButtonElement>('.om-sa-reasoning-trigger')!.click());
    expect(details.textContent).toContain(thought.text);
    chat.messages[3] = command('b', 'completed');
    chat.messages.push(command('c', 'completed', 'Inspect release changes'),
      command('d', 'completed'),
      { id: 'note', role: 'assistant', text: 'Checking the preview', phase: 'commentary', createdAt: now },
      command('e', 'failed'), command('f', 'completed'));
    await update();
    expect(first.getAttribute('aria-expanded')).toBe('true');
    expect(first.querySelector('[data-status="running"]')).toBeNull();
    expect(groups()).toHaveLength(3);
    expect(container!.textContent).toMatch(/Inspect release changes.*Checking the preview.*Command failed/);
    expect(container!.textContent).not.toContain('output-e');
  });

  it('keeps failed Pilot work accessible after a manual collapse and hides raw JSON or redundant Kernel v2 enum summaries (OPEND-6920)', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'chat-pilot-digest-clean',
      title: 'Tile Match',
      engine: 'pilot',
      runtimeId: 'service:pilot',
      model: 'vela/claude-sonnet-4-5',
      permissionMode: 'auto',
      state: 'running',
      createdAt: now - 15_000,
      updatedAt: now,
      turnActivity: { phase: 'thinking', startedAt: now - 15_000, updatedAt: now },
      messages: [
        { id: 'u1', role: 'user', text: 'Make a tile match puzzle', createdAt: now - 15_000 },
        {
          id: 'a1',
          role: 'assistant',
          text: 'I will build an original tile-matching game first.',
          phase: 'commentary',
          status: 'completed',
          createdAt: now - 14_000,
        },
        {
          id: 'tool:c1',
          role: 'tool',
          text: 'opendesign_project_write',
          createdAt: now - 12_000,
          toolEvent: {
            callId: 'c1',
            tool: 'opendesign_project_write',
            label: 'Created interactive game project',
            status: 'completed',
            category: 'mcp',
            summary: '{"ok":true,"projectId":"legacy-raw-json"}',
            startedAt: now - 12_000,
            finishedAt: now - 11_000,
            durationMs: 1_000,
          },
        },
        {
          id: 'tool:c2',
          role: 'tool',
          text: 'opendesign_project_write',
          createdAt: now - 10_000,
          toolEvent: {
            callId: 'c2',
            tool: 'opendesign_project_write',
            label: 'Updated game status',
            status: 'completed',
            category: 'mcp',
            summary: 'set_status',
            startedAt: now - 10_000,
            finishedAt: now - 9_500,
            durationMs: 500,
          },
        },
        {
          id: 'tool:check', role: 'tool', text: 'bash', createdAt: now - 9500,
          toolEvent: { callId: 'check', tool: 'bash', label: 'Executed command', category: 'command',
            command: 'ls', status: 'failed', summary: 'shell-output-raw', outputPreview: 'shell-output-raw',
            startedAt: now - 9500, durationMs: 218 },
        },
        {
          id: 'tool:c3',
          role: 'tool',
          text: 'generate_media',
          createdAt: now - 9_000,
          toolEvent: {
            callId: 'c3',
            tool: 'generate_media',
            label: 'Generated image',
            status: 'failed',
            category: 'media',
            summary: '[media_error:quota] Out of credit',
            startedAt: now - 9_000,
            finishedAt: now - 8_500,
            durationMs: 500,
          },
        },
      ],
      artifacts: [],
      approvals: [],
    };

    await render(
      <I18nProvider initialLocale="zh-CN">
        <ExecutionTimeline
          chat={chat}
          busy
          sending={false}
          onOpenArtifactId={vi.fn()}
          onPreviewAttachment={vi.fn()}
          onCopyText={vi.fn()}
          onApprove={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(container!.querySelector('.om-sa-work-items')).toBeTruthy();
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click();
    });
    expect(container!.querySelector('.om-sa-work-items')).toBeNull();
    expect(container!.querySelector('.om-sa-live-digest')).toBeNull();
    expect(container!.querySelector('.om-sa-work-pill')).toBeTruthy();

    // Expanding L2 hides legacy raw JSON and redundant Kernel v2 action summaries, while preserving bracketed errors
    await act(async () => {
      container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click();
    });
    const expanded = container!.querySelector('.om-sa-work-items');
    expect(expanded).not.toBeNull();
    expect(expanded!.textContent).not.toContain('legacy-raw-json');
    expect(expanded!.textContent).not.toContain('set_status');
    expect(expanded!.textContent).toContain('[media_error:quota] Out of credit');
    expect(expanded!.textContent).toContain('命令执行失败');
    expect(expanded!.textContent).not.toContain('shell-output-raw');
    const command = expanded!.querySelector<HTMLElement>('[data-category="command"]')!.closest('button')!;
    await act(async () => command.click());
    expect(expanded!.querySelector('.om-sa-tool-body')?.textContent).toContain('shell-output-raw');
  });

  it('preserves historical failed or stopped Pilot turn outcomes across follow-up turns', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'multi-turn-outcomes', title: 'Outcomes', model: 'default', permissionMode: 'auto', state: 'idle',
      createdAt: now - 30_000, updatedAt: now, artifacts: [], approvals: [], engine: 'pilot', intent: 'coding',
      messages: [
        { id: 'u1', role: 'user', text: 'First attempt', createdAt: now - 30_000, durationMs: 4200, turnOutcome: 'cancelled' },
        { id: 'r1', role: 'reasoning', text: 'Check first', status: 'completed', durationMs: 900, createdAt: now - 29_000 },
        { id: 'a1', role: 'assistant', phase: 'commentary', text: 'Started work', status: 'completed', createdAt: now - 28_000 },
        { id: 'u2', role: 'user', text: 'Second attempt', createdAt: now - 20_000, durationMs: 5100, turnOutcome: 'failed' },
        { id: 'r2', role: 'reasoning', text: 'Check second', status: 'completed', durationMs: 1100, createdAt: now - 19_000 },
        { id: 'a2', role: 'assistant', phase: 'commentary', text: 'Hit error', status: 'completed', createdAt: now - 18_000 },
        { id: 'u3', role: 'user', text: 'Third attempt', createdAt: now - 10_000, durationMs: 3000, turnOutcome: 'completed' },
        { id: 'r3', role: 'reasoning', text: 'Wrap up', status: 'completed', durationMs: 800, createdAt: now - 9_000 },
        { id: 'a3', role: 'assistant', text: 'All done', status: 'completed', createdAt: now - 7_000 },
      ],
    };
    await render(<ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} />);
    const summaries = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-work-summary-btn')].map(el => el.textContent ?? '');
    expect(summaries).toHaveLength(3);
    expect(summaries[0]).toContain('Stopped');
    expect(summaries[0]).not.toContain('Completed');
    expect(summaries[0]).not.toContain('Worked for');
    expect(summaries[1]).toContain('Failed');
    expect(summaries[1]).not.toContain('Completed');
    expect(summaries[1]).not.toContain('Worked for');
    expect(summaries[2]).toContain('Completed');
    expect(summaries[2]).toContain('Worked for');
  });

  it('isolates Pilot file write failure healing by target path and preserves failure attention badge', async () => {
    const now = Date.now();
    const chat: SuperAgentChat = {
      id: 'write-heal', title: 'Writes', model: 'default', permissionMode: 'auto', state: 'idle',
      createdAt: now - 10_000, updatedAt: now, artifacts: [], approvals: [], engine: 'pilot', intent: 'coding',
      messages: [
        { id: 'u1', role: 'user', text: 'Write files', createdAt: now - 10_000, durationMs: 6000, turnOutcome: 'completed' },
        {
          id: 't-fail-a', role: 'tool', text: 'write', createdAt: now - 9_000,
          toolEvent: {
            callId: 'w1', tool: 'write', label: 'Created a.html', category: 'file_write',
            fileOp: { action: 'create', path: 'a.html' }, status: 'failed', startedAt: now - 9_000, durationMs: 200,
          },
        },
        {
          id: 't-ok-b', role: 'tool', text: 'write', createdAt: now - 8_000,
          toolEvent: {
            callId: 'w2', tool: 'write', label: 'Created b.css', category: 'file_write',
            fileOp: { action: 'create', path: 'b.css' }, status: 'completed', startedAt: now - 8_000, durationMs: 150,
          },
        },
        {
          id: 't-fail-c', role: 'tool', text: 'write', createdAt: now - 7_000,
          toolEvent: {
            callId: 'w3', tool: 'write', label: 'Created c.js', category: 'file_write',
            fileOp: { action: 'create', path: 'c.js' }, status: 'failed', startedAt: now - 7_000, durationMs: 120,
          },
        },
        {
          id: 't-ok-c', role: 'tool', text: 'write', createdAt: now - 6_000,
          toolEvent: {
            callId: 'w4', tool: 'write', label: 'Created c.js', category: 'file_write',
            fileOp: { action: 'create', path: 'c.js' }, status: 'completed', startedAt: now - 6_000, durationMs: 110,
          },
        },
        { id: 'a1', role: 'assistant', text: 'Finished', status: 'completed', createdAt: now - 5_000 },
      ],
    };
    await render(<ExecutionTimeline {...timelineCallbacks} chat={chat} busy={false} sending={false} />);
    // Collapsed turn still shows Needs attention because a.html failed and was not retried on the same path.
    expect(container!.querySelector('.om-sa-work-pill')?.textContent).toContain('Needs attention');
    await act(async () => container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.click());
    const rows = [...container!.querySelectorAll('.om-sa-tool-row')].map(el => el.textContent ?? '');
    expect(rows[0]).toContain('Failed · a.html');
    expect(rows[0]).not.toContain('Adjusted parameters and retried automatically');
    expect(rows[1]).toContain('Wrote b.css');
    // Same-path retry c.js heals cleanly without rendering contradictory "Failed · c.js".
    expect(rows[2]).not.toContain('Failed · c.js');
    expect(rows[2]).toContain('Adjusted parameters and retried automatically');
  });

  it('shows Stopped and stops tool spinners for detached-stopped turns and legacy dirty running tools (OPEND-10179)', async () => {
    const now = Date.now();
    const settledChat: SuperAgentChat = {
      id: 'detached-stop-settled',
      title: 'Detached stop',
      model: 'default',
      permissionMode: 'auto',
      state: 'cancelled',
      createdAt: now - 15_000,
      updatedAt: now,
      lastTurnDurationMs: 12_000,
      artifacts: [],
      approvals: [],
      engine: 'pilot',
      intent: 'coding',
      messages: [
        { id: 'u1', role: 'user', text: 'Run sleep 90', createdAt: now - 15_000, durationMs: 12_000, turnOutcome: 'cancelled' },
        {
          id: 'tool:cmd1',
          role: 'tool',
          text: 'Tool result unavailable',
          createdAt: now - 14_000,
          toolEvent: {
            callId: 'cmd1',
            tool: 'bash',
            category: 'command',
            command: 'sleep 90',
            label: 'Tool result unavailable',
            status: 'failed',
            startedAt: now - 14_000,
            finishedAt: now - 3_000,
            durationMs: 11_000,
          },
        },
      ],
    };

    await render(<ExecutionTimeline {...timelineCallbacks} chat={structuredClone(settledChat)} busy={false} sending={false} />);
    const summaryText = () => container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')?.textContent ?? '';
    expect(summaryText()).toContain('Stopped');
    expect(summaryText()).not.toContain('Executing');
    expect(container!.querySelector('.om-sa-work-summary-spinner')).toBeNull();
    expect(container!.querySelector('[data-status="running"]')).toBeNull();
    expect(container!.textContent).toContain('Tool result unavailable');

    // Follow-up turn and reload keep the stopped turn terminal.
    settledChat.state = 'idle';
    settledChat.messages.push(
      { id: 'u2', role: 'user', text: 'Check status', createdAt: now - 1_000, durationMs: 1_000, turnOutcome: 'completed' },
      { id: 'a2', role: 'assistant', text: 'Ready.', status: 'completed', createdAt: now },
    );
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline {...timelineCallbacks} chat={structuredClone(settledChat)} busy={false} sending={false} />
        </I18nProvider>,
      );
    });
    const firstSummary = container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    expect(firstSummary.textContent).toContain('Stopped');
    expect(firstSummary.textContent).not.toContain('Executing');
    expect(container!.querySelector('.om-sa-work-summary-spinner')).toBeNull();
    expect(container!.querySelector('[data-status="running"]')).toBeNull();

    // Defensive guard: legacy dirty persisted turns whose turnOutcome is already cancelled/failed
    // must never render as Executing or keep spinning tool timers.
    const dirtyChat: SuperAgentChat = {
      id: 'detached-stop-dirty',
      title: 'Dirty stopped turn',
      model: 'default',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 30_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      engine: 'pilot',
      intent: 'coding',
      messages: [
        { id: 'u1', role: 'user', text: 'Cancelled with dirty tool', createdAt: now - 30_000, durationMs: 8_000, turnOutcome: 'cancelled' },
        {
          id: 'tool:dirty-cmd',
          role: 'tool',
          text: 'bash',
          createdAt: now - 29_000,
          toolEvent: {
            callId: 'dirty-cmd',
            tool: 'bash',
            category: 'command',
            command: 'sleep 90',
            label: 'Executed command',
            status: 'running',
            startedAt: now - 29_000,
          },
        },
        { id: 'u2', role: 'user', text: 'Failed with dirty tool', createdAt: now - 20_000, durationMs: 4_000, turnOutcome: 'failed' },
        {
          id: 'tool:dirty-write',
          role: 'tool',
          text: 'write',
          createdAt: now - 19_000,
          toolEvent: {
            callId: 'dirty-write',
            tool: 'write',
            category: 'file_write',
            label: 'Created index.html',
            fileOp: { action: 'create', path: 'index.html' },
            status: 'running',
            startedAt: now - 19_000,
          },
        },
        { id: 'u3', role: 'user', text: 'Follow up', createdAt: now - 5_000, durationMs: 2_000, turnOutcome: 'completed' },
        { id: 'a3', role: 'assistant', text: 'Done', status: 'completed', createdAt: now - 3_000 },
      ],
    };
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline {...timelineCallbacks} chat={dirtyChat} busy={false} sending={false} />
        </I18nProvider>,
      );
    });
    const summaries = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-work-summary-btn')].map(el => el.textContent ?? '');
    expect(summaries).toHaveLength(2);
    expect(summaries[0]).toContain('Stopped');
    expect(summaries[0]).not.toContain('Executing');
    expect(summaries[1]).toContain('Failed');
    expect(summaries[1]).not.toContain('Executing');
    expect(container!.querySelector('.om-sa-work-summary-spinner')).toBeNull();
    expect(container!.querySelector('[data-status="running"]')).toBeNull();

    // Collapsing a legacy dirty cancelled turn also surfaces the Needs attention badge consistently.
    const dirtySummaryButtons = [...container!.querySelectorAll<HTMLButtonElement>('.om-sa-work-summary-btn')];
    await act(async () => dirtySummaryButtons[0]!.click());
    expect(dirtySummaryButtons[0]!.querySelector('.om-sa-work-pill')?.textContent).toContain('Needs attention');

    // Legacy non-last historical turn without turnOutcome (e.g. interrupted turn followed by a new completed turn)
    // and single-turn idle chats must never stay stuck on Executing or spin tool timers.
    const legacyNoOutcomeChat: SuperAgentChat = {
      id: 'detached-stop-legacy-no-outcome',
      title: 'Legacy no outcome',
      model: 'default',
      permissionMode: 'auto',
      state: 'idle',
      createdAt: now - 40_000,
      updatedAt: now,
      artifacts: [],
      approvals: [],
      engine: 'pilot',
      intent: 'coding',
      messages: [
        { id: 'legacy-u1', role: 'user', text: 'Interrupted legacy turn', createdAt: now - 40_000 },
        {
          id: 'tool:legacy-cmd',
          role: 'tool',
          text: 'bash',
          createdAt: now - 39_000,
          toolEvent: {
            callId: 'legacy-cmd',
            tool: 'bash',
            category: 'command',
            command: 'sleep 90',
            label: 'Executed command',
            status: 'running',
            startedAt: now - 39_000,
          },
        },
        { id: 'legacy-u2', role: 'user', text: 'Follow up after interruption', createdAt: now - 10_000, durationMs: 2_000, turnOutcome: 'completed' },
        { id: 'legacy-a2', role: 'assistant', text: 'All good now.', status: 'completed', createdAt: now - 8_000 },
      ],
    };
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline {...timelineCallbacks} chat={legacyNoOutcomeChat} busy={false} sending={false} />
        </I18nProvider>,
      );
    });
    const legacySummaryBtn = container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!;
    expect(legacySummaryBtn.textContent).not.toContain('Executing');
    expect(container!.querySelector('.om-sa-work-summary-spinner')).toBeNull();
    expect(container!.querySelector('[data-status="running"]')).toBeNull();
    await act(async () => legacySummaryBtn.click());
    expect(legacySummaryBtn.querySelector('.om-sa-work-pill')?.textContent).toContain('Needs attention');

    const singleIdleLegacyChat: SuperAgentChat = {
      ...legacyNoOutcomeChat,
      id: 'detached-stop-single-idle-legacy',
      messages: [
        { id: 'single-u1', role: 'user', text: 'Interrupted legacy turn', createdAt: now - 40_000 },
        legacyNoOutcomeChat.messages[1]!,
      ],
    };
    await act(async () => {
      root!.render(
        <I18nProvider initialLocale="en">
          <ExecutionTimeline {...timelineCallbacks} chat={singleIdleLegacyChat} busy={false} sending={false} />
        </I18nProvider>,
      );
    });
    expect(container!.querySelector<HTMLButtonElement>('.om-sa-work-summary-btn')!.textContent).not.toContain('Executing');
    expect(container!.querySelector('.om-sa-work-summary-spinner')).toBeNull();
    expect(container!.querySelector('[data-status="running"]')).toBeNull();
  });
});
