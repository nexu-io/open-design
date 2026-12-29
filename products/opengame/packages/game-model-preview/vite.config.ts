import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

const root = import.meta.dirname;
const input = resolve(root, 'input.ts');

export default defineConfig({
  root, base: './', publicDir: false,
  esbuild: { jsx: 'automatic' },
  resolve: { alias: [
    { find: /^(?:\.\.\/)+gameHostBoundary\/api$/, replacement: input },
    { find: /^(?:\.\.\/)+i18n\/I18n$/, replacement: input },
  ] },
  plugins: [tailwindcss(), {
    name: 'model-preview:offline',
    enforce: 'pre',
    transform(source, id) {
      if (!id.endsWith('/@google/model-viewer/dist/model-viewer.js')) return;
      // No remote Lottie textures. Keep the pinned distribution's own
      // loading manager and fail the build if its loader changes.
      const loader = 'import(/* webpackIgnore: true */ this.lottieLoaderUrl)';
      if (source.split(loader).length !== 2) this.error('Review the model-viewer texture loader');
      return source.replace(loader, 'Promise.reject(new Error("Unsupported model texture"))');
    },
    generateBundle(_, bundle) {
      // The viewer distribution embeds libraries that have no separate chunk modules.
      this.emitFile({ type: 'asset', fileName: 'notices/model-preview-NOTICES.txt',
        source: readFileSync(resolve(root, '../../studio/public/editor-assets/model-preview-NOTICES.txt')) });
      const notices = new Set(['@google/model-viewer/LICENSE', 'three/LICENSE',
        'three/examples/jsm/libs/draco/README.md', 'three/examples/jsm/libs/basis/README.md']);
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const pkg = id.match(/node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
          if (!pkg) continue;
          const dir = resolve(root, '../../node_modules', pkg);
          if (!existsSync(dir)) continue;
          for (const name of readdirSync(dir)) {
            if (/^(license|notice)(\.(txt|md))?$/i.test(name)) notices.add(pkg + '/' + name);
          }
        }
      }
      for (const name of [...notices].sort()) {
        this.emitFile({ type: 'asset', fileName: 'notices/' + name + '.txt',
          source: readFileSync(resolve(root, '../../node_modules', name)) });
      }
    },
  }, {
    name: 'model-preview:inventory',
    enforce: 'post',
    writeBundle(_, bundle) {
      const assets = Object.values(bundle).map(file => {
        const bytes = file.type === 'chunk' ? file.code : file.source;
        return { path: file.fileName, bytes: Buffer.byteLength(bytes), sha256: createHash('sha256').update(bytes).digest('hex') };
      });
      writeFileSync(resolve(root, 'dist/assets.json'), JSON.stringify(assets, null, 2) + '\n');
    },
  }],
});
