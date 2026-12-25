// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  SkillCatalogEntry,
  SkillCatalogListResponse,
  SkillCatalogPreview,
  SkillSummary,
} from '@open-design/contracts';

import { SkillsSection } from '../../src/components/SkillsSection';
import type { AppConfig } from '../../src/types';

const originalFetch = globalThis.fetch;
const SHA = '0123456789abcdef0123456789abcdef01234567';

const TEST_CONFIG: AppConfig = {
  mode: 'daemon',
  apiKey: '',
  baseUrl: '',
  model: '',
  agentId: null,
  skillId: null,
  designSystemId: null,
  disabledSkills: [],
};

const ENTRY: SkillCatalogEntry = {
  id: 'pdf-tools',
  name: 'pdf-tools',
  description: 'Work with PDF files',
  author: 'Example',
  license: 'MIT',
  tags: ['documents'],
  source: `github:example/skills/skills/pdf-tools@${SHA}`,
  owner: 'example',
  repo: 'skills',
  path: 'skills/pdf-tools',
  commit: SHA,
  url: `https://github.com/example/skills/tree/${SHA}/skills/pdf-tools`,
};

function preview(overrides: Partial<SkillCatalogPreview> = {}): SkillCatalogPreview {
  return {
    catalogId: 'cat1',
    entry: ENTRY,
    skillName: 'pdf-tools',
    frontmatterLicense: 'MIT',
    licenses: [{ file: 'LICENSE', scope: 'repository', spdx: 'MIT' }],
    files: [
      { path: 'SKILL.md', size: 120, executable: false },
      { path: 'scripts/run.py', size: 30, executable: true },
    ],
    totalBytes: 150,
    scripts: ['scripts/run.py'],
    skillMarkdown: '---\nname: pdf-tools\n---\n\n<img src=x onerror=alert(1)>',
    skillMarkdownTruncated: false,
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function installedSkill(): SkillSummary {
  return {
    id: 'pdf-tools',
    name: 'pdf-tools',
    description: '',
    triggers: [],
    mode: 'prototype',
    previewType: 'html',
    designSystemRequired: false,
    defaultFor: [],
    upstream: null,
    hasBody: true,
    examplePrompt: '',
    aggregatesExamples: false,
    source: 'user',
  };
}

function setup(options: {
  listing: SkillCatalogListResponse;
  preview?: SkillCatalogPreview;
  skills?: SkillSummary[];
}) {
  let installed: SkillSummary[] = options.skills ?? [];
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input.toString();
    const method = init?.method ?? 'GET';
    calls.push({ url, method, body: init?.body ? JSON.parse(init.body as string) : undefined });
    if (url === '/api/skills' && method === 'GET') return json({ skills: installed });
    if (url.startsWith('/api/skills/catalog?') || url === '/api/skills/catalog') return json(options.listing);
    if (url === '/api/skills/catalog/install' && method === 'POST') {
      installed = [installedSkill()];
      return json({ skill: installedSkill(), entry: { source: ENTRY.source, commit: SHA } });
    }
    if (url === '/api/skills/catalog/cat1/pdf-tools') return json({ preview: options.preview ?? preview() });
    return json({}, 404);
  }) as typeof fetch;
  const onSkillsChanged = vi.fn();
  render(<SkillsSection cfg={TEST_CONFIG} setCfg={vi.fn()} onSkillsChanged={onSkillsChanged} />);
  return { calls, onSkillsChanged };
}

const LISTING: SkillCatalogListResponse = {
  origin: 'config',
  invalidSources: [],
  catalogs: [{
    id: 'cat1',
    url: 'https://catalog.example/skills.json',
    name: 'Example catalog',
    entries: [ENTRY],
    fetchedAt: 1,
    stale: false,
    skippedEntries: 0,
  }],
};

