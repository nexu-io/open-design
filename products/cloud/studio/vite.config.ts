import { createHash } from 'node:crypto';
import { guideBridgeScript } from '../shared/template-motion-guide-document.ts';
import { presenterScript } from './src/design/presenterScript';
import { videoEscapeScript } from './src/motion/xVideoEmbed';
import { htmlCommunityEnabled } from '../shared/html-community-feature.ts';
import { defineConfig, loadEnv, normalizePath } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { build as esbuild } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { resolveDesignSystemFile } from '../packages/design-system/index.js';
import { isDisplayableCommunityItem, type CommunityFeedItem } from '../shared/game-community-feed.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { communityGames } from '../shared/community-games.ts';
import { isListedGameTemplate } from '../shared/game-contract.ts';
import { resolveDevServerPrismVisualConfig } from '../shared/prism-visual-manifest.ts';
import { resolveNodeProductId } from '../shared/product-identity.ts';
import {
  createSentryVitePlugins,
  resolveStudioSourcemapOption,
} from '../packages/observability/vite.ts';
import { openmotionI18nPlugin } from './vite-i18n-plugin';
import { studioPreviewAssets } from '../scripts/studio-preview-assets';
import { renderStudioBuiltUrl } from './src/utils/builtAssetUrl';

const local = (file: string) => fileURLToPath(new URL(file, import.meta.url));
const studioPreviews = studioPreviewAssets(local('..'));
const previewAssets = [...studioPreviews];
const skillPreviewUrls = Object.fromEntries(
  previewAssets.filter(([name]) => !name.startsWith('hub-')).map(([name, { lock }]) => [name, lock.url]),
);
const modelHubPreviewUrls = Object.fromEntries(
  previewAssets.filter(([name]) => name.startsWith('hub-')).map(([name, { lock }]) => [name, lock.url]),
);
const bundledCommunityItemIds = (
  JSON.parse(readFileSync(local('../shared/game-community-feed.json'), 'utf8')) as CommunityFeedItem[]
)
  .filter(isDisplayableCommunityItem)
  .map(item => item.id);
const bundledGameIds = readdirSync(local('../templates/games'), { withFileTypes: true })
  .filter(entry => entry.isDirectory() && isListedGameTemplate(entry.name) && existsSync(local(`../templates/games/${entry.name}/game.json`)))
  .map(entry => entry.name)
  .sort();
const hostedGamePreviewUrls = Object.fromEntries(
  (
    JSON.parse(readFileSync(local('../repository-media.json'), 'utf8')) as {
      files: Array<{ path: string; url: string }>;
    }
  ).files
    .filter(file => file.path.startsWith('library/game-previews/'))
    .map(file => [file.path.slice('library/game-previews/'.length).replace(/\.mp4$/i, ''), file.url]),
);

