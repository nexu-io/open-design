import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const readRepoFile = (relPath: string) => readFileSync(path.join(repoRoot, relPath), 'utf8');
const statRepoFile = (relPath: string) => statSync(path.join(repoRoot, relPath));

/** Follow only eager local value imports; type imports and lazy routes do not enter the initial chunk. */
function eagerImportPaths(source: string): string[] {
  const ast = ts.createSourceFile('route.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const paths: string[] = [];
  for (const node of ast.statements) {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      if (clause?.isTypeOnly) continue;
      if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)
        && !clause.name && clause.namedBindings.elements.length > 0 && clause.namedBindings.elements.every(item => item.isTypeOnly)) continue;
      paths.push(node.moduleSpecifier.text);
    }
    if (ts.isExportDeclaration(node) && !node.isTypeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause) && node.exportClause.elements.every(item => item.isTypeOnly)) continue;
      paths.push(node.moduleSpecifier.text);
    }
  }
  return paths;
}

function eagerImportGraph(entry: string, read: (file: string) => string, resolve: (from: string, specifier: string) => string | null): Map<string, string[]> {
  const graph = new Map<string, string[]>();
  const visit = (file: string, chain: string[]) => {
    if (graph.has(file)) return;
    graph.set(file, chain);
    if (file.endsWith('.json')) return;
    for (const specifier of eagerImportPaths(read(file))) {
      const target = resolve(file, specifier);
      if (target) visit(target, [...chain, target]);
    }
  };
  visit(entry, [entry]);
  return graph;
}

function resolveLocalModule(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const base = path.resolve(repoRoot, path.dirname(from), specifier);
  const candidates = [base, ...['.ts', '.tsx', '.js', '.mjs', '/index.ts', '/index.tsx'].map(extension => base + extension)];
  if (base.endsWith('.js')) candidates.push(base.slice(0, -3) + '.ts');
  const file = candidates.find(candidate => existsSync(candidate) && statSync(candidate).isFile() && /\.(?:[cm]?js|tsx?|json)$/.test(candidate));
  return file ? path.relative(repoRoot, file).split(path.sep).join('/') : null;
}

const MEDIA_IMAGE_BUDGETS_BYTES: ReadonlyArray<{ path: string; maxBytes: number }> = [
  { path: 'studio/src/motion/scene-art/apollo-11.webp', maxBytes: 160 * 1024 },
  { path: 'studio/src/motion/scene-art/video-vfx-bullet.webp', maxBytes: 130 * 1024 },
  { path: 'studio/src/motion/scene-art/video-vfx-liquid.webp', maxBytes: 120 * 1024 },
  { path: 'studio/src/motion/scene-art/video-vfx-fpv.webp', maxBytes: 120 * 1024 },
  { path: 'studio/src/motion/scene-art/video-vfx-world.webp', maxBytes: 100 * 1024 },
  { path: 'studio/src/motion/scene-art/video-vfx-optic.webp', maxBytes: 60 * 1024 },
  { path: 'studio/src/motion/scene-art/sofa-edit.webp', maxBytes: 120 * 1024 },
  { path: 'studio/src/motion/game/hero-art/sea-of-stars.webp', maxBytes: 180 * 1024 },
  { path: 'studio/src/motion/mcp-gallery/template-brief.webp', maxBytes: 60 * 1024 },
];

