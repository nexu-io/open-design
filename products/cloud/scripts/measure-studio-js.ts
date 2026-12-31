// Run from products/cloud after APP_PRODUCT=opengame STUDIO_SOURCEMAP=true npm run build:studio.
// Pass one or more Studio build directories to compare revisions using the same route and parser.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { init, parse } from 'es-module-lexer';
import { renderRoutePreloadHints, routePreloadKeyForPath } from '../src/entrypoints/route-preloads.ts';

await init;
const dirs = process.argv.slice(2);
for (const dir of dirs.length ? dirs : ['studio/build']) {
  const read = (path: string) => readFileSync(join(dir, path));
  const html = read('index.html').toString();
  const manifest = JSON.parse(read('route-preloads.json').toString());
  // The Game deployment strips the /studio prefix before rendering the route.
  const pathname = '/';
  const hints = renderRoutePreloadHints(manifest, routePreloadKeyForPath(pathname), html, {
    pathname, acceptLanguage: 'en',
  });
  const preload = new Set(Array.from((html + hints).matchAll(/<link rel="modulepreload"[^>]*href="([^"]+\.js)"/g), m => m[1]));
  const entry = html.match(/<script type="module"[^>]*src="([^"]+\.js)"/)?.[1];
  const roots = [...preload].filter(path => /\/(main|SuperAgentWorkspace)-/.test(path));
  if (!entry || roots.length !== 2 || !roots.some(path => path.includes('/main-')) ||
      !roots.some(path => path.includes('/SuperAgentWorkspace-'))) {
    throw new Error('Expected the HTML module entry and both main and SuperAgentWorkspace preload roots in ' + dir);
  }

  // The set iterator also visits newly discovered chunks. d === -1 includes static
  // imports and re-exports, excluding dynamic imports, import.meta and preload maps.
  const graph = new Set([entry, ...roots]);
  for (const path of graph) {
    const [imports] = parse(read(path).toString());
    for (const { d, n } of imports) {
      if (d === -1 && n?.endsWith('.js')) graph.add(new URL(n, 'https://studio.example' + path).pathname);
    }
  }
  function measure(paths: Set<string>) {
    let gzipBytes = 0;
    let rawBytes = 0;
    for (const path of paths) {
      const bytes = read(path);
      rawBytes += bytes.length;
      gzipBytes += gzipSync(bytes).length;
    }
    return { files: paths.size, rawBytes, gzipBytes };
  }
  console.log(JSON.stringify({ dir, roots: [entry, ...roots], preload: measure(preload), staticGraph: measure(graph) }));
}
