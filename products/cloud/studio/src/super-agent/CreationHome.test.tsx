// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { NearScreenIntersectionObserver } from '../hooks/intersectionObserverTestUtils';
import { I18nProvider } from '../i18n/I18n';
import { CreationHome } from './CreationHome';

vi.mock('../motion/trackingV2', () => ({ trackV2ElementViewed: vi.fn() }));

it('shows the Seedance poster through paint and cancels idle playback when leaving home', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', NearScreenIntersectionObserver);
  vi.useFakeTimers();
  const idle = vi.fn(() => 42);
  const cancel = vi.fn();
  vi.stubGlobal('requestIdleCallback', idle);
  vi.stubGlobal('cancelIdleCallback', cancel);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const render = (active: boolean) => act(async () => root.render(<I18nProvider initialLocale="en">
    <CreationHome active={active} composer={null} examples={null} templates={null} onHomePrompt={vi.fn()} onEnterMode={vi.fn()} />
  </I18nProvider>));
  try {
    await render(true);
    expect(host.querySelector('.om-home-seedance-art')).toBeTruthy();
    expect(host.querySelector('video')).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(idle).toHaveBeenCalledOnce();
    await render(false);
    expect(cancel).toHaveBeenCalledWith(42);
    await render(true);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await act(async () => vi.mocked(window.requestIdleCallback).mock.calls.at(-1)![0]({} as IdleDeadline));
    const clip = host.querySelector('video')!;
    expect(clip.src).toContain('home-seedance-2-6');
    expect(clip.autoplay && clip.muted && clip.loop).toBe(true);
    await render(false);
    expect(clip.hasAttribute('src')).toBe(false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
