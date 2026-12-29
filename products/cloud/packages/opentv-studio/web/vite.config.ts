import { BRAND, BRAND_HOST, BRAND_KEYWORDS, DISPLAY_NAMES, LEGACY_STORAGE_PREFIXES, brandViteDefine } from '../../../packages/opentv-shared/brand.ts';
import { testEndpointDefine } from '../../../packages/opentv-shared/test-endpoints.ts';
import { withApiEnvironment } from '../../../packages/opentv-shared/api-environment.ts';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, normalizePath, type IndexHtmlTransformContext } from 'vite';
import { OPENTV_API_PREFIX, OPENTV_APP_PREFIX } from '../../opentv-contracts/index.ts';
import { storagePrefix } from './src/store/preferences.ts';
import { DEFAULT_OPENTV_PORT } from '../../../packages/opentv-shared/ports.ts';
import {
  createSentryVitePlugins,
  resolveObservabilityBuildConfig,
} from '../../../packages/observability/vite.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = __dirname;
const apiDir = normalizePath(path.resolve(rootDir, 'src/api')) + '/';
const sharedDir = path.resolve(__dirname, '../../../packages/opentv-shared');

// main.tsx starts these three imports together for the Studio home. Discover their
// static dependencies from the final build, without loading canvas or other routes.
function homeImports(bundle: IndexHtmlTransformContext['bundle']): string[] {
  const pages = ['layouts/RootLayout', 'components/home/HomeShell', 'pages/HomePage']
    .map(name => `src/${name}.tsx`);
  if (!bundle) return pages;

  function visit(file: string, seen: Set<string>) {
    const chunk = bundle?.[file];
    if (seen.has(file) || chunk?.type !== 'chunk') return;
    seen.add(file);
    chunk.viteMetadata?.importedCss.forEach(css => seen.add(css));
    chunk.imports.forEach(dep => visit(dep, seen));
  }
  const entry = new Set<string>();
  const home = new Set<string>();
  const roots = new Set(pages.map(page => normalizePath(path.resolve(rootDir, page))));
  for (const chunk of Object.values(bundle)) {
    if (chunk.type !== 'chunk') continue;
    if (chunk.isEntry) visit(chunk.fileName, entry);
    if (chunk.moduleIds.some(id => roots.has(id))) visit(chunk.fileName, home);
  }
  return [...home].filter(file => !entry.has(file));
}

const isTest = process.env.OPENTV_TEST_MODE === '1' || !!process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV === 'test';
const apiPort = process.env.OPENTV_PORT || process.env.PORT || DEFAULT_OPENTV_PORT;
const apiOrigin = `http://127.0.0.1:${apiPort}`;

const buildEnv = process.env;
const embeddedBuild = buildEnv.OPENTV_WEB_BASE === `${OPENTV_APP_PREFIX}/`;
const hasUnifiedSourcemapEnv = Boolean(
  buildEnv.STUDIO_SOURCEMAP?.trim() || buildEnv.SENTRY_DEBUG_IDS?.trim(),
);
const opentvBuildObs = hasUnifiedSourcemapEnv
  ? resolveObservabilityBuildConfig(buildEnv)
  : {
      sourcemap: buildEnv.OPENTV_DESKTOP_SOURCEMAPS === '1' ? ('hidden' as const) : false,
      injectDebugIds: false,
    };
