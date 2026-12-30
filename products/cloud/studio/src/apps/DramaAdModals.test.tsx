// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { DramaAdModals } from './DramaAdModals';
import { makeSampleRun } from './workflowAppRun.fixture';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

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
            sceneReference: { assetId: 'scene', versionId: 'original' } } }}
          comparison={{ hasScripts: false, plan: () => [], ratio: '9:16', production: false }} concurrencyLimit={1} pricingRows={[]}
          exportModalOpen exportIncludes={exportIncludes}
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
