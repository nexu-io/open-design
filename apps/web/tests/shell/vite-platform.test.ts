// @vitest-environment node
import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { isolateSession, platformConfig } from '../../shell/vite.platform';

describe('Design development shell', () => {
  it.each([false, true])('isolates local session cookies across Node header views (match=%s)', match => {
    const req = new IncomingMessage(new Socket());
    req.rawHeaders = ['Cookie', 'om_session=unrelated', 'Host', 'localhost', 'cookie', match ? 'local=one' : 'local=other'];
    req.headers.cookie = req.rawHeaders[1] + '; ' + req.rawHeaders[5];
    req.headersDistinct.cookie = [req.rawHeaders[1]!, req.rawHeaders[5]!];
    isolateSession(req, 'local=one', 'om_session=synthetic');
    expect(req.headers.cookie).toBe(match ? 'om_session=synthetic' : undefined);
    expect(req.headersDistinct.cookie).toEqual(match ? ['om_session=synthetic'] : undefined);
    expect(req.rawHeaders).toEqual(['Host', 'localhost', ...(match ? ['Cookie', 'om_session=synthetic'] : [])]);
  });

  it('only forces a full shell remount for bootstrap changes', () => {
    const config = platformConfig(new URL('http://127.0.0.1:18746'), '', '', [], { name: 'shell' });
    expect(config.server).toMatchObject({ host: '127.0.0.1', strictPort: true, cors: false });
    const plugin = config.plugins?.[1];
    if (!plugin || !('handleHotUpdate' in plugin) || typeof plugin.handleHotUpdate !== 'function') throw Error('Missing hook');
    const send = vi.fn();
    const update = (file: string) => Reflect.apply(plugin.handleHotUpdate as Function, {}, [
      { file, modules: [], server: { ws: { send } } },
    ]);
    expect(update('/web/src/App.tsx')).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
    for (const file of ['frame.tsx', 'frame.html', 'frame-runtime.ts', 'App.ts']) {
      expect(update('/web/shell/' + file)).toEqual([]);
      expect(send).toHaveBeenLastCalledWith({ type: 'full-reload', path: '*' });
    }
  });
});
