// Electron 43 embeds Undici 7.30.2, which retries a dropped CONNECT even
// after fetch aborts. Use the fixed transport (undici#3897) only for these
// requests, retaining Node fetch's legacy handler API and the sidecar routes.
export let proxyOptions: import('undici').EnvHttpProxyAgent.Options | undefined;
export let dispatcher: import('undici').Dispatcher1Wrapper | undefined;

export function configureCompatibleProxy(env: NodeJS.ProcessEnv): void {
  // Gracefully drain existing streams. New requests must not reuse the
  // old dispatcher, even when the new route is DIRECT.
  const previous = dispatcher;
  dispatcher = undefined;
  proxyOptions = undefined;
  void previous?.close().catch(() => console.warn('[opentv-sidecar] BYOK proxy close failed'));
  const httpProxy = env.http_proxy ?? env.HTTP_PROXY ?? '';
  const httpsProxy = env.https_proxy ?? env.HTTPS_PROXY ?? '';
  if (env.NODE_USE_ENV_PROXY === '1' && (httpProxy || httpsProxy)) {
    // Only the original launch environment and trusted desktop IPC update this snapshot.
    proxyOptions = { httpProxy, httpsProxy, noProxy: env.no_proxy ?? env.NO_PROXY ?? '' };
  }
}

export function initializeCompatibleProxy({ Dispatcher1Wrapper, EnvHttpProxyAgent }: typeof import('undici')) {
  // IPC can switch to DIRECT while the first import is pending.
  if (proxyOptions) dispatcher ??= new Dispatcher1Wrapper(new EnvHttpProxyAgent(proxyOptions));
}
