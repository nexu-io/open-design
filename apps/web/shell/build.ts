import { mkdir, mkdtemp, readFile, readdir, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { build, type Plugin } from 'vite';
import { validateManifest } from '@opendesignai/contracts';
import manifest from './open-design.json' with { type: 'json' };
import { workbenchPrefixes } from './paths';

const web = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = resolve(web, '../../.tmp/od-platform-shell');
const publicRoot = resolve(web, 'public');
const runtime = resolve(web, 'src/platform/hosted-runtime.ts');

function assetPath(value: string, dynamic: boolean): boolean {
  if (!value.startsWith('/') || value.startsWith('//') || value.includes('..')) return false;
  const path = resolve(publicRoot, '.' + value);
  return path !== publicRoot && existsSync(path) && (dynamic ? statSync(path).isDirectory() : statSync(path).isFile());
}

/** Only public resource literals in the product source, never routes or regexes. */
function publicAssetUrls(): Plugin {
  return {
    name: 'od-workbench-public-assets',
    enforce: 'pre',
    transform(code, id) {
      if (!id.startsWith(web + '/src/') || !/\.tsx?$/.test(id) || id === runtime) return;
      const source = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true);
      const changes: { start: number; end: number; value: string }[] = [];
      const visit = (node: ts.Node) => {
        const literal = ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
        const dynamic = ts.isTemplateExpression(node);
        const parent = node.parent;
        const name = parent && 'name' in parent ? parent.name : undefined;
        const syntaxOnly = parent && (
          name === node || ts.isLiteralTypeNode(parent) || ts.isImportDeclaration(parent)
          || ts.isExportDeclaration(parent) || ts.isEnumMember(parent) || ts.isCaseClause(parent)
          || (ts.isBindingElement(parent) && parent.propertyName === node)
          || (ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword)
        );
        if ((literal || dynamic) && !syntaxOnly && assetPath(dynamic ? node.head.text : node.text, dynamic)) {
          const start = node.getStart(source);
          const end = node.getEnd();
          const expression = `__odAsset(${ts.isJsxAttribute(node.parent) ? JSON.stringify((node as ts.StringLiteral).text) : code.slice(start, end)})`;
          changes.push({ start, end, value: ts.isJsxAttribute(node.parent) ? '{' + expression + '}' : expression });
          return;
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
      if (!changes.length) return;
      let transformed = code;
      for (const { start, end, value } of changes.reverse()) transformed = transformed.slice(0, start) + value + transformed.slice(end);
      return `import { hostedAssetUrl as __odAsset } from ${JSON.stringify(runtime)};\n` + transformed;
    },
  };
}

const { dependencies, version } = JSON.parse(await readFile(resolve(web, 'package.json'), 'utf8'));
if (manifest.version !== version) throw new Error('Shell manifest version must match the web package');
const peers = {
  '@opendesignai/contracts': dependencies['@opendesignai/contracts'] as string,
  '@opendesignai/shell-sdk': dependencies['@opendesignai/shell-sdk'] as string,
  // Parent uses the shell's renderer; the independently served frame retains React 18.
  react: '^19.2.0',
  'react-dom': '^19.2.0',
};
workbenchPrefixes('/design', process.env.OD_SHELL_API_PREFIX, process.env.OD_SHELL_ASSET_PREFIX);
const problems = validateManifest(manifest);
if (problems.length) throw new Error(JSON.stringify(problems));
await mkdir(output, { recursive: true });
const frameRoot = await mkdtemp(resolve(output, '.frame-build-'));
await build({
  configFile: false, root: web, base: './', publicDir: publicRoot,
  plugins: [publicAssetUrls()],
  resolve: { alias: { '@': web }, dedupe: ['react', 'react-dom'] },
  esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': JSON.stringify('production'), 'process.env.NEXT_PUBLIC_CMS_HOST_RELEASE': 'undefined' },
  build: {
    outDir: frameRoot, emptyOutDir: true,
    rollupOptions: { input: resolve(web, 'shell/frame.html') },
  },
});
// Vite retains HTML input's directory; relocate the document, not its assets.
const from = resolve(frameRoot, 'shell/frame.html');
const html = await readFile(from, 'utf8');
await writeFile(resolve(frameRoot, 'index.html'), html.replaceAll('../assets/', './assets/'));
await rm(resolve(frameRoot, 'shell'), { recursive: true });
// The workbench cannot install a browser-wide service worker in shell mode.
const serviceWorker = resolve(frameRoot, 'od-notifications-sw.js');
if (existsSync(serviceWorker)) await unlink(serviceWorker);

// Bind the small host module to the independently served frame graph. Retain
// this graph for as long as an immutable App release can refer to its digest.
const files = (await readdir(frameRoot, { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile())
  .map(entry => resolve(entry.parentPath, entry.name))
  .sort();
const hash = createHash('sha256');
for (const file of files) {
  hash.update(file.slice(frameRoot.length + 1).replaceAll('\\', '/')).update('\0');
  hash.update(createHash('sha256').update(await readFile(file)).digest('hex')).update('\0');
}
const frameRevision = hash.digest('hex');
await mkdir(resolve(output, 'frames'), { recursive: true });
const retainedFrame = resolve(output, 'frames', frameRevision);
if (existsSync(retainedFrame)) {
  // Identical content-addressed output need not replace retained bytes.
  await rm(frameRoot, { recursive: true });
} else {
  await rename(frameRoot, retainedFrame);
}
await build({
  configFile: false, root: web, base: './', publicDir: false,
  define: {
    __OD_FRAME_REVISION__: JSON.stringify(frameRevision),
    __OD_SHELL_API_PREFIX__: JSON.stringify(process.env.OD_SHELL_API_PREFIX ?? ''),
    __OD_SHELL_ASSET_PREFIX__: JSON.stringify(process.env.OD_SHELL_ASSET_PREFIX ?? ''),
  },
  build: {
    outDir: resolve(output, 'product'), emptyOutDir: true, manifest: true,
    lib: { entry: resolve(web, 'shell/App.ts'), formats: ['es'], fileName: () => 'App.js' },
    rollupOptions: { external: ['react', 'react-dom/client', '@opendesignai/contracts', '@opendesignai/shell-sdk'] },
  },
});
const product = resolve(output, 'product');
await writeFile(resolve(product, 'open-design.json'), JSON.stringify(manifest, null, 2) + '\n');
await writeFile(resolve(product, 'package.json'), JSON.stringify({
  name: '@opendesignai/design', version: manifest.version, license: 'Apache-2.0',
  type: 'module', exports: { './App': './App.js', './open-design.json': './open-design.json' },
  peerDependencies: peers, files: ['App.js', 'open-design.json'],
}, null, 2) + '\n');
await mkdir(resolve(product, '.vite'), { recursive: true });
await writeFile(resolve(product, '.vite/design.json'), JSON.stringify({ manifest, shared: {
  '@opendesignai/contracts': peers['@opendesignai/contracts'],
  '@opendesignai/shell-sdk': peers['@opendesignai/shell-sdk'],
  react: peers.react, 'react-dom/client': peers['react-dom'],
} }) + '\n');
await writeFile(resolve(output, 'frame-release.json'), JSON.stringify({ revision: frameRevision }, null, 2) + '\n');