function openmotionBootLoadingPlugin() {
  let bootCss = '';
  let scriptHashes = '';
  // Only fixed, named sources are trusted. Never derive permission from arbitrary HTML scripts.
  const shellScript = (name: 'theme' | 'desktop') => {
    const source = readFileSync(local('./index.html'), 'utf8');
    const marker = `<script data-studio-boot="${name}">`;
    const parts = source.split(marker);
    if (parts.length !== 2 || !parts[1].includes('</script>')) throw new Error(`Missing or duplicate Studio boot script: ${name}`);
    return parts[1].split('</script>')[0];
  };
  return [{
    name: 'openmotion-boot-loading',
    apply: 'build' as const,
    transformIndexHtml: {
      order: 'pre' as const,
      async handler(html: string) {
        const tag = '<script type="module" src="/src/bootLoading.ts"></script>';
        if (!html.includes(tag)) throw new Error('Missing Studio loading script');
        const result = await esbuild({
          entryPoints: [local('./src/bootLoading.ts')],
          bundle: true,
          minify: true,
          format: 'iife',
          write: false,
          // Embed the wordmark in the shell only. The script reuses that image.
          loader: { '.svg': 'file' },
          outdir: 'boot',
          assetNames: '[name]',
          publicPath: '/design-system/brand',
        });
        const wordmark = result.outputFiles.find(file => file.path.endsWith('loading-wordmark.svg'))!;
        const code = result.outputFiles.find(file => file.path.endsWith('.js'))!.text.replace(/<\/script>/gi, '<\\/script>');
        scriptHashes = [
          shellScript('theme'), shellScript('desktop'), code,
          presenterScript, videoEscapeScript, guideBridgeScript(false), guideBridgeScript(true),
        ].map(script => createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64')).join('\n');
        const [tokensCss, loadingCss] = await Promise.all([
          readFile(local('../packages/design-system/tokens.css'), 'utf8'),
          readFile(local('../packages/design-system/loading.css'), 'utf8'),
        ]);
        // Full `packages/design-system/tokens.css` (~34 KB) is already bundled into the
        // cacheable `main-*.css` stylesheet via `studio.css -> tailwind.css -> theme.css`.
        // Inline only the CSS custom properties transitively needed by `loading.css` so
        // uncached `no-store` HTML responses drop ~32 KB while keeping identical boot paint.
        const neededVars = new Set<string>();
        const collectVars = (text: string) => {
          for (const match of text.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
            neededVars.add(match[1]);
          }
        };
        collectVars(loadingCss);
        const tokenDefs = new Map<string, string[]>();
        for (const match of tokensCss.matchAll(/(--[a-zA-Z0-9_-]+)\s*:\s*([^;]+);/g)) {
          const list = tokenDefs.get(match[1]) ?? [];
          list.push(match[2]);
          tokenDefs.set(match[1], list);
        }
        let expanded = true;
        while (expanded) {
          expanded = false;
          for (const name of Array.from(neededVars)) {
            for (const val of tokenDefs.get(name) ?? []) {
              for (const ref of val.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) {
                if (!neededVars.has(ref[1])) {
                  neededVars.add(ref[1]);
                  expanded = true;
                }
              }
            }
          }
        }
        const prunedTokensCss = tokensCss.replace(
          /^\s*(--[a-zA-Z0-9_-]+)\s*:[^;]+;\s*$/gm,
          (line, varName: string) => (neededVars.has(varName) ? line : ''),
        );
        const styles = await esbuild({
          stdin: {
            contents: prunedTokensCss + '\n' + loadingCss.replaceAll("url('./brand/", "url('/design-system/brand/"),
            loader: 'css',
          },
          minify: true,
          write: false,
        });
        bootCss = styles.outputFiles[0]?.text ?? '';
        // Inject after Vite's HTML transform so the browser can paint the
        // shared startup shell without waiting for any external stylesheet.
        return html
          .replace('<link rel="stylesheet" href="/design-system/tokens.css" />', '<!-- openmotion:boot-css -->')
          .replace('<link rel="stylesheet" href="/design-system/loading.css" />', '')
          .replace('src="/design-system/brand/loading-wordmark.svg"', `src="data:image/svg+xml;base64,${Buffer.from(wordmark.contents).toString('base64')}"`)
          .replace(tag, () => `<script>${code}</script>`);
      },
    },
  }, {
    name: 'openmotion-inline-boot-css',
    generateBundle(this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void }) {
      this.emitFile({ type: 'asset', fileName: 'script-hashes.txt', source: scriptHashes });
    },
    apply: 'build' as const,
    transformIndexHtml: {
      order: 'post' as const,
      handler(html: string) {
        return html.replace('<!-- openmotion:boot-css -->', () => `<style>${bootCss}</style>`);
      },
    },
  }];
}

