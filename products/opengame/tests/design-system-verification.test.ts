import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { browserExecutable } from '../browser.ts';
import {
  DesignProjects,
  auditDesignSystem,
  injectTokensStylesheetLink,
  tokensCssHrefForEntry,
} from '../design-projects.ts';
import { pluginRoot } from '../hyperframes.ts';
import { Phase1Service } from '../phase1.ts';
import { designCatalog } from '../shared/design-catalog.ts';
import { WorkspaceStore } from '../workspace.ts';

async function tempDesignContext() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'om-ds-verify-'));
  const store = new WorkspaceStore(dir);
  const service = new DesignProjects(dir);
  const phase1 = new Phase1Service(store, pluginRoot, {
    origin: () => 'http://127.0.0.1:4321',
    nativeUrl: () => undefined,
    openProject: async () => {},
    mutation: task => task(),
    cancel: async (_pid, jobId) => ({ id: jobId, state: 'cancelled' }),
  });
  return {
    dir,
    store,
    service,
    phase1,
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

const SAMPLE_TOKENS_CSS = `:root {
  --bg: #ffffff;
  --surface: #f8fafc;
  --fg: #0f172a;
  --accent: #635bff;
  --border: #e2e8f0;
  --font-display: Inter, system-ui, sans-serif;
  --font-body: Inter, system-ui, sans-serif;
  --radius-md: 12px;
  --space-4: 16px;
}
`;

test('tokensCssHrefForEntry and injectTokensStylesheetLink handle root, nested entries, comments, and strict idempotency', () => {
  assert.equal(tokensCssHrefForEntry('index.html'), './tokens.css');
  assert.equal(tokensCssHrefForEntry('example.html'), './tokens.css');
  assert.equal(tokensCssHrefForEntry('assets/template.html'), '../tokens.css');
  assert.equal(tokensCssHrefForEntry('pages/nested/demo.html'), '../../tokens.css');

  const rawHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Template</title>
    <style>body { margin: 0; }</style>
  </head>
  <body><h1>Hello</h1></body>
</html>`;

  const once = injectTokensStylesheetLink(rawHtml, './tokens.css', 'example.html');
  assert.match(once, /<link rel="stylesheet" href="\.\/tokens\.css" \/>\n  <\/head>/);
  const twice = injectTokensStylesheetLink(once, './tokens.css', 'example.html');
  assert.equal(twice, once, 'second injection must be a no-op');
  assert.equal((twice.match(/tokens\.css/g) ?? []).length, 1);

  // Already linked via alternative syntax (no ./ prefix, reversed attributes, query string, or @import).
  const alreadyLinkedVariants = [
    '<head><link rel="stylesheet" href="tokens.css"></head>',
    '<head><link href="./tokens.css?v=3" rel="stylesheet"></head>',
    '<head><style>@import "./tokens.css";</style></head>',
    '<head><style>@import url(tokens.css);</style></head>',
  ];
  for (const variant of alreadyLinkedVariants) {
    assert.equal(injectTokensStylesheetLink(variant, './tokens.css', 'index.html'), variant);
  }

  // Commented-out links or preload links do NOT count as an active stylesheet link.
  const commented = '<head>\n  <!-- <link rel="stylesheet" href="./tokens.css" /> -->\n</head>';
  const injectedCommented = injectTokensStylesheetLink(commented, './tokens.css', 'index.html');
  assert.notEqual(injectedCommented, commented);
  assert.match(injectedCommented, /\n  <link rel="stylesheet" href="\.\/tokens\.css" \/>\n<\/head>/);

  const preloadOnly = '<head>\n  <link rel="preload" href="./tokens.css" as="style" />\n</head>';
  const injectedPreload = injectTokensStylesheetLink(preloadOnly, './tokens.css', 'index.html');
  assert.match(injectedPreload, /<link rel="stylesheet" href="\.\/tokens\.css" \/>/);

  // Root-absolute /tokens.css breaks under /api/design/raw/<id>/ preview routes, so inject a relative link.
  const rootAbsolute = '<head>\n  <link rel="stylesheet" href="/tokens.css" />\n</head>';
  const injectedRootAbs = injectTokensStylesheetLink(rootAbsolute, './tokens.css', 'index.html');
  assert.match(injectedRootAbs, /<link rel="stylesheet" href="\.\/tokens\.css" \/>/);

  // Inline <script> string containing <link ... tokens.css> and </head> must neither spoof link detection nor hijack injection placement.
  const scriptSpoof = `<!doctype html>
<html>
<head>
  <title>Script Fixture</title>
  <script>
    const snippet = '<head><link rel="stylesheet" href="./tokens.css" /></head>';
  </script>
  <style>/* </head> */ body { margin: 0; }</style>
</head>
<body></body>
</html>`;
  const injectedScriptSpoof = injectTokensStylesheetLink(scriptSpoof, './tokens.css', 'index.html');
  assert.notEqual(injectedScriptSpoof, scriptSpoof);
  assert.ok(
    injectedScriptSpoof.includes(`const snippet = '<head><link rel="stylesheet" href="./tokens.css" /></head>';`),
    'script literal must remain completely intact',
  );
  const realLinkIdx = injectedScriptSpoof.lastIndexOf('<link rel="stylesheet" href="./tokens.css" />');
  const scriptCloseIdx = injectedScriptSpoof.indexOf('</script>');
  const styleCloseIdx = injectedScriptSpoof.indexOf('</style>');
  const realHeadCloseIdx = injectedScriptSpoof.lastIndexOf('</head>');
  assert.ok(realLinkIdx > scriptCloseIdx, 'injected link must appear after </script>');
  assert.ok(realLinkIdx > styleCloseIdx, 'injected link must appear after </style>');
  assert.ok(realLinkIdx < realHeadCloseIdx, 'injected link must appear before the real </head>');
  assert.equal(
    injectTokensStylesheetLink(injectedScriptSpoof, './tokens.css', 'index.html'),
    injectedScriptSpoof,
    'second injection after script-spoof fixture must be idempotent',
  );

  // Transitive @import via linked CSS avoids injecting a duplicate <link> when project files are supplied.
  const transitiveHtml = `<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="./styles/app.css" />
</head>
<body></body>
</html>`;
  assert.equal(
    injectTokensStylesheetLink(transitiveHtml, './tokens.css', 'index.html', 'tokens.css', {
      'styles/app.css': '@import "../tokens.css";\nbody { color: var(--fg); }',
    }),
    transitiveHtml,
    'transitive @import of tokens.css must not receive a duplicate <link>',
  );
  assert.equal(
    injectTokensStylesheetLink(transitiveHtml, './tokens.css', 'index.html', 'tokens.css', {
      'styles/app.css': '@import "./base.css";',
      'styles/base.css': '@import url("../tokens.css");',
    }),
    transitiveHtml,
    'multi-hop transitive @import must not receive a duplicate <link>',
  );
  assert.match(
    injectTokensStylesheetLink(transitiveHtml, './tokens.css', 'index.html', 'tokens.css', {
      'styles/app.css': 'body { margin: 0; }',
    }),
    /<link rel="stylesheet" href="\.\/tokens\.css" \/>/,
    'linked CSS without tokens.css @import must still receive the <link>',
  );

  // Nested entry injects ../tokens.css and is idempotent.
  const nested = '<html><head><title>Deck</title></head><body></body></html>';
  const nestedOnce = injectTokensStylesheetLink(nested, '../tokens.css', 'assets/template.html');
  assert.ok(nestedOnce.includes('<link rel="stylesheet" href="../tokens.css" />'));
  assert.equal(injectTokensStylesheetLink(nestedOnce, '../tokens.css', 'assets/template.html'), nestedOnce);
});

test('DesignProjects.create injects tokens.css link for template+DS (root and nested entries) without duplicating on blank projects', async () => {
  const { service, cleanup } = await tempDesignContext();
  try {
    // 1. Standard template + catalog design system.
    const tplProject = await service.create({
      requestId: 'ds-create-tpl-1',
      templateId: 'saas-landing',
      designSystemId: 'stripe',
      title: 'Stripe SaaS Template',
    });
    assert.equal(tplProject.designSystemId, 'stripe');
    assert.ok(tplProject.files.some(f => f.path === 'tokens.css'));
    assert.ok(tplProject.files.some(f => f.path === 'DESIGN.md'));
    const tplEntry = await service.readFile(tplProject.id, tplProject.entry);
    const tplLinks = tplEntry.content.match(/<link\b[^>]*href=["']\.\/tokens\.css["'][^>]*>/gi) ?? [];
    assert.equal(tplLinks.length, 1, 'template entry HTML must contain exactly one ./tokens.css stylesheet link');
    assert.ok(tplEntry.content.indexOf('./tokens.css') < tplEntry.content.toLowerCase().indexOf('</head>'));

    const tplCheck = await service.check(tplProject.id);
    assert.equal(tplCheck.ok, true, `Expected template+DS check to pass, got: ${tplCheck.errors?.join('; ')}`);
    assert.equal(tplCheck.designSystemAudit?.applicable, true);
    assert.equal(tplCheck.designSystemAudit?.ok, true);
    assert.equal(tplCheck.designSystemAudit?.tokensLinked, true);

    // 2. Nested-entry template (assets/template.html) + catalog design system.
    const nestedProject = await service.create({
      requestId: 'ds-create-nested-1',
      templateId: 'guizang-ppt',
      designSystemId: 'stripe',
      title: 'Nested Entry Deck',
    });
    assert.equal(nestedProject.entry, 'assets/template.html');
    const nestedEntry = await service.readFile(nestedProject.id, nestedProject.entry);
    const nestedLinks = nestedEntry.content.match(/<link\b[^>]*href=["']\.\.\/tokens\.css["'][^>]*>/gi) ?? [];
    assert.equal(nestedLinks.length, 1, 'nested template entry must link ../tokens.css exactly once');

    const nestedCheck = await service.check(nestedProject.id);
    assert.equal(nestedCheck.ok, true, `Expected nested template+DS check to pass, got: ${nestedCheck.errors?.join('; ')}`);
    assert.equal(nestedCheck.designSystemAudit?.tokensLinked, true);

    // 3. Blank project + catalog design system must not duplicate starterFiles link.
    const blankProject = await service.create({
      requestId: 'ds-create-blank-1',
      scenario: 'prototype',
      designSystemId: 'stripe',
      title: 'Blank Stripe Prototype',
    });
    const blankEntry = await service.readFile(blankProject.id, blankProject.entry);
    const blankLinks = blankEntry.content.match(/tokens\.css/gi) ?? [];
    assert.equal(blankLinks.length, 1, 'blank project with DS must not duplicate tokens.css link');
    const blankCheck = await service.check(blankProject.id);
    assert.equal(blankCheck.ok, true);
    assert.equal(blankCheck.designSystemAudit?.tokensLinked, true);

    // 4. Template WITHOUT design system must not inject tokens.css or trigger DS audit.
    const plainTpl = await service.create({
      requestId: 'ds-create-plain-tpl-1',
      templateId: 'saas-landing',
      title: 'Plain SaaS Template',
    });
    assert.ok(!plainTpl.files.some(f => f.path === 'tokens.css'));
    const plainEntry = await service.readFile(plainTpl.id, plainTpl.entry);
    assert.doesNotMatch(plainEntry.content, /tokens\.css/i);
    const plainCheck = await service.check(plainTpl.id);
    assert.equal(plainCheck.ok, true);
    assert.equal(plainCheck.designSystemAudit, undefined);
  } finally {
    await cleanup();
  }
});

test('all catalog templates pass idempotent tokens.css injection and DS audit with zero hard errors', async () => {
  const cat = designCatalog();
  const stripe = cat.system('stripe');
  assert.ok(stripe?.tokensCss, 'expected stripe design system in catalog');
  const templates = cat.templates({ limit: 200 }).items;
  assert.ok(templates.length > 0);

  for (const summary of templates) {
    const detail = cat.template(summary.id);
    assert.ok(detail, `missing template detail for ${summary.id}`);
    const rawHtml = await readFile(path.join(detail.dir, detail.entry), 'utf8');
    const href = tokensCssHrefForEntry(detail.entry, 'tokens.css');
    const once = injectTokensStylesheetLink(rawHtml, href, detail.entry, 'tokens.css');
    const twice = injectTokensStylesheetLink(once, href, detail.entry, 'tokens.css');
    assert.equal(twice, once, `injection must be idempotent for template ${summary.id}`);

    const audit = auditDesignSystem({
      entry: detail.entry,
      files: {
        [detail.entry]: once,
        'tokens.css': stripe.tokensCss,
      },
      designSystemId: 'stripe',
      expectedTokensCss: stripe.tokensCss,
    });
    assert.equal(
      audit.ok,
      true,
      `template ${summary.id} (${detail.entry}) failed DS audit after injection: ${audit.issues.join('; ')}`,
    );
    assert.equal(audit.tokensLinked, true, `template ${summary.id} must link tokens.css`);
  }
});

test('auditDesignSystem enforces hard diagnostics for missing link, deleted tokens.css, and wiped core tokens while allowing additions and clean value edits', () => {
  const validHtml = `<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="./tokens.css" />
  <style>
    body { background: var(--bg); color: var(--fg); font-family: var(--font-body); }
  </style>
</head>
<body><h1>Tokenized</h1></body>
</html>`;

  // 1. Clean baseline passes with zero issues and zero warnings.
  const clean = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': validHtml, 'tokens.css': SAMPLE_TOKENS_CSS },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(clean.applicable, true);
  assert.equal(clean.ok, true);
  assert.equal(clean.tokensLinked, true);
  assert.deepEqual(clean.hardDiagnostics, []);
  assert.deepEqual(clean.softWarnings, []);

  // 2. Missing link hard fails.
  const unlinkedHtml = validHtml.replace('<link rel="stylesheet" href="./tokens.css" />', '');
  const missingLink = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': unlinkedHtml, 'tokens.css': SAMPLE_TOKENS_CSS },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(missingLink.ok, false);
  assert.equal(missingLink.tokensLinked, false);
  assert.ok(missingLink.hardDiagnostics.some(d => d.code === 'TOKENS_LINK_MISSING'));

  // 3. Commented-out link or <script>-embedded link string still hard fails.
  const commentedHtml = validHtml.replace(
    '<link rel="stylesheet" href="./tokens.css" />',
    '<!-- <link rel="stylesheet" href="./tokens.css" /> -->',
  );
  const commentedLink = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': commentedHtml, 'tokens.css': SAMPLE_TOKENS_CSS },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(commentedLink.ok, false);
  assert.ok(commentedLink.hardDiagnostics.some(d => d.code === 'TOKENS_LINK_MISSING'));

  const scriptStringHtml = `<!doctype html>
<html>
<head>
  <script>const html = '<link rel="stylesheet" href="./tokens.css" /><style>@import "./tokens.css";</style>';</script>
</head>
<body><h1>Not really linked</h1></body>
</html>`;
  const scriptStringAudit = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': scriptStringHtml, 'tokens.css': SAMPLE_TOKENS_CSS },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(scriptStringAudit.ok, false);
  assert.equal(scriptStringAudit.tokensLinked, false);
  assert.ok(scriptStringAudit.hardDiagnostics.some(d => d.code === 'TOKENS_LINK_MISSING'));

  // 3b. Root-absolute /tokens.css breaks under /api/design/raw/<id>/ preview routes and exported ZIPs -> hard fails.
  const rootAbsHtml = validHtml.replace('href="./tokens.css"', 'href="/tokens.css"');
  const rootAbsAudit = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': rootAbsHtml, 'tokens.css': SAMPLE_TOKENS_CSS },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(rootAbsAudit.ok, false);
  assert.equal(rootAbsAudit.tokensLinked, false);
  const rootAbsDiag = rootAbsAudit.hardDiagnostics.find(d => d.code === 'TOKENS_LINK_MISSING');
  assert.ok(rootAbsDiag, 'root-absolute /tokens.css must fail with TOKENS_LINK_MISSING');
  assert.match(rootAbsDiag.message, /href="\.\/tokens\.css"/);

  const nestedRootAbsAudit = auditDesignSystem({
    entry: 'assets/template.html',
    files: {
      'assets/template.html': '<!doctype html><html><head><link rel="stylesheet" href="/tokens.css" /></head><body></body></html>',
      'tokens.css': SAMPLE_TOKENS_CSS,
    },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(nestedRootAbsAudit.ok, false);
  const nestedRootAbsDiag = nestedRootAbsAudit.hardDiagnostics.find(d => d.code === 'TOKENS_LINK_MISSING');
  assert.ok(nestedRootAbsDiag);
  assert.match(nestedRootAbsDiag.message, /href="\.\.\/tokens\.css"/);

  // 3c. Binary assets in the files map are never UTF-8 decoded during audit.
  const binaryPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const binaryFont = Buffer.from([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00]);
  binaryPng.toString = () => { throw new Error('binary PNG must not be UTF-8 decoded'); };
  binaryFont.toString = () => { throw new Error('binary WOFF2 must not be UTF-8 decoded'); };
  const withBinaries = auditDesignSystem({
    entry: 'index.html',
    files: new Map<string, string | Buffer>([
      ['index.html', validHtml],
      ['tokens.css', SAMPLE_TOKENS_CSS],
      ['assets/hero.png', binaryPng],
      ['assets/font.woff2', binaryFont],
    ]),
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(withBinaries.ok, true);
  assert.equal(withBinaries.tokensLinked, true);

  // 4. Transitive @import through a linked stylesheet passes.
  const transitive = auditDesignSystem({
    entry: 'index.html',
    files: {
      'index.html': '<!doctype html><html><head><link rel="stylesheet" href="./styles/app.css" /></head><body></body></html>',
      'styles/app.css': '@import "../tokens.css";\nbody { background: var(--bg); color: var(--fg); }',
      'tokens.css': SAMPLE_TOKENS_CSS,
    },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(transitive.ok, true);
  assert.equal(transitive.tokensLinked, true);

  // 5. Deleted tokens.css when designSystemId is bound hard fails.
  const deletedTokens = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': validHtml },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(deletedTokens.ok, false);
  assert.ok(deletedTokens.hardDiagnostics.some(d => d.code === 'TOKENS_FILE_MISSING'));

  // 6. Emptied tokens.css hard fails with TOKENS_EMPTY.
  const emptiedTokens = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': validHtml, 'tokens.css': '/* cleared */\n:root { }\n' },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(emptiedTokens.ok, false);
  assert.ok(emptiedTokens.hardDiagnostics.some(d => d.code === 'TOKENS_EMPTY'));

  // 7. Wiping core custom properties hard fails with CORE_TOKENS_WIPED.
  const wipedCore = auditDesignSystem({
    entry: 'index.html',
    files: {
      'index.html': validHtml,
      'tokens.css': ':root { --custom-only: #ff00aa; --bg: ; }\n',
    },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(wipedCore.ok, false);
  const coreDiag = wipedCore.hardDiagnostics.find(d => d.code === 'CORE_TOKENS_WIPED');
  assert.ok(coreDiag, 'expected CORE_TOKENS_WIPED diagnostic');
  assert.ok(coreDiag.missingTokens?.includes('--bg'));
  assert.ok(coreDiag.missingTokens?.includes('--fg'));
  assert.ok(coreDiag.missingTokens?.includes('--accent'));

  // 8. Adding new custom properties and cleanly modifying existing values PASSES.
  const extendedTokensCss = SAMPLE_TOKENS_CSS
    .replace('#635bff', '#4f46e5')
    .replace('}', '  --hero-gradient: linear-gradient(135deg, #4f46e5, #0ea5e9);\n  --card-glow: 0 8px 24px rgba(0, 0, 0, 0.12);\n}');
  const extended = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': validHtml, 'tokens.css': extendedTokensCss },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(extended.ok, true);
  assert.deepEqual(extended.hardDiagnostics, []);
  assert.ok(extended.definedTokenCount >= 11);

  // 9. Custom tokens.css WITHOUT catalog designSystemId still triggers audit.
  const customUnlinked = auditDesignSystem({
    entry: 'index.html',
    files: {
      'index.html': '<!doctype html><html><head><title>Brand Kit</title></head><body></body></html>',
      'tokens.css': ':root { --brand-bg: #faf9f6; --brand-ink: #171717; --brand-accent: #e11d48; }',
    },
    designSystemId: null,
  });
  assert.equal(customUnlinked.applicable, true);
  assert.equal(customUnlinked.designSystemId, null);
  assert.equal(customUnlinked.ok, false);
  assert.ok(customUnlinked.hardDiagnostics.some(d => d.code === 'TOKENS_LINK_MISSING'));

  const customValid = auditDesignSystem({
    entry: 'index.html',
    files: {
      'index.html': '<!doctype html><html><head><link rel="stylesheet" href="./tokens.css" /><style>body { background: var(--brand-bg); color: var(--brand-ink); }</style></head><body></body></html>',
      'tokens.css': ':root { --brand-bg: #faf9f6; --brand-ink: #171717; --brand-accent: #e11d48; }',
    },
    designSystemId: null,
  });
  assert.equal(customValid.applicable, true);
  assert.equal(customValid.ok, true);
  assert.deepEqual(customValid.softWarnings, []);
});

test('auditDesignSystem emits non-blocking soft warnings with file/line for hardcoded colors/fonts while excluding tokens.css, SVG, and chart blocks', () => {
  // 1. Hardcoded colors & font-family in HTML <style>, inline style, and external CSS trigger soft warning WITHOUT failing.
  const hardcodedHtml = `<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="./tokens.css" />
  <link rel="stylesheet" href="./extra.css" />
  <style>
    body {
      background: #111827;
      color: #f9fafb;
      font-family: "Helvetica Neue", Arial, sans-serif;
    }
    .panel {
      border-color: rgb(55, 65, 81);
    }
  </style>
</head>
<body>
  <div style="color: hsl(210, 90%, 60%)">Inline hardcoded</div>
</body>
</html>`;
  const extraCss = `.badge {\n  background: #ef4444;\n}\n`;

  const warned = auditDesignSystem({
    entry: 'index.html',
    files: {
      'index.html': hardcodedHtml,
      'extra.css': extraCss,
      'tokens.css': SAMPLE_TOKENS_CSS,
    },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(warned.ok, true, 'hardcoded color/font audit must strictly be a non-blocking soft warning');
  assert.deepEqual(warned.hardDiagnostics, []);
  assert.equal(warned.softWarnings.length, 1);
  const soft = warned.softWarnings[0];
  assert.equal(soft.code, 'HARDCODED_DESIGN_LITERALS');
  assert.equal(soft.hardcodedCount, 6);
  assert.equal(soft.tokenReferenceCount, 0);
  assert.ok(soft.hardcodedRatio > 0.3);
  assert.ok(warned.warnings[0].includes('var(--...)'));

  // Verify exact 1-based file & line reporting.
  assert.ok(soft.occurrences.some(o => o.file === 'index.html' && o.line === 8 && o.literal === '#111827'));
  assert.ok(soft.occurrences.some(o => o.file === 'index.html' && o.line === 9 && o.literal === '#f9fafb'));
  assert.ok(soft.occurrences.some(o => o.file === 'index.html' && o.line === 10 && o.kind === 'font-family'));
  assert.ok(soft.occurrences.some(o => o.file === 'index.html' && o.line === 13 && o.literal === 'rgb(55, 65, 81)'));
  assert.ok(soft.occurrences.some(o => o.file === 'index.html' && o.line === 18 && o.literal === 'hsl(210, 90%, 60%)'));
  assert.ok(soft.occurrences.some(o => o.file === 'extra.css' && o.line === 2 && o.literal === '#ef4444'));

  // 2. Colors inside <svg>, nested <svg>, <script> chart configs, data-chart blocks, var() fallbacks,
  //    @font-face, and content strings must NOT trigger soft warnings.
  const excludedHtml = `<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="./tokens.css" />
  <style>
    @font-face {
      font-family: "LocalSans";
      src: url("./local.woff2") format("woff2");
    }
    #hero {
      background: var(--bg, #ffffff);
      color: var(--fg, #0f172a);
      font-family: var(--font-body, Inter, sans-serif);
      border-color: color-mix(in srgb, var(--accent) 85%, #000000);
    }
    .tag::before { content: "#123456"; }
    .icon { filter: url(#abc); }
  </style>
</head>
<body>
  <svg viewBox="0 0 120 80">
    <style>.bar { fill: #ef4444; stroke: #3b82f6; }</style>
    <rect fill="#10b981" stroke="#f59e0b" />
    <svg><circle style="fill: #8b5cf6; stroke: #ec4899" /></svg>
  </svg>
  <div data-chart="revenue">
    <div style="background: #ef4444"></div>
    <div style="background: #3b82f6"></div>
    <div style="background: #10b981"></div>
    <div style="background: #f59e0b"></div>
    <div style="background: #8b5cf6"></div>
    <div style="background: #ec4899"></div>
  </div>
  <canvas style="background: #111111"></canvas>
  <script type="application/json" id="chart-data">
    {"palette": ["#ef4444", "#3b82f6", "#10b981", "#f59e0b", "#8b5cf6", "#ec4899"]}
  </script>
  <script>
    const chartColors = ['#111111', '#222222', '#333333', '#444444', '#555555', '#666666'];
  </script>
</body>
</html>`;

  const excluded = auditDesignSystem({
    entry: 'index.html',
    files: { 'index.html': excludedHtml, 'tokens.css': SAMPLE_TOKENS_CSS },
    designSystemId: 'stripe',
    expectedTokensCss: SAMPLE_TOKENS_CSS,
  });
  assert.equal(excluded.ok, true);
  assert.deepEqual(excluded.softWarnings, []);
  assert.deepEqual(excluded.warnings, []);
});

test('opendesign_verify verifier="check" enforces DS guard for both catalog DS and custom tokens.css projects', async () => {
  const { service, phase1, cleanup } = await tempDesignContext();
  try {
    // 1. Template + DS project passes fast check immediately after creation.
    const created = await service.create({
      requestId: 'kernel-ds-check-1',
      templateId: 'saas-landing',
      designSystemId: 'stripe',
      title: 'Kernel DS Check',
    });
    const initialCheck: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'check',
    });
    assert.equal(initialCheck.ok, true);
    assert.equal(initialCheck.passed, true);
    assert.equal(initialCheck.verifier, 'check');
    assert.equal(initialCheck.designSystemAudit.applicable, true);
    assert.equal(initialCheck.designSystemAudit.ok, true);

    // 2. Removing the tokens.css link fails verifier="check".
    const entryRead = await service.readFile(created.id, created.entry);
    const unlinked = await service.write(created.id, {
      requestId: 'kernel-ds-unlink',
      expectedRevision: created.revision,
      files: [{ path: created.entry, content: entryRead.content.replace(/<link\b[^>]*tokens\.css[^>]*>/gi, '') }],
    });
    const unlinkedCheck: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'check',
    });
    assert.equal(unlinkedCheck.ok, false);
    assert.equal(unlinkedCheck.passed, false);
    assert.ok(unlinkedCheck.errors.some((e: string) => e.includes('tokens.css')));
    assert.ok(unlinkedCheck.designSystemAudit.hardDiagnostics.some((d: any) => d.code === 'TOKENS_LINK_MISSING'));

    // 2b. Root-absolute /tokens.css also fails verifier="check" with relative-path guidance.
    const rootAbs = await service.write(created.id, {
      requestId: 'kernel-ds-root-abs',
      expectedRevision: unlinked.project.revision,
      files: [{ path: created.entry, content: entryRead.content.replace('href="./tokens.css"', 'href="/tokens.css"') }],
    });
    const rootAbsCheck: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'check',
    });
    assert.equal(rootAbsCheck.ok, false);
    assert.ok(rootAbsCheck.designSystemAudit.hardDiagnostics.some((d: any) => d.code === 'TOKENS_LINK_MISSING'));

    // 3. Restoring link + adding extra custom tokens + a binary PNG asset passes verifier="check" with exact fileCount/revision.
    const tokensRead = await service.readFile(created.id, 'tokens.css');
    const extended = await service.write(created.id, {
      requestId: 'kernel-ds-extend',
      expectedRevision: rootAbs.project.revision,
      files: [
        { path: created.entry, content: entryRead.content },
        { path: 'tokens.css', content: `${tokensRead.content}\n:root { --custom-glow: 0 0 24px rgba(99,91,255,0.25); }\n` },
      ],
    });
    const binaryAssetDir = path.join(service.projectDir(created.id), 'assets');
    await mkdir(binaryAssetDir, { recursive: true });
    await writeFile(path.join(binaryAssetDir, 'banner.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]));
    const detailWithBinary = await service.get(created.id);
    const extendedCheck: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'check',
    });
    assert.equal(extendedCheck.ok, true);
    assert.equal(extendedCheck.fileCount, detailWithBinary.files.length);
    assert.equal(extendedCheck.revision, detailWithBinary.revision);

    // 4. Wiping core tokens fails verifier="check".
    const wiped = await service.write(created.id, {
      requestId: 'kernel-ds-wipe',
      expectedRevision: detailWithBinary.revision,
      files: [{ path: 'tokens.css', content: ':root { --unrelated-only: 12px; }\n' }],
    });
    const wipedCheck: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'check',
    });
    assert.equal(wipedCheck.ok, false);
    assert.ok(wipedCheck.designSystemAudit.hardDiagnostics.some((d: any) => d.code === 'CORE_TOKENS_WIPED'));

    // 5. Deleting tokens.css completely fails verifier="check".
    await service.write(created.id, {
      requestId: 'kernel-ds-delete-tokens',
      expectedRevision: wiped.project.revision,
      deletes: ['tokens.css'],
    });
    const deletedCheck: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'check',
    });
    assert.equal(deletedCheck.ok, false);
    assert.ok(deletedCheck.designSystemAudit.hardDiagnostics.some((d: any) => d.code === 'TOKENS_FILE_MISSING'));

    // 6. Custom tokens.css project WITHOUT catalog designSystemId triggers audit in verifier="check".
    const customProj = await service.create({
      requestId: 'kernel-ds-custom-create',
      scenario: 'prototype',
      title: 'Custom Brand Kit',
    });
    assert.equal(customProj.designSystemId, null);
    const customWrite1 = await service.write(customProj.id, {
      requestId: 'kernel-ds-custom-unlinked',
      expectedRevision: customProj.revision,
      files: [
        { path: 'tokens.css', content: ':root { --brand-bg: #10141f; --brand-fg: #f8fafc; --brand-accent: #38bdf8; }\n' },
      ],
    });
    const customCheckFail: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: customProj.id,
      verifier: 'check',
    });
    assert.equal(customCheckFail.ok, false);
    assert.equal(customCheckFail.designSystemAudit.applicable, true);
    assert.ok(customCheckFail.designSystemAudit.hardDiagnostics.some((d: any) => d.code === 'TOKENS_LINK_MISSING'));

    await service.write(customProj.id, {
      requestId: 'kernel-ds-custom-linked',
      expectedRevision: customWrite1.project.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <link rel="stylesheet" href="./tokens.css" />
  <style>
    body { background: #111827; color: #f9fafb; font-family: Arial, sans-serif; }
    .a { border-color: #374151; }
    .b { color: rgb(56, 189, 248); }
  </style>
</head>
<body><main>Custom Brand Kit</main></body>
</html>`,
      }],
    });
    const customCheckWarn: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: customProj.id,
      verifier: 'check',
    });
    assert.equal(customCheckWarn.ok, true, 'soft warning must not fail check');
    assert.equal(customCheckWarn.designSystemAudit.softWarnings.length, 1);
    assert.ok(customCheckWarn.warnings.length >= 1);

    // 7. Passing `entry` to verifier="check" stays on the fast static check path (never escalates to headless verify).
    const multiPage = await service.create({
      requestId: 'kernel-ds-check-entry-create',
      scenario: 'prototype',
      designSystemId: 'stripe',
      title: 'Multi-page Fast Check',
    });
    await service.write(multiPage.id, {
      requestId: 'kernel-ds-check-entry-pages',
      expectedRevision: multiPage.revision,
      files: [
        {
          path: 'pricing.html',
          content: '<!doctype html><html><head><title>Pricing</title></head><body><h1>No tokens link</h1></body></html>',
        },
      ],
    });
    const fastCheckDefault: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: multiPage.id,
      verifier: 'check',
      entry: 'index.html',
    });
    assert.equal(fastCheckDefault.verifier, 'check');
    assert.equal(fastCheckDefault.entry, 'index.html');
    assert.equal(fastCheckDefault.ok, true);
    assert.equal(fastCheckDefault.viewports, undefined, 'verifier="check" with entry must stay on fast static path');
    assert.equal(fastCheckDefault.contactSheetPath, undefined);

    const fastCheckPricing: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: multiPage.id,
      verifier: 'check',
      entry: 'pricing.html',
    });
    assert.equal(fastCheckPricing.verifier, 'check');
    assert.equal(fastCheckPricing.entry, 'pricing.html');
    assert.equal(fastCheckPricing.ok, false);
    assert.equal(fastCheckPricing.viewports, undefined, 'verifier="check" with entry must not launch headless verify');
    assert.ok(fastCheckPricing.designSystemAudit.hardDiagnostics.some((d: any) => d.code === 'TOKENS_LINK_MISSING'));

    const fastCheckNestedParams: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: multiPage.id,
      verifier: 'check',
      params: { entry: 'pricing.html' },
    });
    assert.equal(fastCheckNestedParams.verifier, 'check');
    assert.equal(fastCheckNestedParams.entry, 'pricing.html');
    assert.equal(fastCheckNestedParams.ok, false);
    assert.equal(fastCheckNestedParams.viewports, undefined);
  } finally {
    await cleanup();
  }
});

test('opendesign_verify verifier="verify" runs DS audit alongside headless Chromium checks', { timeout: 90_000 }, async t => {
  if (!await browserExecutable().catch(() => null)) {
    t.skip('Chrome or Chromium is unavailable');
    return;
  }
  const { service, phase1, cleanup } = await tempDesignContext();
  try {
    const created = await service.create({
      requestId: 'verify-ds-full-create',
      scenario: 'prototype',
      designSystemId: 'stripe',
      title: 'Full DS Verify',
    });

    // 1. Clean tokenized HTML with linked tokens.css passes verifier="verify" with zero DS warnings.
    const cleanWrite = await service.write(created.id, {
      requestId: 'verify-ds-full-clean',
      expectedRevision: created.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="stylesheet" href="./tokens.css" />
  <style>
    * { box-sizing: border-box; margin: 0; }
    body { background: var(--bg); color: var(--fg); font-family: var(--font-body); padding: 24px; }
    .card { background: var(--surface); border: 1px solid var(--border); padding: 16px; }
  </style>
</head>
<body><div class="card"><h1>Tokenized Page</h1></div></body>
</html>`,
      }],
    });
    const passReport: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'verify',
      viewports: [{ width: 1280, height: 800, label: 'desktop' }],
    });
    assert.equal(passReport.ok, true, `Expected clean verify to pass, got issues: ${passReport.issues?.join('; ')}`);
    assert.equal(passReport.passed, true);
    assert.equal(passReport.designSystemAudit?.ok, true);
    assert.deepEqual(passReport.designSystemAudit?.softWarnings, []);

    // 2. Hardcoded colors/fonts trigger non-blocking soft warning in verifier="verify" without failing.
    const hardcodedWrite = await service.write(created.id, {
      requestId: 'verify-ds-full-hardcoded',
      expectedRevision: cleanWrite.project.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <link rel="stylesheet" href="./tokens.css" />
  <style>
    * { box-sizing: border-box; margin: 0; }
    body { background: #111827; color: #f9fafb; font-family: Arial, sans-serif; padding: 24px; }
    .card { background: #1f2937; border: 1px solid rgb(55, 65, 81); padding: 16px; }
  </style>
</head>
<body><div class="card"><h1>Hardcoded Page</h1></div></body>
</html>`,
      }],
    });
    const warnReport: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'verify',
      viewports: [{ width: 1280, height: 800, label: 'desktop' }],
    });
    assert.equal(warnReport.ok, true, 'hardcoded colors must not fail verifier="verify"');
    assert.equal(warnReport.passed, true);
    assert.equal(warnReport.designSystemAudit?.softWarnings.length, 1);
    assert.ok(warnReport.warnings?.some((w: string) => w.includes('var(--...)')));

    // 3. Removing the tokens.css link fails verifier="verify" hard.
    await service.write(created.id, {
      requestId: 'verify-ds-full-unlinked',
      expectedRevision: hardcodedWrite.project.revision,
      files: [{
        path: 'index.html',
        content: `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <style>body { margin: 0; padding: 24px; }</style>
</head>
<body><h1>Missing tokens link</h1></body>
</html>`,
      }],
    });
    const failReport: any = await phase1.callKernel('opendesign_verify', {
      studio: 'design',
      projectId: created.id,
      verifier: 'verify',
      viewports: [{ width: 1280, height: 800, label: 'desktop' }],
    });
    assert.equal(failReport.ok, false);
    assert.equal(failReport.passed, false);
    assert.equal(failReport.designSystemAudit?.ok, false);
    assert.ok(failReport.issues.some((msg: string) => msg.includes('tokens.css')));
  } finally {
    await cleanup();
  }
});

test('auditDesignSystem follows local @import edges in tokens.css before flagging TOKENS_EMPTY', () => {
  const importedTokens = auditDesignSystem({
    designSystemId: 'imported-ds',
    entry: 'index.html',
    files: {
      'index.html': `<!doctype html><html><head><link rel="stylesheet" href="./tokens.css" /></head><body><main style="color: var(--text)">Hi</main></body></html>`,
      'tokens.css': `@import "./base/tokens.css";\n`,
      'base/tokens.css': `:root { --bg: #0f172a; --surface: #1e293b; --text: #f8fafc; --accent: #38bdf8; }\n`,
    },
  });
  assert.equal(importedTokens.ok, true);
  assert.equal(importedTokens.tokensLinked, true);
  assert.equal(importedTokens.definedTokenCount, 4);
  assert.deepEqual(importedTokens.hardDiagnostics, []);
  assert.deepEqual(importedTokens.softWarnings, []);

  // Explicit emptying override in tokens.css must wipe the imported core token.
  const emptiedOverride = auditDesignSystem({
    designSystemId: 'imported-wiped-ds',
    entry: 'index.html',
    files: {
      'index.html': `<!doctype html><html><head><link rel="stylesheet" href="./tokens.css" /></head><body><main style="color: var(--text)">Hi</main></body></html>`,
      'tokens.css': `@import "./base/tokens.css";\n:root { --bg: ; }\n`,
      'base/tokens.css': `:root { --bg: #0f172a; --surface: #1e293b; --text: #f8fafc; --accent: #38bdf8; }\n`,
    },
  });
  assert.equal(emptiedOverride.ok, false);
  assert.equal(emptiedOverride.definedTokenCount, 3);
  assert.ok(emptiedOverride.hardDiagnostics.some(d => d.code === 'CORE_TOKENS_WIPED' && d.missingTokens?.includes('--bg')));

  // Cyclic empty @import still fails with TOKENS_EMPTY without looping.
  const cyclicEmpty = auditDesignSystem({
    designSystemId: 'cyclic-empty-ds',
    entry: 'index.html',
    files: {
      'index.html': `<!doctype html><html><head><link rel="stylesheet" href="./tokens.css" /></head><body></body></html>`,
      'tokens.css': `@import "./base/a.css";\n`,
      'base/a.css': `@import "../tokens.css";\n`,
    },
  });
  assert.equal(cyclicEmpty.ok, false);
  assert.equal(cyclicEmpty.definedTokenCount, 0);
  assert.ok(cyclicEmpty.hardDiagnostics.some(d => d.code === 'TOKENS_EMPTY'));
});

test('Design Studio start.md includes concise cross-turn DS adherence rules without legacy openmotion_* tool names', async () => {
  const startDoc = await readFile(path.resolve('skills/opendesign/references/design/start.md'), 'utf8');
  assert.match(startDoc, /tokens\.css/);
  assert.match(startDoc, /var\(--\.\.\.\)/);
  assert.match(startDoc, /opendesign_verify/);
  assert.match(startDoc, /opendesign_present/);
  assert.doesNotMatch(startDoc, /\bopenmotion_[a-z_]+\b/);
});
