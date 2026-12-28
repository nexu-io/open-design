import { describe, expect, it, vi } from 'vitest';
import { prepareClarityTransport } from './clarityTransport';

const upload = 'https://k.clarity.ms/collect';

function fixture() {
  const send = vi.fn();
  class Xhr {}
  const original = {
    fetch: vi.fn(async () => new Response('ok')),
    sendBeacon: vi.fn(() => true),
    open: vi.fn(),
    send,
  };
  Object.assign(Xhr.prototype, { open: original.open, send });
  const win = {
    document: { baseURI: 'https://app.example.test/explore' },
    navigator: { sendBeacon: original.sendBeacon },
    fetch: original.fetch,
    XMLHttpRequest: Xhr,
  } as unknown as Parameters<typeof prepareClarityTransport>[0];
  return { win, original };
}

describe('Clarity upload protection', () => {
  it('allows pre-dialog packets and locks all three transports including a pending XHR', async () => {
    const { win, original } = fixture();
    const lock = prepareClarityTransport(win);
    const { sendBeacon } = win.navigator;
    const xhr = new win.XMLHttpRequest();
    xhr.open('POST', upload, true);
    xhr.send('before');
    xhr.open('POST', upload);
    expect(sendBeacon(upload, 'before')).toBe(true);
    await win.fetch(upload);
    expect(original.send).toHaveBeenCalledOnce();
    expect(original.sendBeacon).toHaveBeenCalledOnce();
    expect(original.fetch).toHaveBeenCalledOnce();

    lock!();
    xhr.send('after');
    xhr.open('POST', '//clarity.ms/collect');
    xhr.send('after');
    expect(sendBeacon(new URL('https://A.B.Clarity.ms./collect'), 'after')).toBe(true);
    expect((await win.fetch(new Request(upload))).status).toBe(204);
    expect((await win.fetch(new URL(upload))).status).toBe(204);
    expect(original.send).toHaveBeenCalledOnce();
    expect(original.sendBeacon).toHaveBeenCalledOnce();
    expect(original.fetch).toHaveBeenCalledOnce();
  });

  it('keeps passing unrelated URLs and reused XHR objects through', async () => {
    const { win, original } = fixture();
    const lock = prepareClarityTransport(win);
    lock!();
    const xhr = new win.XMLHttpRequest();
    xhr.open('POST', upload);
    xhr.send();
    xhr.open('GET', '/collect?next=clarity.ms', false);
    xhr.send();
    expect(original.open).toHaveBeenLastCalledWith('GET', '/collect?next=clarity.ms', false);
    expect(original.send).toHaveBeenCalledOnce();
    win.navigator.sendBeacon('https://notclarity.ms/collect', 'public');
    expect(original.sendBeacon).toHaveBeenCalledWith('https://notclarity.ms/collect', 'public');
    const response = await win.fetch('https://clarity.ms.example.test/data');
    expect(await response.text()).toBe('ok');
  });

  it('does not forward an unreadable destination or the original exception', async () => {
    const { win, original } = fixture();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const lock = prepareClarityTransport(win);
      lock!();
      const input = { get url(): string { throw new Error('private-fixture'); } } as Request;
      await win.fetch(input);
      expect(original.fetch).not.toHaveBeenCalled();
      expect(warn.mock.calls).toEqual([['[Clarity] upload destination unavailable']]);
    } finally {
      warn.mockRestore();
    }
  });
});
