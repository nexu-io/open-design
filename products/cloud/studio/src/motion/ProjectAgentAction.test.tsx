// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { ProjectAgentAction } from './ProjectAgentAction';
import * as motionBridge from './superAgentMotionBridge';

const state = vi.hoisted(() => ({
  projectId: 'project-a', statusProjectId: 'project-a', sessionId: 'session-a', rendering: false, workspaceBusy: false, restoring: false, writeBlockedReason: '',
  cloud: false, externalAgentSetup: true, retrying: false,
  save: vi.fn<() => Promise<void>>(), connect: vi.fn(), openInSuperAgent: vi.fn(),
  info: { name: 'OpenMotion', previewUrl: 'http://127.0.0.1:4567', dataDirectory: '/fixture/workspace',
    transport: { env: { SECRET: 'must-not-copy' } } },
}));
vi.mock('../utils/cloudRuntime', async importOriginal => ({
  ...await importOriginal<typeof import('../utils/cloudRuntime')>(),
  useCloudDisklessMode: () => state.cloud,
}));
vi.mock('../utils/cloudFeatures', () => ({ useExternalAgentSetupAvailable: () => state.externalAgentSetup }));
vi.mock('../contexts/StudioContext', () => ({ useStudioShellContext: () => ({
  projectId: state.projectId, waitForPendingDomEditSaves: state.save, writeBlockedReason: state.writeBlockedReason,
}) }));
vi.mock('./MotionHistoryState', () => ({ useMotionHistoryOperation: () => ({ busy: state.restoring }) }));
vi.mock('./WorkspaceChromeContext', () => ({ useWorkspaceChrome: () => ({
  workspace: { busy: state.workspaceBusy, status: { projectId: state.statusProjectId, sessionId: state.sessionId }, projects: [{ id: state.projectId, title: `Title ${state.projectId}` }] },
  switchingDisabled: state.rendering || state.workspaceBusy || state.restoring || Boolean(state.writeBlockedReason), openConnections: state.connect,
  openInSuperAgent: state.openInSuperAgent,
}) }));
vi.mock('./useIntegrationInfo', () => ({ useIntegrationInfo: () => ({ info: state.retrying ? null : state.info, failed: state.retrying, retrying: state.retrying, retry: vi.fn() }) }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find(node => (node.getAttribute('aria-label') || node.textContent?.trim()) === name)!;
const render = () => act(async () => root.render(<I18nProvider initialLocale="en"><ProjectAgentAction /></I18nProvider>));
beforeEach(async () => {
  state.projectId = state.statusProjectId = 'project-a'; state.sessionId = 'session-a'; state.rendering = state.restoring = state.workspaceBusy = false; state.writeBlockedReason = '';
  state.cloud = false; state.externalAgentSetup = true; state.retrying = false;
  state.save.mockReset().mockResolvedValue(); state.connect.mockReset(); state.openInSuperAgent.mockReset();
  const host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  await render();
});
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.restoreAllMocks(); });
async function open() { await act(async () => button('MCP').click()); }

it('shows a busy retry in the project MCP popover during discovery', async () => {
  state.retrying = true;
  await open();
  expect(button('Retry').disabled).toBe(true);
  expect(button('Retry').getAttribute('aria-busy')).toBe('true');
  expect(button('Copy instruction').disabled).toBe(true);
});

it.each([true, false])('uses an icon only in the cloud Agent and attaches without sending (cloud=%s)', async cloud => {
  state.cloud = cloud;
  vi.spyOn(motionBridge, 'getSuperAgentMotionEmbedConfig').mockReturnValue({
    enabled: true, token: 'test', projectListInitiallyCollapsed: true,
  });
  const attach = vi.spyOn(motionBridge, 'requestMotionAttachToSuperAgent').mockImplementation(() => {});
  await render();
  const action = button(cloud ? 'Add the element to the chat for editing' : 'Attach to chat');
  expect(action.textContent?.trim()).toBe(cloud ? '' : 'Attach to chat');
  expect(Boolean(action.querySelector('svg'))).toBe(cloud);
  await act(async () => action.click());
  expect(attach).toHaveBeenCalledTimes(1);
  expect(attach).toHaveBeenCalledWith({ mode: 'selection', sendImmediately: false });
  state.writeBlockedReason = 'read-only';
  await render();
  expect(action.disabled).toBe(true);
  await act(async () => action.click());
  expect(attach).toHaveBeenCalledTimes(1);
});

