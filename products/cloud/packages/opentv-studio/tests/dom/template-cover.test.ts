import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TemplateCoverImage } from '../../web/src/components/home/TemplateCoverImage';

it('replaces each cover placeholder on load or error and resets it when the source changes', () => {
  const container = document.createElement('div');
  const root = createRoot(container);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const render = (src: string) => act(() => root.render(createElement(TemplateCoverImage, {
    src,
    placeholder: 'pending',
    fallback: 'unavailable',
  })));
  try {
    render('/covers/a.jpg');
    expect(container.textContent).toBe('pending');
    const image = container.querySelector('img')!;
    Object.defineProperties(image, { naturalWidth: { value: 400 }, naturalHeight: { value: 800 } });
    act(() => { image.dispatchEvent(new Event('load')); });
    expect(container.textContent).toBe('');
    expect(container.querySelector('.otv-cover-portrait')).toBe(image);
    expect(container.querySelector('.otv-cover-blur')).toBeTruthy();

    render('/covers/b.jpg');
    expect(container.textContent).toBe('pending');
    expect(container.querySelector('.otv-cover-blur')).toBeNull();
    act(() => { container.querySelector('img')!.dispatchEvent(new Event('error')); });
    expect(container.textContent).toBe('unavailable');

    render('/covers/c.jpg');
    expect(container.textContent).toBe('pending');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
