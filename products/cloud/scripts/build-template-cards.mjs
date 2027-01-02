import assert from 'node:assert/strict';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onboardingTemplateIds } from '../shared/onboarding-templates.ts';

const applicationRoot = fileURLToPath(new URL('../', import.meta.url));
const directory = path.join(applicationRoot, 'mcp-ui/template-recommendations');
const cardScripts = [
  'mcp-ui/template-recommendations/app.ts',
  'mcp-ui/template-recommendations/native.ts',
  'packages/design-system/inline-feedback.ts',
];
const sourceInputs = [
  ...cardScripts,
  'mcp-ui/template-recommendations/i18n.ts',
  'mcp-ui/template-recommendations/inline.fragment.html',
  'mcp-ui/template-recommendations/manifest.json',
  'mcp-ui/template-recommendations/project-previews/manifest.json',
  ...onboardingTemplateIds.flatMap(id => ['jpg', 'webm'].map(ext =>
    `mcp-ui/template-recommendations/project-previews/${id}.${ext}`)),
  'mcp-ui/template-recommendations/app.css',
  'mcp-ui/template-recommendations/types.ts',
  'mcp-ui/tsconfig.json',
  'scripts/build-template-cards.mjs',
  'shared/onboarding-templates.ts',
  'shared/inline-onboarding-renderer.ts',
  'shared/mcp-template-recommendations.ts',
  'shared/template-prompts.ts',
  'shared/template-locale.ts',
  'packages/design-system/tokens.css',
  'packages/design-system/studio/feedback.css',
  'packages/design-system/studio/template-cards.css',
].sort();
const buildOutputs = ['mcp-ui/template-recommendations/build/app.js', 'mcp-ui/template-recommendations/build/inline.js', 'mcp-ui/template-recommendations/build/app.css'].sort();
const identityPath = 'mcp-ui/template-recommendations/build/identity.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function identityFiles(root, names) {
  return Promise.all(names.map(async name => {
    const filename = path.join(root, name);
    const info = await lstat(filename);
    assert(info.isFile() && !info.isSymbolicLink(), 'Build input/output must be a regular file: ' + name);
    const bytes = await readFile(filename);
    return { path: name, bytes: bytes.length, sha256: sha256(bytes) };
  }));
}