it('waits for saves and copies the exact project and workspace without credentials', async () => {
  let finish!: () => void;
  state.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await open();
  await act(async () => button('Copy instruction').click());
  expect(copy).not.toHaveBeenCalled();
  await act(async () => finish());
  const prompt = copy.mock.calls[0][0];
  expect(prompt).toContain('Project ID: project-a');
  expect(prompt).toContain('/fixture/workspace');
  expect(prompt).toContain('http://127.0.0.1:4567/#project/project-a');
  expect(prompt).toMatch(/^Project: Title project-a\nProject ID: project-a/);
  expect(prompt).toContain('Read the latest content first');
  expect(prompt).toContain('preserving existing content and edit history');
  expect(prompt).not.toContain('must-not-copy');
  expect(document.querySelector('.motion-feedback-layer')?.textContent).toContain('Instruction copied');
});

it('finishes copying when the popover is dismissed during a pending save', async () => {
  let finish!: () => void;
  state.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await open();
  await act(async () => button('Copy instruction').click());
  await act(async () => button('Close').click());
  expect(button('MCP').getAttribute('aria-expanded')).toBe('false');
  expect(copy).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('Project ID: project-a'));
  expect(document.querySelector('.motion-feedback-layer')?.textContent).toContain('Instruction copied');
});

it('reopens the dismissed panel when copying fails so the fallback is visible', async () => {
  let finish!: () => void;
  state.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
  await open();
  await act(async () => button('Copy instruction').click());
  await act(async () => button('Close').click());
  expect(button('MCP').getAttribute('aria-expanded')).toBe('false');
  await act(async () => finish());
  expect(button('MCP').getAttribute('aria-expanded')).toBe('true');
  const fallback = document.querySelector('textarea')!;
  expect(fallback.value).toContain('Project ID: project-a');
  expect(fallback.closest('[hidden], [aria-hidden="true"]')).toBeNull();
});

it('does not copy when saving fails', async () => {
  state.save.mockRejectedValue(new Error('Conflict'));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await open(); await act(async () => button('Copy instruction').click());
  expect(copy).not.toHaveBeenCalled();
  expect(document.querySelector('.motion-feedback-layer')?.textContent).toContain('Could not save the project');
});

it('offers the same instruction for manual copying when the clipboard is unavailable', async () => {
  vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('Denied'));
  await open(); await act(async () => button('Copy instruction').click());
  expect(document.querySelector('textarea')?.value).toContain('Project ID: project-a');
  expect(document.querySelector('.motion-feedback-layer')?.textContent).toContain('Could not copy');
});

it('cancels an unfinished handoff when the project changes', async () => {
  let finish!: () => void;
  state.save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  await open(); await act(async () => button('Copy instruction').click());
  state.projectId = state.statusProjectId = 'project-b'; await render();
  await act(async () => finish());
  expect(copy).not.toHaveBeenCalled();
  await open();
  expect(document.body.textContent).toContain('Title project-b');
});

it('opens during export and copies the current project while switching is disabled', async () => {
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
  state.rendering = true; await render(); await open();
  expect(button('MCP').getAttribute('aria-expanded')).toBe('true');
  await act(async () => button('Copy instruction').click());
  expect(state.save).toHaveBeenCalledOnce();
  expect(copy).toHaveBeenCalledWith(expect.stringContaining('Project ID: project-a'));
});

