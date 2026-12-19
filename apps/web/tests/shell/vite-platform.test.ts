// @vitest-environment node
import { readFileSync } from 'node:fs';
import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';
import { describe, expect, it, vi } from 'vitest';
import { guardFrameReload, isolateSession, platformConfig } from '../../shell/vite.platform';

describe('Design development shell', () => {
  it('guards the actual frame entry and fails loudly if the script marker changes', () => {
    const html = readFileSync(new URL('../../shell/frame.html', import.meta.url), 'utf8');
    const guarded = guardFrameReload(html);
    expect(guarded).toContain("import('/shell/frame.tsx')");
    expect(guarded).toContain('window.parent.location.reload()');
    expect(() => guardFrameReload('<script src="./frame.tsx" type="module"></script>'))
      .toThrow('Missing frame.tsx script marker in shell/frame.html');
  });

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

  it('keeps guest navigation and silent probes unsigned until a top-level sign-in', () => {
    const origin = new URL('http://127.0.0.1:18746');
    function request(path: string, dest = 'document', method = 'GET', studios = true) {
      const config = platformConfig(origin, 'local=one', 'om_session=synthetic', [], { name: 'shell' }, studios);
      const plugin = config.plugins?.[1];
      if (!plugin || !('configureServer' in plugin) || typeof plugin.configureServer !== 'function') throw Error('Missing hook');
      const req = new IncomingMessage(new Socket());
      req.url = path;
      req.method = method;
      req.headers.host = origin.host;
      req.headers['sec-fetch-dest'] = dest;
      const res = new ServerResponse(req);
      const use = (middleware: (req: IncomingMessage, res: ServerResponse, next: () => void) => void) =>
        middleware(req, res, () => {});
      Reflect.apply(plugin.configureServer, {}, [{ middlewares: { use } }]);
      return res;
    }
    expect(request('/design', 'document', 'GET', false).getHeader('Set-Cookie')).toContain('local=one');
    for (const route of ['/design', '/motion', '/studios/game', '/auth/login?prompt=none']) {
      const res = request(route);
      expect(res.getHeader('Set-Cookie')).toBeUndefined();
      expect(res.getHeader('Content-Security-Policy')).toContain("connect-src 'self' ws://127.0.0.1:18746");
    }
    expect(request('/auth/login', 'iframe').getHeader('Set-Cookie')).toBeUndefined();
    const login = request('/auth/login?returnTo=%2Fstudios%2Fgame');
    expect(login.getHeader('Location')).toBe(origin.origin + '/studios/game');
    expect(login.getHeader('Set-Cookie')).toContain('local=one; HttpOnly; SameSite=Strict');
    expect(request('/auth/login?returnTo=//example.invalid').getHeader('Location')).toBe('/');
    expect(request('/auth/logout', 'empty', 'POST').getHeader('Set-Cookie')).toContain('Max-Age=0');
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