export default defineConfig({
  root: rootDir,
  define: { ...testEndpointDefine(buildEnv), ...brandViteDefine(buildEnv) },
  base: process.env.OPENTV_WEB_BASE || '/',
  // HTML is projected per request. Resolve lazy chunks and CSS assets from their
  // importing file so the same immutable build works under either public base.
  experimental: {
    renderBuiltUrl(_filename, { hostType }) {
      if (embeddedBuild && hostType !== 'html') return { relative: true };
    },
  },
  plugins: [
    react(),
    {
      name: 'opentv:embedded-home-preload',
      transformIndexHtml: {
        order: 'post',
        handler(html, { bundle }) {
          const modules = embeddedBuild ? homeImports(bundle) : [];
          return html
            .replace('__OPENTV_HOME_MODULES__', () => JSON.stringify(modules).replaceAll('<', '\\u003c'))
            .replace('<!-- OPENTV_GUEST_FEATURES -->',
              `<link rel="preload" as="fetch" crossorigin href="${OPENTV_API_PREFIX}/public/features">`);
        },
      },
    },
    ...(opentvBuildObs.injectDebugIds ? createSentryVitePlugins(buildEnv) : []),
    {
      name: 'opentv:brand',
      transformIndexHtml(html) {
        const json = (value: unknown) => JSON.stringify(value).replaceAll('<', '\\u003c');
        const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
        return html
          .replaceAll('__OPENTV_DISPLAY_NAME__', () => escape(BRAND.displayName))
          .replaceAll('__OPENTV_KEYWORDS__', () => escape(BRAND_KEYWORDS))
          .replaceAll('__OPENTV_HOST__', BRAND_HOST)
          .replaceAll('__OPENTV_WEBSITE__', BRAND.websiteUrl)
          .replace('__OPENTV_JSON_NAME__', () => json(BRAND.displayName))
          .replace('__OPENTV_ALTERNATES__', () => json([...DISPLAY_NAMES.slice(1), BRAND_HOST]))
          .replace('__OPENTV_LEGACY_THEMES__', () => json(LEGACY_STORAGE_PREFIXES.map(prefix => prefix + 'theme')));
      },
    },
    { name: 'opentv:api-environment', apply: 'serve', transformIndexHtml: withApiEnvironment },
    {
      name: 'opentv:theme-storage',
      transformIndexHtml: (html) => html.replace('__OPENTV_STORAGE_PREFIX__', storagePrefix),
    },
  ],
  resolve: {
    alias: {
      '@/data/examplePreviews': path.resolve(rootDir, 'src/data/standaloneExamplePreviews.ts'),
      // Standalone retains synchronous registration for the stage and project menu.
      '@/components/chrome/ProjectSwitcherEntry': path.resolve(rootDir, 'src/components/chrome/ProjectSwitcher.tsx'),
      '@/components/canvas/nodes/Stage3DEntry': path.resolve(rootDir, 'src/components/canvas/nodes/Stage3DNode.tsx'),
      '@shared': sharedDir,
      '@': path.resolve(rootDir, 'src'),
      zod: path.resolve(__dirname, '../node_modules/zod'),
    },
  },
  optimizeDeps: {
    // Keep pure-ESM open-design-ui (including 100+ open-design-ui/icons/* subpaths) out of
    // Vite's dev pre-bundler so lazy routes never trigger repeated dep re-optimization / 504s.
    exclude: ['open-design-ui'],
    include: [
      'open-design-ui > @base-ui/react/menu',
      'open-design-ui > @base-ui/react/popover',
      'open-design-ui > @base-ui/react/slider',
      'open-design-ui > @base-ui/react/tabs',
    ],
  },
  server: {
    host: '127.0.0.1',
    port: isTest ? 0 : Number(process.env.OPENTV_WEB_PORT || 5173),
    ...(isTest && { hmr: false, ws: false, watch: null }),
    strictPort: false,
    proxy: {
      '^/(?:api|mcp)(?:/|$)': {
        target: apiOrigin,
        changeOrigin: true,
        configure(proxy) {
          // Translate only requests from this Vite listener, including fallback ports.
          proxy.on('proxyReq', (outgoing, incoming) => {
            const { origin, host, referer } = incoming.headers;
            const port = incoming.socket.localPort;
            if (!port || (host !== '127.0.0.1:' + port && host !== 'localhost:' + port)) return;
            const uiOrigin = 'http://' + host;
            if (origin === uiOrigin) outgoing.setHeader('Origin', apiOrigin);
            if (origin === undefined && referer && URL.parse(referer)?.origin === uiOrigin) {
              outgoing.setHeader('Referer', apiOrigin + '/');
            }
          });
        },
      },
    },
  },
  build: {
    outDir: path.resolve(rootDir, 'dist'),
    emptyOutDir: true,
    sourcemap: opentvBuildObs.sourcemap,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (embeddedBuild) {
            // Load the shared layout in one request. Pin the entry and the SSE
            // visibility helper so the lazy layout cannot pull them into a cycle.
            if (normalized.endsWith('/web/src/utils/pageVisibility.ts')) return 'opentv-api';
            if (normalized.endsWith('/web/src/main.tsx')) return 'studio-entry';
            if (normalized.endsWith('/web/src/layouts/RootLayout.tsx')) return 'studio-layout';
          }
          // Keep Vite's preload helper in the eager React vendor chunk so lazy chunks
          // with internal dynamic imports (such as @powerformer/lens) never get eagerly preloaded.
          if (normalized.includes('vite/preload-helper')) {
            return 'vendor-react';
          }
          if (normalized.includes('/web/src/platform/') || normalized.endsWith('/opentv-shared/model-presets.ts')) {
            return 'model-catalog';
          }
          // The root layout loads translations before editing starts. Keep
          // discard available offline without preloading all locales at boot.
          if (normalized.endsWith('/web/src/store/discardCanvas.ts') ||
              normalized.endsWith('/web/src/i18n/index.ts')) {
            return 'canvas-discard';
          }
          // Keep the store's framework-independent canvas code out of the entry bundle.
          if (
            normalized.endsWith('/opentv-shared/canvas-graph.ts') ||
            normalized.endsWith('/opentv-shared/canvas-ports.ts') ||
            normalized.endsWith('/web/src/store/canvasSaves.ts') ||
            normalized.endsWith('/web/src/store/writeCanvas.ts') ||
            normalized.endsWith('/web/src/store/reconcileCanvas.ts')
          ) {
            return 'canvas-core';
          }
          if (normalized.startsWith(apiDir)) {
            return 'opentv-api';
          }
          if (!normalized.includes('/node_modules/')) {
            return undefined;
          }
          if (
            normalized.includes('/node_modules/react/') ||
            normalized.includes('/node_modules/react-dom/') ||
            normalized.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (
            normalized.includes('/node_modules/react-router/') ||
            normalized.includes('/node_modules/react-router-dom/') ||
            normalized.includes('/node_modules/@remix-run/') ||
            normalized.includes('/node_modules/cookie/') ||
            normalized.includes('/node_modules/set-cookie-parser/')
          ) {
            return 'vendor-router';
          }
          if (
            normalized.includes('/node_modules/@xyflow/') ||
            normalized.includes('/node_modules/d3-') ||
            normalized.includes('/node_modules/internmap/') ||
            normalized.includes('/node_modules/delaunator/') ||
            normalized.includes('/node_modules/robust-predicates/')
          ) {
            return 'vendor-xyflow';
          }
          if (
            normalized.includes('/node_modules/zustand/') ||
            normalized.includes('/node_modules/use-sync-external-store/')
          ) {
            return 'vendor-state';
          }
          if (normalized.includes('/node_modules/open-design-ui/dist/icons/')) {
            return 'vendor-icons';
          }
          if (
            normalized.includes('/node_modules/open-design-ui/') ||
            normalized.includes('/node_modules/@base-ui/') ||
            normalized.includes('/node_modules/@floating-ui/')
          ) {
            return 'vendor-ui';
          }
          if (normalized.includes('/node_modules/three/examples/')) {
            return 'vendor-three-addons';
          }
          if (normalized.includes('/node_modules/three/build/three.core')) {
            return 'vendor-three-core';
          }
          if (normalized.includes('/node_modules/three/')) {
            return 'vendor-three';
          }
          if (
            normalized.includes('/node_modules/lexical/') ||
            normalized.includes('/node_modules/@lexical/')
          ) {
            return 'vendor-lexical';
          }
          if (
            normalized.includes('/node_modules/@powerformer/lens/') ||
            normalized.includes('/node_modules/@powerformer/tracert/') ||
            normalized.includes('/node_modules/web-vitals/')
          ) {
            return 'vendor-tracking';
          }
          return undefined;
        },
      },
    },
  },
});