it.each([
  { statusProjectId: 'another-project' }, { workspaceBusy: true }, { restoring: true }, { writeBlockedReason: 'Conflict' },
])('keeps help available and blocks copying when the project is unavailable (%o)', async (change) => {
  Object.assign(state, change); await render(); await open();
  expect(button('Copy instruction').disabled).toBe(true);
  await act(async () => button('Connection help').click());
  expect(state.connect).toHaveBeenCalledOnce();
  expect(state.save).not.toHaveBeenCalled();
});

it('opens the existing connection guide without starting an Agent', async () => {
  await open(); await act(async () => button('Connection help').click());
  expect(state.connect).toHaveBeenCalledOnce();
  expect(state.save).not.toHaveBeenCalled();
});

it('copies cloud Streamable HTTP MCP endpoint and /install.md guide instead of /connect/guide', async () => {
  const previousInfo = state.info;
  state.info = {
    name: 'OpenMotion',
    previewUrl: 'https://motion.example.com',
    dataDirectory: 'workspace:ws-cloud-example',
    transport: {
      type: 'streamable-http',
      url: 'https://motion.example.com/mcp',
      auth: { mode: 'oidc', oauth2: true, pat: true },
    } as never,
  };
  try {
    const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    await render();
    await open();
    await act(async () => button('Copy instruction').click());
    const prompt = copy.mock.calls[0][0];
    expect(prompt).toContain('MCP endpoint: https://motion.example.com/mcp');
    expect(prompt).toContain('Connection guide: https://motion.example.com/install.md');
    expect(prompt).not.toContain('/connect/guide');
    expect(prompt).toContain('skip generic template onboarding');
  } finally {
    state.info = previousInfo;
  }
});

it('opens the current Motion project in Super Agent on cloud when external MCP setup is unavailable', async () => {
  state.externalAgentSetup = false;
  await render();
  const askButton = button('Ask Agent');
  expect(askButton).toBeTruthy();
  await act(async () => {
    askButton.click();
    await Promise.resolve();
  });
  expect(state.save).toHaveBeenCalledOnce();
  expect(state.openInSuperAgent).toHaveBeenCalledWith({
    prompt: '',
    mode: 'motion',
    title: 'Title project-a',
    initialArtifact: {
      id: 'motion:project-a',
      kind: 'motion-project',
      title: 'Title project-a',
      projectId: 'project-a',
      sessionId: 'session-a',
    },
    attachments: [
      {
        id: 'project-a',
        kind: 'motion-project',
        title: 'Title project-a',
      },
    ],
  });
});

it('aborts Ask Agent handoff when the active project changes while pending saves flush', async () => {
  state.externalAgentSetup = false;
  let resolveSave!: () => void;
  state.save = vi.fn(() => new Promise<void>(resolve => {
    resolveSave = resolve;
  }));
  state.openInSuperAgent = vi.fn();

  await render();
  const askButton = button('Ask Agent');
  expect(askButton).toBeTruthy();

  await act(async () => {
    askButton.click();
  });

  state.projectId = 'project-b';
  state.statusProjectId = 'project-b';
  await render();

  await act(async () => {
    resolveSave();
    await Promise.resolve();
  });

  expect(state.openInSuperAgent).not.toHaveBeenCalled();
});

it('explains why Ask Agent is disabled via tooltip when project writes are blocked', async () => {
  state.externalAgentSetup = false;
  state.writeBlockedReason = 'Super Agent is updating this project. Editing is locked until the run finishes.';
  await render();
  const askButton = button('Ask Agent');
  expect(askButton.disabled).toBe(true);
  const triggerWrap = askButton.parentElement!;
  await act(async () => {
    triggerWrap.dispatchEvent(new PointerEvent('pointerenter', { bubbles: false, composed: true }));
    triggerWrap.dispatchEvent(new MouseEvent('mouseenter', { bubbles: false, composed: true }));
    triggerWrap.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, composed: true }));
    await new Promise(resolve => setTimeout(resolve, 220));
  });
  expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(
    'Super Agent is updating this project. Editing is locked until the run finishes.',
  );
});
