// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { findScenario } from '../../../shared/scenarios';
import type { ScenarioRun } from '../../../shared/scenario-runs';
import { safeLocalStorage, safeSessionStorage } from '../utils/safeStorage';
import { I18nProvider } from '../i18n/I18n';
import { ScenarioStudioView } from './ScenarioStudioView';
import type { ScenarioRunApi } from './stepContract';
import { clearAdsStudioSeed, saveRunVisualSeed, setAdsStudioSeed } from './adsStudioSeed';
import { parseQuickProductUrl } from './studioShowcaseData';
import { restoredStudioStyle } from './studioBriefState';
import { saveProduct, type StudioProduct } from './productLibrary';
import { scenarioStudio } from './scenarioStudios';

vi.mock('./adsTracking', () => ({ reportAdsClick: vi.fn(), reportAdsReferenceUpload: vi.fn() }));
vi.mock('./PoolItemPreview', () => ({ PoolItemPreviewDialog: () => null, PoolThumb: () => null }));
const uploadLibraryAssetMock = vi.fn(async (file: File) => ({
  id: '33333333-3333-4333-8333-333333333333',
  currentVersionId: '44444444-4444-4444-8444-444444444444',
  name: file.name,
}));
vi.mock('../motion/assetClient', () => ({
  uploadLibraryAsset: (...args: [File]) => uploadLibraryAssetMock(...args),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const scenario = findScenario('black-friday')!;
const naverUrl = 'https://shopping.naver.com/window-products/beauty/6816501251';
function fixture(id = 'run-a', brief: Record<string, string> = {}): ScenarioRun {
  return { schemaVersion: 1, id, scenarioId: scenario.id, title: 'Local test draft', revision: 1,
    createdAt: 0, updatedAt: 0, archivedAt: null, locale: 'en', brief, activeStepId: 'brief', pool: [],
    steps: Object.fromEntries(scenario.steps.map(step => [step.id, { stepId: step.id, status: 'todo', activeIterationId: null, iterations: [], bindings: {}, draft: {}, links: {} }])) };
}
let root: Root;
let host: HTMLDivElement;
let run: ScenarioRun | null;
let api: ScenarioRunApi;
const toast = { showToast: vi.fn() };
const createDraft = vi.fn();
const addPool = vi.fn(async () => [] as string[]);
const remove = vi.fn();
const make = vi.fn();
let registeredFlush: (() => Promise<boolean>) | null;
function paint(locale: 'en' | 'fr' = 'en') {
  root.render(<I18nProvider initialLocale={locale}><ScenarioStudioView scenario={scenario} run={run} api={api} toast={toast}
    poolItems={run?.pool ?? []} onAddPoolItems={addPool} onRemovePoolItem={remove}
    onRegisterFlush={flush => { registeredFlush = flush; }} onCreateProductDraft={createDraft} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn(async () => true)}
    onCopyAgentPrompt={vi.fn(async () => true)} onRunInSuperAgent={make} onExportBundle={vi.fn(async () => null)} exportingBundle={false} onOpenMcp={vi.fn()} /></I18nProvider>);
}
async function render(locale: 'en' | 'fr' = 'en') { await act(async () => paint(locale)); }
async function click(text: string) {
  const button = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === text || item.textContent?.startsWith(text));
  expect(button, text).toBeTruthy();
  await act(async () => button!.click());
}
async function input(label: string, value: string) {
  const field = host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
  expect(field, label).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  safeLocalStorage()?.clear(); safeSessionStorage()?.clear(); clearAdsStudioSeed();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  run = fixture();
  toast.showToast.mockReset(); addPool.mockClear(); remove.mockReset(); make.mockReset(); createDraft.mockReset(); uploadLibraryAssetMock.mockClear();
  api = { ensureRun: async () => run!, refresh: async () => {}, busy: new Set(),
    mutate: vi.fn(async (_intent, command, args) => {
      if (command === 'update_brief') { run = { ...run!, brief: { ...run!.brief, ...(args.brief as Record<string, string>) }, revision: run!.revision + 1 }; paint(); }
      return { run: run! };
    }) as ScenarioRunApi['mutate'] };
  createDraft.mockImplementation(async (brief: Record<string, string>) => { run = fixture('run-new', brief); paint(); return run; });
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); clearAdsStudioSeed(); });