function openmotionPreloadMainPlugin() {
  type BundleEntry = {
    type: string;
    fileName: string;
    name?: string;
    facadeModuleId?: string | null;
    isEntry?: boolean;
    imports?: string[];
    viteMetadata?: { importedCss?: Set<string> };
  };
  return {
    name: 'openmotion-preload-main',
    apply: 'build' as const,
    generateBundle(
      this: { emitFile: (file: { type: 'asset'; fileName: string; source: string }) => void },
      _options: unknown,
      bundle: Record<string, BundleEntry>,
    ) {
      const entries = Object.values(bundle);
      const findChunk = (chunkName: string, suffix: string) =>
        entries.find(
          entry =>
            entry.type === 'chunk'
            && (entry.facadeModuleId?.replace(/\\/g, '/').endsWith(suffix) || entry.name === chunkName),
        );
      const findAsset = (prefix: string, ext: string) =>
        entries.find(
          entry =>
            entry.type === 'asset'
            && entry.fileName.startsWith(`editor-assets/${prefix}-`)
            && entry.fileName.endsWith(ext),
        )?.fileName;

      // Explicit route roots only. Vite follows their dependencies when the route is requested.
      const buildRouteSpec = (
        chunkSpecs: Array<[string, string]>,
        imageAssets: Array<string | undefined>,
      ) => {
        const modules = new Set<string>();
        const styles = new Set<string>();
        for (const [chunkName, suffix] of chunkSpecs) {
          const chunk = findChunk(chunkName, suffix);
          if (!chunk || chunk.isEntry) continue;
          modules.add(`/${chunk.fileName}`);
          for (const cssFile of chunk.viteMetadata?.importedCss ?? []) styles.add(`/${cssFile}`);
        }
        const images = imageAssets.filter((file): file is string => Boolean(file)).map(file => `/${file}`);
        return {
          images: [...new Set(images)].sort(),
          modules: [...modules].sort(),
          styles: [...styles].sort(),
        };
      };

      // Map built locale namespace chunks (`locale-<locale>-<ns>`) via Rollup chunk name
      // so the cloud server can emit `<link rel="modulepreload">` matching Accept-Language
      // and eliminate the serial locale download round-trip before React mounts.
      const locales: Record<string, Record<string, string>> = {};
      const localeChunkNamePattern = /^locale-(zh-CN|pt-BR|[a-z]{2})-([a-z-]+)$/;
      for (const entry of entries) {
        if (entry.type !== 'chunk' || !entry.name) continue;
        const match = localeChunkNamePattern.exec(entry.name);
        if (!match) continue;
        const [, localeCode, namespace] = match;
        locales[localeCode] ??= {};
        locales[localeCode][namespace] = `/${entry.fileName}`;
      }

      const meta = findChunk('meta', '/openmotion-i18n/meta.js');
      const coreKeys = findChunk('core-keys', '/openmotion-i18n/core-keys.js');
      const agentChunk: [string, string] = ['SuperAgentWorkspace', '/studio/src/super-agent/SuperAgentWorkspace.tsx'];
      const topNavChunk: [string, string] = ['HomeTopNav', '/studio/src/motion/HomeTopNav.tsx'];
      const manifest = {
        agent: buildRouteSpec([agentChunk], [findAsset('game-reference', '.webp')]),
        explore: buildRouteSpec(
          [
            ['ExploreStudios', '/studio/src/motion/ExploreStudios.tsx'],
            topNavChunk,
            ['HomeLanding', '/studio/src/motion/HomeLanding.tsx'],
          ],
          [],
        ),
        design: buildRouteSpec(
          [
            ['DesignScenePage', '/studio/src/design/scenes/DesignScenePage.tsx'],
            topNavChunk,
          ],
          [findAsset('studio-glass-sculpture', '.avif')],
        ),
        game: buildRouteSpec([agentChunk, topNavChunk], []),
        messageIndex: {
          meta: meta && `/${meta.fileName}`,
          coreKeys: coreKeys && `/${coreKeys.fileName}`,
        },
        workflowApps: buildRouteSpec(
          [['WorkflowAppPage', '/studio/src/apps/WorkflowAppPage.tsx']],
          [],
        ),
        odi: buildRouteSpec([['ChannelSettings', '/studio/src/motion/ChannelSettings.tsx']], []),
        assets: buildRouteSpec([['AssetsPage', '/studio/src/motion/AssetsPage.tsx']], []),
        mcp: buildRouteSpec([['McpConnectionPage', '/studio/src/motion/McpConnectionPage.tsx']], []),
        ads: buildRouteSpec(
          [
            ['ScenarioHub', '/studio/src/scenario/ScenarioHub.tsx'],
            ['StudioLauncherModelPicker', '/studio/src/super-agent/StudioLauncherModelPicker.tsx'],
          ],
          [],
        ),
        tv: buildRouteSpec([['TvStudioPage', '/studio/src/motion/TvStudioPage.tsx']], []),
        motion: buildRouteSpec([['MotionStudioPage', '/studio/src/motion/MotionStudioPage.tsx'], topNavChunk], []),
        create: buildRouteSpec([['CreativeWorkspace', '/studio/src/motion/CreativeWorkspace.tsx'], topNavChunk], []),
        sound: buildRouteSpec(
          [
            ['CreativeWorkspace', '/studio/src/motion/CreativeWorkspace.tsx'],
            ['SoundStudioWorkspace', '/studio/src/motion/SoundStudioWorkspace.tsx'],
            topNavChunk,
          ],
          [],
        ),
        ...(Object.keys(locales).length > 0 ? { locales } : {}),
      };

      this.emitFile({
        type: 'asset',
        fileName: 'route-preloads.json',
        source: `${JSON.stringify(manifest, null, 2)}\n`,
      });
    },
    transformIndexHtml: {
      order: 'post' as const,
      handler(html: string, ctx: { bundle?: Record<string, BundleEntry> }) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        const entries = Object.values(bundle);
        const mainChunk = entries.find(
          entry =>
            entry.type === 'chunk'
            && (entry.facadeModuleId?.replace(/\\/g, '/').endsWith('/studio/src/main.tsx') || entry.name === 'main'),
        );
        if (!mainChunk) return html;

        const jsPreloads = new Set<string>([mainChunk.fileName]);
        const cssPreloads = new Set<string>(mainChunk.viteMetadata?.importedCss ?? []);
        for (const importedFile of mainChunk.imports ?? []) {
          const importedChunk = bundle[importedFile];
          // Only the framework is shared by every route. Direct imports may contain
          // arbitrary feature code as Rollup changes the shared chunk boundaries.
          if (importedChunk?.name === 'vendor-react' || importedChunk?.name === 'vendor-router') {
            jsPreloads.add(importedFile);
          }
        }

        const tags: string[] = [];
        for (const file of [...jsPreloads].sort()) {
          const href = `/${file}`;
          if (!html.includes(`href="${href}"`) && !html.includes(`src="${href}"`)) {
            tags.push(`    <link rel="modulepreload" crossorigin href="${href}" />`);
          }
        }
        for (const css of [...cssPreloads].sort()) {
          const href = `/${css}`;
          if (!html.includes(`href="${href}"`)) {
            tags.push(`    <link rel="preload" as="style" crossorigin href="${href}" />`);
          }
        }
        if (tags.length === 0) return html;
        return html.replace('</head>', () => `${tags.join('\n')}\n  </head>`);
      },
    },
  };
}

