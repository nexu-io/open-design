/**
 * Shared Cocos preview injections consumed by both the Studio game routes (`game-projects.ts`) and
 * the cloud game play service. The emitted scripts are plain browser JavaScript inlined into the game
 * HTML document, so they stay self-contained and byte-identical across every route.
 */

export const COCOS_CHUNK_GUARD_SCRIPT = `<script data-om-cocos-chunk-guard="1">(() => {
  const sys = typeof System !== 'undefined' ? System : null;
  if (!sys || sys.__omChunkGuard) return;
  sys.__omChunkGuard = true;
  const proto = Object.getPrototypeOf(sys);
  if (!proto || typeof proto.register !== 'function' || typeof proto.instantiate !== 'function') return;
  const origRegister = proto.register;
  const origInstantiate = proto.instantiate;
  const waiters = new Map();
  proto.register = function (name) {
    const res = origRegister.apply(this, arguments);
    if (typeof name === 'string' && name.indexOf('chunks://') === 0) {
      const pending = waiters.get(name);
      if (pending && pending.length) {
        waiters.delete(name);
        const reg = this.registerRegistry && this.registerRegistry[name];
        if (this.registerRegistry && reg) this.registerRegistry[name] = null;
        for (let i = 0; i < pending.length; i++) pending[i](reg);
      }
    }
    return res;
  };
  proto.instantiate = function (url, parent) {
    if (typeof url === 'string' && url.indexOf('chunks://') === 0 && (!this.registerRegistry || !this.registerRegistry[url])) {
      const self = this;
      return new Promise((resolve, reject) => {
        let settled = false;
        const done = reg => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (reg) resolve(reg);
          else Promise.resolve().then(() => origInstantiate.call(self, url, parent)).then(resolve, reject);
        };
        const timer = setTimeout(() => {
          const list = waiters.get(url);
          if (list) {
            const idx = list.indexOf(done);
            if (idx >= 0) list.splice(idx, 1);
            if (!list.length) waiters.delete(url);
          }
          done(null);
        }, 8000);
        const list = waiters.get(url) || [];
        list.push(done);
        waiters.set(url, list);
      });
    }
    return origInstantiate.call(this, url, parent);
  };
})();</script>`;

export const COCOS_STARTUP_SCRIPT = `<script>(() => {
  const report = state => parent.postMessage({type:'opengame:startup',state}, '*');
  let errorTimer = null;
  const startupError = () => {
    if (errorTimer !== null) return;
    errorTimer = setTimeout(() => report('failed'), 1500);
  };
  addEventListener('error', startupError);
  addEventListener('unhandledrejection', startupError);
  report('loading');
  const waitForGameScene = setInterval(() => {
    if (!window.cc?.director?.getScene?.()) return;
    clearInterval(waitForGameScene);
    if (errorTimer !== null) {
      clearTimeout(errorTimer);
      errorTimer = null;
    }
    removeEventListener('error', startupError);
    removeEventListener('unhandledrejection', startupError);
    requestAnimationFrame(() => requestAnimationFrame(() => report('ready')));
  }, 100);
  addEventListener('pagehide', () => {
    clearInterval(waitForGameScene);
    if (errorTimer !== null) {
      clearTimeout(errorTimer);
      errorTimer = null;
    }
  }, {once:true});
})()</script>`;

/**
 * Inject a lightweight SystemJS wait-guard so cross-bundle Cocos `chunks:///` modules resolve reliably
 * when they are requested out of order. Only documents that load `system.bundle.js` are touched.
 */
export function injectCocosChunkGuardHtml(payload: Buffer): Buffer {
  const html = payload.toString('utf8');
  if (html.includes('data-om-cocos-chunk-guard')) return payload;
  const match = /<script\b[^>]*\bsrc=["'][^"']*system\.bundle\.js["'][^>]*>\s*<\/script>/i.exec(html);
  if (!match) return payload;
  const insertAt = match.index + match[0].length;
  return Buffer.from(html.slice(0, insertAt) + COCOS_CHUNK_GUARD_SCRIPT + html.slice(insertAt), 'utf8');
}

/**
 * Inject the startup reporter so a Cocos game can post `opengame:startup` states to its parent frame.
 * Returns `payload` unchanged when the document has no `<head>` to attach the script to.
 */
export function injectCocosStartupHtml(payload: Buffer): Buffer {
  const html = payload.toString('utf8');
  const replaced = html.replace(/<head\b[^>]*>/i, (head) => head + COCOS_STARTUP_SCRIPT);
  return replaced === html ? payload : Buffer.from(replaced, 'utf8');
}