describe('Studio media and route bundle performance budgets (Wave 2)', () => {
  it('keeps Video Studio, MCP, and Hero showcase artwork within WebP byte budgets', () => {
    for (const entry of MEDIA_IMAGE_BUDGETS_BYTES) {
      const size = statRepoFile(entry.path).size;
      expect(size, `${entry.path} is ${size} bytes (budget ${entry.maxBytes} bytes)`).toBeLessThanOrEqual(entry.maxBytes);
    }
  });

  it('ships all community game covers as compact WebP without raw JPGs', () => {
    const dir = path.join(repoRoot, 'studio/src/motion/game/community');
    const files = readdirSync(dir);
    const jpgs = files.filter(name => /\.jpe?g$/i.test(name));
    expect(jpgs).toEqual([]);
    const webps = files.filter(name => /\.webp$/i.test(name));
    expect(webps.length).toBeGreaterThan(0);
    for (const name of webps) {
      const size = statSync(path.join(dir, name)).size;
      expect(size, `community/${name} is ${size} bytes`).toBeLessThanOrEqual(110 * 1024);
    }
  });

  it('keeps AssetsPage audio/media surfaces decoupled from playerStore and GameStudio', () => {
    for (const relPath of [
      'studio/src/motion/SoundStudioWorkspace.tsx',
      'studio/src/motion/SoundPlayerDock.tsx',
      'studio/src/components/nle/MediaPreviewPlayer.tsx',
    ]) {
      const source = readRepoFile(relPath);
      expect(source, `${relPath} must not import from player/lib/time`).not.toMatch(/from\s+['"][^'"]*player\/lib\/time['"]/);
      expect(source, `${relPath} must not import from playerStore`).not.toMatch(/from\s+['"][^'"]*playerStore['"]/);
    }
    const assetsSection = readRepoFile('studio/src/motion/game/GameAssetsSection.tsx');
    expect(assetsSection).not.toMatch(/from\s+['"]\.\/GameStudio['"]/);
    expect(assetsSection).toMatch(/from\s+['"]\.\/useGameTitle['"]/);
  });

  it('isolates the eager 375-template game.json glob inside gameBundledCatalog.ts and keeps non-game routes on gameCatalogRuntime', () => {
    const runtime = readRepoFile('studio/src/motion/game/gameCatalogRuntime.ts');
    expect(runtime).not.toContain('templates/games/*/game.json');
    expect(runtime).not.toContain('templates/games/*/index.html');
    const bundled = readRepoFile('studio/src/motion/game/gameBundledCatalog.ts');
    expect(bundled).toContain('templates/games/*/game.json');
    for (const relPath of [
      'studio/src/motion/game/GameAssetsSection.tsx',
      'studio/src/motion/game/useGameTitle.ts',
      'studio/src/motion/FableModelHubView.tsx',
      'studio/src/motion/FableShowcasePrimitives.tsx',
      'studio/src/motion/model-hubs/fableCollection.ts',
    ]) {
      const source = readRepoFile(relPath);
      expect(source, `${relPath} should import gameCatalogRuntime instead of gameCatalog`).not.toMatch(/from\s+['"][^'"]*\/gameCatalog['"]/);
      expect(source, `${relPath} should import gameCatalogRuntime`).toMatch(/from\s+['"][^'"]*gameCatalogRuntime['"]/);
    }
  });

  it('keeps only statically imported starter manifests in the services image Studio build', () => {
    const starter = 'studio/src/motion/game/starterBundledGames.ts';
    const source = readRepoFile(starter);
    const imports = eagerImportPaths(source).filter(file => file.endsWith('/game.json'));
    const retained = readdirSync(path.join(repoRoot, 'templates/games'))
      .map(id => `templates/games/${id}/game.json`)
      .filter(file => source.includes(`/${file}`));
    expect(imports.length).toBeGreaterThan(0);
    expect(retained.sort()).toEqual(imports.map(file => resolveLocalModule(starter, file)).sort());
    expect(readRepoFile('.dockerignore')).toContain('!templates/games/*/game.json');
    expect(readRepoFile('deploy/Dockerfile.services')).toContain(`grep -Fq "/$card" ${starter} || rm "$card"`);
  });

  it('keeps the commerce workbench eager graph free of bundled game templates without requiring an unused game adapter', () => {
    const graph = eagerImportGraph('studio/src/scenario/ScenarioStudioView.tsx', readRepoFile, resolveLocalModule);
    const forbidden = [...graph].filter(([file]) => /(?:^|\/)game(?:Bundled)?Catalog\.[cm]?[jt]sx?$/.test(file));
    expect(forbidden.map(([, chain]) => chain.join(' -> '))).toEqual([]);
    for (const [file] of graph) {
      expect(readRepoFile(file), file).not.toMatch(/import\.meta\.glob[^;]*templates\/games\//s);
    }
  });

  it('keeps /explore eager graph free of bundled game templates and full repository-media.json', () => {
    const graph = eagerImportGraph('studio/src/motion/ExploreStudios.tsx', readRepoFile, resolveLocalModule);
    const forbidden = [...graph].filter(([file]) =>
      /(?:^|\/)game(?:Bundled)?Catalog\.[cm]?[jt]sx?$/.test(file) || file === 'repository-media.json',
    );
    expect(forbidden.map(([, chain]) => chain.join(' -> '))).toEqual([]);
    for (const [file] of graph) {
      if (file.endsWith('.json')) continue;
      expect(readRepoFile(file), file).not.toMatch(/import\.meta\.glob[^;]*templates\/games\//s);
    }
  });

  it('keeps /agent (SuperAgentWorkspace) eager graph free of bundled game templates and full repository-media.json', () => {
    const graph = eagerImportGraph('studio/src/super-agent/SuperAgentWorkspace.tsx', readRepoFile, resolveLocalModule);
    const forbidden = [...graph].filter(([file]) =>
      /(?:^|\/)game(?:Bundled)?Catalog\.[cm]?[jt]sx?$/.test(file) || file === 'repository-media.json',
    );
    expect(forbidden.map(([, chain]) => chain.join(' -> '))).toEqual([]);
    for (const [file] of graph) {
      if (file.endsWith('.json')) continue;
      expect(readRepoFile(file), file).not.toMatch(/import\.meta\.glob[^;]*templates\/games\//s);
    }
  });

  it('keeps main boot shell eager graph free of heavy Agent tool schemas and repository-media.json', () => {
    const graph = eagerImportGraph('studio/src/main.tsx', readRepoFile, resolveLocalModule);
    const forbidden = [...graph].filter(([file]) =>
      file === 'shared/super-agent.ts'
      || file === 'shared/opendesign-kernel-tools.ts'
      || file === 'shared/game-tools.ts'
      || file === 'repository-media.json'
      || /(?:^|\/)game(?:Bundled)?Catalog\.[cm]?[jt]sx?$/.test(file),
    );
    expect(forbidden.map(([, chain]) => chain.join(' -> '))).toEqual([]);
  });

  it('checks transitive value imports and re-exports while excluding type-only and lazy imports', () => {
    const files: Record<string, string> = {
      entry: `import type { Game } from 'gameCatalog'; import { type Card } from 'gameCatalog'; import { show } from 'helper'; const lazy = () => import('lazy');`,
      helper: `export { games } from 'gameCatalog';`,
      gameCatalog: 'export const games = [];',
    };
    const graph = eagerImportGraph('entry', file => files[file], (_from, specifier) => specifier);
    expect([...graph.keys()]).toEqual(['entry', 'helper', 'gameCatalog']);
    expect(graph.get('gameCatalog')).toEqual(['entry', 'helper', 'gameCatalog']);
    expect(graph.has('lazy')).toBe(false);
    expect(eagerImportPaths(`import type { Game } from 'gameCatalog'; export type { Card } from 'gameCatalog';`)).toEqual([]);
  });

});
