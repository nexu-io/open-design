import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { api } from '../../web/src/api/client';
import { ProviderSetupModal } from '../../web/src/components/modals/ProviderSetupModal';
import { switchWorkspace } from '../../web/src/api/cloud';
import { initializeStore, useAppStore } from '../../web/src/store/useAppStore';
import { InteractiveHubComposer } from '../../web/src/components/interactive/InteractiveHubComposer';
import { InteractiveHubView, ScriptImport } from '../../web/src/components/interactive/InteractiveHubView';
import { ScriptImportDialog } from '../../web/src/components/interactive/ScriptImportDialog';
import { ExportJobActions } from '../../web/src/components/common/ExportJobActions';
import { launchCloudPrompt } from '../../web/src/components/home/cloudLaunch';

vi.mock('../../web/src/components/home/cloudLaunch', () => ({ launchCloudPrompt: vi.fn() }));
let container: HTMLElement;
let root: Root;
let app: ReturnType<typeof initializeStore>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  app = initializeStore({ get: () => null, set() {} });
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  app.dispose();
  switchWorkspace();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function mount(workspace: string) {
  act(() => root.render(null));
  switchWorkspace(workspace);
  act(() => root.render(createElement(MemoryRouter, {}, createElement(InteractiveHubComposer, {
    zh: false, busy: false, setCreating() {}, onImport() {},
  }))));
}
function select(file: File) {
  const input = container.querySelector('input[type=file]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [file] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

it('restores only the original workspace draft and ignores a stale success after remount', async () => {
  const ack = Promise.withResolvers<void>();
  vi.mocked(launchCloudPrompt).mockImplementationOnce(async options => { await ack.promise; options.onSuccess(); })
    .mockImplementationOnce(async options => options.onSuccess());
  mount('first');
  const textarea = () => container.querySelector('textarea')!;
  const send = () => container.querySelector<HTMLButtonElement>('[data-testid="interactive-composer-launch"]')!.click();
  const file = new File(['opening'], 'opening.txt', { type: 'text/plain' });
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(textarea(), 'Mystery');
    textarea().dispatchEvent(new Event('input', { bubbles: true }));
  });
  act(() => select(file));
  act(send);
  expect(launchCloudPrompt).toHaveBeenCalledWith(expect.objectContaining({ prompt: 'Mystery', files: [file] }));
  mount('second');
  expect(textarea().value).toBe('');
  expect(container.textContent).not.toContain(file.name);
  mount('first');
  expect(textarea().value).toBe('Mystery');
  expect(container.textContent).toContain(file.name);
  await act(async () => ack.resolve());
  await act(async () => send());
  expect(vi.mocked(launchCloudPrompt).mock.calls[1][0].files![0]).toBe(file);
  mount('first');
  expect(textarea().value).toBe('');
  expect(container.textContent).not.toContain(file.name);
});

