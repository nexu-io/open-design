import { act, createElement, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CanvasDocument, ProjectMetadata } from '@shared/types';
import { api } from '@/api/client';
import { workflowJob } from '@/api/cloudJobs';
import { getTranslations } from '@/i18n';
import { videoRecoveryNotice } from '@/store/videoRecovery';
import { VideoNode } from '@/components/canvas/nodes/VideoNode';
import { TaskQueuePopover } from '@/components/chrome/TaskQueuePopover';
import { AdaptProductionStage } from '@/components/remake/AdaptProductionStage';
import { projectCanvasTaskState } from '@/store/taskQueueEngine';
import { initializeStore, useAppStore } from '@/store/useAppStore';
import { recoverVideoOrder, type WorkflowActionContext } from '@/store/workflowActions';

vi.mock('@/components/canvas/nodes/NodeFrame', () => ({ NodeFrame: ({ children }: { children: React.ReactNode }) => children }));
vi.mock('open-design-ui/popover', async importOriginal => ({
  ...await importOriginal<typeof import('open-design-ui/popover')>(), PopoverTitle: 'h2',
}));

const errorCode = 'UPSTREAM_REQUEST_STATE_UNKNOWN';
const upstreamTaskId = 'vwt_paid';
const nodeId = 'adapt-shot-1-vid';
const job = workflowJob({
  projectId: 'p', canvasId: 'c', id: 'j', nodeId, status: 'failed', errorCode, upstreamTaskId,
  upstreamStatus: 'needs_reconciliation',
});
const project = { id: 'p', name: 'Test', entities: [] } as unknown as ProjectMetadata;
const node = {
  id: nodeId, type: 'video', position: { x: 0, y: 0 },
  data: { label: 'Shot', status: 'error', nodeType: 'video', lastJobId: 'j', errorCode },
} as const;
const canvas = { projectId: 'p', id: 'c', nodes: [node], edges: [], revision: '1' } as CanvasDocument;
const pushToast = vi.fn();
let mount: ReturnType<typeof initializeStore>;
let root: Root;
const button = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  mount = initializeStore({ get: () => null, set() {} });
  mount.setLocale('zh-CN');
  const accountStatus = { signedIn: false };
  useAppStore.setState({
    activeCanvasId: 'c', activeProjectId: 'p', jobs: [job], getActiveProject: () => project,
    canvases: { 'p:c': canvas }, getActiveCanvas: () => canvas, bootstrapped: true, accountStatus,
    refreshAccount: async () => accountStatus, refreshProjects: vi.fn(), pushToast,
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  act(() => root.unmount());
  await mount.dispose();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  pushToast.mockClear();
});

it('treats each uncertainty signal independently across mixed worker and Studio versions', () => {
  const original = { id: 'j', taskId: upstreamTaskId };
  const copy = getTranslations('en-US').videoRecovery;
  for (const fields of [{ errorCode }, { upstreamPhase: 'needs_reconciliation' }, { safeToRetry: false }]) {
    expect(videoRecoveryNotice(copy, { status: 'failed', ...fields }, original)).toBe(copy.uncertain(upstreamTaskId));
  }
  expect(videoRecoveryNotice(copy, { status: 'failed' }, { ...original, errorCode })).toBe(copy.uncertain(upstreamTaskId));
  expect(videoRecoveryNotice(copy, { status: 'failed', upstreamStatus: 'succeeded' }, original)).toBe(copy.succeeded(upstreamTaskId));
  for (const upstreamStatus of ['failed', 'cancelled', 'expired']) {
    expect(videoRecoveryNotice(copy, { status: 'pending', upstreamStatus }, original)).toBe(copy.ended(upstreamTaskId));
    expect(videoRecoveryNotice(copy, { status: 'pending', upstreamStatus, upstreamPhase: 'needs_reconciliation' }, original))
      .toBe(copy.uncertain(upstreamTaskId));
  }
  expect(videoRecoveryNotice(copy, { status: 'failed' }, original)).toBeUndefined();
  expect(videoRecoveryNotice(copy, { status: 'saved' }, { ...original, errorCode })).toBeUndefined();
});

