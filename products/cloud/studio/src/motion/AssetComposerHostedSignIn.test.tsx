// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import * as popup from './popupAuth';
import { AssetComposer } from './AssetComposer';
import { EntitlementModalHost, preloadEntitlementPromoModal } from './EntitlementModalHost';
import { captureGuestComposerEvents } from './guestComposerTrackingTestUtils';

vi.mock('../utils/hostedPopup', async original => ({
  ...await original<typeof import('../utils/hostedPopup')>(), hostedPopupApi: 'https://accounts.example.test',
}));
vi.mock('./gatewayClient', () => ({
  loadGateway: async () => ({ models: [], status: { providers: [], routes: {} } }),
  gatewayRequest: () => new Promise(() => {}), invalidateGatewayCache: vi.fn(),
}));
vi.mock('./WorkspaceFrame', () => ({ useWorkspaceChrome: () => ({}) }));
vi.mock('./tracking', async original => ({ ...await original<typeof import('./tracking')>(), trackMotion: vi.fn() }));

it('reports only a modal open when asset generation reaches the hosted sign-in dialog', async () => {
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('guest');
  const events = captureGuestComposerEvents();
  const open = vi.spyOn(popup, 'openAuthPopup').mockResolvedValue({ kind: 'cancelled' });
  try {
    await preloadEntitlementPromoModal();
    await act(async () => root.render(<I18nProvider initialLocale="en">
      <EntitlementModalHost />
      <AssetComposer active draft={{ modality: 'image', prompt: 'Forest', references: [] }}
        setDraft={vi.fn()} agentReferences={[]} setAgentReferences={vi.fn()} jobs={[]} mode="direct" onMode={vi.fn()}
        taskIds={{}} history={{ tasks: [], loading: false, onRetry: vi.fn(), onSelect: vi.fn() }} selectingTask={false}
        onNew={vi.fn()} onChatChanged={vi.fn()} onChatStarted={vi.fn()} onCancel={vi.fn()} onView={vi.fn()}
        onReference={vi.fn()} onCreated={vi.fn()} onError={vi.fn()} onClose={vi.fn()} />
    </I18nProvider>));
    await act(async () => container.querySelector<HTMLButtonElement>('.om-creation-submit-button')!.click());
    const provider = container.querySelector<HTMLButtonElement>('[data-auth-provider=github]');
    expect(provider).toBeTruthy();
    const packets = await events(true);
    const gate = packets.find(p => p.event_name === 'element_viewed' && p.properties.area === 'entitlement_gate');
    expect(gate?.properties.entry_id).toBeTruthy();
    expect(packets.filter(p => p.event_name === 'element_clicked')).toMatchObject([{
      properties: { area: 'composer', element: 'open_sign_in_modal', entry_id: gate!.properties.entry_id },
    }]);
    await act(async () => provider!.click());
    expect(open).toHaveBeenCalledOnce();
    expect((await events(true)).filter(p => p.event_name === 'element_clicked')).toMatchObject([
      { properties: { area: 'composer', element: 'open_sign_in_modal', entry_id: gate!.properties.entry_id } },
      { properties: { area: 'entitlement_gate', element: 'sign_in', entry_id: gate!.properties.entry_id } },
    ]);
  } finally {
    open.mockRestore();
    act(() => root.unmount());
    container.remove();
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
  }
});
