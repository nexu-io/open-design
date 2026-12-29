// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { safeSessionStorage } from '../utils/safeStorage';
import { landingTerminal } from './landingTerminal';

const rollout = { flowId: 'landing-prompt-to-studio', variant: 'new', reason: 'full',
  revision: '14', operationRef: 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa', autoSend: true };
const send = vi.fn();
beforeEach(() => {
  safeSessionStorage()?.clear();
  vi.stubGlobal('fetch', send.mockReset().mockResolvedValue(new Response(null, { status: 204 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each(['sent', 'failed', 'unknown', 'skipped', 'timeout', 'hide'] as const)('waits for the actual automatic outcome: %s', status => {
  vi.useFakeTimers();
  const terminal = landingTerminal('draft');
  terminal.observe(rollout);
  terminal.expectEditor();
  if (status === 'skipped') terminal.edited(true);
  else {
    const listen = vi.spyOn(window, 'addEventListener');
    const finish = terminal.sending();
    vi.advanceTimersByTime(29_999);
    expect(send).not.toHaveBeenCalled();
    if (status === 'hide') {
      const hide = listen.mock.calls.find(([name]) => name === 'pagehide')![1] as EventListener;
      hide(new Event('pagehide'));
    }
    else if (status === 'timeout') vi.advanceTimersByTime(1);
    else finish(status);
    finish('sent');
  }
  terminal.edited(true);
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({
    result: 'restored', reason_code: 'ok', auto_send: ['timeout', 'hide'].includes(status) ? 'unknown' : status,
  });
});

it('reuses an anonymous delivery identifier after lost responses without sending the draft key', async () => {
  send.mockRejectedValueOnce(new TypeError('offline')).mockRejectedValueOnce(new TypeError('offline'));
  landingTerminal('private-draft').report('read_failed');
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  landingTerminal('private-draft').report('read_failed');
  await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  const deliveries = send.mock.calls.map(([, init]) => init.headers['X-Flow-Delivery']);
  expect(deliveries[0]).toMatch(/^[a-f0-9-]{36}$/);
  expect(new Set(deliveries).size).toBe(1);
  expect(JSON.stringify(send.mock.calls)).not.toContain('private-draft');
  await vi.waitFor(() => expect(safeSessionStorage()?.getItem('om:studio:landing-terminal:private-draft')).toBe('done'));
  landingTerminal('private-draft').report('not_found');
  expect(send).toHaveBeenCalledTimes(3);
});

it.each([undefined, {}, { ...rollout, revision: null }, { ...rollout, reason: 'private' }])('omits untrusted rollout fields', raw => {
  const terminal = landingTerminal('draft');
  terminal.observe(raw);
  terminal.report('read_failed');
  expect(send).not.toHaveBeenCalled();
});

it('ignores a missing source in a late tab only after the original tab consumed it', () => {
  const id = crypto.randomUUID();
  const winner = landingTerminal(id);
  winner.observe(rollout);
  winner.consumed();
  safeSessionStorage()?.clear();
  landingTerminal(id).report('not_found');
  expect(send).not.toHaveBeenCalled();
  landingTerminal(crypto.randomUUID()).report('not_found');
  expect(send).toHaveBeenCalledTimes(1);
  expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({ reason_code: 'not_found', operation_ref: null });
});