describe('Studio source and style persistence', () => {
  it('hydrates a late-loaded URL, keeps it when switching the 2 primary import tabs, and persists a new URL without product fabrication', async () => {
    run = null; await render(); run = fixture('run-a', { pageUrl: naverUrl, productSource: 'link-only' }); await render();
    const tabLabels = [...host.querySelectorAll('.om-ads-source-switch [role="tab"]')].map(node => node.textContent?.trim());
    expect(tabLabels).toEqual(['Product link', 'Upload photos']);
    expect(host.querySelector<HTMLInputElement>('[aria-label="Product URL"]')?.value).toBe(naverUrl);
    await click('Upload photos');
    expect(host.querySelector('.om-ads-upload-entry-card')).toBeTruthy();
    await click('Product link');
    expect(host.querySelector<HTMLInputElement>('[aria-label="Product URL"]')?.value).toBe(naverUrl);
    expect(host.querySelector('.om-ads-grid')).toBeNull();
    expect(host.textContent).toContain('not connected');
    expect(run.brief.productName).toBeUndefined();
  });
  it('opens in Upload photos mode and attaches seeded product photos without requiring a URL', async () => {
    const addPoolItems = vi.fn(async () => {});
    run = fixture('run-upload', {});
    setAdsStudioSeed({
      targetScenarioId: 'black-friday',
      preferredSourceMode: 'upload',
      uploadedReferences: [{ reference: { assetId: 'asset-photo-1', versionId: 'ver-photo-1' }, name: 'bottle.png' }],
    });
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <ScenarioStudioView
            scenario={scenario}
            run={run}
            api={api}
            toast={toast}
            poolItems={run?.pool ?? []}
            onAddPoolItems={addPoolItems}
            onRemovePoolItem={remove}
            onOpenDesignProject={vi.fn()}
            onOpenMotionProject={vi.fn()}
            onCopyAgentPrompt={vi.fn(async () => true)}
            onRunInSuperAgent={make}
            onExportBundle={vi.fn(async () => null)}
            onCreateProductDraft={createDraft}
            onOpenMcp={vi.fn()}
          />
        </I18nProvider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-source-tab="upload"]')?.getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.om-ads-upload-entry-card')).toBeTruthy();
    expect(addPoolItems).toHaveBeenCalledWith([
      expect.objectContaining({
        ref: { type: 'asset', assetId: 'asset-photo-1', versionId: 'ver-photo-1' },
        label: 'bottle.png',
        source: 'upload',
      }),
    ]);
  });
  it('saves a URL to an empty draft and reads it back after remount', async () => {
    await render(); await click('Product link'); await input('Product URL', naverUrl); await click('Apply');
    expect(run!.brief).toEqual({ pageUrl: naverUrl, productSource: 'link-only' });
    act(() => root.unmount()); root = createRoot(host); await render();
    expect(host.querySelector<HTMLInputElement>('[aria-label="Product URL"]')?.value).toBe(naverUrl);
  });
  it('isolates a changed link only after confirmation, retaining old brief, prices, assets and visual seed', async () => {
    run = fixture('run-a', { productName: 'Old sample tote', idea: 'Old selling point', salePrice: '$79', pageUrl: 'https://shop.example.com/old', tone: 'premium' });
    run.pool = [{ id: 'old-photo', stepId: null, tags: ['product'], source: 'upload', kind: 'image', ref: { type: 'asset', assetId: 'asset-a', versionId: 'v1' } }] as ScenarioRun['pool'];
    saveRunVisualSeed(run.id, { brand: 'Old sample', sourceTemplatePoster: '/old.webp' });
    const old = structuredClone(run);
    await render(); await input('Product URL', naverUrl); await click('Apply');
    expect(createDraft).not.toHaveBeenCalled();
    await click('Cancel'); expect(run).toEqual(old);
    await input('Product URL', naverUrl); await click('Apply'); await click('Keep old draft & create new');
    expect(createDraft).toHaveBeenCalledWith({ pageUrl: naverUrl, productSource: 'link-only' });
    expect(run!.brief.salePrice).toBeUndefined(); expect(run!.brief.idea).toBeUndefined(); expect(run!.pool).toEqual([]);
    expect(remove).not.toHaveBeenCalled();
    expect(safeSessionStorage()?.getItem('om-ads-run-visual:run-a')).toContain('Old sample');
    expect(safeSessionStorage()?.getItem('om-ads-run-visual:run-new')).toBeNull();
    expect(host.querySelector('.om-ads-grid')).toBeNull();
  });
  it('adds replacement photos using the new product draft’s pool', async () => {
    const original = fixture('original', { productName: 'Original' });
    run = original;
    const oldPool = vi.fn(async () => []);
    const newPool = vi.fn(async () => []);
    saveProduct({ id: 'replacement', name: 'Replacement', description: '', url: '', createdAt: 1,
      images: [{ assetId: 'a', versionId: 'v', name: 'Photo' }] });
    function show(current: ScenarioRun, add: typeof oldPool, product?: StudioProduct) {
      const edits = { brief: { values: {}, base: {} }, product, steps: {}, labels: new Map() };
      root.render(<I18nProvider initialLocale="en"><ScenarioStudioView scenario={scenario} run={current}
        api={{ ...api, edits, ensureRun: async () => current }} toast={toast} poolItems={[]}
        onAddPoolItems={add} onRemovePoolItem={remove} onCreateProductDraft={createDraft}
        onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onCopyAgentPrompt={vi.fn()}
        onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} /></I18nProvider>);
    }
    createDraft.mockImplementationOnce(async (brief, product) => {
      const created = fixture('replacement', brief);
      show(created, newPool, product);
      return created;
    });
    await act(async () => show(original, oldPool));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('[data-product-item=replacement]')!.click());
    await click('Keep old draft & create new');
    expect(oldPool).not.toHaveBeenCalled();
    expect(newPool).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ label: 'Replacement · Photo' })]);
  });
  it('retains the old draft when the actual backend rejects new fields and shows the error', async () => {
    run = fixture('run-a', { productName: 'Retain me', salePrice: '$79' }); const old = structuredClone(run);
    createDraft.mockRejectedValue(new Error('INVALID_ARGUMENT: Unknown brief field: pageUrl'));
    await render(); await click('Product link'); await input('Product URL', naverUrl); await click('Apply'); await click('Keep old draft & create new');
    expect(run).toEqual(old); expect(toast.showToast).toHaveBeenLastCalledWith(expect.stringContaining('Unknown brief field: pageUrl'), 'error', 'feedback');
    expect(host.querySelector('[aria-label="Confirm product change"]')).toBeTruthy();
  });
  it('restores the selected style after saving and remounting, and marks failed saves without losing the selection', async () => {
    await render(); await click('2'); await click('Warm Lifestyle');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(run!.brief.tone).toBe('friendly');
    act(() => root.unmount()); root = createRoot(host); await render(); await click('2');
    expect(host.querySelector('[data-selected="true"]')?.textContent).toContain('Warm Lifestyle');
    vi.mocked(api.mutate).mockRejectedValueOnce(new Error('offline'));
    await click('Quiet Luxury'); await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(host.querySelector('[data-brief-save="error"]')).toBeTruthy();
    expect(host.querySelector('[data-selected="true"]')?.textContent).toContain('Quiet Luxury');
    await click('Retry'); expect(run!.brief.tone).toBe('premium');
  });
  it('keeps unapplied URL edits from being silently discarded by in-app navigation', async () => {
    run = fixture('run-a', { pageUrl: naverUrl, productSource: 'link-only' });
    await render(); await input('Product URL', 'https://example.com/next');
    expect(await registeredFlush!()).toBe(false);
    expect(run!.brief.pageUrl).toBe(naverUrl);
    await click('Discard URL edit');
    expect(await registeredFlush!()).toBe(true);
  });

  it('does not overwrite manually edited facts when applying the same saved sample URL', async () => {
    const pageUrl = 'https://shop.northline.com/products/holiday-weekender-tote';
    run = fixture('run-a', { pageUrl, productSource: 'sample', productName: 'Edited sample name', idea: 'My own benefit', salePrice: '$123' });
    await render(); await click('Apply');
    expect(run!.brief.productName).toBe('Edited sample name');
    expect(run!.brief.idea).toBe('My own benefit');
    expect(run!.brief.salePrice).toBe('$123');
    expect(createDraft).not.toHaveBeenCalled();
  });

  it('opens commerce POC drafts in URL mode without attaching the default sample gallery', async () => {
    run = fixture('run-demo', { commerceGoal: 'usage-shorts', aspect: '9:16' });
    await render();
    expect(host.querySelector<HTMLInputElement>('[aria-label="Product URL"]')?.value).toBe('');
    expect(host.querySelector('.om-ads-grid')).toBeNull();
    expect(run!.brief.productName).toBeUndefined();
  });

  it('exposes all 3 commerce goals including carousel, persists choices, and never starts generation when choosing', async () => {
    run = fixture('run-a', { commerceGoal: 'usage-shorts' });
    await render(); await click('3');
    const group = host.querySelector('[aria-label="Commerce deliverable goal"]')!;
    const options = [...group.querySelectorAll<HTMLButtonElement>('button')];
    expect(options[0].getAttribute('aria-pressed')).toBe('true');
    expect(options[0].getAttribute('data-selected')).toBe('true');
    expect(options[0].querySelector('.om-ads-goal-radio')).toBeTruthy();
    expect(options[0].textContent).toContain('9:16');
    expect(options[2].disabled).toBe(false);
    expect(options.every(button => button.classList.contains('om-choice-row'))).toBe(true);
    await act(async () => options[1].click());
    expect(options[1].getAttribute('aria-pressed')).toBe('true');
    expect(options[0].getAttribute('aria-pressed')).toBe('false');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(run!.brief.commerceGoal).toBe('review-shorts');
    expect(run!.brief.aspect).toBe('9:16');
    await act(async () => options[2].click());
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(run!.brief.commerceGoal).toBe('carousel');
    expect(run!.brief.aspect).toBe('3:4');
    expect(make).not.toHaveBeenCalled();
    act(() => root.unmount()); root = createRoot(host); await render(); await click('3');
    expect(host.querySelector('[aria-label="Commerce deliverable goal"] [aria-pressed="true"]')?.textContent).toContain('Product explainer carousel');
  });

  it('requires new-draft confirmation before replacing an existing product when trying a sample', async () => {
    run = fixture('run-a', { productName: 'Existing Tote', salePrice: '$99', idea: 'Waterproof weekender' });
    await render();
    await click('Try sample');
    expect(run!.brief.productName).toBe('Existing Tote');
    expect(host.querySelector('[aria-label="Confirm product change"]')).toBeTruthy();
    await click('Keep old draft & create new');
    expect(createDraft).toHaveBeenCalledWith(expect.objectContaining({ productSource: 'sample' }));
  });

  it('does not map custom parameters to the first preset and rejects unsafe URL schemes', () => {
    expect(restoredStudioStyle(scenarioStudio('black-friday').styleOptions, { tone: 'custom' })).toBeNull();
    for (const url of ['javascript:alert(1)', 'https://user:password@example.com', 'ftp://example.com', 'https://example.com/' + 'a'.repeat(2000)]) expect(parseQuickProductUrl(url, 'black-friday', false)).toBeNull();
  });

  it('tags directly uploaded product photos with product + manual-upload and shows them in the photo preview slot', async () => {
    run = fixture('run-upload', {});
    addPool.mockImplementationOnce(async items => {
      run = {
        ...run!,
        pool: items.map((item, idx) => ({
          id: `pool-${idx + 1}`,
          kind: 'image',
          ref: item.ref,
          label: item.label ?? 'photo.png',
          source: item.source,
          stepId: item.stepId ?? null,
          tags: item.tags ?? [],
          pinned: false,
          addedAt: 1,
        })),
      };
      paint();
      return ['pool-1'];
    });
    await render();
    await click('Upload photos');
    const fileInput = host.querySelector<HTMLInputElement>('input[type="file"]')!;
    expect(fileInput).toBeTruthy();
    const photo = new File(['png'], 'cica-bottle.png', { type: 'image/png' });
    Object.defineProperty(fileInput, 'files', { value: [photo], configurable: true });
    await act(async () => {
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(uploadLibraryAssetMock).toHaveBeenCalledWith(photo, { submission: undefined });
    expect(addPool).toHaveBeenCalledWith([
      expect.objectContaining({
        label: 'cica-bottle.png',
        source: 'upload',
        stepId: null,
        tags: ['product', 'manual-upload'],
      }),
    ]);
    expect(host.querySelector('.om-ads-photo-slot-img')).toBeTruthy();
  });

  it('exposes the Paste copy tab so users can open the paste textarea and auto-fill structured product JSON', async () => {
    run = fixture('run-paste', {});
    await render();
    await click('Paste copy');
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Paste product text or JSON"]')!;
    expect(textarea).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        textarea,
        JSON.stringify({ productName: 'Ceramide Cream', idea: 'Deep barrier hydration' }),
      );
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Parse & fill');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(run!.brief.productName).toBe('Ceramide Cream');
    expect(run!.brief.idea).toBe('Deep barrier hydration');
  });

  it('localizes the Paste copy panel labels and button in non-English locales', async () => {
    run = fixture('run-paste-fr', {});
    await render('fr');
    await click('Coller le texte');
    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Coller le texte produit ou JSON"]')!;
    expect(textarea).toBeTruthy();
    expect(textarea.placeholder).toContain('Collez le texte produit');
    const parseBtn = [...host.querySelectorAll('button')].find(item => item.textContent?.trim() === 'Analyser et remplir');
    expect(parseBtn).toBeTruthy();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        textarea,
        JSON.stringify({ productName: 'Sérum Éclat' }),
      );
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click('Analyser et remplir');
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(run!.brief.productName).toBe('Sérum Éclat');
  });
});
