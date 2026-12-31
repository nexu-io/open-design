// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { ProductKitPanel } from './ProductKitPanel';

test('requires a readable product image, passes the file and brief, and keeps failed sends editable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const revoke = vi.fn();
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL = () => 'blob:product';
    static revokeObjectURL = revoke;
  });
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const close = vi.fn();
  const send = vi.fn().mockRejectedValueOnce(new Error('请重试')).mockResolvedValue(true);
  try {
    await act(async () => root.render(<I18nProvider initialLocale="zh-CN">
      <ProductKitPanel onSend={send} onClose={close} />
    </I18nProvider>));
    const button = host.querySelector<HTMLButtonElement>('[aria-label="发送"]')!;
    expect(button.disabled).toBe(true);
    const file = new File(['image'], 'product.jpg', { type: 'image/jpeg' });
    const input = host.querySelector('input')!;
    Object.defineProperty(input, 'files', { value: [file] });
    await act(async () => { input.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(button.disabled).toBe(true);
    await act(async () => { host.querySelector('.kit-photo')!.dispatchEvent(new Event('load')); });
    const notes = host.querySelector('textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(notes, '通勤场景');
      notes.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button.click());
    expect(send).toHaveBeenCalledWith(expect.stringContaining('通勤场景'), file, expect.any(AbortSignal));
    expect(close).not.toHaveBeenCalled();
    expect(host.querySelector('[role=alert]')?.textContent).toBe('请重试');
    await act(async () => button.click());
    expect(close).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
  expect(revoke).toHaveBeenCalledWith('blob:product');
});