it('marks composer settings as active only while open', () => {
  mount('settings');
  const trigger = container.querySelector<HTMLButtonElement>('.otv-composer-settings-btn')!;
  act(() => trigger.click());
  expect(trigger.classList.contains('is-open')).toBe(true);
  const panel = document.querySelector<HTMLElement>('[data-slot="popover"]')!;
  const control = panel.querySelector<HTMLElement>('button')!;
  act(() => control.focus());
  act(() => control.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  expect(trigger.classList.contains('is-open')).toBe(false);
});

it.each([true, false])('rejects invalid scripts before reading their contents (zh=%s)', async zh => {
  act(() => root.render(createElement(ScriptImport, { zh, busy: false, onImport() {} })));
  for (const [name, size, type] of [['scene.pdf', 10, 'application/pdf'], ['scene.md', 50 * 1024 * 1024 + 1, ''],
    ['scene.txt', 20, 'image/png']] as const) {
    const text = vi.fn(async () => 'not a script');
    await act(async () => select({ name, size, type, text } as File));
    expect(text).not.toHaveBeenCalled();
    expect(container.querySelector('[role=alert]')?.textContent).toMatch(zh ? /文件|剧本/ : /script|file/i);
  }
  await act(async () => select({ name: 'scene.MD', size: 2 * 1024 * 1024, type: 'text/markdown', text: async () => 'Scene' } as File));
  expect(container.querySelector('textarea')!.value).toBe('Scene');
  expect(container.querySelector('[role=alert]')).toBeNull();
});

it('disables creation in read-only workspaces while keeping template browsing available', async () => {
  switchWorkspace('viewer');
  useAppStore.setState({ accountStatus: { signedIn: true, mode: 'opendesign', workspaceRole: 'viewer' } });
  await act(async () => root.render(createElement(MemoryRouter, {}, createElement(InteractiveHubView))));
  const button = (id: string) => container.querySelector<HTMLButtonElement>(`[data-testid="interactive-${id}"]`)!;
  for (const id of ['create-blank', 'open-canvas', 'open-script-dialog', 'composer-launch']) {
    expect(button(id).disabled, id).toBe(true);
  }
  expect(container.querySelector<HTMLButtonElement>('button[data-testid^="interactive-template-"]')!.disabled).toBe(true);
  expect(button('refresh-templates').disabled).toBe(false);
});

function Setup() {
  const modal = useAppStore(state => state.modal);
  return modal?.kind === 'provider-setup' ? createElement(ProviderSetupModal, { pendingAction: modal.pendingAction }) : null;
}

it('resumes only the failed file from the composer after dismissing provider setup', async () => {
  switchWorkspace();
  const create = vi.spyOn(api, 'createProject').mockImplementation(async input => ({
    project: { ...input, id: 'p', activeCanvasId: 'c', canvases: [{ id: 'c' }] }, canvas: { id: 'c' },
  }));
  const upload = vi.spyOn(api, 'uploadAsset').mockImplementation(async (_, file) => {
    if (upload.mock.calls.length === 2) throw Error('offline');
    return { name: file.name };
  });
  const start = vi.fn(async () => true);
  useAppStore.setState({
    bootstrapped: true, accountStatus: { signedIn: false, mode: 'opendesign' },
    providers: [{ id: 'od', kind: 'opendesign-account', enabled: true }],
    loadSessions: async () => {}, refreshProjectAssets: async () => {}, startAgentTurn: start,
  });
  act(() => root.render(createElement(MemoryRouter, {}, createElement(InteractiveHubComposer, {
    zh: false, busy: false, setCreating() {}, onImport() {},
  }), createElement(Setup))));
  const files = ['opening.txt', 'ending.txt'].map(name => new File(['story'], name, { type: 'text/plain' }));
  for (const file of files) act(() => select(file));
  const send = () => container.querySelector<HTMLButtonElement>('[data-testid="interactive-composer-launch"]')!.click();
  await act(async () => send());
  expect(useAppStore.getState().modal?.kind).toBe('provider-setup');
  act(() => useAppStore.setState({
    accountStatus: { signedIn: true, mode: 'opendesign' }, modelsStatus: 'ready', modelsLoaded: true,
    models: [{ id: 'od-text', displayName: 'Text', providerId: 'od', modality: 'text', providerKind: 'opendesign-account' }],
  }));
  await act(async () => document.querySelector<HTMLButtonElement>('[data-testid="provider-setup-continue-btn"]')!.click());
  expect(upload).toHaveBeenCalledTimes(2);
  expect(start).not.toHaveBeenCalled();
  act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(document.querySelector('[role=dialog]')).toBeNull();
  expect(container.textContent).toContain(files[0].name);
  await act(async () => send());
  expect.soft(create).toHaveBeenCalledTimes(1);
  expect.soft(upload.mock.calls.map(([id, file]) => [id, file.name])).toEqual([
    ['p', 'opening.txt'], ['p', 'ending.txt'], ['p', 'ending.txt'],
  ]);
  expect(start).toHaveBeenCalledTimes(1);
  expect(start.mock.calls[0][2].attachments).toEqual(files.map(file => ({ name: file.name })));
  expect(container.textContent).not.toContain(files[0].name);
});

it.each([true, false])('OPEND-9054: ScriptImportDialog displays format and 2 MB limits with non-empty file accept (zh=%s)', zh => {
  act(() => root.render(createElement(ScriptImportDialog, { zh, busy: false, onClose() {}, onImport() {} })));
  const fileInput = document.querySelector<HTMLInputElement>('[data-testid="interactive-script-file"]');
  expect(fileInput).not.toBeNull();
  expect(fileInput?.getAttribute('accept')).toBe('.txt,.md,.markdown,text/plain,text/markdown');
  const hint = document.querySelector('[data-testid="interactive-script-file-hint"]')?.textContent ?? '';
  expect(hint).toContain('.txt');
  expect(hint).toContain('.md');
  expect(hint).toContain('2 MB');
});

it('OPEND-9126: ExportJobActions queries cloud stitch status route instead of unmounted /jobs/:id', async () => {
  switchWorkspace('ws-cloud-1');
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    return new Response(JSON.stringify({
      job: { id: 'otvc85-fixture', projectId: 'fixture', canvasId: 'c1', nodeId: 'ed-1', kind: 'stitch', status: 'error', progress: 0 },
      result: { downloadName: 'retry-cut.mp4', exportOptions: { nodeId: 'ed-1', downloadName: 'retry-cut.mp4' } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  await act(async () => {
    root.render(createElement(ExportJobActions, {
      job: {
        id: 'otvc85-fixture',
        projectId: 'fixture',
        canvasId: 'c1',
        nodeId: 'ed-1',
        kind: 'stitch',
        status: 'error',
        progress: 0,
        startedAt: '2026-12-25T04:00:00.000Z',
        finishedAt: '2026-12-25T04:01:00.000Z',
      },
    }));
  });
  expect(urls.length).toBeGreaterThan(0);
  expect(urls.every(u => !/\/jobs\/otvc85-fixture/.test(u))).toBe(true);
  expect(urls.some(u => u.includes('/projects/fixture/canvases/c1/stitch/otvc85-fixture'))).toBe(true);
});

it('OPEND-9126: reloaded editor-targeted cloud stitch row retains kind=stitch through workflowJob and queries stitch route', async () => {
  const { workflowJob } = await import('../../web/src/api/cloudJobs');
  switchWorkspace('ws-cloud-reload');
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    return new Response(JSON.stringify({
      job: { id: 'ed-stitch-9126', projectId: 'fixture', canvasId: 'c1', nodeId: 'editor-node-1', kind: 'stitch', status: 'error', progress: 0 },
      result: { exportOptions: { nodeId: 'editor-node-1' } },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  const reloadedJob = workflowJob({
    id: 'ed-stitch-9126',
    projectId: 'fixture',
    canvasId: 'c1',
    nodeId: 'editor-node-1',
    kind: 'stitch',
    status: 'failed',
    upstreamTaskId: 'media:ed-stitch-9126',
    createdAt: '2026-12-25T04:00:00.000Z',
  });
  expect(reloadedJob.kind).toBe('stitch');
  expect(reloadedJob.nodeId).toBe('editor-node-1');
  await act(async () => {
    root.render(createElement(ExportJobActions, { job: reloadedJob }));
  });
  expect(urls.some(u => u.includes('/projects/fixture/canvases/c1/stitch/ed-stitch-9126'))).toBe(true);
  expect(urls.every(u => !/\/jobs\/ed-stitch-9126/.test(u))).toBe(true);
});
