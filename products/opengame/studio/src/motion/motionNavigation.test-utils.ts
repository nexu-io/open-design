import { act } from 'react';
import { expect } from 'vitest';

export async function checkStarterSettings(container: HTMLElement, click: (label: string) => Promise<void>, button: (label: string) => HTMLButtonElement) {
  const composerText = () => container.querySelector('[contenteditable="true"]')?.textContent;
  const parameterLabel = () => container.querySelector('.om-sa-mode-param-label')?.textContent;

  expect(parameterLabel()).toBe('Parameter settings');
  await click('Parameter settings');
  const settings = document.querySelector('[aria-label="Motion graphics parameters"]')!;
  expect(settings.querySelectorAll('.om-sa-ratio-mini')).toHaveLength(4);
  const groups = [...settings.querySelectorAll('.om-parameter-choices')];
  expect(groups.map(group => group.querySelectorAll('button').length)).toEqual([4, 7, 3]);
  expect(groups.map(group => group.querySelector('[aria-pressed="true"]')?.textContent))
    .toEqual(['16:9', '15s', '30fps']);
  await click('9:16');
  expect(button('9:16').getAttribute('aria-pressed')).toBe('true');
  await click('Parameter settings');
  expect(parameterLabel()).toBe('Parameter settings');

  const social = container.querySelectorAll<HTMLButtonElement>('.om-sa-motion-tab')[2];
  await act(async () => social.click());
  const starters = container.querySelector('.om-sa-prompt-starters')!;
  expect([...starters.querySelectorAll('.om-sa-starter-film')].map(film => film.querySelectorAll('img, video').length))
    .toEqual([3, 3, 3, 3]);
  expect(starters.querySelector('.om-sa-prompt-starter-go, [data-active]')).toBeNull();
  await act(async () => [...starters.querySelectorAll('button')].find(item => item.textContent?.includes('Social promo'))!.click());
  const socialPrompt = composerText();
  expect(socialPrompt).toContain('Make a 12-second high-energy 9:16 vertical promo reel');
  expect(parameterLabel()).toBe('Parameter settings');
  await click('Parameter settings');
  expect(button('9:16').getAttribute('aria-pressed')).toBe('true');
  expect(button('12s').getAttribute('aria-pressed')).toBe('true');
  await click('20s');
  expect(button('20s').getAttribute('aria-pressed')).toBe('true');
  expect(parameterLabel()).toBe('Parameter settings');
  expect(composerText()).toBe(socialPrompt);
}

export async function checkSweepDismissal(container: HTMLElement) {
  const bar = container.querySelector<HTMLElement>('.om-sa-motion-tabs')!;
  const editor = container.querySelector<HTMLElement>('.om-sa-composer-editor')!;
  expect(bar.hasAttribute('data-sweep')).toBe(true);
  await act(async () => editor.focus());
  expect(bar.hasAttribute('data-sweep')).toBe(false);
  await act(async () => editor.blur());
  expect(bar.hasAttribute('data-sweep')).toBe(false);
  await act(async () => bar.querySelector<HTMLButtonElement>('.om-sa-motion-tab')!.click());
  expect(bar.hasAttribute('data-sweep')).toBe(false);
}
