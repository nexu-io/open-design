import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import postcss from 'postcss';
import { loadInlineOnboardingStaticAssets, ONBOARDING_HTML_BUDGET_BYTES } from '../shared/inline-onboarding-renderer.ts';
import { loadTemplatePresentation } from '../shared/mcp-template-recommendations.ts';
import { checkInlineOnboardingBudget, pruneTemplateCardTokens } from '../scripts/build-template-cards.mjs';

test('template cards keep transitive token dependencies across themes and JS-only tokens', async () => {
  const tokens = `
    :root { --base: red; --alias: var(--base); --text: var(--alias); --js: auto; --unused: red; }
    [data-theme="dark"] { --text: var(--night); --night: white; --unused: white; }
    @media (prefers-color-scheme: dark) { :root { --base: black; } }
  `;
  const css = await pruneTemplateCardTokens(tokens, '.card { color: var(--text); }', "style.getPropertyValue('--js')");
  assert.equal(css, tokens.replaceAll(/ --unused: \w+;/g, ''));
});

test('built card CSS drops unused tokens without losing definitions for required variables', async () => {
  const read = (file: string) => readFile(new URL('../' + file, import.meta.url), 'utf8');
  const original = (await Promise.all([
    'packages/design-system/tokens.css', 'packages/design-system/studio/feedback.css',
    'packages/design-system/studio/template-cards.css', 'mcp-ui/template-recommendations/app.css',
  ].map(read))).join('\n');
  const built = await read('mcp-ui/template-recommendations/build/app.css');
  function definitions(css: string) {
    const names = new Set<string>();
    postcss.parse(css).walkDecls(/^--/, decl => { names.add(decl.prop); });
    return names;
  }
  const before = definitions(original), after = definitions(built);
  assert.ok(after.size < before.size, 'expected unused design tokens to be pruned');
  for (const [, name] of built.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) {
    if (before.has(name)) assert.ok(after.has(name), `missing definition for ${name}`);
  }
});

test('the card build identifies the language and selection of oversized inline documents', async () => {
  const assets = await loadInlineOnboardingStaticAssets('mcp-ui/template-recommendations');
  await assert.rejects(checkInlineOnboardingBudget(loadTemplatePresentation(), {
    ...assets, inlineCss: ' '.repeat(ONBOARDING_HTML_BUDGET_BYTES),
  }), /Inline onboarding \(zh, omitting motion-.*\).*bytes.*host budget/);
});
