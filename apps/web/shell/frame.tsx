import { useEffect, useLayoutEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { connectFrame } from './frame-runtime';
import type { WorkbenchHost } from '../src/platform/hosted-runtime';
import '@excalidraw/excalidraw/index.css';
import '../src/index.css';
import '../src/styles/home/index.css';
import '../src/components/TestCampaignModal.module.css';
import '../src/components/HoverTouchpointOverlay.module.css';
import '../src/components/ProductionCampaignBadge.module.css';
import '../src/components/OnboardingWelcome.module.css';

async function start() {
  const host = await connectFrame();
  // Apply before loading the app graph to avoid flashing the opposite system theme.
  document.documentElement.dataset.theme = host.snapshot().theme;
  // Import only after installing the document-local transport and storage:
  // the legacy module graph reads browser facilities at module evaluation.
  const [{ BrowserApp }, { I18nProvider, resolveSystemLocale }, { HostedAnalyticsProvider }] = await Promise.all([
    import('../src/App'), import('../src/i18n'), import('../src/analytics/provider'),
  ]);
  function Workbench({ host }: { host: WorkbenchHost }) {
    const [snapshot, setSnapshot] = useState(host.snapshot);
    useEffect(() => host.subscribe(setSnapshot), [host]);
    useLayoutEffect(() => {
      const root = document.documentElement;
      root.dataset.theme = snapshot.theme;
      root.style.colorScheme = snapshot.theme;
      for (const [name, value] of Object.entries(snapshot.tokens)) {
        if (value) root.style.setProperty(name, value);
        else root.style.removeProperty(name);
      }
      root.style.setProperty('--sans', 'var(--od-font-sans, "Albert Sans", sans-serif)');
    }, [snapshot.theme, snapshot.tokens]);
    const availableLocales = [...new Set(snapshot.locales.map(code => resolveSystemLocale([code])).filter(code => code !== null))];
    return (
      <I18nProvider availableLocales={availableLocales} controlledLocale={resolveSystemLocale([snapshot.locale]) ?? 'en'} onLocaleChange={host.setLocale}>
        <HostedAnalyticsProvider host={host}>
          {snapshot.account.state === 'reauth-required' && (
            <div role="status" style={{ padding: '6px 12px', background: 'var(--bg-subtle)' }}>
              Platform session expired. <button onClick={host.signIn}>Sign in</button>
              <button onClick={host.openSettings}>Platform settings</button>
            </div>
          )}
          <BrowserApp />
        </HostedAnalyticsProvider>
      </I18nProvider>
    );
  }
  const root = createRoot(document.getElementById('root')!);
  root.render(<Workbench host={host} />);
  window.addEventListener('pagehide', () => root.unmount(), { once: true });
}

void start().catch(() => {
  document.getElementById('root')!.textContent = 'OpenDesign could not connect to the platform shell.';
});
