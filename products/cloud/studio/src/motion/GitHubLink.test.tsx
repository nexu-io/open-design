// @vitest-environment happy-dom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { GitHubLink } from './GitHubLink';
import { readRepositoryStars } from './githubRepository';

vi.mock('./githubRepository', async importOriginal => ({
  ...await importOriginal<typeof import('./githubRepository')>(), readRepositoryStars: vi.fn(),
}));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(readRepositoryStars).mockReset();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('links to OpenGame with only the icon while loading and on initial failure', async () => {
  let resolve!: (value: number | null) => void;
  vi.mocked(readRepositoryStars).mockReturnValue(new Promise(done => { resolve = done; }));
  act(() => root.render(<GitHubLink />));
  const link = container.querySelector('a')!;
  expect(link.href).toBe('https://github.com/nexu-io/open-design');
  expect(link.target).toBe('_blank');
  expect(link.rel).toBe('noopener noreferrer');
  expect(link.getAttribute('aria-label')).toBe('OpenDesign on GitHub');
  expect(link.textContent).toBe('');
  link.focus();
  expect(document.activeElement).toBe(link);
  await act(async () => resolve(null));
  expect(link.textContent).toBe('');
  expect(link.querySelector('svg')).not.toBeNull();
});

it('shows live counts, preserves them on failure and stops polling after unmount', async () => {
  vi.mocked(readRepositoryStars).mockResolvedValueOnce(9796).mockResolvedValueOnce(null).mockResolvedValueOnce(0);
  act(() => root.render(<GitHubLink />));
  const link = container.querySelector('a')!;
  expect(link.textContent).toBe('');
  await act(async () => {});
  expect(link.textContent).toBe('9.8K');
  expect(link.getAttribute('aria-label')).toContain('9,796');
  await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
  expect(link.textContent).toBe('9.8K');
  expect(link.getAttribute('aria-label')).toContain('9,796');
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
  expect(readRepositoryStars).toHaveBeenCalledTimes(2);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  await act(async () => document.dispatchEvent(new Event('visibilitychange')));
  expect(link.textContent).toBe('0');
  act(() => root.render(null));
  await act(async () => vi.advanceTimersByTimeAsync(5 * 60_000));
  expect(readRepositoryStars).toHaveBeenCalledTimes(3);
});

it('renders the count last seen in this browser on first paint, before the live read resolves', () => {
  localStorage.setItem('opendesign.github-stars', JSON.stringify({ count: 111646, at: Date.now() - 1000 }));
  vi.mocked(readRepositoryStars).mockReturnValue(new Promise(() => {}));
  try {
    act(() => root.render(<GitHubLink />));
    expect(container.querySelector('a')!.textContent).toBe('111.6K');
  } finally { localStorage.removeItem('opendesign.github-stars'); }
});

it('places the rounded milestone inside the header link and exposes the exact accessible count', async () => {
  vi.mocked(readRepositoryStars).mockResolvedValue(113987);
  await act(async () => root.render(<GitHubLink showMilestone />));
  const link = container.querySelector('a')!;
  expect(link.querySelector('[data-milestone]')?.textContent).toBe('113K+');
  expect(link.getAttribute('aria-label')).toContain('113,987');
});

it.each([true, false])('uses the design system tooltip only in the header (showMilestone=%s)', async showMilestone => {
  vi.mocked(readRepositoryStars).mockResolvedValue(113987);
  await act(async () => root.render(<GitHubLink showMilestone={showMilestone} />));
  const link = container.querySelector('a')!;
  await act(async () => link.focus());
  await act(async () => vi.advanceTimersByTimeAsync(0));
  const tip = document.querySelector('[role="tooltip"]')!;
  expect(tip.textContent).toBe('Star us on GitHub');
  expect(link.getAttribute('aria-describedby')).toBe(tip.id);
  expect(tip.classList.contains('studio-tooltip')).toBe(!showMilestone);
  expect(Boolean(tip.querySelector('[data-slot="tooltip-arrow"]'))).toBe(showMilestone);
});
