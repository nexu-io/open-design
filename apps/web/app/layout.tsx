import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { I18nProvider } from '../src/i18n';
import { AnalyticsProvider } from '../src/analytics/provider';
import '@excalidraw/excalidraw/index.css';
import '../src/index.css';
import '../src/styles/home/index.css';
// These hosts render from the client-only App entry. Keep their layout CSS in
// the root route stylesheet so Turbopack does not leave the lazy chunk as a
// preload-only resource after the host mounts.
import '../src/components/TestCampaignModal.module.css';
import '../src/components/HoverTouchpointOverlay.module.css';
import '../src/components/ProductionCampaignBadge.module.css';
import '../src/components/OnboardingWelcome.module.css';

export const metadata: Metadata = {
  title: 'OpenDesign',
  icons: {
    icon: '/app-icon.png',
    apple: '/app-icon.png',
  },
};

export const viewport: Viewport = {
  themeColor: '#f7f7f7',
};

/**
 * Inline script that runs before React hydrates so the first paint already
 * carries the app's appearance — no flash of unstyled content.
 *
 * The script cannot import application modules, so it carries its own
 * id → tone map. `data-theme` stays the resolved TONE because every dark CSS
 * rule and JS reader keys off `light`/`dark`; `data-theme-id` carries the
 * selected palette for the token overrides. Both attributes are stamped
 * OUTSIDE the try/catch: a storage read that throws must still leave the
 * document themed. Keep the map in sync with APP_THEMES in
 * `src/state/theme-registry.ts` and the accent mix ratios with `accentVars()`
 * in `src/state/appearance.ts`.
 */
const themeInitScript = `(function(){var themeMap={light:'light',dark:'dark',midnight:'dark',nord:'dark',sepia:'light',contrast:'dark'};var accentMap={light:'#353535',dark:'#ededed',midnight:'#1a74ff',nord:'#88c0d0',sepia:'#8a5a2b',contrast:'#ffff00'};var themeId='light';var tone='light';try{var c=JSON.parse(localStorage.getItem('open-design:config')||'{}');if(typeof c.theme==='string'&&Object.prototype.hasOwnProperty.call(themeMap,c.theme)){themeId=c.theme;tone=themeMap[c.theme];}var a=typeof c.accentColor==='string'&&/^#[0-9a-fA-F]{6}$/.test(c.accentColor.trim())?c.accentColor.trim().toLowerCase():'#353535';if(c.configMigrationVersion!==3&&(a==='#87ea5c'||a==='#c96442'))a='#353535';if(a==='#353535'&&themeId!=='light')a=accentMap[themeId]||a;var s=document.documentElement.style;s.setProperty('--accent',a);s.setProperty('--accent-strong','color-mix(in srgb, '+a+' 82%, var(--text-strong))');s.setProperty('--accent-soft','color-mix(in srgb, '+a+' 12%, var(--bg-subtle))');s.setProperty('--accent-tint','color-mix(in srgb, '+a+' 6%, var(--bg-panel))');s.setProperty('--accent-hover','color-mix(in srgb, '+a+' 86%, var(--text-strong))');}catch(e){}document.documentElement.setAttribute('data-theme',tone);document.documentElement.setAttribute('data-theme-id',themeId);})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang='en' suppressHydrationWarning>
      {/* eslint-disable-next-line @next/next/no-sync-scripts */}
      <head>
        {/* biome-ignore lint/security/noDangerouslySetInnerHtml: intentional theme-init inline script to prevent FOUC */}
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body suppressHydrationWarning>
        <I18nProvider>
          <AnalyticsProvider>{children}</AnalyticsProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
