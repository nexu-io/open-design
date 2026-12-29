// @vitest-environment happy-dom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudioRouterProvider } from './createAppRouter';
import { KeepAliveSlot, useKeepAliveVisited } from './KeepAliveOutlet';
import { isKeepAliveRoute, type WorkspaceRouteId } from './routeRegistry';
import { TemplateGalleryCard } from '../motion/TemplateGalleryCard';
import { I18nProvider } from '../i18n/I18n';
import { useCloudAccountEpoch } from '../utils/cloudRuntime';
import { useCheckoutReturnRefresh } from '../motion/entitlementAttribution';
import { useAccountSummary } from '../motion/AccountSettings';
import { useMediaCatalog } from '../motion/useMediaCatalog';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  history.replaceState(null, '', '/');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  history.replaceState(null, '', '/');
});

describe('OPEND-9261 KeepAlive eviction & leak prevention', () => {
  it('marks explore as non-keepAlive so leaving /explore unmounts its heavy DOM tree', () => {
    expect(isKeepAliveRoute('explore')).toBe(false);
    expect(isKeepAliveRoute('tv')).toBe(true);
    expect(isKeepAliveRoute('agent')).toBe(true);
    expect(isKeepAliveRoute('assets')).toBe(true);
  });

  it('evicts idle agent/assets on leave while keeping pinned tv mounted across tv -> explore -> agent -> tv round-trips', async () => {
    let setActive!: (id: WorkspaceRouteId) => void;
    let setRetained!: (ids: WorkspaceRouteId[]) => void;

    function Harness() {
      const [activeId, setActiveId] = useState<WorkspaceRouteId>('tv');
      const [retainedList, setRetainedList] = useState<WorkspaceRouteId[]>([]);
      setActive = setActiveId;
      setRetained = setRetainedList;
      const retainedRoutes = new Set<WorkspaceRouteId>(retainedList);
      const visited = useKeepAliveVisited(activeId, [], { retainedRoutes, maxHiddenSlots: 1 });
      return (
        <>
          <KeepAliveSlot routeId="tv" active={activeId === 'tv'} visited={visited} className="slot-tv">
            <div data-tv-frame="true">TV iframe host</div>
          </KeepAliveSlot>
          <KeepAliveSlot routeId="explore" active={activeId === 'explore'} visited={visited} className="slot-explore">
            <div data-explore-body="true">Explore catalog</div>
          </KeepAliveSlot>
          <KeepAliveSlot routeId="agent" active={activeId === 'agent'} visited={visited} className="slot-agent">
            <input aria-label="Agent draft" defaultValue="idle" />
          </KeepAliveSlot>
          <KeepAliveSlot routeId="assets" active={activeId === 'assets'} visited={visited} className="slot-assets">
            <input aria-label="Assets draft" defaultValue="idle" />
          </KeepAliveSlot>
        </>
      );
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/studios/tv']}>
          <Harness />
        </StudioRouterProvider>,
      ),
    );

    const tvNode = container.querySelector('[data-tv-frame="true"]');
    expect(tvNode).not.toBeNull();

    // 1. Navigate TV -> Explore: TV stays mounted (pinned), Explore mounts active.
    await act(async () => setActive('explore'));
    expect(container.querySelector('[data-tv-frame="true"]')).toBe(tvNode);
    expect(container.querySelector<HTMLElement>('.slot-tv')?.hidden).toBe(true);
    expect(container.querySelector('[data-explore-body="true"]')).not.toBeNull();

    // 2. Navigate Explore -> Design/Agent (idle): Explore unmounts immediately, TV stays pinned.
    await act(async () => setActive('agent'));
    expect(container.querySelector('[data-explore-body="true"]')).toBeNull();
    expect(container.querySelector('[data-tv-frame="true"]')).toBe(tvNode);
    expect(container.querySelector('[aria-label="Agent draft"]')).not.toBeNull();

    // 3. Navigate Agent (idle) -> TV: idle Agent unmounts immediately, only TV remains mounted.
    await act(async () => setActive('tv'));
    expect(container.querySelector('[data-explore-body="true"]')).toBeNull();
    expect(container.querySelector('[aria-label="Agent draft"]')).toBeNull();
    expect(container.querySelector('[data-tv-frame="true"]')).toBe(tvNode);
    expect(container.querySelector<HTMLElement>('.slot-tv')?.hidden).toBe(false);

    // 4. Busy Agent stays mounted when switching to TV, then evicts once it becomes idle while hidden.
    await act(async () => setActive('agent'));
    const agentInput = container.querySelector<HTMLInputElement>('[aria-label="Agent draft"]')!;
    agentInput.value = 'unsent prompt';
    await act(async () => setRetained(['agent']));
    await act(async () => setActive('tv'));
    expect(container.querySelector('[aria-label="Agent draft"]')).toBe(agentInput);
    expect(container.querySelector<HTMLElement>('.slot-agent')?.hidden).toBe(true);

    // Once Agent becomes idle while hidden, it evicts without waiting for another navigation.
    await act(async () => setRetained([]));
    expect(container.querySelector('[aria-label="Agent draft"]')).toBeNull();
    expect(container.querySelector('[data-tv-frame="true"]')).toBe(tvNode);

    // 5. LRU eviction: when both agent and assets are retained and maxHiddenSlots=1,
    // navigating agent -> assets -> tv keeps MRU (assets) + pinned (tv) and evicts LRU (agent).
    await act(async () => {
      setRetained(['agent', 'assets']);
      setActive('agent');
    });
    await act(async () => setActive('assets'));
    await act(async () => setActive('tv'));
    expect(container.querySelector('[data-tv-frame="true"]')).toBe(tvNode);
    expect(container.querySelector('[aria-label="Assets draft"]')).not.toBeNull();
    expect(container.querySelector('[aria-label="Agent draft"]')).toBeNull();
  });

  it('does not mount idle <video> elements in TemplateGalleryCard while active is false', async () => {
    const template = {
      id: 'tpl-1',
      title: 'Kinetic Title',
      posterUrl: '/poster.webp',
      previewUrl: '/preview.mp4',
      category: 'motion',
    } as Parameters<typeof TemplateGalleryCard>[0]['template'];

    let setPlaying!: (next: boolean) => void;
    function CardHarness() {
      const [playing, setPlayingState] = useState(false);
      setPlaying = setPlayingState;
      return (
        <I18nProvider initialLocale="en">
          <TemplateGalleryCard template={template} active={playing} onSelect={() => {}} />
        </I18nProvider>
      );
    }

    await act(async () => root.render(<CardHarness />));
    expect(container.querySelector('video')).toBeNull();

    await act(async () => setPlaying(true));
    expect(container.querySelector('video')?.getAttribute('src')).toBe('/preview.mp4');

    await act(async () => setPlaying(false));
    expect(container.querySelector('video')).toBeNull();
  });

  it('deduplicates global window/document listeners across multiple shared hook consumers', async () => {
    const counts = new Map<string, number>();
    const origWinAdd = window.addEventListener.bind(window);
    const origWinRem = window.removeEventListener.bind(window);
    const origDocAdd = document.addEventListener.bind(document);
    const origDocRem = document.removeEventListener.bind(document);

    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, opts) => {
      counts.set(`window:${type}`, (counts.get(`window:${type}`) ?? 0) + 1);
      return origWinAdd(type, listener as EventListenerOrEventListenerObject, opts);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, opts) => {
      counts.set(`window:${type}`, Math.max(0, (counts.get(`window:${type}`) ?? 0) - 1));
      return origWinRem(type, listener as EventListenerOrEventListenerObject, opts);
    });
    vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, opts) => {
      counts.set(`document:${type}`, (counts.get(`document:${type}`) ?? 0) + 1);
      return origDocAdd(type, listener as EventListenerOrEventListenerObject, opts);
    });
    vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, opts) => {
      counts.set(`document:${type}`, Math.max(0, (counts.get(`document:${type}`) ?? 0) - 1));
      return origDocRem(type, listener as EventListenerOrEventListenerObject, opts);
    });

    function Consumer({ index }: { index: number }) {
      useCloudAccountEpoch();
      useCheckoutReturnRefresh('explore', 'explore_bf_grid');
      useAccountSummary({ eager: false });
      useMediaCatalog(false);
      return <span data-consumer={index} />;
    }

    await act(async () =>
      root.render(
        <>
          <Consumer index={1} />
          <Consumer index={2} />
          <Consumer index={3} />
          <Consumer index={4} />
          <Consumer index={5} />
        </>,
      ),
    );

    // 5 consumers must register O(1) shared listeners rather than 5x per hook.
    expect(counts.get('window:motion:account-changed') ?? 0).toBe(1);
    expect(counts.get('window:motion:account-resync') ?? 0).toBe(1);
    expect(counts.get('window:motion:gateway-changed') ?? 0).toBe(1);
    expect(counts.get('window:motion:upgrade-plans-opened') ?? 0).toBe(1);
    expect(counts.get('window:focus') ?? 0).toBe(0);
    expect(counts.get('document:visibilitychange') ?? 0).toBe(0);

    // Unmounting all consumers must detach every shared listener.
    await act(async () => root.render(null));
    expect(counts.get('window:motion:account-changed') ?? 0).toBe(0);
    expect(counts.get('window:motion:account-resync') ?? 0).toBe(0);
    expect(counts.get('window:motion:gateway-changed') ?? 0).toBe(0);
    expect(counts.get('window:motion:upgrade-plans-opened') ?? 0).toBe(0);
  });

  it('does not spuriously mount or pin tv iframe when activeRouteId is explicitly mapped to agent on a TV companion URL', async () => {
    function CompanionHarness() {
      const visited = useKeepAliveVisited('agent', ['agent'], { retainedRoutes: new Set() });
      return (
        <>
          <KeepAliveSlot routeId="tv" active={false} visited={visited} className="slot-tv">
            <div data-tv-frame="true">TV iframe host</div>
          </KeepAliveSlot>
          <KeepAliveSlot routeId="agent" active visited={visited} className="slot-agent">
            <div data-agent-companion="true">TV Canvas Companion</div>
          </KeepAliveSlot>
        </>
      );
    }

    await act(async () =>
      root.render(
        <StudioRouterProvider memory initialEntries={['/studios/tv/projects/p1/canvas/c1']}>
          <CompanionHarness />
        </StudioRouterProvider>,
      ),
    );

    expect(container.querySelector('[data-agent-companion="true"]')).not.toBeNull();
    expect(container.querySelector('[data-tv-frame="true"]')).toBeNull();
  });
});
