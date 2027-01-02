// @vitest-environment happy-dom
import { act, Activity } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { beginPrivateOwnerVerification, setPrivateSwrIdentity } from '../motion/swrCache';
import * as assetClient from '../motion/assetClient';
import { AssetPoolPanel } from './AssetPoolPanel';
import { ScenarioStudioView } from './ScenarioStudioView';
import { MediaStep } from './steps/MediaStep';
import { createStepProps } from './steps/stepTestHelpers';
import { StudioProductPicker } from './StudioProductPicker';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

it('retires the product dialog when verification hides the workflow during a workspace switch', async () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const render = (hidden: boolean) => act(async () => root.render(
    <Activity mode={hidden ? 'hidden' : 'visible'}>
      <I18nProvider initialLocale="en">
        <StudioProductPicker selected={null} onSelect={vi.fn()} toast={{ showToast: vi.fn() }} />
      </I18nProvider>
    </Activity>,
  ));
  vi.stubGlobal('fetch', async () => Response.json({ products: [] }));
  try {
    await act(async () => { setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' }); });
    await render(false);
    await act(async () => container.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
    expect(document.querySelector('[data-product-add]')).not.toBeNull();
    await render(true);
    await act(async () => { setPrivateSwrIdentity({ userId: 'one', workspaceId: 'team' }); });
    await render(false);
    expect(document.querySelector('[data-product-add]')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    setPrivateSwrIdentity(null);
    vi.unstubAllGlobals();
  }
});

const batches = ['pool', 'drop', 'media', 'product'].flatMap(kind =>
  ['same owner', 'workspace switch', 'failed upload after switch'].map(outcome => ({ kind, outcome })));
it.each(batches)('resumes a $kind upload batch only in its verified workspace ($outcome)', async ({ kind, outcome }) => {
  const same = outcome === 'same owner';
  const failed = outcome === 'failed upload after switch';
  const { props, mocks } = createStepProps('black-friday', 'product-images', { active: false });
  const { scenario, step, run, api, toast } = props;
  mocks.mutate.mockResolvedValue({ run, poolItemIds: ['one', 'two'] });
  const add = vi.fn(async () => []);
  const first = Promise.withResolvers<void>();
  const upload = vi.spyOn(assetClient, 'uploadLibraryAsset').mockImplementation(async file => {
    await first.promise;
    if (failed) throw new Error('Upload failed');
    return { id: file.name, currentVersionId: 'v1', name: file.name, modality: 'image', createdAt: 1, updatedAt: 1, versions: [] };
  });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  vi.stubGlobal('fetch', async () => Response.json({ products: [] }));
  try {
    await act(async () => { setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' }); });
    await act(async () => root.render(<I18nProvider initialLocale="en">
      {kind === 'pool' && <AssetPoolPanel scenario={scenario} run={run} currentStep={step} items={[]} highlightedIds={new Set()}
        open onOpenChange={vi.fn()} pickRequest={null} onConfirmPick={vi.fn()} onCancelPick={vi.fn()} onAddItems={add}
        onUpdateItem={vi.fn()} onRemoveItem={vi.fn()} onUseInCurrentStep={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} toast={toast} />}
      {kind === 'drop' && <ScenarioStudioView scenario={scenario} run={run} api={api} toast={toast} poolItems={[]}
        onAddPoolItems={add} onRemovePoolItem={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()}
        onCopyAgentPrompt={vi.fn()} onExportBundle={vi.fn()} exportingBundle={false} onOpenMcp={vi.fn()} />}
      {kind === 'media' && <MediaStep {...props} />}
      {kind === 'product' && <StudioProductPicker selected={null} onSelect={vi.fn()} toast={toast} />}
    </I18nProvider>));
    const files = ['one.png', 'two.png'].map(name => new File(['png'], name, { type: 'image/png' }));
    if (kind === 'drop') {
      await act(async () => container.querySelector<HTMLButtonElement>('[data-source-tab=upload]')!.click());
      await act(async () => {
        const event = new Event('drop', { bubbles: true });
        Object.defineProperty(event, 'dataTransfer', { value: { files } });
        container.querySelector('.om-ads-upload-entry-card')!.dispatchEvent(event);
      });
    } else {
      if (kind === 'product') {
        await act(async () => container.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
        await act(async () => document.querySelector<HTMLButtonElement>('[data-product-add]')!.click());
      }
      const input = document.querySelector<HTMLInputElement>('input[type=file]')!;
      Object.defineProperty(input, 'files', { value: files });
      await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    }
    expect(upload).toHaveBeenCalledOnce();
    await act(async () => {
      if (failed) setPrivateSwrIdentity({ userId: 'one', workspaceId: 'team' });
      else beginPrivateOwnerVerification();
      first.resolve();
    });
    expect(upload).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
    await act(async () => {
      setPrivateSwrIdentity({ userId: 'one', workspaceId: same ? 'personal' : 'team' });
    });
    if (failed) expect(toast.showToast).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(same ? 2 : 1);
    expect(add).toHaveBeenCalledTimes(same && (kind === 'drop' || kind === 'pool') ? 1 : 0);
    expect(mocks.mutate).toHaveBeenCalledTimes(same && kind === 'media' ? 2 : 0);
    if (kind === 'product') expect(document.querySelectorAll('.om-studio-product-strip-item')).toHaveLength(same ? 2 : 0);
  } finally {
    act(() => root.unmount());
    container.remove();
    setPrivateSwrIdentity(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
