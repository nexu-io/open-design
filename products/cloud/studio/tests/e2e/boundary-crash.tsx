import { readPublicBase } from '../../../shared/public-base';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import {
  createReactRootErrorHandlers, flushBrowserObservability, initBrowserObservability,
  registerObservabilityIdentityProvider, waitForBrowserObservabilityReady,
} from '@openmotion/observability/browser';
import { RouteErrorBoundary } from '../../src/router/RouteErrorBoundary';
import { SettingsSurfaceBoundary } from '../../src/motion/SettingsSurfaceBoundary';
import { flushBrowserDiagnostics } from '../../src/motion/diagnostics';

const marker = 'fixturePRIVATE';
const enabled = location.pathname !== '/disabled';
initBrowserObservability({ publicBase: readPublicBase(), config: enabled ? {
  dsn: 'http://public@' + location.host + '/42', tracesSampleRate: 0,
  environment: 'test', release: 'studio@fixture',
} : null });
const root = createRoot(document.getElementById('root')!, createReactRootErrorHandlers());
let failure = '';

function BrokenPage() {
  if (failure === 'vendor') (window as Window & { vendorThrow?: () => never }).vendorThrow?.();
  if (failure === 'chunk') throw new Error('Failed to fetch dynamically imported module: /files/draft/' + marker);
  if (failure === 'second') throw new Error(marker + ' second');
  if (failure === 'dynamic') {
    const error = new Error(marker);
    error.name = marker;
    error.stack = [
      error.toString(),
      '    at ' + marker + ' (' + location.origin + '/files/draft/' + marker + '.js:1:2)',
      '    at ' + marker + ' (' + location.origin + '/api/projects/x/preview/' + marker + '.js:3:4)',
      '    at ' + marker + ' (' + location.origin + '/editor-assets/' + marker + '-abcdefgh.js:5:6)',
      '    at ' + marker + ' (https://invalid.example/' + marker + '.js:7:8)',
    ].join('\n');
    throw error;
  }
  if (failure) {
    const asset = document.querySelector<HTMLScriptElement>('script[type="module"]')!.src;
    const separator = failure.startsWith('inline') ? ' at ' : '\n    at ';
    const note = failure.endsWith('-a') ? '74185296' : '48123657';
    const message = /^(inline|multiline|cached|shortened)-/.test(failure)
      ? marker + separator + asset + ':' + note + ':96385274'
      : marker + ' fake-ticket=' + failure;
    // All variants use the same native throw site, without replacing error.stack.
    const error = new Error(message);
    if (/^(cached|shortened)-/.test(failure)) {
      // Force V8 to format the native stack before changing the message.
      if (!error.stack?.includes(note)) throw new Error('Expected a cached error header');
      if (failure.startsWith('shortened')) error.message = message.split('\n')[0];
    }
    throw error;
  }
  return <p>Healthy</p>;
}
BrokenPage.displayName = marker;
Object.defineProperty(BrokenPage, 'name', { value: marker });

async function start() {
  if (enabled) {
    await waitForBrowserObservabilityReady();
    const sentry = await import('@sentry/react');
    registerObservabilityIdentityProvider(() => ({ userId: marker, sessionId: marker, anonymousId: marker }));
    sentry.getCurrentScope().setUser({ id: marker });
    sentry.setTag('page', marker);
    sentry.setContext('test', { value: marker });
    sentry.addBreadcrumb({ message: marker });
    sentry.getCurrentScope().addAttachment({ filename: marker, data: marker });
  }
  return {
    render(settings: boolean, site: string) {
      const Boundary = settings ? SettingsSurfaceBoundary : RouteErrorBoundary;
      const formatter = Error.prepareStackTrace;
      failure = site;
      flushSync(() => root.render(<StrictMode><input defaultValue="staged" /><Boundary><BrokenPage /></Boundary></StrictMode>));
      failure = '';
      if (Error.prepareStackTrace !== formatter) throw new Error('Stack formatter was not restored');
    },
    async flush() {
      await flushBrowserDiagnostics();
      await flushBrowserObservability();
    },
  };
}
Object.assign(window, { fixture: start() });
