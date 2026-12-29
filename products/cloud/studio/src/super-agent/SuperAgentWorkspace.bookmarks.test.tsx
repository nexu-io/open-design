// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { communityGames, gameTrialPath } from '../motion/game/gameCatalog';
import { setCachedCloudDisklessMode, setCloudAuthHint } from '../utils/cloudRuntime';
import { SuperAgentWorkspace } from './SuperAgentWorkspace';

const pin = '55555555-5555-4555-8555-555555555555';
const latest = '66666666-6666-4666-8666-666666666666';

function gameBookmark(id: string, lookup: (publication: string | null) => Response) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  setCachedCloudDisklessMode(true);
  setCloudAuthHint('authenticated');
  const settings = window.happyDOM.settings;
  const loadFrames = settings.enableIframePageLoading;
  settings.enableIframePageLoading = false;
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  onTestFinished(() => {
    act(() => root.unmount());
    container.remove();
    settings.enableIframePageLoading = loadFrames;
    setCloudAuthHint(null);
    setCachedCloudDisklessMode(null);
    vi.unstubAllGlobals();
  });
  const reads: (string | null)[] = [];
  const details: (string | null)[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = new URL(String(input), location.href);
    if (url.pathname === `/cloud-api/games/${id}/card`) {
      const publication = url.searchParams.get('templatePublicationId');
      reads.push(publication);
      details.push(url.searchParams.get('details'));
      return lookup(publication);
    }
    if (url.pathname === '/cloud-api/games') return Response.json({ games: [card(id, latest)], counts: { all: 1 }, total: 1, nextOffset: null });
    return Response.json({});
  }));
  const render = (active: boolean, publication?: string) => act(async () => {
    root.render(<I18nProvider initialLocale="en">
      <SuperAgentWorkspace active={active} isGameStudioRoute chatId={null} requestedMode="game"
        requestedGameId={id} requestedGamePublicationId={publication}
        onChatIdChange={vi.fn()} onOpenDesignProject={vi.fn()} onOpenMotionProject={vi.fn()} onOpenAsset={vi.fn()}
        onOpenBrandKit={vi.fn()} onOpenAgentSettings={vi.fn()} onOpenMcp={vi.fn()} />
    </I18nProvider>);
  });
  return { render, reads, details, frame: () => container.querySelector<HTMLIFrameElement>('.om-sa-viewer iframe') };
}

function card(id: string, publication: string) {
  return { ...communityGames[0], id, source: 'template', external: undefined, multiplayer: false,
    templatePublicationId: publication, playUrl: gameTrialPath(id) };
}

it.each(['unknown slug', 'missing publication', 'wrong publication', 'wrong game'])(
  'reports the %s once and keeps the viewer closed even when the catalog has a fallback', async problem => {
    const id = problem === 'unknown slug' ? 'unknown-slug' : communityGames[0].id;
    const publication = problem === 'unknown slug' ? undefined : pin;
    const { render, reads, frame } = gameBookmark(id, () => {
      if (problem === 'wrong publication') return Response.json(card(id, latest));
      if (problem === 'wrong game') return Response.json(card('other-game', pin));
      return Response.json({ error: 'Unavailable' }, { status: 404 });
    });
    await render(true, publication);
    expect(document.body.textContent).toContain('Could not load games');
    expect(frame()).toBeNull();
    await render(false, publication);
    await render(true, publication);
    expect(reads).toEqual([publication ?? null]);
    expect(frame()).toBeNull();
  },
);

it('loads the latest publication when the same game loses its bookmark pin', async () => {
  const id = 'trial-lantern';
  const { render, reads, details, frame } = gameBookmark(id, publication => Response.json({ ...card(id, publication ?? latest), playDetails: true }));
  await render(true, pin);
  await act(async () => { await vi.dynamicImportSettled(); });
  expect(frame()?.src).toContain(`templatePublicationId=${pin}`);
  await render(false, pin);
  await render(true, pin);
  expect(reads).toEqual([pin]);
  await render(true);
  expect(reads).toEqual([pin, null]);
  expect(details).toEqual(['play', 'play']);
  expect(frame()?.src).toContain(`templatePublicationId=${latest}`);
});

it.each([false, true])('avoids repeated lookups for a bundle without remix (confirmed: %s)', async confirmed => {
  const id = 'trial-lantern';
  const { render, reads } = gameBookmark(id, publication => Response.json({
    ...card(id, publication ?? latest), remix: undefined, description: 'CMS', controls: 'Tap',
    playDetails: confirmed || undefined,
  }));
  await render(true);
  await act(async () => { await vi.dynamicImportSettled(); });
  await render(false);
  await render(true);
  expect(reads).toEqual(confirmed ? [null] : [null, latest]);
});
