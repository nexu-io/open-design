// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WorkspacePage } from '../motion/workspacePageRouting';
import { HtmlCommunityRoutes } from './HtmlCommunityRoutes';

let change: (itemId: string | null) => void;
vi.mock('./lazyPages', () => ({
  LazyHtmlCommunityPage: (props: { onItemRouteChange: typeof change }) => { change = props.onItemRouteChange; return null; },
  LazyProfilePage: () => null,
}));

let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setup(item: string | null) {
  const navigatePage = vi.fn();
  const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
  const view = (htmlCommunityItem: string | null) => (
    <HtmlCommunityRoutes page={{ htmlCommunity: true, htmlCommunityItem } as WorkspacePage}
      locale="en" navigatePage={navigatePage} openMcp={vi.fn()} />
  );
  const show = (id: string | null) => act(() => root.render(view(id)));
  show(item);
  const open = (id: string | null) => act(() => change(id));
  return { navigatePage, back, open, show };
}

const target = (htmlCommunityItem: string | null) => ({ htmlCommunity: true, htmlCommunityItem });

it('adds one history entry for a work opened from the list and leaves it on close', () => {
  const h = setup(null);
  h.open('orbit');
  expect(h.navigatePage).toHaveBeenLastCalledWith(target('orbit'), false);
  h.show('orbit');
  h.open('atlas');
  expect(h.navigatePage).toHaveBeenLastCalledWith(target('atlas'), true);
  h.show('atlas');
  h.open(null);
  expect(h.back).toHaveBeenCalledOnce();
  expect(h.navigatePage).toHaveBeenCalledTimes(2);
});

it('replaces the entry when closing a directly loaded or revisited work', () => {
  const h = setup('orbit');
  h.open(null);
  expect(h.navigatePage).toHaveBeenLastCalledWith(target(null), true);
  h.show(null);
  h.open('orbit');
  h.show('orbit');
  h.show(null);
  h.show('orbit');
  h.open(null);
  expect(h.navigatePage).toHaveBeenLastCalledWith(target(null), true);
  expect(h.back).not.toHaveBeenCalled();
});
