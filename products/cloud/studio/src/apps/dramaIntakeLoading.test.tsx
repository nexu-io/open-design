// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DRAMA_AD_MODEL_PRESETS, type WorkflowAppBootstrapInfo } from '../../../shared/workflow-apps';
import { I18nProvider } from '../i18n/I18n';
import type { LoadedGateway } from '../motion/gatewayCache';
import * as media from '../motion/useMediaCatalog';
import type { DraftScriptItem } from './dramaAdHelpers';
import * as api from './workflowAppsClient';
import * as workbench from './useWorkflowAppWorkbench';
import { WorkflowAppPage } from './WorkflowAppPage';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const photo = {
  status: 'ready', reference: { assetId: 'shop', versionId: 'v1' }, name: 'Shop', mimeType: 'image/png', sizeBytes: 30,
} as const;
const gateway: LoadedGateway = {
  mode: 'opendesign',
  status: { agents: [], capabilities: [], routes: {}, providers: [{
    id: 'opendesign', label: 'OpenDesign', configured: true, enabled: true, available: true,
    verification: 'verified', credentialSource: 'environment', mediaEntitlement: 'included', reason: '',
  }] },
  models: [
    { id: 'opendesign:video', modelId: 'video', label: 'Video', source: 'live', provider: 'opendesign',
      modality: 'video', mode: 'text-to-video', maxInputImages: 1,
      nativeOptions: { image_roles: ['reference'], durations: [4, 5], ratios: ['9:16'] } },
    { id: 'opendesign:still', modelId: 'still', label: 'Still', source: 'live', provider: 'opendesign',
      modality: 'image', mode: 'text-to-image', maxInputImages: 0, supportsImageReference: false },
  ],
};
let root: Root;

afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
});

it.each(['server', 'catalog', 'failure'])('checks restored rows as capabilities arrive (%s first)', async first => {
  const host = document.createElement('div');
  root = createRoot(host);
  const bootstrap = Promise.withResolvers<WorkflowAppBootstrapInfo>();
  vi.spyOn(api, 'getWorkflowAppBootstrap').mockReturnValue(bootstrap.promise);
  vi.spyOn(api, 'listWorkflowApps').mockResolvedValue([]);
  vi.spyOn(api, 'listWorkflowAppRuns').mockResolvedValue([]);
  const hook = vi.spyOn(workbench, 'useWorkflowAppWorkbench');
  const mediaHook = vi.spyOn(media, 'useMediaCatalog');
  const render = async (catalog?: LoadedGateway, settled = false) => {
    mediaHook.mockReturnValue({ catalog, settled, failed: false, retry: vi.fn() });
    await act(async () => root.render(<I18nProvider initialLocale="en"><WorkflowAppPage slug="drama-ad" /></I18nProvider>));
  };
  await render();
  await act(async () => { await vi.dynamicImportSettled(); });
  const draft = (title: string, extra: Partial<DraftScriptItem>): DraftScriptItem =>
    ({ id: title, title, script: '(1) 5s\n店员：欢迎光临。', selected: title === 'Cast', ...extra });
  await act(async () => hook.mock.results.at(-1)!.value.setDrafts([
    draft('initial', {}), draft('Cast', { visualPhotos: [{ ...photo, target: 'turnaround' }] }),
    draft('Set', { visualPhotos: [{ ...photo, target: 'scene' }] }), draft('Product', { productPhoto: photo }),
    draft('Fixed', { scenePhoto: photo }), draft('Missing', { visualPhotos: [{ status: 'failed' }] }),
    draft('Untagged', { visualPhotos: [photo] }), draft('Missing product', { productPhoto: { status: 'failed' } }),
    draft('Duration', { targetDurationSec: 0 }),
  ]));
  const row = (name: string) => Array.from(host.querySelectorAll('.od-wa-draft-select'))
    .find(button => button.querySelector('.od-wa-draft-name')?.textContent === name)!;
  const warning = (name: string) => row(name).getAttribute('aria-description');
  const pending = () => {
    for (const name of ['Cast', 'Set', 'Product', 'Fixed']) {
      expect(row(name).getAttribute('aria-expanded')).toBe('false');
      expect(warning(name)).toBeNull();
    }
    expect(warning('Missing')).toContain('Replace or remove');
    expect(warning('Untagged')).toContain('Choose a use');
    expect(warning('Missing product')).toContain('flagged product photo');
    expect(warning('Duration')).toContain('whole number');
    expect(host.textContent).not.toContain('This server does not support');
  };
  pending();
  if (first !== 'server') {
    await render(gateway, true);
    pending();
    expect(host.textContent).toContain('Loading…');
  }
  if (first === 'failure') {
    await act(async () => bootstrap.reject(new Error('Unavailable')));
    pending();
    expect(host.textContent).toContain('Could not verify the account and workspace');
    return;
  }
  await act(async () => bootstrap.resolve({
    userId: 'test', workspaceId: 'team', dramaImageReview: true, dramaReferenceTargets: true,
    concurrencyLimit: 2, activeRuns: 0, todayCompleted: 0, modelPresets: DRAMA_AD_MODEL_PRESETS,
  }));
  if (first === 'server') {
    pending();
    await render(gateway); // Cached catalog, still under verification.
    pending();
    await render(gateway, true);
  }
  expect(warning('Cast')).toContain('choose an image model');
  expect(warning('Set')).toContain('Change models');
  expect(warning('Product')).toContain('turnaround model');
  expect(warning('Fixed')).toContain('video model');
});