describe('SkillsSection catalog tab', () => {
  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('explains how an administrator configures catalogs when none are set', async () => {
    setup({ listing: { origin: 'none', catalogs: [], invalidSources: [] } });
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    const empty = await screen.findByTestId('skills-catalog-empty');
    expect(empty.textContent).toContain('No skill catalogs configured');
    expect(empty.textContent).toContain('OD_SKILL_CATALOGS');
    // No field to add a source from the user-facing screen.
    expect(screen.queryByPlaceholderText(/https:/)).toBeNull();
  });

  it('previews license, files and scripts before installing by catalog and entry id', async () => {
    const { calls, onSkillsChanged } = setup({ listing: LISTING });
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    const row = await screen.findByTestId('skills-catalog-row-pdf-tools');
    fireEvent.click(within(row).getByRole('button', { expanded: false }));

    const detail = await screen.findByTestId('skills-catalog-preview');
    expect(detail.textContent).toContain('LICENSE · MIT');
    expect(detail.textContent).toContain('scripts/run.py');
    expect(screen.getByTestId('skills-catalog-scripts').textContent).toContain('1 script or executable');
    // SKILL.md is shown as source text, never parsed as HTML.
    expect(detail.querySelector('img')).toBeNull();
    expect(detail.textContent).toContain('<img src=x onerror=alert(1)>');

    fireEvent.click(screen.getByTestId('skills-catalog-install'));
    await waitFor(() => expect(onSkillsChanged).toHaveBeenCalledWith('pdf-tools'));
    const install = calls.find((call) => call.url === '/api/skills/catalog/install');
    // The exact source the user just previewed travels with the install request.
    expect(install?.body).toEqual({ catalogId: 'cat1', entryId: 'pdf-tools', source: ENTRY.source });
    expect((await screen.findByTestId('skills-catalog-notice')).textContent).toContain('Installed "pdf-tools"');
    await waitFor(() =>
      expect((screen.getByTestId('skills-catalog-install') as HTMLButtonElement).disabled).toBe(true),
    );
  });

  it('blocks install when SKILL.md at the commit names a different skill', async () => {
    setup({ listing: LISTING, preview: preview({ skillName: 'something-else' }) });
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    const row = await screen.findByTestId('skills-catalog-row-pdf-tools');
    fireEvent.click(within(row).getByRole('button', { expanded: false }));
    await screen.findByTestId('skills-catalog-preview');
    expect(screen.getByRole('alert').textContent).toContain('"something-else"');
    expect((screen.getByTestId('skills-catalog-install') as HTMLButtonElement).disabled).toBe(true);
  });

  it('says when the entry would take the place of a built-in skill', async () => {
    setup({ listing: LISTING, skills: [{ ...installedSkill(), source: 'built-in' }] });
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    const row = await screen.findByTestId('skills-catalog-row-pdf-tools');
    // A built-in skill with the same name does not count as installed.
    expect(within(row).queryByText('Installed')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { expanded: false }));
    expect((await screen.findByTestId('skills-catalog-shadows-builtin')).textContent).toContain(
      'built-in skill named "pdf-tools"',
    );
    expect((screen.getByTestId('skills-catalog-install') as HTMLButtonElement).disabled).toBe(false);
  });

  it('lets the user preview again after the catalog moved the entry before install', async () => {
    const NEW_SHA = 'f'.repeat(40);
    let entry = ENTRY;
    let previewCalls = 0;
    const installBodies: unknown[] = [];
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = input.toString();
      const method = init?.method ?? 'GET';
      if (url === '/api/skills' && method === 'GET') return json({ skills: [] });
      if (url.startsWith('/api/skills/catalog?') || url === '/api/skills/catalog') {
        return json({ ...LISTING, catalogs: [{ ...LISTING.catalogs[0]!, entries: [entry] }] });
      }
      if (url === '/api/skills/catalog/cat1/pdf-tools') {
        previewCalls += 1;
        return json({ preview: preview({ entry }) });
      }
      if (url === '/api/skills/catalog/install' && method === 'POST') {
        const body = JSON.parse(init!.body as string) as { source: string };
        installBodies.push(body);
        if (body.source !== entry.source) {
          return json({ error: `catalog entry now points at ${entry.source}`, code: 'CONFLICT' }, 409);
        }
        return json({ skill: installedSkill(), entry: { source: entry.source, commit: entry.commit } });
      }
      return json({}, 404);
    }) as typeof fetch;
    render(<SkillsSection cfg={TEST_CONFIG} setCfg={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    let row = await screen.findByTestId('skills-catalog-row-pdf-tools');
    fireEvent.click(within(row).getByRole('button', { expanded: false }));
    await screen.findByTestId('skills-catalog-preview');

    // The catalog moves the entry after the user previewed it.
    entry = { ...ENTRY, commit: NEW_SHA, source: `github:example/skills/skills/pdf-tools@${NEW_SHA}` };
    fireEvent.click(screen.getByTestId('skills-catalog-install'));
    expect((await screen.findByTestId('skills-catalog-notice')).textContent).toContain(NEW_SHA);
    await waitFor(() => expect(screen.queryByTestId('skills-catalog-preview')).toBeNull());

    // Expanding again fetches a fresh preview, and install sends the new commit.
    row = screen.getByTestId('skills-catalog-row-pdf-tools');
    fireEvent.click(within(row).getByRole('button', { expanded: false }));
    await screen.findByTestId('skills-catalog-preview');
    expect(previewCalls).toBe(2);
    fireEvent.click(screen.getByTestId('skills-catalog-install'));
    await waitFor(() => expect(installBodies).toHaveLength(2));
    expect(installBodies[1]).toMatchObject({ source: entry.source });
    expect((await screen.findByTestId('skills-catalog-notice')).textContent).toContain('Installed "pdf-tools"');
  });

  it('drops cached previews when the user refreshes the catalogs', async () => {
    let previewCalls = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = input.toString();
      if (url === '/api/skills') return json({ skills: [] });
      if (url.startsWith('/api/skills/catalog?') || url === '/api/skills/catalog') return json(LISTING);
      if (url === '/api/skills/catalog/cat1/pdf-tools') {
        previewCalls += 1;
        return json({ preview: preview() });
      }
      return json({}, 404);
    }) as typeof fetch;
    render(<SkillsSection cfg={TEST_CONFIG} setCfg={vi.fn()} />);
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    const toggleRow = () =>
      fireEvent.click(screen.getByTestId('skills-catalog-row-pdf-tools').querySelector('.skills-row-summary-btn')!);
    await screen.findByTestId('skills-catalog-row-pdf-tools');
    toggleRow();
    await screen.findByTestId('skills-catalog-preview');
    // Refresh while the preview is still open: the row collapses instead of
    // sitting on a loading state that nothing would ever resolve.
    fireEvent.click(screen.getByTestId('skills-catalog-refresh'));
    await waitFor(() =>
      expect((screen.getByTestId('skills-catalog-refresh') as HTMLButtonElement).disabled).toBe(false),
    );
    expect(screen.queryByTestId('skills-catalog-preview')).toBeNull();
    expect(screen.queryByText('Fetching the files at the pinned commit…')).toBeNull();
    toggleRow();
    await screen.findByTestId('skills-catalog-preview');
    expect(previewCalls).toBe(2);
  });

  it('shows the provenance of the previewed entry, not of the listing row', async () => {
    const MOVED_SHA = 'c'.repeat(40);
    const moved: SkillCatalogEntry = {
      ...ENTRY,
      path: 'skills/pdf-tools-v2',
      commit: MOVED_SHA,
      source: `github:example/skills/skills/pdf-tools-v2@${MOVED_SHA}`,
      url: `https://github.com/example/skills/tree/${MOVED_SHA}/skills/pdf-tools-v2`,
    };
    // The listing was loaded before the catalog moved; the preview reflects the move.
    const { calls } = setup({ listing: LISTING, preview: preview({ entry: moved }) });
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    const row = await screen.findByTestId('skills-catalog-row-pdf-tools');
    fireEvent.click(within(row).getByRole('button', { expanded: false }));
    const detail = await screen.findByTestId('skills-catalog-preview');
    const link = within(detail).getByRole('link');
    expect(link.textContent).toBe(`example/skills/skills/pdf-tools-v2@${MOVED_SHA.slice(0, 12)}`);
    expect(link.getAttribute('href')).toBe(moved.url);
    fireEvent.click(screen.getByTestId('skills-catalog-install'));
    await waitFor(() =>
      expect(calls.find((call) => call.url === '/api/skills/catalog/install')?.body).toMatchObject({
        source: moved.source,
      }),
    );
  });

  it('marks a cached catalog as offline', async () => {
    setup({
      listing: {
        ...LISTING,
        catalogs: [{ ...LISTING.catalogs[0]!, stale: true, error: 'fetch failed' }],
      },
    });
    fireEvent.click(await screen.findByTestId('skills-view-catalog'));
    expect(await screen.findByText('Offline, showing the cached list')).toBeTruthy();
    expect(screen.getByTestId('skills-catalog-row-pdf-tools')).toBeTruthy();
  });
});
