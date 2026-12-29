import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Popover } from 'open-design-ui/popover';

vi.mock('@xyflow/react', () => ({
  Handle: () => null,
  Position: { Left: 'left', Right: 'right', Top: 'top', Bottom: 'bottom' },
  useStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({
      transform: [0, 0, 1],
      edges: [],
      connection: { inProgress: false },
      nodeLookup: new Map(),
    }),
  useUpdateNodeInternals: () => () => {},
}));

import { SETTLED_MEDIA_PERSIST_FAILED, type TaskQueueJob } from '../../web/src/api/cloudJobs';
import { NodeFrame } from '../../web/src/components/canvas/nodes/NodeFrame';
import { TaskQueuePopover } from '../../web/src/components/chrome/TaskQueuePopover';
import { projectCanvasTaskState } from '../../web/src/store/taskQueueEngine';
import { initializeStore, useAppStore } from '../../web/src/store/useAppStore';
import type { CanvasDocument, ProjectMetadata } from '../../../opentv-shared/types';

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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const baseCanvas: CanvasDocument = {
  id: 'c1',
  name: 'Canvas 1',
  nodes: [
    {
      id: 'vid-1',
      type: 'video',
      position: { x: 100, y: 100 },
      data: { label: 'S1 开场镜头', status: 'running' },
    },
  ],
  edges: [],
  createdAt: '2026-12-25T04:00:00.000Z',
  updatedAt: '2026-12-25T04:00:00.000Z',
};

it('OPEND-9130: TaskQueuePopover distinguishes settled transfer failure from running and exposes recover action with pending order', async () => {
  const recoverSpy = vi.fn(async () => {});
  useAppStore.setState({ recoverVideoOrder: recoverSpy });

  const settledJob: TaskQueueJob = {
    id: 'job-settled-1',
    projectId: 'p1',
    canvasId: 'c1',
    nodeId: 'vid-1',
    kind: 'node',
    status: 'running',
    cloudStatus: 'running',
    errorCode: SETTLED_MEDIA_PERSIST_FAILED,
    upstreamTaskId: 'vwt_settled_1',
    progress: 1,
    startedAt: '2026-12-25T04:00:00.000Z',
    cancellable: true,
  };
  const project: ProjectMetadata = {
    id: 'p1',
    name: 'Test Project',
    createdAt: '2026-12-25T04:00:00.000Z',
    updatedAt: '2026-12-25T04:00:00.000Z',
    canvases: [{ id: 'c1', name: 'Canvas 1' }],
    videoOrders: [
      {
        id: 'order-settled-1',
        jobId: 'job-settled-1',
        canvasId: 'c1',
        nodeId: 'vid-1',
        taskId: 'vwt_settled_1',
        status: 'pending',
        createdAt: '2026-12-25T04:00:00.000Z',
      },
    ],
  };
  const projection = projectCanvasTaskState({
    projectId: 'p1',
    canvas: baseCanvas,
    jobs: [settledJob],
    locale: 'zh-CN',
    workspaceReadOnly: false,
    isCloudMode: true,
  });

  act(() => {
    root.render(createElement(Popover, { open: true }, createElement(TaskQueuePopover, {
      project,
      activeCanvasId: 'c1',
      loadedCanvases: { 'p1:c1': baseCanvas },
      jobs: [settledJob],
      projection,
      agentTasks: [],
      locale: 'zh-CN',
      isZh: true,
      workspaceReadOnly: false,
      agentTasksHeading: 'Agent',
      stopTaskLabel: 'Stop',
      onClose() {},
    })));
  });

  const statusPill = container.querySelector('[data-testid="queue-job-status-job-settled-1"]')?.textContent ?? '';
  expect(statusPill).toContain('已生成待转存');
  expect(statusPill).not.toContain('生成中');
  expect(container.textContent).toContain('视频已生成并结算，转存失败');
  expect(container.querySelector('[data-testid="cancel-job-job-settled-1"]')).toBeNull();

  const recoverBtn = container.querySelector<HTMLButtonElement>('[data-testid="recover-video-order"]');
  expect(recoverBtn).not.toBeNull();
  expect(container.querySelectorAll('[data-testid="recover-video-order"]').length).toBe(1);
  expect(recoverBtn?.textContent).toContain('取回原视频');
  await act(async () => { recoverBtn!.click(); });
  expect(recoverSpy).toHaveBeenCalledWith('order-settled-1', 'c1');
});

