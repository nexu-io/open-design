import '../../src/styles/studio.css';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { EmbeddedLoginModal } from '../../src/motion/EmbeddedLoginModal';
import { EmbeddedAuthForm } from '../../src/motion/EmbeddedAuthForm';
import { flushMotionTracking, initializeTracking, trackMotion } from '../../src/motion/tracking';
import {
  addObservabilityBreadcrumb, captureBrowserException, flushBrowserObservability, initBrowserObservability, waitForBrowserObservabilityReady,
} from '../../../packages/observability/browser';

const root = createRoot(document.getElementById('root')!);

async function submit(fetcher: typeof fetch, path: string, input: object) {
  const response = await fetcher(new URL('api/auth/' + path, location.origin), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input),
  });
  if (!response.ok) throw { status: response.status, code: 'INVALID_EMAIL_OR_PASSWORD' };
  return response.json();
}

async function mount() {
  const trackingFirst = location.search === '?register';
  if (trackingFirst) {
    await initializeTracking();
    await flushMotionTracking();
  }
  initBrowserObservability({ config: {
    dsn: `http://publickey@${document.body.dataset.sink}/42`, environment: 'test', tracesSampleRate: 1,
    tracePropagationTargets: [location.origin],
  } });
  if (!await waitForBrowserObservabilityReady()) throw new Error('Monitoring unavailable');
  await initializeTracking();
  await flushMotionTracking();
  // Match clients that capture the current fetch implementation at the start of an attempt.
  const fetcher = window.fetch;
  root.render(<EmbeddedAuthForm locale="en" theme="light" compact={false}
    providers={{ providers: ['email'], turnstile: { enabled: false } }}
    onProvider={() => {}} onRestart={() => {}} onHostedRecovery={() => {}}
    termsUrl="/terms" privacyUrl="/privacy"
    onAuthenticated={async () => { await fetcher('/auth/session'); }}
    transport={{
      start: input => submit(fetcher, 'email-flow/start', input),
      verify: input => submit(fetcher, 'email-flow/verify', input),
      complete: input => submit(fetcher, 'email-flow/complete', input),
      password: input => submit(fetcher, 'sign-in/email', input),
    }} />);
  return async (checks: string[]) => {
    await fetcher(new Request(new URL('api/auth/get-session', location.origin)));
    addObservabilityBreadcrumb({ category: 'fixture', message: 'privateBreadcrumb' });
    captureBrowserException(new Error('privateError'));
    root.unmount();
    const modal = createRoot(document.getElementById('root')!);
    modal.render(<EmbeddedLoginModal open mode="guest" hookId="header_signin" onClose={() => {}} />);
    return async () => {
      flushSync(() => modal.unmount());
      document.getElementById('outside')!.click();
      await fetcher(new URL('api/catalog', location.origin));
      await fetcher(new URL('api/catalog?next=/auth', location.origin));
      const { startSpan } = await import('@sentry/react');
      await startSpan({ name: 'catalog checks', op: 'test' }, async () => {
        for (const path of checks) await (await fetcher(new URL(path, location.origin))).text();
        startSpan({ name: 'excluded-check', attributes: { 'url.full': '/auth/session' } }, () => {});
      });
      await new Promise(resolve => setTimeout(resolve, 1100));
      await trackMotion('ui_click', { page_name: 'home', area: 'workspace', element: 'new_creation' });
      captureBrowserException(new Error('outside-form-check'));
      await Promise.all([flushMotionTracking(), flushBrowserObservability()]);
    };
  };
}

Object.assign(window, { finishCaptureTest: mount() });
