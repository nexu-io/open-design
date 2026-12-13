import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';

// The waitlist page ships twice: as the design template and as the official
// example plugin the gallery card applies. Both copies must keep the
// fail-closed submission contract, otherwise the page reports sign-ups that
// were never sent anywhere.

function read(relativePath: string): string {
  return readFileSync(new URL(`../../../${relativePath}`, import.meta.url), 'utf8');
}

const COPIES = [
  'design-templates/waitlist-page',
  'plugins/_official/examples/waitlist-page',
] as const;

const PAGES = ['assets/template.html', 'example.html'] as const;

function successRevealOffsets(html: string): number[] {
  const offsets: number[] = [];
  for (const match of html.matchAll(/[^\n]*classList\.add\(\s*['"]visible['"]\s*\)/g)) {
    if (/success/i.test(match[0])) offsets.push(match.index ?? -1);
  }
  return offsets;
}

describe.each(COPIES)('waitlist submission contract in %s', (root) => {
  const skill = read(`${root}/SKILL.md`);
  const template = read(`${root}/assets/template.html`);
  const example = read(`${root}/example.html`);
  const checklist = read(`${root}/references/checklist.md`);

  it.each(PAGES)('%s never shows success before a 2xx response', (page) => {
    const html = read(`${root}/${page}`);
    const blankGuard = html.indexOf('if (!formEndpoint)');
    const fetchCall = html.indexOf('await fetch(formEndpoint');
    const failureBranch = html.indexOf('if (!response.ok)');
    const reveals = successRevealOffsets(html);

    expect(html).toMatch(/data-endpoint="[^"]*"/);
    expect(blankGuard).toBeGreaterThan(-1);
    expect(fetchCall).toBeGreaterThan(blankGuard);
    expect(failureBranch).toBeGreaterThan(fetchCall);
    expect(reveals.length).toBeGreaterThan(0);
    for (const offset of reveals) expect(offset).toBeGreaterThan(failureBranch);
  });

  it('declares a required HTTPS form endpoint and replaces it into the template', () => {
    expect(skill).toContain('{{FORM_ENDPOINT}}');
    expect(template).toContain('data-endpoint="{{FORM_ENDPOINT}}"');
    expect(example).toMatch(/data-endpoint="https:\/\/[^"]+"/);

    const frontmatter = skill.slice(3, skill.indexOf('\n---', 3));
    const formEndpoint = frontmatter.match(
      /- name: form_endpoint\n[\s\S]*?(?=\n\s*- name:|$)/,
    )?.[0] ?? '';
    expect(formEndpoint).toMatch(/\n\s*required: true\b/);
    expect(skill).not.toMatch(/empty endpoint is allowed/i);
  });

  it('shows a readable alert for network, HTTP, and missing-endpoint failures', () => {
    expect(template).toMatch(
      /if \(!formEndpoint\) \{\s*showError\([\s\S]*?\);\s*return;\s*\}/,
    );
    expect(template).toContain('role="alert"');
    expect(template).toContain('Network error');
    expect(template).toContain('not connected yet');
    expect(example).toContain('role="alert"');
    expect(example).toContain('Network error');
  });

  it('keeps the checklist aligned with real submission instead of a fake toggle', () => {
    expect(checklist).toContain('form_endpoint');
    expect(checklist).toContain('2xx');
    expect(checklist).toContain('empty or misconfigured endpoint');
  });
});

describe('waitlist example plugin manifest', () => {
  const manifest = JSON.parse(read('plugins/_official/examples/waitlist-page/open-design.json')) as {
    od?: { inputs?: Array<Record<string, unknown>> };
  };

  it('declares form_endpoint without an apply-time gate or a stand-in default', () => {
    const field = manifest.od?.inputs?.find((input) => input.name === 'form_endpoint');
    expect(field).toMatchObject({ type: 'string' });
    // `required: true` would make apply reject the card with no surface to fill
    // it; a default would ship a demo endpoint as the real one. A blank
    // endpoint is handled by the page's fail-closed guard instead.
    expect(field?.required).not.toBe(true);
    expect(field).not.toHaveProperty('default');
  });
});