async function buildIdentity(root) {
  const info = async name => JSON.parse(await readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8'));
  const [sdk, vite, pkg] = await Promise.all([info('@modelcontextprotocol/ext-apps'), info('vite'),
    readFile(path.join(root, 'package.json'), 'utf8').then(JSON.parse)]);
  assert.equal(sdk.version, '2.0.4', 'Build with the reviewed browser SDK version');
  assert.equal(pkg.devDependencies?.['@modelcontextprotocol/ext-apps'], sdk.version, 'Browser SDK must remain an exact build dependency');
  assert.equal(pkg.devDependencies?.vite, vite.version, 'Vite must match the pinned build dependency');
  return {
    schemaVersion: 1,
    sdk: { name: '@modelcontextprotocol/ext-apps', version: sdk.version,
      browserEntrySha256: sha256(await readFile(path.join(root, 'node_modules/@modelcontextprotocol/ext-apps/dist/src/app-with-deps.js'))) },
    vite: vite.version,
    inputs: await identityFiles(root, sourceInputs),
    outputs: await identityFiles(root, buildOutputs),
  };
}

/** Source packaging checks freshness without importing any development runtime. */
export async function checkTemplateCardsBuild(root = applicationRoot) {
  try {
    const saved = JSON.parse(await readFile(path.join(root, identityPath), 'utf8'));
    assert.deepEqual(saved, await buildIdentity(root), 'Browser inputs or generated output changed after build');
    return saved;
  } catch (cause) {
    throw new Error('TEMPLATE_CARDS_BUILD_OUTDATED: run npm run build:template-cards before packaging', { cause });
  }
}

export async function pruneTemplateCardTokens(tokens, css, scripts) {
  const { parse } = await import('postcss');
  const root = parse(tokens);
  const references = value => Array.from(value.matchAll(/var\(\s*(--[\w-]+)/g), match => match[1]);
  const used = new Set([...references(css), ...(scripts.match(/--[\w-]+/g) ?? [])]);
  const dependencies = new Map();
  root.walkDecls(decl => {
    const refs = references(decl.value);
    if (!decl.prop.startsWith('--')) {
      for (const ref of refs) used.add(ref);
      return;
    }
    // A token may depend on different variables in each theme.
    dependencies.set(decl.prop, [...(dependencies.get(decl.prop) ?? []), ...refs]);
  });
  // Set iteration visits newly added dependencies once, even for cycles.
  for (const name of used) {
    for (const ref of dependencies.get(name) ?? []) used.add(ref);
  }
  root.walkDecls(/^--/, decl => {
    if (!used.has(decl.prop)) decl.remove();
  });
  return root.toString();
}

export async function checkInlineOnboardingBudget(presentation, assets) {
  const { renderInlineOnboardingDocument, SUPPORTED_ONBOARDING_LANGUAGES } = await import('../shared/inline-onboarding-renderer.ts');
  const { showTemplateRecommendations, loadInlineProjectPreviews } = await import('../shared/mcp-template-recommendations.ts');
  const { inlineDescriptionPrefixes } = await import('../mcp-ui/template-recommendations/i18n.ts');
  for (const omitted of onboardingTemplateIds) {
    const templateIds = onboardingTemplateIds.filter(id => id !== omitted);
    const previews = loadInlineProjectPreviews(templateIds);
    for (const language of SUPPORTED_ONBOARDING_LANGUAGES) {
      const recommendation = showTemplateRecommendations(presentation, { templateIds, language, onboarding: true });
      try {
        const result = await renderInlineOnboardingDocument({
          directory, language, templateIds, presentation, recommendation, inlineDescriptionPrefixes,
          loadProjectPreviews: () => previews, loadStaticAssets: async () => assets,
        });
        assert.equal(result.status, 'prepared');
      } catch (cause) {
        throw new Error(`Inline onboarding (${language}, omitting ${omitted}): ${cause.message}`, { cause });
      }
    }
  }
}

// Source builds produce a self-contained browser bundle. Installed runtimes
// read these frozen assets and never import Vite or the MCP Apps package.
export async function buildTemplateCards() {
  const sdk = JSON.parse(await readFile(path.join(applicationRoot, 'node_modules/@modelcontextprotocol/ext-apps/package.json'), 'utf8'));
  assert.equal(sdk.version, '2.0.4', 'Build with the reviewed browser SDK version');
  const { build } = await import('vite');
  await build({
    configFile: false,
    root: applicationRoot,
    logLevel: 'warn',
    build: {
      lib: {
        entry: path.join(directory, 'native.ts'),
        name: 'OpenMotionTemplateCards',
        formats: ['iife'],
        fileName: () => 'app.js',
      },
      outDir: path.join(directory, 'build'),
      emptyOutDir: true,
      minify: 'esbuild',
      sourcemap: false,
      cssCodeSplit: false,
      rollupOptions: { output: { inlineDynamicImports: true } },
    },
  });
  await build({
    configFile: false, root: applicationRoot, logLevel: 'warn',
    build: {
      lib: { entry: path.join(directory, 'app.ts'), name: 'OpenMotionTemplateCards', formats: ['iife'], fileName: () => 'inline.js' },
      outDir: path.join(directory, 'build'), emptyOutDir: false,
      minify: 'esbuild', sourcemap: false, cssCodeSplit: false,
    },
  });
  const read = file => readFile(path.join(applicationRoot, file), 'utf8');
  const [tokens, ...styles] = await Promise.all(['packages/design-system/tokens.css', 'packages/design-system/studio/feedback.css',
    'packages/design-system/studio/template-cards.css', 'mcp-ui/template-recommendations/app.css'].map(read));
  const scripts = await Promise.all(cardScripts.map(read));
  const css = styles.join('\n');
  const pruned = await pruneTemplateCardTokens(tokens, css, scripts.join('\n'));
  await writeFile(path.join(directory, 'build/app.css'), pruned + '\n' + css);

  // Validate the same bytes and final JSON envelope that production will serve,
  // including source fingerprints, media identities, metadata and the budget.
  const { loadTemplatePresentation } = await import('../shared/mcp-template-recommendations.ts');
  const presentation = loadTemplatePresentation({ directory, applicationRoot });
  const { loadInlineOnboardingStaticAssets } = await import('../shared/inline-onboarding-renderer.ts');
  await checkInlineOnboardingBudget(presentation, await loadInlineOnboardingStaticAssets(directory));
  await writeFile(path.join(applicationRoot, identityPath), JSON.stringify(await buildIdentity(applicationRoot), null, 2) + '\n');
  await checkTemplateCardsBuild();

  const bytes = Buffer.byteLength(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { contents: [presentation.content] } }));
  console.log(`Template cards: ${bytes} UTF-8 response bytes, resource ${presentation.resourceVersion}`);
  return { bytes, resourceVersion: presentation.resourceVersion, uri: presentation.uri };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildTemplateCards();