function openmotionLexicalScanFormattingPlugin() {
  return {
    name: 'openmotion-lexical-scan-formatting',
    apply: 'build' as const,
    generateBundle(_options: unknown, bundle: Record<string, { type: string; fileName: string; code?: string }>) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && chunk.fileName.includes('vendor-lexical-') && typeof chunk.code === 'string') {
          // Space out minified `X=v.focus.key` after `.anchor.key,` so it cannot trip gitleaks generic-api-key.
          chunk.code = chunk.code.replace(
            /(\.anchor\.key,)([A-Za-z_$][\w$]*)=([A-Za-z_$][\w$]*\.focus\.key)/g,
            '$1 $2 = $3',
          );
        }
      }
    },
  };
}

function openmotionTrimBundledGameI18nPlugin() {
  const gameJsonPattern = /(?:^|[\\/])templates[\\/]games[\\/][^\\/]+[\\/]game\.json$/;
  return {
    name: 'openmotion-trim-bundled-game-i18n',
    enforce: 'pre' as const,
    transform(code: string, id: string) {
      const cleanId = id.split('?', 1)[0];
      if (!gameJsonPattern.test(cleanId)) return null;
      const parsed = JSON.parse(code) as Record<string, unknown>;
      if (parsed.i18n && typeof parsed.i18n === 'object' && !Array.isArray(parsed.i18n)) {
        const i18n = parsed.i18n as Record<string, unknown>;
        if (i18n['zh-CN']) parsed.i18n = { 'zh-CN': i18n['zh-CN'] };
        else delete parsed.i18n;
      }
      return { code: JSON.stringify(parsed), map: null };
    },
  };
}