it.each([
  ['running', 'needs_reconciliation', '结果待核查'],
  ['succeeded', 'completed', '已在云端成功生成视频'],
])('preserves %s diagnostics from the client through workflow and Adapt checks', async (upstreamStatus, upstreamPhase, message) => {
  const result = { status: 'failed', upstreamTaskId, upstreamStatus, upstreamPhase, errorCode, safeToRetry: false };
  const request = vi.fn(async (_url: string, _init: RequestInit) => Response.json(result));
  vi.stubGlobal('fetch', request);
  expect(await api.recoverVideoOrder('p', 'j')).toEqual(result);
  const context = { store: useAppStore, flushBeforeMutation: async () => true } as unknown as WorkflowActionContext;
  await recoverVideoOrder(context, 'j');
  expect(pushToast).toHaveBeenCalledWith(expect.stringContaining(message), 'warning');
  expect(pushToast.mock.calls[0][0]).toContain(upstreamTaskId);
  pushToast.mockClear();

  vi.spyOn(api, 'getCanvas').mockResolvedValue(canvas);
  vi.spyOn(api, 'listJobs').mockResolvedValue([job]);
  vi.spyOn(api, 'getProject').mockResolvedValue({ project });
  const props = {
    workflow: { projectId: 'p', canvasId: 'c', characters: [], scenes: [], shots: [{ title: 'Shot', durationSec: 5 }] },
    onSettings: vi.fn(), onOpenCanvas: vi.fn(), onOpenStoryboard: vi.fn(), onCopyBrief: vi.fn(), copiedBrief: false,
  } as ComponentProps<typeof AdaptProductionStage>;
  await act(async () => root.render(createElement(AdaptProductionStage, props)));
  await act(async () => button('adapt-recover-video').click());
  expect(pushToast).toHaveBeenCalledWith(expect.stringContaining(message), 'warning');
  expect(pushToast.mock.calls[0][0]).toContain(upstreamTaskId);
  expect(document.body.textContent + pushToast.mock.calls.flat().join('')).not.toMatch(/安全重拍|可重新拍摄|已确认未成功/);
  expect(request).toHaveBeenCalledTimes(3);
  for (const [url, init] of request.mock.calls) {
    expect(url).toMatch(/\/projects\/p\/video-orders\/j\/recover$/);
    expect(init.method).toBe('POST');
  }
});

it('checks by job ID when a live failure arrives before the diagnostic snapshot or AMR never returned an ID', async () => {
  useAppStore.setState({ jobs: [{ ...job, upstreamTaskId: undefined, upstreamStatus: undefined }] });
  const inspect = vi.spyOn(api, 'recoverVideoOrder').mockResolvedValue({
    status: 'failed', errorCode, upstreamTaskId: null, safeToRetry: false, canvas,
  });
  const applyRemoteCanvas = vi.fn();
  const context = { store: useAppStore, flushBeforeMutation: async () => true, applyRemoteCanvas } as unknown as WorkflowActionContext;
  useAppStore.setState({ recoverVideoOrder: id => recoverVideoOrder(context, id) });
  await act(async () => root.render(createElement(VideoNode, node as ComponentProps<typeof VideoNode>)));
  await act(async () => button('check-video-task').click());
  expect(inspect).toHaveBeenCalledWith('p', 'j');
  expect(pushToast).toHaveBeenCalledWith(expect.stringContaining('原订单（j）结果待核查'), 'warning');
  expect(applyRemoteCanvas).not.toHaveBeenCalled();
});

it('keeps the original task reachable from both the failed video node and the queue without a desktop order', async () => {
  const check = vi.fn();
  useAppStore.setState({ recoverVideoOrder: check });
  await act(async () => root.render(createElement(VideoNode, node as ComponentProps<typeof VideoNode>)));
  expect(document.body.textContent).toContain(upstreamTaskId);
  expect(button('check-video-task').textContent).toBe('查询旧单');
  await act(async () => button('check-video-task').click());
  const projection = projectCanvasTaskState({ projectId: 'p', canvasId: 'c', canvas, jobs: [job], locale: 'zh-CN' });
  await act(async () => root.render(createElement(TaskQueuePopover, {
    project, activeCanvasId: 'c', loadedCanvases: { 'p:c': canvas }, jobs: [job], projection,
    agentTasks: [], locale: 'zh-CN', isZh: true, workspaceReadOnly: false, agentTasksHeading: '', stopTaskLabel: '', onClose: vi.fn(),
  })));
  expect(button('recover-video-order').textContent).toBe('查询旧单');
  await act(async () => button('recover-video-order').click());
  expect(check.mock.calls).toEqual([['j'], ['j']]);
});
