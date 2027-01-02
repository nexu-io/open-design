// @vitest-environment happy-dom
import { Activity, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { getRemixState, resetGameSkinsForTest } from '../motion/game/gameSkins';
import { beginPrivateOwnerVerification, isVerifyingPrivateOwner, setPrivateSwrIdentity } from '../motion/swrCache';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { GameRemixHost } from './GameRemixHost';
import { ArtifactBrowserPane } from './ArtifactBrowserPane';

// Keep the real drawing and job recovery paths. Only replace bitmap processing in happy-dom.
vi.mock('../motion/game/themeDrawing', async importOriginal => {
  const drawing = await importOriginal<typeof import('../motion/game/themeDrawing')>();
  return {
    ...drawing,
    composeThemeThumb: async () => null,
    drawTheme: (...[model, parts, prompt, options]: Parameters<typeof drawing.drawTheme>) =>
      drawing.drawTheme(model, parts, prompt, { ...options, finish: async part => 'data:image/png;base64,' + part.asset }),
  };
});

const owner = { userId: 'player', workspaceId: 'personal' };
const prompt = 'Night sky!'.repeat(8);
const noop = () => {};
let root: Root;
let container: HTMLDivElement;
const frameFetch = window.happyDOM.settings.fetch;
const interceptor = frameFetch.interceptor;
const theme = (id: string) => document.querySelector<HTMLElement>(`[data-testid="remix-theme-${id}"]`);
const click = (id: string) => act(async () => theme(id)!.click());

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  frameFetch.interceptor = { beforeAsyncRequest: async ({ window: frame }) => new frame.Response('<!doctype html>') };
  localStorage.clear();
  sessionStorage.clear();
  setCachedCloudDisklessMode(false);
  setPrivateSwrIdentity(owner);
  resetGameSkinsForTest();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  setPrivateSwrIdentity(null);
  setCachedCloudDisklessMode(null);
  frameFetch.interceptor = interceptor;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function render(gameId = 'gold-miner', hidden = isVerifyingPrivateOwner(), host = 'ArtifactBrowserPane') {
  const artifact = { id: 'game:' + gameId, projectId: gameId, kind: 'game-project' as const, title: gameId, createdAt: 1, updatedAt: 1 };
  return act(async () => root.render(<I18nProvider initialLocale="en">
    <Activity mode={hidden ? 'hidden' : 'visible'}>
      <div id="editor">
        {host === 'GameRemixHost'
          ? <GameRemixHost artifact={artifact} isTrial previewing canRemix reloadKey={0}>{null}</GameRemixHost>
          : <ArtifactBrowserPane studioMode="game" chatId={null} artifacts={[artifact]} activeTabId={artifact.id}
          openTabIds={[artifact.id]} expanded={false} workspaceItems={[]} onUseGameInAgent={noop}
          onSelectTab={noop} onCloseTab={noop} onNewTab={noop} onOpenWebUrl={noop} onOpenArtifact={noop}
          onOpenResource={noop} onToggleExpand={noop} onClosePane={noop} onAttachArtifact={noop}
          onOpenInDesignStudio={noop} onOpenInMotionStudio={noop} onOpenInAssets={noop} onOpenInBrandKit={noop} />}
      </div>
    </Activity>
  </I18nProvider>));
}

async function generate() {
  await click('ai');
  const input = theme('prompt') as HTMLInputElement;
  expect(input.value).toBe('');
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, prompt);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('generate');
}

function mockDrawing(third: (action: string) => Promise<Response | undefined>, failRead?: () => Promise<void>) {
  const generated: { requestId: string; prompt: string; references?: unknown[] }[] = [];
  const recovery: string[] = [];
  let reads = 0;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const path = String(input);
    if (path.includes('models/capabilities')) return Response.json({ providers: [{ id: 'account', available: true }], routes: {} });
    if (path.includes('models?')) return Response.json({ models: [{
      id: 'account:image', provider: 'account', modelId: 'image', modality: 'image', mode: 'text-to-image', supportsImageReference: true,
    }] });
    if (path.includes('phase1/call')) {
      const args = JSON.parse(String(init?.body)).arguments;
      if (args.action === 'generate') generated.push(args);
      else recovery.push(args.action + ':' + args.jobId);
      const id = args.jobId ?? 'job-' + generated.length;
      if (id === 'job-3') {
        const response = await third(args.action);
        if (response) return response;
      }
      return Response.json({ job: { id, state: 'completed', libraryAssets: [{ assetId: id, versionId: 'v1' }] } });
    }
    if (path.includes('/assets/job-3/') && ++reads === 1 && failRead) {
      await failRead();
      return new Response(null, { status: 503 });
    }
    return Response.json({});
  });
  const ids = () => new Set(generated.map(call => call.requestId));
  return { ids, generated, recovery, reads: () => reads };
}