export default defineConfig({
  base: '/',
  root: local('./'),
  experimental: { renderBuiltUrl: renderStudioBuiltUrl },
  plugins: [{
    // A native import lets this optional catalog fail without Vite's page recovery.
    // Emit the compiled module URL, not the raw TypeScript asset returned by ?url.
    name: 'bundled-game-catalog-url',
    enforce: 'pre',
    apply: 'build',
    load(id) {
      const catalog = normalizePath(local('./src/motion/game/gameBundledCatalog.ts'));
      if (id !== catalog + '?url') return null;
      const ref = this.emitFile({ type: 'chunk', id: catalog, preserveSignature: 'strict' });
      return `export default import.meta.ROLLUP_FILE_URL_${ref}`;
    },
  }, openmotionBootLoadingPlugin(), openmotionPreloadMainPlugin(), openmotionLexicalScanFormattingPlugin(), openmotionTrimBundledGameI18nPlugin(), react(), tailwindcss(), openmotionI18nPlugin(), {
    name: 'openmotion-design-system',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const pathname = new URL(req.url || '/', 'http://localhost').pathname;
        if (pathname === '/prism-visual.json' && (req.method === 'GET' || req.method === 'HEAD')) {
          const viteEnv = loadEnv(server.config.mode, server.config.envDir || server.config.root, 'VITE_');
          const manifest = resolveDevServerPrismVisualConfig(viteEnv);
          if (!manifest) {
            res.writeHead(404, {
              'Content-Type': 'text/plain; charset=utf-8',
              'Cache-Control': 'no-store',
              'X-Robots-Tag': 'noindex, nofollow',
            });
            return res.end(req.method === 'HEAD' ? undefined : 'Not Found');
          }
          const payload = JSON.stringify(manifest);
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'X-Robots-Tag': 'noindex, nofollow',
          });
          return res.end(req.method === 'HEAD' ? undefined : payload);
        }
        // Let Vite serve hydrated drafts with byte ranges. A Git LFS pointer needs the hosted file.
        if (pathname.startsWith('/preview-media/')) {
          const asset = studioPreviews.get(pathname.slice('/preview-media/'.length));
          if (asset && (!asset.source || (await stat(asset.source).catch(() => null))?.size !== asset.lock.bytes)) {
            res.writeHead(302, { Location: asset.lock.url });
            return res.end();
          }
        }
        const preview = /^\/game-preview-drafts\/([a-z0-9-]+\.mp4)$/.exec(pathname);
        if (preview) {
          req.url = '/@fs' + local('../library/game-previews/' + preview[1]);
          return next();
        }
        const file = resolveDesignSystemFile(pathname);
        if (!file) return next();
        try {
          const types: Record<string, string> = { '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ttf': 'font/ttf', '.txt': 'text/plain' };
          res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
          res.end(await readFile(local('../packages/design-system/' + file)));
        } catch (error) { next(error); }
      });
    },
  }, ...createSentryVitePlugins(process.env)],
  define: {
    __STUDIO_VERSION__: JSON.stringify('0.9.7'),
    __STUDIO_PREVIEW_URLS__: JSON.stringify(skillPreviewUrls),
    __MODEL_HUB_PREVIEW_URLS__: JSON.stringify(modelHubPreviewUrls),
    __HOSTED_GAME_PREVIEW_URLS__: JSON.stringify(hostedGamePreviewUrls),
    __COMMUNITY_GAME_IDS__: JSON.stringify(communityGames.map(game => game.id)),
    __BUNDLED_GAME_IDS__: JSON.stringify(bundledGameIds),
    __GAME_COMMUNITY_ITEM_IDS__: JSON.stringify(bundledCommunityItemIds),
    __OM_BUILD_PRODUCT__: JSON.stringify(resolveNodeProductId()),
    ...(!runtimeEnv.source.VITEST ? {
      'import.meta.env.HTML_COMMUNITY_ENABLED': JSON.stringify(htmlCommunityEnabled(runtimeEnv.source.HTML_COMMUNITY_ENABLED)),
      'import.meta.env.VITE_HYPERFRAMES_NO_TELEMETRY': JSON.stringify('1'),
    } : {}),
  },
  resolve: { alias: [
    { find: /^@openmotion\/observability\/(.+)$/, replacement: local('../packages/observability/$1.ts') },
    { find: '@openmotion/observability', replacement: local('../packages/observability/index.ts') },
    { find: 'canvas', replacement: local('./src/shims/canvasBrowserStub.js') },
    { find: /^\/design-system\//, replacement: local('../packages/design-system/') },
  ] },
  build: {
    outDir: 'build',
    assetsDir: 'editor-assets',
    emptyOutDir: true,
    sourcemap: resolveStudioSourcemapOption(process.env),
    chunkSizeWarningLimit: 4500,
    rollupOptions: {
      treeshake: {
        // HyperFrames 0.9.7 emits unused imports of these CJS parser entry points.
        // Their APIs stay available to consumers that actually invoke the parsers.
        moduleSideEffects: id => !/\/node_modules\/(?:@babel\/parser\/lib\/index|recast\/main)\.js(?:\?|$)/.test(id),
      },
      output: {
        manualChunks(id) {
          // Both are needed before main. Do not let manual vendor chunks claim
          // them transitively and pull the telemetry stack into startStudio.
          if (id === '\0vite/preload-helper.js' || id.endsWith('/shared/workspace-page-name.ts')) {
            return 'studio-bootstrap';
          }
          // Keep standalone vendor runtimes and event schemas out of shared navigation helpers.
          if (id.endsWith('/studio/src/icons/RemixIcons.tsx')) return 'studio-icons';
          if (id.includes('/node_modules/cn/')) return 'vendor-cn';
          if (id.includes('/node_modules/@powerformer/lens/') && !id.includes('/plugins/')) return 'vendor-lens';
          if (id.endsWith('/tracking/events.ts') || id.endsWith('/tracking/tool-field-enums.ts')) {
            return 'tracking-schema';
          }
          if (
            id.includes('/node_modules/react/')
            || id.includes('/node_modules/react-dom/')
            || id.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/node_modules/react-router/') || id.includes('/node_modules/react-router-dom/')) {
            return 'vendor-router';
          }
          if (id.includes('/node_modules/@base-ui/')) {
            return 'vendor-base-ui';
          }
          if (id.includes('/node_modules/mediabunny/')) {
            return 'vendor-mediabunny';
          }
          if (
            id.includes('/node_modules/@modelcontextprotocol/')
            || id.includes('/node_modules/@mcp-b/')
            || id.includes('/node_modules/zod/')
          ) {
            return 'vendor-mcp-web';
          }
          if (id.includes('/node_modules/@codemirror/') || id.includes('/node_modules/@lezer/')) {
            return 'vendor-codemirror';
          }
          if (id.includes('/node_modules/dockview-core/')) {
            return 'vendor-dockview';
          }
          if (
            id.includes('/node_modules/@babel/parser/')
            || id.includes('/node_modules/recast/')
            || id.includes('/node_modules/ast-types/')
            || id.includes('/node_modules/esprima/')
            || id.includes('/node_modules/acorn/')
          ) {
            return 'vendor-ast';
          }
          if (id.includes('/node_modules/@hyperframes/player/')) {
            return 'vendor-hyperframes-player';
          }
          if (id.includes('/node_modules/@hyperframes/')) {
            const isPureParserHelper =
              id.includes('/node_modules/@hyperframes/parsers/dist/mediaDuration.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/compositionContract.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/colorGradingContract.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/compositionDuration.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/timeSpans.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/mediaTiming.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/slideshow.')
              || id.includes('/node_modules/@hyperframes/parsers/dist/gsapConstants.');
            if (
              id.includes('/node_modules/@hyperframes/sdk/')
              || id.includes('/node_modules/@hyperframes/player/')
              || id.includes('/node_modules/@hyperframes/studio-server/')
              || id.includes('/node_modules/@hyperframes/shader-transitions/')
              || (id.includes('/node_modules/@hyperframes/parsers/') && !isPureParserHelper)
              || (
                id.includes('/node_modules/@hyperframes/core/')
                && (
                  (id.includes('/dist/compiler/') && !id.includes('/dist/compiler/mediaRenderIds.'))
                  || id.includes('/dist/parsers/')
                  || id.includes('/dist/fonts/')
                  || id.includes('/dist/figma/')
                  || id.includes('/dist/beats/')
                  || id.includes('/dist/timelineAssetId.')
                  || id.includes('/dist/runtime/validateVariables.')
                  || id.includes('/dist/utils/richTextSanitize.')
                  || id.includes('/dist/generators/richTextHtml.')
                )
              )
            ) {
              return 'vendor-hyperframes';
            }
            // Keep lightweight @hyperframes runtime helpers in their own chunk so Rollup
            // never folds them into the heavy AST/linkedom `vendor-hyperframes` editor chunk.
            return 'vendor-hyperframes-runtime';
          }
          if (id.includes('/node_modules/gsap/')) {
            return 'vendor-gsap';
          }
          if (id.includes('/node_modules/linkedom/')) {
            return 'vendor-linkedom';
          }
          if (id.includes('/node_modules/lexical/') || id.includes('/node_modules/@lexical/')) {
            return 'vendor-lexical';
          }
          if (id.includes('/studio/src/i18n/') && id.endsWith('.json')) {
            return 'vendor-i18n';
          }
        },
      },
    },
  },
});
