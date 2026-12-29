import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OFFICIAL_MATERIAL_PRESETS as presets } from '../../../opentv-shared/material-presets';
import type { CanvasNode, MaterialCategory } from '../../../opentv-shared/types';
import { NodeParamDock } from '../../web/src/components/canvas/NodeParamDock';
import { initializeStore, useAppStore } from '../../web/src/store/useAppStore';

let root: Root;
let mount: ReturnType<typeof initializeStore>;
const find = (id: string) => document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
const click = (button: HTMLElement) => act(() => button.click());
const strip = () => [...find('dock-visual-quick-strip')!.querySelectorAll('button')];
const options = () => [...find('dock-presets-popover')!.querySelectorAll<HTMLButtonElement>('.otv-dock-popover-scroll [aria-pressed]')];

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  mount = initializeStore({ get: () => null, set() {} });
  mount.setLocale('en-US');
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  act(() => root.unmount());
  await mount.dispose();
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

function render(type: 'image' | 'video') {
  const node: CanvasNode = {
    id: 'n', type, position: { x: 0, y: 0 },
    data: { label: type, nodeType: type, status: 'idle', prompt: 'Keep this text' },
  };
  const patch = vi.fn();
  useAppStore.setState({ updateNode: patch });
  const draw = () => act(() => root.render(createElement(NodeParamDock, { node })));
  draw();
  return { node, patch, draw };
}

it.each(['image', 'video'] as const)('maps each %s shortcut and switches directly to the full preset library', type => {
  render(type);
  const categories: MaterialCategory[] = ['style', 'palette', type === 'video' ? 'camera' : 'composition'];
  categories.forEach((category, index) => {
    click(strip()[index]);
    expect(strip().map(button => button.ariaExpanded)).toEqual(categories.map(item => String(item === category)));
    expect(find('dock-presets-btn')!.ariaExpanded).toBe('false');
    expect(find('dock-preset-tab-style')).toBeNull();
    const expected = presets.filter(item => item.category === category);
    expect(options()).toHaveLength(expected.length);
    expected.forEach((item, i) => expect(options()[i].textContent).toContain(item.nameEn));
  });
  click(find('dock-presets-btn')!);
  expect(find('dock-presets-btn')!.ariaExpanded).toBe('true');
  expect(find('dock-preset-tab-' + categories[2])!.ariaPressed).toBe('true');
  click(find('dock-preset-tab-quick')!);
  expect(find('dock-preset-tab-quick')!.ariaPressed).toBe('true');
  click(strip()[0]);
  expect(find('dock-preset-tab-quick')).toBeNull();
  click(strip()[0]);
  expect(find('dock-presets-popover')).toBeNull();
});

it('keeps other selections and prompt text when clearing a shortcut', () => {
  const { node, patch, draw } = render('image');
  for (const index of [0, 1]) {
    click(strip()[index]);
    click(options()[0]);
    Object.assign(node.data, patch.mock.lastCall![1]);
    draw();
  }
  click(strip()[1]);
  expect(find('dock-presets-selected-summary')!.textContent).toMatch(/^1\b/);
  expect(find('dock-presets-clear-all-btn')).toBeNull();
  click(find('dock-presets-clear-tab-btn')!);
  const change = patch.mock.lastCall![1];
  expect(change.presets.styleIds).toEqual(node.data.presets?.styleIds);
  expect(change.presets.paletteIds ?? []).toHaveLength(0);
  expect(change.prompt).toContain('Keep this text');

  Object.assign(node.data, change);
  draw();
  click(find('dock-presets-btn')!);
  click(find('dock-presets-clear-all-btn')!);
  expect(patch.mock.lastCall![1].prompt.trim()).toBe('Keep this text');
});

it('switches between More, pinned tools and the video strip without closing the same category', () => {
  render('video');
  click(find('dock-top-more-btn')!);
  const rows = [...document.querySelectorAll('.otv-top-more-row')];
  click(rows[1].querySelector<HTMLButtonElement>('.otv-top-more-pin')!);
  click(rows[2].querySelector<HTMLButtonElement>('.otv-top-more-action')!);
  expect(options()[0].textContent).toContain(presets.find(item => item.category === 'rhythm')!.nameEn);
  expect(find('dock-preset-tab-style')).toBeNull();

  const pinned = [...document.querySelectorAll<HTMLButtonElement>('.otv-dock-add-ref-btn[data-dock-presets-trigger]')]
    .find(button => button.textContent === 'Camera')!;
  click(pinned);
  expect(pinned.ariaExpanded).toBe('true');
  expect(options()[0].textContent).toContain(presets.find(item => item.category === 'camera')!.nameEn);
  click(strip()[2]);
  expect(pinned.ariaExpanded).toBe('false');
  expect(strip()[2].ariaExpanded).toBe('true');
  click(find('dock-presets-btn')!);
  expect(find('dock-preset-tab-camera')!.ariaPressed).toBe('true');
});
