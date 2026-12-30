// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ensureActiveLocaleNamespaces } from '../i18n/I18n';
import { DeferredHomeTemplateGallery } from './DeferredHomeTemplateGallery';

vi.mock('../i18n/I18n', () => ({ ensureActiveLocaleNamespaces: vi.fn() }));
vi.mock('../super-agent/HomeTemplateGallery', () => ({
  HomeTemplateGallery: () => <section className="om-sa-home-templates">Templates</section>,
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
const props = { active: true, onOpenGame: vi.fn(), onOpenProject: vi.fn(), onNavigate: vi.fn() };

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement('div');
  container.className = 'om-sa-messages';
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each(['intersection', 'pointer'])('reserves the slot without idle loading until %s', async intent => {
  vi.useFakeTimers();
  let notify!: (entries: { isIntersecting: boolean }[]) => void;
  const disconnect = vi.fn();
  const observe = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof notify) { notify = callback; }
    observe = observe;
    disconnect = disconnect;
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return new DOMRect(0, this === container ? 0 : 3000, 500, 800);
  });
  await act(async () => root.render(<DeferredHomeTemplateGallery {...props} />));
  await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
  expect(ensureActiveLocaleNamespaces).not.toHaveBeenCalled();
  const slot = container.querySelector('.om-sa-home-templates')!;
  expect(observe).toHaveBeenCalledWith(slot);
  expect(slot.textContent).toBe('');
  vi.useRealTimers();
  await act(async () => {
    if (intent === 'intersection') notify([{ isIntersecting: true }]);
    else slot.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
  });
  expect(disconnect).toHaveBeenCalled();
  await act(async () => vi.dynamicImportSettled());
  expect(container.textContent).toBe('Templates');
});

it('renders an already visible slot immediately when the route becomes active', async () => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 500, 800));
  await act(async () => root.render(<DeferredHomeTemplateGallery {...props} active={false} />));
  expect(container.textContent).toBe('');
  await act(async () => root.render(<DeferredHomeTemplateGallery {...props} />));
  await act(async () => vi.dynamicImportSettled());
  expect(container.textContent).toBe('Templates');
});

it('loads an offscreen social preview as soon as the route is active', async () => {
  const original = window.location.href;
  window.history.replaceState(null, '', '?preview=social');
  try {
    vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} });
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return new DOMRect(0, this === container ? 0 : 3000, 500, 800);
    });
    await act(async () => root.render(<DeferredHomeTemplateGallery {...props} active={false} />));
    expect(container.textContent).toBe('');
    await act(async () => root.render(<DeferredHomeTemplateGallery {...props} />));
    await act(async () => vi.dynamicImportSettled());
    expect(container.textContent).toBe('Templates');
  } finally {
    window.history.replaceState(null, '', original);
  }
});
