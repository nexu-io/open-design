// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { installPrivateSession, readPrivateView, verifyPrivateSession } from '../motion/privateSession';
import { setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { ScenarioWorkspace } from './ScenarioWorkspace';
import { StudioProductPicker } from './StudioProductPicker';
import { makeRun, RUN_ID } from './scenarioWorkspaceTestFixtures';

vi.mock('../motion/useMediaCatalog', () => ({
  useMediaCatalog: () => ({ catalog: { status: { providers: [], agents: [], routes: [], capabilities: [] }, models: [] } }),
}));

it.each(['manual', 'studio', 'product'] as const)('ends the %s selection when the first ticket is aborted by an account switch', async mode => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  const run = makeRun();
  let owner = 'a';
  const tickets: string[] = [];
  vi.stubGlobal('fetch', async (path: string, init?: RequestInit) => {
    if (path.endsWith('/tickets')) {
      tickets.push(JSON.parse(String(init?.body)).filename);
      if (tickets.length > 1) return new Response(null, { status: 403 });
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      });
    }
    const data = path === '/auth/me'
      ? { authenticated: true, user: { id: owner }, activeWorkspaceId: 'one' }
      : { run, runs: [run], assets: [], products: [] };
    return Response.json(data, { headers: { 'X-Studio-Owner': owner } });
  });
  setCachedCloudDisklessMode(true);
  const dispose = installPrivateSession(account => {
    setPrivateSwrIdentity({ userId: account?.user?.id, workspaceId: 'one' });
  });
  try {
    await act(async () => verifyPrivateSession());
    await act(async () => root.render(<I18nProvider initialLocale="en">
      {mode === 'product' ? <StudioProductPicker selected={null} onSelect={vi.fn()} toast={{ showToast: vi.fn() }} /> :
        <ScenarioWorkspace scenarioId="black-friday" runId={RUN_ID} stepId="product-images" mode={mode} active
          onRoute={vi.fn()} onExplore={vi.fn()} onOpenHub={vi.fn()} onOpenDesignProject={vi.fn()}
          onOpenMotionProject={vi.fn()} onOpenModelHub={vi.fn()} onOpenBlackFriday={vi.fn()}
          onOpenTemplateLibrary={vi.fn()} onOpenStudioScene={vi.fn()} onOpenProviders={vi.fn()} onOpenMcp={vi.fn()} />}
    </I18nProvider>));
    await act(async () => { await vi.dynamicImportSettled(); });
    if (mode === 'product') {
      await act(async () => document.querySelector<HTMLButtonElement>('[data-product-state=empty]')!.click());
      await act(async () => document.querySelector<HTMLButtonElement>('[data-product-add]')!.click());
    }
    const input = document.querySelector<HTMLInputElement>('input[type=file][multiple]:not(.om-scenario-hidden-file-input)')!;
    const files = ['one.png', 'two.png'].map(name => new File(['fixture'], name, { type: 'image/png' }));
    Object.defineProperty(input, 'files', { value: files });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(tickets).toEqual(['one.png']);
    owner = 'b';
    await act(async () => verifyPrivateSession(true));
    expect(readPrivateView()).toMatchObject({ owner: 'b', revision: 1 });
    expect(tickets).toEqual(['one.png']);
  } finally {
    await act(async () => root.unmount());
    dispose();
    setPrivateSwrIdentity(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
    container.remove();
  }
});
