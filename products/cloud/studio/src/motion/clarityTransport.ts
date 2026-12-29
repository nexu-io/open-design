type TransportWindow = Pick<typeof window, 'document' | 'navigator' | 'fetch' | 'XMLHttpRequest'>;

function isClarityDestination(doc: Document, input: RequestInfo | URL): boolean {
  try {
    const url = typeof input === 'object' && 'url' in input ? input.url : input;
    const host = new URL(url, doc.baseURI).hostname.toLowerCase().replace(/\.+$/, '');
    return host === 'clarity.ms' || host.endsWith('.clarity.ms');
  } catch {
    console.warn('[Clarity] upload destination unavailable');
    return true;
  }
}

// Prepare before loading the recorder so even a cached transport observes the
// document lock. A queued SDK restart may send a final packet during startup.
export function prepareClarityTransport(win: TransportWindow): (() => void) | null {
  let locked = false;
  try {
    const nav = win.navigator;
    const beacon = nav.sendBeacon;
    const fetch = win.fetch;
    const xhr = win.XMLHttpRequest.prototype;
    const { open, send } = xhr;
    const uploads = new WeakSet<XMLHttpRequest>();
    if (beacon) {
      nav.sendBeacon = function (url, data) {
        if (locked && isClarityDestination(win.document, url)) return true;
        return beacon.call(this, url, data);
      };
    }
    win.fetch = function (input, init) {
      if (locked && isClarityDestination(win.document, input)) {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return fetch.call(this, input, init);
    };
    xhr.open = function (this: XMLHttpRequest, method: string, url: string | URL, ...args: unknown[]) {
      if (isClarityDestination(win.document, url)) uploads.add(this);
      else uploads.delete(this);
      Reflect.apply(open, this, [method, url, ...args]);
    };
    xhr.send = function (body) {
      if (locked && uploads.has(this)) return;
      send.call(this, body);
    };
    return () => { locked = true; };
  } catch {
    console.warn('[Clarity] upload protection unavailable');
    return null;
  }
}
