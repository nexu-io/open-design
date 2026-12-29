import { existsSync } from 'node:fs';
import { isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

const opentvResolveAnchor = [
  {
    nodeModules: fileURLToPath(new URL('./node_modules', import.meta.url)),
    anchor: fileURLToPath(new URL('./package.json', import.meta.url)),
  },
  {
    nodeModules: fileURLToPath(new URL('../../services/opentv-api/node_modules', import.meta.url)),
    anchor: fileURLToPath(new URL('../../services/opentv-api/package.json', import.meta.url)),
  },
].find(({ nodeModules }) => existsSync(nodeModules))?.anchor;

function isBareSpecifier(source: string): boolean {
  return (
    !source.startsWith('.') &&
    !source.startsWith('/') &&
    !source.startsWith('\0') &&
    !source.startsWith('#') &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(source) &&
    !isBuiltin(source)
  );
}

// Resolve OpenTV Studio bare imports against the OpenTV package install when
// Vitest runs with --root at the repository root (which has its own node_modules).
function resolveOpenTvDependencies(): Plugin {
  return {
    name: 'opentv-studio-resolve-deps',
    async resolveId(source, importer, options) {
      if (!opentvResolveAnchor || !importer || !isBareSpecifier(source)) return null;
      if (importer.includes('/node_modules/') || importer.includes('\\node_modules\\')) return null;
      return this.resolve(source, opentvResolveAnchor, { ...options, skipSelf: true });
    },
  };
}

// Run DOM hook tests with the repository's Vitest and the same aliases as the web app.
export default defineConfig({
  plugins: [resolveOpenTvDependencies()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./web/src', import.meta.url)),
      '@shared': fileURLToPath(new URL('../opentv-shared', import.meta.url)),
    },
  },
  test: { include: ['packages/opentv-studio/tests/dom/*.test.ts'], environment: 'jsdom' },
});
