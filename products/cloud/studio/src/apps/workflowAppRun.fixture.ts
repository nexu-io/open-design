import { workflowAppsApiPath, workflowAssetContentPath, type WorkflowAppRunRecord } from '../../../shared/workflow-apps';

export function makeSampleRun(overrides: Partial<WorkflowAppRunRecord> = {}): WorkflowAppRunRecord {
  const now = new Date().toISOString();
  return {
    runId: 'run_test_001',
    batchId: 'batch_test_01',
    appSlug: 'drama-ad',
    workspaceId: 'ws-1',
    userId: 'user-1',
    title: 'Alien & Crispy Yam Chips',
    mode: 'confirm_turnaround',
    status: 'awaiting_confirmation',
    currentStep: 'confirm_turnaround',
    input: { title: 'Alien & Crispy Yam Chips', script: 'Girl: Test\nAlien: Ready', modelPresetId: 'seedance25' },
    state: {
      steps: [
        { id: 'plan', label: 'Script breakdown & storyboard', kind: 'llm', status: 'succeeded', summary: '2 characters · 2 shots' },
        { id: 'turnaround', label: 'Character turnaround sheet', kind: 'image', status: 'succeeded', summary: 'Turnaround V1 ready' },
        { id: 'confirm_turnaround', label: 'Confirm turnaround sheet', kind: 'checkpoint', status: 'awaiting_confirmation' },
      ],
      shots: [8, 5].map((durationSec, i) => ({
        index: i + 1,
        slot: `shot_0${i + 1}`,
        label: `Clip 0${i + 1}`,
        durationSec,
        dialogue: 'Original line',
        visualPrompt: 'Studio scene',
        version: 1,
        status: 'pending',
      })),
      turnaround: {
        version: 1,
        prompt: '3:2 sheet',
        status: 'succeeded',
        url: workflowAssetContentPath('a1', 'v1'),
        versions: [{ version: 1, prompt: '3:2 sheet', url: workflowAssetContentPath('a1', 'v1'), createdAt: now }],
      },
      outputs: {
        turnaround: {
          slot: 'turnaround',
          label: 'Turnaround V1',
          kind: 'image',
          mimeType: 'image/png',
          url: workflowAssetContentPath('a1', 'v1'),
        },
        subtitles: {
          slot: 'subtitles',
          label: 'Subtitles',
          kind: 'subtitle',
          mimeType: 'text/plain',
          url: workflowAppsApiPath('/drama-ad/runs/run_test_001/artifacts/subtitles'),
        },
      },
      traces: [
        {
          id: 'trace_1', stepId: 'plan', operation: 'atomic_llm', model: 'deepseek-v3',
          requestId: 'run_test_001:llm_plan', status: 'succeeded', startedAt: now,
        },
      ],
    },
    errorMessage: null,
    creditsCharged: 0,
    createdAtMs: Date.now(),
    updatedAtMs: Date.now(),
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}
