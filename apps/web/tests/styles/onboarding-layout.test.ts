import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const entryLayoutCss = readFileSync(
  new URL('../../src/styles/home/entry-layout.css', import.meta.url),
  'utf8',
);
const libraryCss = readFileSync(
  new URL('../../src/styles/viewer/library.css', import.meta.url),
  'utf8',
);
const entryShellSource = readFileSync(
  new URL('../../src/components/EntryShell.tsx', import.meta.url),
  'utf8',
);

// Comments are stripped first so a doc comment above a rule cannot glue
// itself onto the selector and hide the block from the matcher.
const entryLayoutRules = entryLayoutCss.replace(/\/\*[\s\S]*?\*\//g, '');

function cssDeclarations(selector: string): string {
  const blocks: string[] = [];
  const rulePattern = /([^{}]+)\{([^}]*)\}/g;
  let match: RegExpExecArray | null;
  while ((match = rulePattern.exec(entryLayoutRules)) !== null) {
    const selectors = (match[1] ?? '').split(',').map((item) => item.trim());
    if (selectors.includes(selector)) blocks.push(match[2] ?? '');
  }
  if (blocks.length === 0) throw new Error(`Missing CSS block for ${selector}`);
  return blocks.join('\n');
}

describe('onboarding layout styles', () => {
  // Acceptance #138 — the About-you step's Back link must hug the content
  // column's left edge, above the panel title. The onboarding panel is a grid
  // whose items stretch, and the global button primitive centers button
  // content, so without an explicit inline-axis `start` the stretched link
  // floats its label mid-column.
  it('pins the onboarding back link to the content column start', () => {
    const backBlock = cssDeclarations('.onboarding-view__back-to-cloud');

    expect(backBlock).toMatch(/(?:^|[;\n])\s*justify-self:\s*start\s*;/);
    expect(backBlock).toMatch(/(?:^|[;\n])\s*align-self:\s*start\s*;/);
  });

  it('lets AMR benefit chips wrap inside the featured card', () => {
    const asideBlock = cssDeclarations('.onboarding-view__benefit-aside');
    const benefitsBlock = cssDeclarations(
      '.onboarding-view__benefit-aside .onboarding-view__benefits',
    );

    expect(asideBlock).toMatch(/(?:^|[;\n])\s*width:\s*100%\s*;/);
    expect(asideBlock).toMatch(/(?:^|[;\n])\s*justify-self:\s*stretch\s*;/);
    expect(benefitsBlock).toMatch(/(?:^|[;\n])\s*flex-wrap:\s*wrap\s*;/);
    expect(benefitsBlock).not.toMatch(/(?:^|[;\n])\s*flex-wrap:\s*nowrap\s*;/);
  });

  // The sign-in fallback is one centered line of text with an inline link,
  // not a card — the pending state keeps a single focal CTA.
  it('renders the activation fallback as a centered inline line', () => {
    const lineBlock = cssDeclarations('.onboarding-cloud__activation');
    const linkBlock = cssDeclarations('.onboarding-cloud__activation-link');

    expect(lineBlock).toMatch(/(?:^|[;\n])\s*justify-content:\s*center\s*;/);
    expect(lineBlock).toMatch(/(?:^|[;\n])\s*flex-wrap:\s*wrap\s*;/);
    expect(lineBlock).not.toMatch(/(?:^|[;\n])\s*(?:border|background)\s*:/);
    expect(linkBlock).toMatch(/(?:^|[;\n])\s*text-decoration:\s*underline\s*;/);
  });

  // OPEND-6501 — Japanese Onboarding subtitles (such as the Local Agent
  // `.onboarding-view__panel-head p` description) must hit `word-break: auto-phrase`
  // so sentence-final `す。` does not orphan onto a second line.
  it('applies Japanese auto-phrase wrapping to real Onboarding subtitle containers', () => {
    const cleanLibraryCss = libraryCss.replace(/\/\*[\s\S]*?\*\//g, '');
    const autoPhraseRule = cleanLibraryCss.match(
      /:lang\(ja\)\s*:is\(([^)]*)\)\s*\{([^}]*)\}/,
    );
    expect(autoPhraseRule).not.toBeNull();
    const selectorList = (autoPhraseRule?.[1] ?? '')
      .split(',')
      .map((item) => item.trim());
    const declarations = autoPhraseRule?.[2] ?? '';

    expect(declarations).toMatch(/(?:^|[;\n])\s*word-break:\s*auto-phrase\s*;/);
    expect(selectorList).toContain('.onboarding-cloud__body');
    expect(selectorList).toContain('.onboarding-view__panel-head p');
    expect(selectorList).toContain('.onboarding-view__setup-head p');
    expect(selectorList).not.toContain('.onboarding-view__header p');

    // Guard against selector drift: every onboarding class named in the rule must exist in EntryShell.tsx.
    for (const className of [
      'onboarding-cloud__body',
      'onboarding-view__panel-head',
      'onboarding-view__setup-head',
      'onboarding-view__scan-hint',
      'onboarding-view__empty-slice',
    ]) {
      expect(entryShellSource).toContain(className);
    }
  });
});
