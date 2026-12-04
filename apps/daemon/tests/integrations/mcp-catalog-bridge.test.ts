import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { expect, it, vi } from 'vitest';
import { relayCatalogMessages } from '../../src/integrations/mcp-catalog-bridge.js';

it('relays stdio calls over the guarded HTTP transport with their IDs and saved headers', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const reply = { jsonrpc: '2.0', id: 7, result: { tools: [] } };
  const guarded = vi.fn<typeof fetch>(async (_url, init) => {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture');
    expect(JSON.parse(String(init?.body))).toEqual({ jsonrpc: '2.0', id: 7, method: 'tools/list' });
    return Response.json(reply);
  });
  const done = relayCatalogMessages({
    transport: 'http', url: 'https://catalog.example/mcp', headers: { Authorization: 'Bearer fixture' },
  }, input, output, guarded);
  const received = once(output, 'data');
  input.write(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'tools/list' }) + '\n');
  try {
    expect(JSON.parse(String((await received)[0]))).toEqual(reply);
    expect(guarded).toHaveBeenCalledTimes(1);
  } finally {
    input.end();
    await done;
  }
});
