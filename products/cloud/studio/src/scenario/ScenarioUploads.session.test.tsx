// @vitest-environment happy-dom
import { act, Activity } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setPrivateSwrIdentity } from '../motion/swrCache';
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
    setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' });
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

it.each(['pool', 'drop', 'media', 'product'])('stops a %s upload batch when its workspace leaves', async kind => {
  const { props, mocks } = createStepProps('black-friday', 'product-images', { active: false });
  const { scenario, step, run, api, toast } = props;
  const add = vi.fn(async () => []);
  const first = Promise.withResolvers<void>();
  const upload = vi.spyOn(assetClient, 'uploadLibraryAsset').mockImplementation(async file => {
    await first.promise;
    return { id: 'photo', currentVersionId: 'v1', name: file.name, modality: 'image', createdAt: 1, updatedAt: 1, versions: [] };
  });
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  vi.stubGlobal('fetch', async () => Response.json({ products: [] }));
  try {
    setPrivateSwrIdentity({ userId: 'one', workspaceId: 'personal' });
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
      setPrivateSwrIdentity({ userId: 'one', workspaceId: 'team' });
      first.resolve();
    });
    expect(upload).toHaveBeenCalledOnce();
    expect(add).not.toHaveBeenCalled();
    expect(mocks.mutate).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    container.remove();
    setPrivateSwrIdentity(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
});