it('OPEND-9130: TaskQueuePopover exposes inline recover action in cloud mode even without project.videoOrders', async () => {
  const recoverSpy = vi.fn(async () => {});
  useAppStore.setState({ recoverVideoOrder: recoverSpy });

  const settledJob: TaskQueueJob = {
    id: 'job-cloud-settled-2',
    projectId: 'p1',
    canvasId: 'c1',
    nodeId: 'vid-1',
    kind: 'node',
    status: 'running',
    cloudStatus: 'running',
    errorCode: SETTLED_MEDIA_PERSIST_FAILED,
    upstreamTaskId: 'vwt_settled_2',
    progress: 1,
    startedAt: '2026-12-25T04:00:00.000Z',
    cancellable: true,
  };
  const project: ProjectMetadata = {
    id: 'p1',
    name: 'Cloud Project',
    createdAt: '2026-12-25T04:00:00.000Z',
    updatedAt: '2026-12-25T04:00:00.000Z',
    canvases: [{ id: 'c1', name: 'Canvas 1' }],
  };
  const projection = projectCanvasTaskState({
    projectId: 'p1',
    canvas: baseCanvas,
    jobs: [settledJob],
    locale: 'zh-CN',
    workspaceReadOnly: false,
    isCloudMode: true,
  });

  act(() => {
    root.render(createElement(Popover, { open: true }, createElement(TaskQueuePopover, {
      project,
      activeCanvasId: 'c1',
      loadedCanvases: { 'p1:c1': baseCanvas },
      jobs: [settledJob],
      projection,
      agentTasks: [],
      locale: 'zh-CN',
      isZh: true,
      workspaceReadOnly: false,
      agentTasksHeading: 'Agent',
      stopTaskLabel: 'Stop',
      onClose() {},
    })));
  });

  const recoverBtn = container.querySelector<HTMLButtonElement>('[data-testid="recover-video-order"]');
  expect(recoverBtn).not.toBeNull();
  await act(async () => { recoverBtn!.click(); });
  expect(recoverSpy).toHaveBeenCalledWith('job-cloud-settled-2', 'c1');
});

it('OPEND-9130: NodeFrame suppresses NodeGenerationOverlay when active job is settled transfer pending so recovery UI stays unobstructed', () => {
  const normalRunningJob: TaskQueueJob = {
    id: 'job-normal-running-1',
    projectId: 'p1',
    canvasId: 'c1',
    nodeId: 'vid-1',
    kind: 'node',
    status: 'running',
    cloudStatus: 'running',
    progress: 10,
    startedAt: '2026-12-25T04:00:00.000Z',
    cancellable: true,
  };
  useAppStore.setState({
    activeProjectId: 'p1',
    activeCanvasId: 'c1',
    canvases: { 'p1:c1': baseCanvas },
    jobs: [normalRunningJob],
  });
  act(() => {
    root.render(
      createElement(
        NodeFrame,
        {
          id: 'vid-1',
          nodeType: 'video',
          data: baseCanvas.nodes[0].data,
          selected: false,
        },
        createElement('button', { type: 'button', 'data-testid': 'check-video-task' }, '取回原视频'),
      ),
    );
  });
  expect(container.querySelector('[data-testid="node-gen-overlay-vid-1"]')).not.toBeNull();

  const settledJob: TaskQueueJob = {
    ...normalRunningJob,
    id: 'job-settled-node-1',
    errorCode: SETTLED_MEDIA_PERSIST_FAILED,
    upstreamTaskId: 'vwt_settled_1',
    progress: 1,
  };
  act(() => {
    useAppStore.setState({ jobs: [settledJob] });
  });
  expect(container.querySelector('[data-testid="node-gen-overlay-vid-1"]')).toBeNull();
  expect(container.querySelector('[data-testid="check-video-task"]')).not.toBeNull();
});
