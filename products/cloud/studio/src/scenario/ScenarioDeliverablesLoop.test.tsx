// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findScenario } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { I18nProvider } from '../i18n/I18n';
import { ScenarioStudioView, type ScenarioStudioExportState } from './ScenarioStudioView';
import { ScenarioHeader } from './ScenarioHeader';
import type { ScenarioRunApi } from './stepContract';

vi.mock('./adsTracking', () => ({ reportAdsClick: vi.fn(), reportAdsReferenceUpload: vi.fn() }));
vi.mock('./PoolItemPreview', () => ({ PoolItemPreviewDialog: () => null, PoolThumb: () => <span>thumb</span> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const scenario = findScenario('black-friday')!;

function makeRun(id = '11111111-1111-4111-8111-111111111111'): ScenarioRun {
  return {
    schemaVersion: 1,
    id,
    scenarioId: scenario.id,
    title: 'Naver Beauty Kit',
    revision: 3,
    createdAt: 1,
    updatedAt: 2,
    archivedAt: null,
    locale: 'zh-CN',
    brief: { productName: 'Cica Serum', idea: 'Calms skin barrier' },
    activeStepId: 'brief',
    pool: [],
    steps: Object.fromEntries(
      scenario.steps.map(step => [
        step.id,
        { stepId: step.id, status: 'todo', activeIterationId: null, iterations: [], bindings: {}, draft: {}, links: {} },
      ]),
    ),
  };
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  safeLocalStorage()?.clear();
  safeSessionStorage()?.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('ScenarioStudioView deliverables loop', () => {
  it('visualizes real step states (succeeded, failed, missing), supports step retry, and restores View Outputs panel by run_id', async () => {
    const run = makeRun();
    run.pool = [
      {
        id: 'pool-hero',
        kind: 'image',
        ref: { type: 'asset', assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
        label: 'Hero Image',
        source: 'generated',
        stepId: 'product-images',
        tags: [],
        pinned: false,
        addedAt: 1,
      },
    ];
    run.steps['product-images'].iterations = [
      { id: 'iter-1', number: 1, source: 'generated', createdAt: 1, inputs: [], outputs: [{ type: 'pool', poolItemId: 'pool-hero' }] },
    ];
    run.steps['product-images'].activeIterationId = 'iter-1';
    run.steps['sales-film'].iterations = [
      {
        id: 'iter-fail',
        number: 1,
        source: 'generated',
        createdAt: 2,
        inputs: [],
        outputs: [],
        job: { jobId: 'job-fail', state: 'failed', modality: 'video', model: 'wan-2.7', error: 'Video model quota exceeded' },
      },
    ];
    run.steps['sales-film'].activeIterationId = 'iter-fail';

    const onRetryStep = vi.fn(async () => {});
    const onExportBundle = vi.fn(async () => null);
    const onDownloadBundle = vi.fn(async () => {});
    const api: ScenarioRunApi = {
      ensureRun: async () => run,
      refresh: async () => {},
      busy: new Set(),
      mutate: vi.fn(async () => ({ run })) as ScenarioRunApi['mutate'],
    };

    const testBundleUrl = new URL('scenarios/bundles/b1/file', 'https://studio.test').pathname;
    const exportState: ScenarioStudioExportState = {
      status: 'ready',
      runId: run.id,
      signedDownloadUrl: `${testBundleUrl}?expires=9999999999999&sig=abc`,
      expiresAt: Date.now() + 600_000,
      error: null,
      bundle: {
        runId: run.id,
        bundleId: 'b1',
        filename: 'Naver-Beauty-Kit.zip',
        bytes: 4096,
        sha256: 'a'.repeat(64),
        archivePath: '',
        downloadUrl: testBundleUrl,
        entries: 5,
        partial: true,
        issues: [{ stepId: 'sales-film', title: 'Sales video', state: 'failed', message: 'Video model quota exceeded' }],
      },
    };

    const renderView = async () => {
      await act(async () => {
        root.render(
          <I18nProvider initialLocale="zh-CN">
            <ScenarioStudioView
              scenario={scenario}
              run={run}
              api={api}
              toast={{ showToast: vi.fn() }}
              poolItems={run.pool}
              onAddPoolItems={vi.fn(async () => [])}
              onRemovePoolItem={vi.fn(async () => {})}
              onOpenDesignProject={vi.fn()}
              onOpenMotionProject={vi.fn(async () => true)}
              onCopyAgentPrompt={vi.fn(async () => true)}
              onExportBundle={onExportBundle}
              onDownloadBundle={onDownloadBundle}
              exportState={exportState}
              exportingBundle={false}
              onRetryStep={onRetryStep}
              onOpenMcp={vi.fn()}
            />
          </I18nProvider>,
        );
      });
    };

    await renderView();

    const panel = host.querySelector('[data-run-loop-panel]')!;
    expect(panel).toBeTruthy();
    expect(panel.getAttribute('data-run-loop-panel')).toBe(run.id);
    expect(panel.getAttribute('data-lifecycle')).toBe('partial');

    // Verifies real per-step states
    expect(host.querySelector('[data-step-id="product-images"]')?.getAttribute('data-step-state')).toBe('succeeded');
    expect(host.querySelector('[data-step-id="sales-film"]')?.getAttribute('data-step-state')).toBe('failed');
    expect(host.textContent).toContain('Video model quota exceeded');

    // Retrying the failed step invokes onRetryStep with the exact failed iteration
    const retryBtn = host.querySelector<HTMLButtonElement>('[data-retry-step="sales-film"]')!;
    expect(retryBtn).toBeTruthy();
    await act(async () => retryBtn.click());
    expect(onRetryStep).toHaveBeenCalledWith('sales-film', expect.objectContaining({ id: 'iter-fail' }));

    // ZIP status card shows signed expiry and missing/failed items honestly
    const zipCard = host.querySelector('[data-zip-export-card="ready"]')!;
    expect(zipCard).toBeTruthy();
    expect(zipCard.textContent).toContain('Naver-Beauty-Kit.zip');
    expect(zipCard.textContent).toContain('短时链接有效至');
    expect(host.querySelector('[data-zip-missing-list]')?.textContent).toContain('Video model quota exceeded');

    // Clicking View Outputs persists the preference for this run_id and restores cleanly on remount
    const viewBtn = host.querySelector<HTMLButtonElement>('[data-view-outputs-btn]')!;
    await act(async () => viewBtn.click());
    expect(safeSessionStorage()?.getItem(`om-ads-run-panel:${run.id}`)).toBe('outputs');

    act(() => root.unmount());
    root = createRoot(host);
    await renderView();
    expect(host.querySelector(`[data-run-loop-panel="${run.id}"]`)).toBeTruthy();
  });

  it('shows honest error state when ZIP packaging or backend fails without disguising success', async () => {
    const run = makeRun('22222222-2222-4222-8222-222222222222');
    const api: ScenarioRunApi = {
      ensureRun: async () => run,
      refresh: async () => {},
      busy: new Set(),
      mutate: vi.fn(async () => ({ run })) as ScenarioRunApi['mutate'],
    };

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ScenarioStudioView
            scenario={scenario}
            run={run}
            api={api}
            toast={{ showToast: vi.fn() }}
            poolItems={[]}
            onAddPoolItems={vi.fn(async () => [])}
            onRemovePoolItem={vi.fn(async () => {})}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn(async () => true)}
            onCopyAgentPrompt={vi.fn(async () => true)}
            onExportBundle={vi.fn(async () => null)}
            exportState={{
              status: 'error',
              runId: run.id,
              bundle: null,
              signedDownloadUrl: null,
              expiresAt: null,
              error: 'SERVICE_UNAVAILABLE: Storage backend offline',
            }}
            exportingBundle={false}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
    });

    const errorCard = host.querySelector('[data-zip-export-card="error"]')!;
    expect(errorCard).toBeTruthy();
    expect(errorCard.textContent).toContain('ZIP 打包或下载失败');
    expect(errorCard.textContent).toContain('SERVICE_UNAVAILABLE: Storage backend offline');
  });

  it('keeps brief-only saved runs as Saved (never Completed/Partial) and hides Export all in Studio header', async () => {
    const run = makeRun('33333333-3333-4333-8333-333333333333');
    run.steps['brief'].status = 'done';
    run.steps['brief'].iterations = [{
      id: 'brief-saved-1',
      number: 1,
      source: 'manual',
      createdAt: 1,
      inputs: [],
      outputs: [{ type: 'brief', values: run.brief }],
    }];

    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <ScenarioHeader
            scenario={scenario}
            run={run}
            runs={[]}
            runsLoading={false}
            onLoadRuns={vi.fn()}
            onSelectRun={vi.fn()}
            onNewRun={vi.fn()}
            onRenameRun={vi.fn(async () => {})}
            onArchiveRun={vi.fn(async () => {})}
            onExplore={vi.fn()}
            onOpenHub={vi.fn()}
            mode="studio"
            onModeChange={vi.fn()}
            poolOpen={false}
            poolCount={0}
            onTogglePool={vi.fn()}
            onCopyAgentHandoff={vi.fn()}
            onExportBundle={vi.fn()}
            busy={new Set()}
          />
        </I18nProvider>,
      );
    });

    const pill = host.querySelector('.om-scenario-lifecycle-pill')!;
    expect(pill.getAttribute('data-lifecycle')).toBe('saved');
    expect(pill.textContent?.trim()).toBe('已保存');
    expect(host.querySelector('.om-scenario-export-cta')).toBeNull();
  });
});
