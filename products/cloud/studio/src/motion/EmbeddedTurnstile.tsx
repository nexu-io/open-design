import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { Skeleton } from '../components/ui/Skeleton';

type ChallengeProps = { siteKey: string; resetKey: number; onTokenChange: (token: string | null) => void; appearance: "always" | "interaction-only" };
type WidgetOptions = {
  sitekey: string;
  action?: string;
  language: string;
  theme: 'light' | 'dark';
  size: 'flexible' | 'compact';
  appearance: ChallengeProps['appearance'];
  callback: (token: string) => void;
  'expired-callback': () => void;
  'timeout-callback': () => void;
  'error-callback': () => void;
};
type TurnstileApi = {
  render: (container: HTMLElement, options: WidgetOptions) => string;
  remove: (widget: string) => void;
};

const scriptUrl = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
const scriptReady = 'motion:turnstile-ready';
const getApi = () => {
  const api = (window as Window & { turnstile?: TurnstileApi }).turnstile;
  return typeof api?.render === 'function' && typeof api.remove === 'function' ? api : undefined;
};
let scriptLoad: Promise<TurnstileApi> | undefined;
let scriptRequests = 0;

function requestScript(): Promise<TurnstileApi> {
  return new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    const settle = () => {
      window.clearTimeout(timeout);
      window.removeEventListener(scriptReady, settle);
      const api = getApi();
      if (api) resolve(api);
      else reject(new Error('Security check unavailable'));
    };
    // Leave a slow request in place. It may still arrive while the next one is pending.
    const timeout = window.setTimeout(settle, 15_000);
    // Browsers attach a repeated URL to the request that is still stalled, so each retry needs its own.
    script.src = scriptRequests ? `${scriptUrl}&retry=${scriptRequests}` : scriptUrl;
    scriptRequests++;
    script.async = true;
    script.onload = () => {
      settle();
      // A response without a usable API must not end a request that is still pending.
      if (getApi()) window.dispatchEvent(new Event(scriptReady));
    };
    script.onerror = () => { script.remove(); settle(); };
    window.addEventListener(scriptReady, settle);
    document.head.append(script);
  });
}

function loadTurnstile(): Promise<TurnstileApi> {
  const existing = getApi();
  if (existing) return Promise.resolve(existing);
  // One stalled or dropped request should not end sign-in, so ask once more before reporting it.
  scriptLoad ??= requestScript().catch(requestScript).catch(error => {
    scriptLoad = undefined;
    throw error;
  });
  return scriptLoad;
}

/** AMR verifies the challenge. Only the legacy embedded protocol supplies an action. */
export function EmbeddedTurnstile({ siteKey, resetKey, onTokenChange, appearance, theme, onUnavailable }: ChallengeProps & {
  onUnavailable?: () => void;
  theme: 'light' | 'dark';
}) {
  const { locale, t } = useI18n();
  const container = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<WidgetOptions['size'] | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  useLayoutEffect(() => {
    const node = container.current;
    if (!node) return;
    const measure = () => setSize(node.clientWidth >= 300 ? 'flexible' : 'compact');
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const node = container.current;
    if (!node || !size) return;
    let active = true;
    let api: TurnstileApi | undefined;
    let widget: string | undefined;
    onTokenChange(null);
    setFailed(false);
    setLoading(true);
    const invalidate = () => { if (active) onTokenChange(null); };
    const unavailable = () => {
      if (!active) return;
      invalidate();
      if (onUnavailable) {
        active = false;
        onUnavailable();
        return;
      }
      setLoading(false);
      setFailed(true);
    };
    void loadTurnstile().then(ready => {
      if (!active) return;
      api = ready;
      widget = ready.render(node, {
        sitekey: siteKey,
        ...(onUnavailable ? {} : { action: 'embedded_email' }),
        language: locale.toLowerCase(),
        theme,
        size,
        appearance,
        callback: token => {
          if (!active) return;
          setFailed(false);
          onTokenChange(token);
        },
        'expired-callback': invalidate,
        'timeout-callback': unavailable,
        'error-callback': unavailable,
      });
      setLoading(false);
    }).catch(unavailable);
    return () => {
      active = false;
      if (widget !== undefined) api?.remove(widget);
    };
  }, [appearance, locale, onTokenChange, onUnavailable, resetKey, retry, siteKey, size, theme]);
  return <div>
    <div ref={container} />
    {loading && appearance === 'always' && <Skeleton style={{ height: size === 'compact' ? 150 : 65, width: '100%' }} />}
    {failed && <>
      <p role="alert">{t('Sign-in failed. Please try again or choose another sign-in method.')}</p>
      <Button size="sm" type="button" variant="ghost" onClick={() => setRetry(value => value + 1)}>{t('Retry')}</Button>
    </>}
  </div>;
}
