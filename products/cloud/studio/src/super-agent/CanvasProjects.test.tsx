// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CanvasProjects, recentCanvases } from './CanvasProjects';

vi.mock('../i18n/I18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }));
const workspace = vi.hoisted(() => ({ state: 'signed-out', projects: [] as { id: string; title: string }[] }));
vi.mock('../motion/AccountSettings', () => ({ useAccountSummary: () => ({ account: workspace }) }));
vi.mock('../utils/cloudRuntime', () => ({ useIsKnownCloudGuest: () => false }));
vi.mock('../motion/tv/useMyTvWorkspace', () => ({
  useMyTvWorkspace: () => ({ projects: workspace.projects, assets: [] }),
  buildProjectCoversMap: () => new Map(),
}));

it('shows one card for a bound canvas and routes it to the original chat', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  workspace.state = 'signed-in';
  workspace.projects = [{ id: 'bound', title: 'Already in agent' }, { id: 'unbound', title: 'TV only' }];
  const container = document.createElement('div');
  const root = createRoot(container);
  const open = vi.fn();
  try {
    await act(async () => root.render(<CanvasProjects active onUpload={vi.fn()} actions={{
      create: vi.fn(), open, recent: [{ id: 'chat', title: 'General', canvasProjectId: 'bound', hasCanvas: true,
        engine: 'pilot', state: 'idle', messageCount: 1, artifactCount: 1, createdAt: 1, updatedAt: 2 }],
    }} />));
    const cards = container.querySelectorAll<HTMLButtonElement>('.om-sa-canvas-project');
    expect([...cards].map(card => card.querySelector('strong')?.textContent)).toEqual(['General', 'TV only']);
    expect(cards[0].querySelector('time')?.dateTime).toBe(new Date(2).toISOString());
    expect(cards[1].querySelector('time')).toBeNull();
    expect(cards[0].querySelector('img')?.src).toContain('/opentv-app/stills/project-studio.webp');
    cards[0].click();
    expect(open).toHaveBeenCalledWith('chat');
  } finally {
    workspace.state = 'signed-out';
    workspace.projects = [];
    await act(async () => root.unmount());
  }
});

it('orders canvases from every entry by last edit and keeps one card per project', () => {
  const studio = { id: '1', kind: 'short-drama', title: 'Studio', createdAt: '2026-01-01' };
  const home = { id: '2', kind: 'custom', title: 'Canvas', createdAt: '2026-01-02' };
  const updated = { ...studio, title: 'Edited', updatedAt: '2026-01-03' };
  expect(recentCanvases([studio, home, updated])).toEqual([updated, home]);
});

it('renders the actions immediately without loading a studio frame', async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement('div');
  const root = createRoot(container);
  const upload = vi.fn();
  try {
    await act(async () => root.render(<CanvasProjects active onUpload={upload} />));
    expect(container.querySelector('iframe')).toBeNull();
    expect(container.textContent).toContain('New canvas');
    const buttons = Array.from(container.querySelectorAll('button'));
    await act(async () => buttons.find(b => b.textContent?.includes('Upload assets'))!.click());
    expect(upload).toHaveBeenCalledOnce();
    expect(container.querySelector('h2')?.textContent).toBe('Recent projects');
    expect(container.textContent).not.toContain('View all');
  } finally {
    await act(async () => root.unmount());
  }
});
