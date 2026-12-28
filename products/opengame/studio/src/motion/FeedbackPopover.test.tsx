// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider, languages } from '../i18n/I18n';
import { getFeedbackCopy } from './feedbackCopy';
import { FeedbackPopover } from './FeedbackPopover';

function mockSubmit() {
  const submit = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({ feedbackId: crypto.randomUUID() }));
  vi.stubGlobal('fetch', submit);
  return submit;
}

let host: HTMLDivElement | null = null;
let root: Root | null = null;

function mount(node: React.ReactElement, locale: 'zh-CN' | 'en' = 'zh-CN') {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => {
    root!.render(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  history.replaceState({}, '', '/');
  if (root) {
    act(() => {
      root!.unmount();
    });
    root = null;
  }
  host?.remove();
  host = null;
});

describe('FeedbackPopover modal', () => {
  it('opens centered modal in zh-CN with domestic channels, validates, submits, and resets', async () => {
    const onSubmit = mockSubmit();
    mount(<FeedbackPopover />, 'zh-CN');

    const trigger = document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]');
    expect(trigger).not.toBeNull();
    expect(trigger?.getAttribute('aria-label')).toBe('反馈与建议');

    act(() => {
      trigger!.click();
    });

    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]');
    expect(dialog).not.toBeNull();

    const textarea = dialog!.querySelector<HTMLTextAreaElement>('textarea');
    const submitBtn = dialog!.querySelector<HTMLButtonElement>('button[type="submit"]');
    expect(textarea).not.toBeNull();
    expect(submitBtn?.disabled).toBe(true);

    const chips = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
    expect(chips.some(btn => btn.textContent === '公众号')).toBe(true);
    const otherChip = chips.find(btn => btn.textContent === '其他');
    expect(otherChip).not.toBeUndefined();
    act(() => {
      otherChip!.click();
    });

    const nativeTextareaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    const nativeInputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      nativeTextareaSetter.call(textarea!, '希望支持快速反馈');
      textarea!.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const inputs = Array.from(dialog!.querySelectorAll<HTMLInputElement>('input[type="text"]'));
    expect(inputs.length).toBe(2);
    act(() => {
      nativeInputSetter.call(inputs[0], '公众号推荐');
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      nativeInputSetter.call(inputs[1], 'wx_creator_01');
      inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(submitBtn!.disabled).toBe(false);

    await act(async () => {
      submitBtn!.click();
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(onSubmit.mock.calls[0][1]?.body))).toMatchObject({
      message: '希望支持快速反馈',
      source: 'other',
      sourceDetail: '公众号推荐',
      contact: 'wx_creator_01',
      requestId: expect.any(String),
      context: { locale: 'zh-CN', regionProfile: 'cn' },
    });

    expect(dialog!.textContent).toContain('收到啦！');

    const doneBtn = Array.from(dialog!.querySelectorAll<HTMLButtonElement>('button')).find(
      btn => btn.textContent === '好的',
    );
    act(() => {
      doneBtn!.click();
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    act(() => {
      trigger!.click();
    });
    expect(document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea')?.value).toBe('');
  });

  it('shows overseas acquisition channels and global regionProfile for non-zh locales', async () => {
    const onSubmit = mockSubmit();
    mount(<FeedbackPopover />, 'en');

    act(() => {
      document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click();
    });

    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-modal="true"]')!;
    const chips = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button[aria-pressed]'));
    const aiChip = chips.find(btn => btn.textContent === 'Google / AI');
    expect(chips.some(btn => btn.textContent === 'X / Twitter')).toBe(true);
    expect(chips.some(btn => btn.textContent === 'TikTok')).toBe(true);
    expect(aiChip).not.toBeUndefined();

    const textarea = dialog.querySelector<HTMLTextAreaElement>('textarea')!;
    const nativeTextareaSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
      aiChip!.click();
      nativeTextareaSetter.call(textarea, 'Smooth workflow');
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => {
      dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    });

    expect(JSON.parse(String(onSubmit.mock.calls[0][1]?.body))).toMatchObject({
      message: 'Smooth workflow',
      source: 'ai_assistant',
      context: { locale: 'en', regionProfile: 'global' },
    });
    expect(dialog.textContent).toContain('Got it, thank you!');
  });

  it('submits only the form fields and safe page context, retries unchanged input, and never treats a missing receipt as success', async () => {
    const submit = mockSubmit()
      .mockRejectedValueOnce(new TypeError('network unavailable'))
      .mockResolvedValueOnce(Response.json({ ok: true }))
      .mockResolvedValueOnce(Response.json({ error: 'busy' }, { status: 503 }));
    history.replaceState({}, '', '/explore?token=secret#sensitive');
    mount(<FeedbackPopover triggerVariant="icon" />);
    act(() => document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    const dialog = document.querySelector<HTMLElement>('[role="dialog"]')!;
    const field = dialog.querySelector('textarea')!;
    const change = (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    change('test message');
    const send = dialog.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
      send.click();
    });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledWith('/motion-api/user-feedback', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', referrerPolicy: 'origin',
    }));
    const body = (index: number) => JSON.parse(String(submit.mock.calls[index][1]?.body));
    expect(body(0)).not.toHaveProperty('user');
    expect(body(0).context.pagePath).toBe('/explore');
    expect(body(0).context).not.toHaveProperty('url');
    expect(dialog.getAttribute('data-odui-component')).toBe('modal');
    expect(dialog.querySelector('form [role="alert"]')).toBeNull();
    expect(dialog.querySelector('.hf-toast-viewport [role="alert"]')).not.toBeNull();
    expect(document.querySelector('.hf-toast-viewport [role="alert"]')?.textContent).toContain(getFeedbackCopy('zh-CN').errorFallback);
    expect(field.value).toBe('test message');
    await act(async () => { send.click(); });
    expect(body(1)).toEqual(body(0));
    expect(document.querySelector('.hf-toast-viewport [role="alert"]')).not.toBeNull();
    change('new message');
    await act(async () => { send.click(); });
    expect(body(2).requestId).not.toBe(body(0).requestId);
    expect(field.value).toBe('new message');
    expect(document.querySelector('.hf-toast-viewport [role="alert"]')).not.toBeNull();
    await act(async () => { send.click(); });
    expect(body(3)).toEqual(body(2));
    expect(dialog.textContent).toContain('收到啦！');
  });

  it('allows Escape to close the dialog without losing a draft', async () => {
    mount(<FeedbackPopover />);
    const open = document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!;
    await act(async () => { open.click(); });
    const field = document.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'draft');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    await act(async () => { open.click(); });
    expect(document.querySelector('textarea')?.value).toBe('draft');
  });

  it('requests explicit browser verification, cancels on close and preserves the same draft', async () => {
    const submit = mockSubmit().mockResolvedValueOnce(Response.json({ code: 'VERIFY_CLOUD_ACCOUNT' }, { status: 428 }))
      .mockImplementationOnce((_, init) => new Promise((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('Cancelled')), { once: true });
      }));
    mount(<FeedbackPopover />, 'en');
    const open = () => act(() => document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    open();
    const field = document.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'signed-in draft');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => { send.click(); });
    expect(send.textContent).toContain('Verify and send');
    expect(document.querySelector('[role="status"]')?.textContent).toContain('browser');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(new Headers(submit.mock.calls[0][1]?.headers).has('X-Feedback-Verify')).toBe(false);
    await act(async () => { send.click(); });
    expect(new Headers(submit.mock.calls[1][1]?.headers).get('X-Feedback-Verify')).toBe('1');
    expect(submit.mock.calls[1][1]?.body).toBe(submit.mock.calls[0][1]?.body);
    await act(async () => { document.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click(); });
    expect(submit.mock.calls[1][1]?.signal?.aborted).toBe(true);
    open();
    expect(document.querySelector('textarea')!.value).toBe('signed-in draft');
  });

  it('distinguishes a mismatched Cloud account from a local sign-in problem and preserves the draft', async () => {
    mockSubmit()
      .mockResolvedValueOnce(Response.json({ code: 'VERIFY_CLOUD_ACCOUNT' }, { status: 428 }))
      .mockResolvedValueOnce(Response.json({ code: 'CLOUD_ACCOUNT_MISMATCH' }, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ code: 'LOCAL_ACCOUNT_UNAVAILABLE' }, { status: 409 }));
    mount(<FeedbackPopover />, 'en');
    act(() => document.querySelector<HTMLButtonElement>('button[aria-haspopup="dialog"]')!.click());
    const field = document.querySelector('textarea')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'saved draft');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = document.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    await act(async () => { send.click(); });
    await act(async () => { send.click(); });
    expect(document.querySelector('.hf-toast-viewport')?.textContent).toContain(getFeedbackCopy('en').verifyAccount);
    expect(send.textContent).toContain('Verify and send');
    await act(async () => { send.click(); });
    expect(document.querySelector('.hf-toast-viewport')?.textContent).toContain(getFeedbackCopy('en').signInAgain);
    expect(send.textContent).toContain(getFeedbackCopy('en').submitLabel);
    expect(field.value).toBe('saved draft');
  });

  it('provides localized copy and compact pill labels for all 11 supported locales', () => {
    for (const { locale } of languages) {
      const copy = getFeedbackCopy(locale);
      expect(copy).toBeDefined();
      expect(copy.pillLabel.length).toBeGreaterThan(0);
      expect(copy.pillLabel.length).toBeLessThanOrEqual(10);
      expect(copy.title.length).toBeGreaterThan(0);
      expect(copy.sources.length).toBeGreaterThanOrEqual(8);
    }
  });
});
