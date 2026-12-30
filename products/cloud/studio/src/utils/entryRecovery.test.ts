// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindEntryRecovery } from './entryRecovery';
import { attemptChunkReload } from './chunkLoadRecovery';

function boot(prefix = '/studio') {
  document.body.innerHTML = `
    <script type="text/plain" src="/analytics.js"></script>
    <script type="text/plain" src="${prefix}/editor-assets/index-build.js"></script>
    <div id="root"><div class="motion-loading"></div></div>`;
  // Set the type after insertion so happy-dom does not fetch the fixture scripts.
  for (const script of document.body.querySelectorAll('script')) script.type = 'module';
  bindEntryRecovery();
  return document.querySelectorAll('script')[1]!;
}

const retry = () => document.querySelector<HTMLButtonElement>('#root > .motion-loading[role="alert"] button.motion-loading-label');
const fail = (script: HTMLScriptElement) => script.dispatchEvent(new Event('error'));

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(location, 'reload').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  document.body.replaceChildren();
});

it('reloads once and shares the cooldown with chunk failures across documents', () => {
  fail(boot());
  expect(location.reload).toHaveBeenCalledOnce();
  expect(retry()).toBeNull();
  expect(attemptChunkReload()).toBe(false);
  vi.advanceTimersByTime(14_999);
  fail(boot());
  expect(location.reload).toHaveBeenCalledOnce();
  expect(retry()?.textContent).toBe('Failed to load · Click to reload');
  retry()!.click();
  expect(location.reload).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(1);
  fail(boot());
  expect(location.reload).toHaveBeenCalledTimes(3);
});

it('honors a reload already triggered by the application', () => {
  expect(attemptChunkReload()).toBe(true);
  fail(boot(''));
  expect(location.reload).toHaveBeenCalledOnce();
  expect(retry()).toBeTruthy();
});

it('offers localized manual recovery offline', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  localStorage.setItem('od.preferredLocale', 'zh-CN');
  fail(boot());
  expect(location.reload).not.toHaveBeenCalled();
  expect(retry()?.textContent).toBe('加载失败 · 点击重新加载');
});

it('uses the first supported browser language when there is no saved choice', () => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['th-TH', 'pt-PT', 'ja']);
  fail(boot());
  expect(retry()?.parentElement?.lang).toBe('pt-BR');
});

it('offers manual recovery when storage is blocked', () => {
  vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => { throw new Error('blocked'); });
  fail(boot());
  expect(location.reload).not.toHaveBeenCalled();
  expect(retry()).toBeTruthy();
});

it('ignores unrelated scripts and stops listening after entry execution', () => {
  const entry = boot();
  fail(document.querySelector('script')!);
  entry.dispatchEvent(new Event('load'));
  fail(entry);
  expect(location.reload).not.toHaveBeenCalled();
  expect(retry()).toBeNull();
});