async function unfinishedTheme(failure: 'part' | 'read' | 'save' | 'running', pendingRead?: PromiseWithResolvers<void>) {
  const batch = mockDrawing(async action => {
    if (action === 'generate') {
      if (failure === 'running') return Response.json({ job: { id: 'job-3', state: 'running' } });
      if (failure !== 'read') return Response.json({ job: { id: 'job-3', state: 'failed', savePending: failure === 'save' } });
    }
    if (action === 'status' && batch.recovery.length === 1) throw new TypeError('offline');
  }, failure === 'read' ? async () => pendingRead?.promise : undefined);
  await render();
  await generate();
  if (failure === 'running') await act(() => vi.advanceTimersByTimeAsync(1500));
  expect(batch.ids().size).toBe(3);
  await click('ai-close');
  if (pendingRead) {
    await hideForVerification();
    await act(async () => pendingRead.resolve());
    act(() => { setPrivateSwrIdentity(owner); });
    await render();
  }
  expect(theme('failed-inline')?.textContent).toContain('2 of 3 pictures are drawn and kept');
  return batch;
}

async function hideForVerification() {
  act(() => beginPrivateOwnerVerification());
  await render();
  expect(document.querySelector<HTMLElement>('#editor')!.style.display).toBe('none');
  expect(theme('prompt')).toBeNull();
  expect(theme('failed-inline')).toBeNull();
}

it.each(['part', 'read', 'save', 'running'] as const)('recovers a theme after same-owner verification: %s', async failure => {
  const batch = await unfinishedTheme(failure);
  if (failure === 'read') await click('ai');
  await hideForVerification();
  act(() => { setPrivateSwrIdentity(owner); });
  await render();
  await click(failure === 'read' ? 'retry-popover' : 'retry');
  expect(batch.ids().size).toBe(failure === 'part' ? 4 : 3);
  if (failure === 'part') {
    expect(batch.generated[3].prompt).toBe(batch.generated[2].prompt);
    expect(batch.generated[3].references).toEqual([{ assetId: 'job-1', versionId: 'v1' }]);
  }
  if (failure === 'read') expect(batch.reads()).toBe(2);
  if (failure === 'save') expect(batch.recovery).toEqual(['retry_save:job-3']);
  if (failure === 'running') expect(batch.recovery).toEqual(['status:job-3', 'status:job-3']);
  expect(Object.values(getRemixState().aiThemes)).toMatchObject([{ prompt }]);
});

it('keeps a saved reference when its read fails during verification', async () => {
  const batch = await unfinishedTheme('read', Promise.withResolvers<void>());
  await click('retry');
  expect(batch.ids().size).toBe(3);
  expect(batch.reads()).toBe(2);
  expect(Object.values(getRemixState().aiThemes)).toMatchObject([{ prompt }]);
});

it.each(['account', 'workspace', 'sign-out', 'game', 'remount'])('forgets the old theme after %s', async change => {
  const batch = await unfinishedTheme('save');
  await hideForVerification();
  if (change === 'remount') await act(async () => root.render(null));
  act(() => {
    if (change === 'sign-out') setPrivateSwrIdentity(null, true);
    else setPrivateSwrIdentity({
      userId: change === 'account' ? 'other' : owner.userId,
      workspaceId: change === 'workspace' ? 'team' : owner.workspaceId,
    });
  });
  await render(change === 'game' ? 'comet-guard' : 'gold-miner');
  expect(theme('retry')).toBeNull();
  expect(batch.ids().size).toBe(3);
  if (change === 'sign-out') return;
  await generate();
  expect(batch.ids().size).toBe(6);
  expect(batch.recovery).toEqual([]);
});

it('omits Retry when leaving the page has discarded the batch', async () => {
  const batch = await unfinishedTheme('part');
  await render('gold-miner', true);
  await render();
  expect(theme('retry')).toBeNull();
  await click('ai');
  expect(theme('retry-popover')).toBeNull();
  expect(batch.ids().size).toBe(3);
});

for (const host of ['ArtifactBrowserPane', 'GameRemixHost']) {
  for (const action of ['generate', 'status']) {
    it.each(['completed', 'save-pending', 'running', 'cancelled'])(
      host + ' recovers a %s picture after Stop during ' + action, async state => {
        const response = Promise.withResolvers<void>();
        const id = 'job-3';
        let waiting = false;
        const batch = mockDrawing(async request => {
          if (request !== action) return request === 'generate' ? Response.json({ job: { id, state: 'running' } }) : undefined;
          if (waiting) return;
          waiting = true;
          await response.promise;
          if (state === 'save-pending') return Response.json({ job: { id, state: 'failed', savePending: true } });
          if (state !== 'completed') return Response.json({ job: { id, state } });
        });
        await render('gold-miner', false, host);
        await generate();
        if (action === 'status') await act(() => vi.advanceTimersByTimeAsync(1500));
        expect(waiting).toBe(true);
        await click('cancel');
        await act(async () => response.resolve());
        expect(theme('drawn')).toBeNull();
        expect((theme('prompt') as HTMLInputElement).value).toBe(prompt);
        await click('generate');
        expect(batch.ids().size).toBe(state === 'cancelled' ? 4 : 3);
        if (state === 'save-pending') expect(batch.recovery.at(-1)).toBe('retry_save:job-3');
        if (state === 'running') expect(batch.recovery.filter(call => call === 'status:job-3')).toHaveLength(action === 'status' ? 2 : 1);
        expect(Object.values(getRemixState().aiThemes)).toMatchObject([{ prompt }]);
      },
    );
  }
}
