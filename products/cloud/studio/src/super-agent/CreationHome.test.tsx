// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { CreationHome } from './CreationHome';

vi.mock('../motion/trackingV2', () => ({ trackV2ElementViewed: vi.fn(), trackV2ElementClicked: vi.fn() }));

let host: HTMLDivElement;
const onPrompt = vi.fn();
const onSend = vi.fn();

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <CreationHome active composer={<div id="composer" />} examples={<div id="recommendations" />}
        templates={<div id="templates" />} onHomePrompt={onPrompt} onShortcutSend={onSend} />
    </I18nProvider>,
  ));
  return async () => {
    await act(async () => root.unmount());
    host.remove();
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector)!;
  await act(async () => button.click());
}

it('keeps all nine shortcuts below recommendations and above the template gallery', async () => {
  expect(host.querySelector('#composer + #recommendations + .om-home-task-row + #templates')).toBeTruthy();
  expect(host.querySelector('.om-sa-starter-grid, .om-sa-prompt-starters, video')).toBeNull();
  const titles = () => [...host.querySelectorAll('.om-home-tasks strong')].map(node => node.textContent);
  const shortcuts = ['Video remake', 'Product kit', 'Adapt a story', 'Product film', 'Game reskin',
    'Interactive Prototype', 'Product page', 'Logo motion', 'Drama remake'];
  expect(titles()).toEqual(shortcuts);
  expect(host.querySelectorAll('.om-home-tasks img')).toHaveLength(9);
  await click('[aria-label="Hide card images"]');
  expect(host.querySelectorAll('.om-home-tasks img')).toHaveLength(0);
  await click('[aria-label="Show all shortcuts"]');
  expect(titles()).toEqual(shortcuts);
  expect(host.querySelector('.om-home-task-grid')).toBeTruthy();
  await click('[aria-label="Show card images"]');
  await click('[aria-label="Show a single row"]');
  expect(host.querySelectorAll('.om-rail-viewport img')).toHaveLength(9);
  expect(onPrompt).not.toHaveBeenCalled();
});

it('applies the selected brief without sending it', async () => {
  await click('[data-task="product_film"]');
  expect(onPrompt).toHaveBeenCalledWith(expect.stringContaining('30-second film'));
  await click('[data-task="drama_remake"]');
  expect(onPrompt).toHaveBeenLastCalledWith(expect.stringContaining('60-second vertical episode'));
  expect(onSend).not.toHaveBeenCalled();
});

it('opens a video draft, returns to the same composer, and keeps product sends explicit', async () => {
  const composer = host.querySelector('#composer');
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[data-task="video_reproduction"]')!.click();
    await import('./ShortcutComposer');
  });
  expect(host.querySelectorAll('.remake-slot')).toHaveLength(2);
  await click('.om-product-kit header button');
  expect(host.querySelector('.om-product-kit')).toBeNull();
  expect(host.querySelector('#composer')).toBe(composer);
  await click('[data-task="product_kit"]');
  expect(host.querySelector<HTMLInputElement>('.om-product-kit input')?.accept).toBe('image/*');
  expect(host.querySelector<HTMLButtonElement>('.om-product-kit .om-sa-send-btn')?.disabled).toBe(true);
  await click('[data-task="prototype"]');
  expect(host.querySelector('.om-product-kit')).toBeNull();
  expect(onPrompt).toHaveBeenCalledWith(expect.stringContaining('clickable app prototype'));
  expect(onSend).not.toHaveBeenCalled();
});
