// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { WorkflowAppRunRecord } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import { DramaAdModals } from './DramaAdModals';
import { makeSampleRun } from './workflowAppRun.fixture';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('offers optional scene and voice presets without selecting them implicitly', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const submit = vi.fn();
  const scene = vi.fn();
  const persona = vi.fn();
  const now = new Date().toISOString();
  const render = async (runId: string) => {
    const run: WorkflowAppRunRecord = {
      appSlug: 'drama-ad', batchId: 'batch', runId, workspaceId: 'workspace', userId: 'me',
      mode: 'auto', title: 'Sample', status: 'succeeded', currentStep: 'completed',
      input: { title: 'Sample' }, errorMessage: null, creditsCharged: 0,
      createdAt: now, updatedAt: now, createdAtMs: 0, updatedAtMs: 0,
      state: { steps: [], traces: [], outputs: {} },
    };
    await act(async () => root.render(
      <I18nProvider>
        <DramaAdModals
          activeSlug="drama-ad" selectedRun={run} selectedRunPreset={undefined}
          selectedShotCounts={[]} concurrencyLimit={1} pricingRows={[]}
          cloneModalOpen cloneCount={3} onCloneModalOpenChange={vi.fn()} onCloneCountChange={vi.fn()}
          cloneScenes={[]} clonePersonas={[]} onToggleCloneScene={scene} onToggleClonePersona={persona}
          onSubmitCloneVariants={submit} exportModalOpen={false} exportIncludes={[]}
          onExportModalOpenChange={vi.fn()} onToggleExportInclude={vi.fn()}
          pricingModalOpen={false} onPricingModalOpenChange={vi.fn()} lightboxUrl={null} onCloseLightbox={vi.fn()}
        />
      </I18nProvider>,
    ));
    return document.querySelector<HTMLElement>('[aria-label="Clone variants"]')!;
  };

  try {
    const modal = await render('a');
    const button = (label: string) => [...modal.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
    expect(modal.querySelectorAll('.od-wa-chip-opt-active')).toHaveLength(1);
    await act(async () => button('Office pantry').click());
    await act(async () => button('Picky foodie').click());
    expect(scene).toHaveBeenCalledWith('Office pantry');
    expect(persona).toHaveBeenCalledWith('Picky foodie · witty tone');
    expect(submit).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('keeps a custom ZIP scoped to selected, available files and never falls back to all when empty', async () => {
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  const run = makeSampleRun();
  const render = async (exportIncludes: string[]) => {
    await act(async () => root.render(
      <I18nProvider>
        <DramaAdModals
          activeSlug="drama-ad" selectedRun={{ ...run, status: 'succeeded', input: { ...run.input, script: 'Text',
            sceneReference: { assetId: 'scene', versionId: 'original' } } }} selectedRunPreset={undefined}
          selectedShotCounts={[]} concurrencyLimit={1} pricingRows={[]}
          cloneModalOpen={false} cloneCount={3} onCloneModalOpenChange={vi.fn()} onCloneCountChange={vi.fn()}
          cloneScenes={[]} clonePersonas={[]} onToggleCloneScene={vi.fn()} onToggleClonePersona={vi.fn()}
          onSubmitCloneVariants={vi.fn()} exportModalOpen exportIncludes={exportIncludes}
          onExportModalOpenChange={vi.fn()} onToggleExportInclude={vi.fn()}
          pricingModalOpen={false} onPricingModalOpenChange={vi.fn()} lightboxUrl={null} onCloseLightbox={vi.fn()}
        />
      </I18nProvider>,
    ));
    return document.querySelector<HTMLElement>('[aria-label="Export ZIP"]')!;
  };
  try {
    const modal = await render(['scene', 'rough_cut', 'script']);
    expect(modal.querySelector('a[download]')?.getAttribute('href')).toMatch(/include=scene%2Cscript$/);
    expect(modal.querySelector('pre')?.textContent).toContain('script.txt');
    expect(modal.querySelector('pre')?.textContent).not.toContain('rough_cut');
    expect((await render([])).querySelector('a[download]')).toBeNull();
    expect((await render(['rough_cut'])).querySelector('a[download]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
