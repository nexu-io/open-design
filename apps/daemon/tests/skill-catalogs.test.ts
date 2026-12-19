import express from 'express';
import http from 'node:http';
import { Readable } from 'node:stream';
import { chmod, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { symlink } from 'node:fs/promises';
import { c as createTar } from 'tar';
import { afterEach, describe, expect, it } from 'vitest';

import type { SkillCatalogListResponse, SkillCatalogPreviewResponse } from '@open-design/contracts';
import { isLocalSameOrigin } from '../src/origin-validation.js';
import { registerStaticResourceRoutes } from '../src/routes/static-resource.js';
import { listSkills } from '../src/skills.js';
import {
  MAX_SKILL_CATALOG_BYTES,
  createCatalogFetcher,
  createSkillCatalogService,
  parsePinnedGithubSkillSource,
  parseSkillCatalogDocument,
  resolveSkillCatalogSources,
  skillCatalogIdForUrl,
  validateSkillCatalogsSetting,
} from '../src/skills/catalogs.js';
import {
  installPinnedGithubSkill,
  type SkillArchiveFetcher,
} from '../src/services/skill-installation.js';

const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const CATALOG_URL = 'https://catalog.example/skills.json';
const tempRoots: string[] = [];

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function tempRoot(prefix: string): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), prefix));
  tempRoots.push(root);
  return root;
}

/** A GitHub-shaped archive: one `<repo>-<sha>/` wrapper, a repo LICENSE and one skill folder. */
async function repoArchive(options: {
  skillName?: string;
  skillPath?: string;
  folderLicense?: boolean;
} = {}): Promise<Buffer> {
  const source = await tempRoot('od-catalog-src-');
  const wrapper = path.join(source, `skills-${SHA}`);
  const skillDir = options.skillPath ? path.join(wrapper, options.skillPath) : wrapper;
  await mkdir(path.join(skillDir, 'scripts'), { recursive: true });
  await writeFile(path.join(wrapper, 'LICENSE'), 'MIT License\n\nPermission is hereby granted, free of charge, to any person');
  await writeFile(
    path.join(skillDir, 'SKILL.md'),
    `---\nname: ${options.skillName ?? 'pdf-tools'}\ndescription: Fixture\nlicense: MIT\n---\n\n# Workflow\n\nDo the thing.\n`,
  );
  await writeFile(path.join(skillDir, 'reference.md'), 'notes');
  await writeFile(path.join(skillDir, 'scripts', 'run.py'), 'print("hi")\n');
  await writeFile(path.join(skillDir, 'scripts', 'helper'), '#!/bin/sh\necho hi\n');
  await chmod(path.join(skillDir, 'scripts', 'helper'), 0o644);
  if (options.folderLicense) {
    await writeFile(path.join(skillDir, 'LICENSE.txt'), 'Apache License\n                           Version 2.0, January 2004');
  }
  const out = path.join(await tempRoot('od-catalog-tar-'), 'repo.tgz');
  await createTar({ cwd: source, file: out, gzip: true }, [`skills-${SHA}`]);
  return readFile(out);
}

function archiveFetcher(archive: Buffer, urls: string[] = []): SkillArchiveFetcher {
  return async (url) => {
    urls.push(url);
    return { ok: true, status: 200, statusText: 'OK', body: Readable.from(archive) };
  };
}

function catalogDoc(skills: unknown[]): string {
  return JSON.stringify({ schemaVersion: 1, name: 'Example catalog', skills });
}

const PDF_ENTRY = {
  id: 'pdf-tools',
  name: 'pdf-tools',
  description: 'Work with PDFs',
  author: 'Example',
  license: 'MIT',
  tags: ['documents'],
  source: `github:example/skills/skills/pdf-tools@${SHA}`,
};

describe('skill catalog sources', () => {
  it('prefers OD_SKILL_CATALOGS over the app setting and keeps only HTTPS URLs', () => {
    const sources = resolveSkillCatalogSources(['https://config.example/c.json'], {
      OD_SKILL_CATALOGS: 'https://env.example/a.json, http://insecure.example/b.json https://user:pw@env.example/c.json https://env.example/a.json',
    });
    expect(sources.origin).toBe('env');
    expect(sources.urls).toEqual(['https://env.example/a.json']);
    expect(sources.invalid).toHaveLength(2);
  });

  it('falls back to the app setting and reports nothing configured as none', () => {
    expect(resolveSkillCatalogSources(['https://config.example/c.json'], {})).toMatchObject({
      origin: 'config',
      urls: ['https://config.example/c.json'],
    });
    expect(resolveSkillCatalogSources(undefined, {})).toEqual({ origin: 'none', urls: [], invalid: [] });
  });

  it('caps the number of catalogs', () => {
    const many = Array.from({ length: 12 }, (_, i) => `https://c${i}.example/c.json`);
    const sources = resolveSkillCatalogSources(many, {});
    expect(sources.urls).toHaveLength(10);
    expect(sources.invalid).toHaveLength(2);
  });

  it('rejects non-HTTPS values when the setting is written', () => {
    expect(() => validateSkillCatalogsSetting(['http://example.com/c.json'])).toThrow(/HTTPS/);
    expect(() => validateSkillCatalogsSetting('nope')).toThrow(/HTTPS/);
    expect(validateSkillCatalogsSetting([])).toBeUndefined();
    expect(validateSkillCatalogsSetting(['https://example.com/c.json#x'])).toEqual(['https://example.com/c.json']);
  });
});

describe('pinned GitHub skill sources', () => {
  it('parses owner, repo, folder and full commit', () => {
    expect(parsePinnedGithubSkillSource(`github:example/skills/.agents/skills/pdf@${SHA.toUpperCase()}`)).toEqual({
      owner: 'example',
      repo: 'skills',
      path: '.agents/skills/pdf',
      commit: SHA,
    });
    expect(parsePinnedGithubSkillSource(`github:example/one-skill@${SHA}`)).toMatchObject({ path: '' });
  });

  it.each([
    'github:example/skills/pdf@main',
    `github:example/skills/pdf@${SHA.slice(0, 12)}`,
    `github:example/skills/../secrets@${SHA}`,
    `github:example/skills/./pdf@${SHA}`,
    `github:example/skills//pdf@${SHA}`,
    `github:example@${SHA}`,
    `https://github.com/example/skills/tree/${SHA}/pdf`,
    `github:-bad/skills@${SHA}`,
  ])('rejects %s', (source) => {
    expect(parsePinnedGithubSkillSource(source)).toBeNull();
  });
});

describe('catalog documents', () => {
  it('sanitizes text, drops invalid or duplicate entries and normalizes sources', () => {
    const parsed = parseSkillCatalogDocument(
      JSON.parse(catalogDoc([
        { ...PDF_ENTRY, description: 'Line\u0007 one\u202E evil\n\ntwo', tags: ['Docs', 'docs', '\u0000'] },
        { ...PDF_ENTRY },
        { ...PDF_ENTRY, id: 'branch', source: 'github:example/skills/pdf@main' },
        { ...PDF_ENTRY, id: 'Bad Id' },
        'not an object',
      ])),
      'fallback',
    );
    expect(parsed.name).toBe('Example catalog');
    expect(parsed.entries).toHaveLength(1);
    expect(parsed.skippedEntries).toBe(4);
    expect(parsed.entries[0]).toMatchObject({
      id: 'pdf-tools',
      description: 'Line one evil two',
      tags: ['docs'],
      url: `https://github.com/example/skills/tree/${SHA}/skills/pdf-tools`,
    });
  });

  it('requires schemaVersion 1 and a skills array', () => {
    expect(() => parseSkillCatalogDocument({ skills: [] }, 'x')).toThrow(/schemaVersion/);
    expect(() => parseSkillCatalogDocument({ schemaVersion: 1 }, 'x')).toThrow(/skills/);
  });
});

describe('skill catalog service', () => {
  const sources = { origin: 'config' as const, urls: [CATALOG_URL], invalid: [] };

  it('caches fetched catalogs and serves the cache when the source is offline', async () => {
    const dataDir = await tempRoot('od-catalog-data-');
    let calls = 0;
    let offline = false;
    let clock = 1_000;
    const fetchCatalog = async () => {
      calls += 1;
      if (offline) throw new Error('getaddrinfo ENOTFOUND');
      return catalogDoc([PDF_ENTRY]);
    };
    const service = createSkillCatalogService({ dataDir, fetchCatalog, now: () => clock, ttlMs: 100 });

    const first = await service.list(sources);
    expect(first.catalogs[0]).toMatchObject({
      id: skillCatalogIdForUrl(CATALOG_URL),
      name: 'Example catalog',
      stale: false,
      fetchedAt: 1_000,
    });
    await service.list(sources);
    expect(calls).toBe(1);

    offline = true;
    clock += 1_000;
    const offlineList = await service.list(sources);
    expect(offlineList.catalogs[0]).toMatchObject({ stale: true, error: 'getaddrinfo ENOTFOUND' });
    expect(offlineList.catalogs[0]!.entries).toHaveLength(1);

    // A fresh daemon (new service, same data root) still has the list.
    const restarted = createSkillCatalogService({ dataDir, fetchCatalog, now: () => clock, ttlMs: 100 });
    const afterRestart = await restarted.list(sources);
    expect(afterRestart.catalogs[0]).toMatchObject({ stale: true });
    expect(afterRestart.catalogs[0]!.entries[0]!.id).toBe('pdf-tools');
  });

  it('keeps every catalog in the disk cache when several finish loading at once', async () => {
    const dataDir = await tempRoot('od-catalog-data-');
    const urls = Array.from({ length: 6 }, (_, i) => `https://c${i}.example/skills.json`);
    const many = { origin: 'config' as const, urls, invalid: [] };
    // Every catalog resolves in the same tick, so all cache writes overlap.
    const fetchCatalog = async (url: string) => {
      const index = urls.indexOf(url);
      return JSON.stringify({
        schemaVersion: 1,
        name: `Catalog ${index}`,
        skills: [{ ...PDF_ENTRY, id: `entry-${index}` }],
      });
    };
    // A frozen clock, as in tests or on a coarse timer, must not make two
    // writers share a temporary file either.
    const service = createSkillCatalogService({ dataDir, fetchCatalog, now: () => 1_000 });
    const listed = await service.list(many);
    expect(listed.catalogs.every((catalog) => catalog.entries.length === 1)).toBe(true);

    const offline = createSkillCatalogService({
      dataDir,
      fetchCatalog: async () => { throw new Error('offline'); },
      ttlMs: 0,
    });
    const restored = await offline.list(many);
    expect(restored.catalogs.map((catalog) => catalog.entries[0]?.id)).toEqual(
      urls.map((_, i) => `entry-${i}`),
    );
  });

  it('shows an empty, errored catalog when nothing was ever cached', async () => {
    const service = createSkillCatalogService({
      dataDir: await tempRoot('od-catalog-data-'),
      fetchCatalog: async () => 'x'.repeat(MAX_SKILL_CATALOG_BYTES + 1),
    });
    const list = await service.list(sources);
    expect(list.catalogs[0]).toMatchObject({ stale: false, entries: [] });
    expect(list.catalogs[0]!.error).toMatch(/exceeds/);
  });

  it('only resolves entries from configured catalogs', async () => {
    const service = createSkillCatalogService({
      dataDir: await tempRoot('od-catalog-data-'),
      fetchCatalog: async () => catalogDoc([PDF_ENTRY]),
    });
    await expect(service.findEntry(sources, 'unknown', 'pdf-tools')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(service.findEntry(sources, skillCatalogIdForUrl(CATALOG_URL), 'missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('previews files, scripts and the repository license at the pinned commit', async () => {
    const urls: string[] = [];
    const service = createSkillCatalogService({
      dataDir: await tempRoot('od-catalog-data-'),
      fetchCatalog: async () => catalogDoc([PDF_ENTRY]),
      archiveFetcher: archiveFetcher(await repoArchive({ skillPath: 'skills/pdf-tools' }), urls),
    });
    const preview = await service.preview(sources, skillCatalogIdForUrl(CATALOG_URL), 'pdf-tools');
    expect(urls).toEqual([`https://codeload.github.com/example/skills/tar.gz/${SHA}`]);
    expect(preview.skillName).toBe('pdf-tools');
    expect(preview.frontmatterLicense).toBe('MIT');
    expect(preview.licenses).toEqual([{ file: 'LICENSE', scope: 'repository', spdx: 'MIT' }]);
    expect(preview.files.map((file) => file.path)).toEqual([
      'SKILL.md',
      'reference.md',
      'scripts/helper',
      'scripts/run.py',
    ]);
    expect(preview.scripts).toEqual(['scripts/helper', 'scripts/run.py']);
    expect(preview.skillMarkdown).toContain('Do the thing.');

    // Pinned content is immutable, so a second preview does not re-download.
    await service.preview(sources, skillCatalogIdForUrl(CATALOG_URL), 'pdf-tools');
    expect(urls).toHaveLength(1);
  });

  it('prefers a license shipped inside the skill folder', async () => {
    const service = createSkillCatalogService({
      dataDir: await tempRoot('od-catalog-data-'),
      fetchCatalog: async () => catalogDoc([PDF_ENTRY]),
      archiveFetcher: archiveFetcher(await repoArchive({ skillPath: 'skills/pdf-tools', folderLicense: true })),
    });
    const preview = await service.preview(sources, skillCatalogIdForUrl(CATALOG_URL), 'pdf-tools');
    expect(preview.licenses).toEqual([
      { file: 'skills/pdf-tools/LICENSE.txt', scope: 'folder', spdx: 'Apache-2.0' },
    ]);
  });

  it('fails the preview when the folder does not exist at that commit', async () => {
    const service = createSkillCatalogService({
      dataDir: await tempRoot('od-catalog-data-'),
      fetchCatalog: async () => catalogDoc([PDF_ENTRY]),
      archiveFetcher: archiveFetcher(await repoArchive({ skillPath: 'skills/other' })),
    });
    await expect(
      service.preview(sources, skillCatalogIdForUrl(CATALOG_URL), 'pdf-tools'),
    ).rejects.toMatchObject({ code: 'INVALID_MANIFEST' });
  });
});

describe('skill catalog previews of hostile archives', () => {
  const sources = { origin: 'config' as const, urls: [CATALOG_URL], invalid: [] };

  async function trapArchive(kind: 'symlink' | 'traversal'): Promise<Buffer> {
    const source = await tempRoot('od-catalog-trap-');
    const skillDir = path.join(source, `skills-${SHA}`, 'skills', 'pdf-tools');
    await mkdir(skillDir, { recursive: true });
    await writeFile(path.join(skillDir, 'SKILL.md'), '---\nname: pdf-tools\n---\n\n# Workflow\n');
    const out = path.join(await tempRoot('od-catalog-trap-tar-'), 'trap.tgz');
    if (kind === 'symlink') {
      await symlink('/etc/passwd', path.join(skillDir, 'passwd'));
      await createTar({ cwd: source, file: out, gzip: true }, [`skills-${SHA}`]);
    } else {
      await writeFile(path.join(source, 'evil.txt'), 'outside');
      await createTar(
        { cwd: skillDir, file: out, gzip: true, preservePaths: true },
        ['SKILL.md', '../../../evil.txt'],
      );
    }
    return readFile(out);
  }

  it.each(['symlink', 'traversal'] as const)('rejects an archive with a %s entry', async (kind) => {
    const dataDir = await tempRoot('od-catalog-data-');
    const service = createSkillCatalogService({
      dataDir,
      fetchCatalog: async () => catalogDoc([PDF_ENTRY]),
      archiveFetcher: archiveFetcher(await trapArchive(kind)),
    });
    await expect(
      service.preview(sources, skillCatalogIdForUrl(CATALOG_URL), 'pdf-tools'),
    ).rejects.toMatchObject({
      code: 'INVALID_ARCHIVE',
      message: expect.stringMatching(kind === 'symlink' ? /link/ : /traversal/),
    });
  });

  it('shares one download between concurrent previews of the same source', async () => {
    const urls: string[] = [];
    const service = createSkillCatalogService({
      dataDir: await tempRoot('od-catalog-data-'),
      fetchCatalog: async () => catalogDoc([PDF_ENTRY]),
      archiveFetcher: archiveFetcher(await repoArchive({ skillPath: 'skills/pdf-tools' }), urls),
    });
    const id = skillCatalogIdForUrl(CATALOG_URL);
    const [a, b] = await Promise.all([
      service.preview(sources, id, 'pdf-tools'),
      service.preview(sources, id, 'pdf-tools'),
    ]);
    expect(a.files).toEqual(b.files);
    expect(urls).toHaveLength(1);
  });
});

describe('catalog fetcher', () => {
  function fakeFetch(responses: Array<() => Response>): { impl: typeof fetch; urls: string[] } {
    const urls: string[] = [];
    let index = 0;
    const impl = (async (input: string | URL | Request) => {
      urls.push(String(input));
      return responses[Math.min(index++, responses.length - 1)]!();
    }) as typeof fetch;
    return { impl, urls };
  }

  it('follows HTTPS redirects and re-checks every hop', async () => {
    const { impl, urls } = fakeFetch([
      () => new Response(null, { status: 302, headers: { location: 'https://mirror.example/skills.json' } }),
      () => new Response(catalogDoc([PDF_ENTRY]), { status: 200 }),
    ]);
    const text = await createCatalogFetcher(impl)(CATALOG_URL);
    expect(JSON.parse(text).skills).toHaveLength(1);
    expect(urls).toEqual([CATALOG_URL, 'https://mirror.example/skills.json']);
  });

  it('refuses a redirect to plain HTTP', async () => {
    const { impl, urls } = fakeFetch([
      () => new Response(null, { status: 301, headers: { location: 'http://catalog.example/skills.json' } }),
    ]);
    await expect(createCatalogFetcher(impl)(CATALOG_URL)).rejects.toThrow(/non-HTTPS/);
    expect(urls).toHaveLength(1);
  });

  it('refuses a redirect to a private address', async () => {
    const { impl } = fakeFetch([
      () => new Response(null, { status: 302, headers: { location: 'https://127.0.0.1/skills.json' } }),
    ]);
    await expect(createCatalogFetcher(impl)(CATALOG_URL)).rejects.toThrow(/private|localhost/);
  });
});

describe('installPinnedGithubSkill', () => {
  it('installs a skill that sits at the repository root', async () => {
    const userSkillsRoot = await tempRoot('od-user-skills-');
    const result = await installPinnedGithubSkill(
      userSkillsRoot,
      { owner: 'example', repo: 'skills', path: '', commit: SHA },
      { fetcher: archiveFetcher(await repoArchive()), expectedId: 'pdf-tools' },
    );
    expect(result).toMatchObject({ ok: true, id: 'pdf-tools' });
    expect(await readFile(path.join(userSkillsRoot, 'pdf-tools', 'reference.md'), 'utf8')).toBe('notes');
  });

  it('refuses a folder whose SKILL.md name differs from the catalog entry', async () => {
    const userSkillsRoot = await tempRoot('od-user-skills-');
    const result = await installPinnedGithubSkill(
      userSkillsRoot,
      { owner: 'example', repo: 'skills', path: 'skills/pdf-tools', commit: SHA },
      {
        fetcher: archiveFetcher(await repoArchive({ skillPath: 'skills/pdf-tools', skillName: 'something-else' })),
        expectedId: 'pdf-tools',
      },
    );
    expect(result).toMatchObject({ ok: false, code: 'INVALID_MANIFEST' });
    expect(await listSkills(userSkillsRoot)).toEqual([]);
  });
});

describe('skill catalog routes', () => {
  async function startServer(options: { configured?: string[]; archive?: Buffer; catalogs?: string[] }) {
    let catalogCalls = 0;
    const catalogResponses = options.catalogs ?? [catalogDoc([PDF_ENTRY])];
    const root = await tempRoot('od-catalog-routes-');
    const dataDir = path.join(root, 'data');
    const userSkillsDir = path.join(root, 'user-skills');
    await mkdir(dataDir, { recursive: true });
    if (options.configured) {
      await writeFile(path.join(dataDir, 'app-config.json'), JSON.stringify({ skillCatalogs: options.configured }));
    }
    const app = express();
    app.use(express.json());
    let server: http.Server;
    registerStaticResourceRoutes(app, {
      db: {} as any,
      http: {
        createSseResponse: () => undefined,
        isLocalSameOrigin,
        requireLocalDaemonRequest: (_req: unknown, _res: unknown, next: () => void) => next(),
        resolvedPortRef: {
          get current() {
            const address = server.address();
            return typeof address === 'object' && address ? address.port : 0;
          },
        },
        sendApiError: (res: express.Response, status: number, code: string, message: string) =>
          res.status(status).json({ error: message, code }),
        sendLiveArtifactRouteError: () => undefined,
        sendMulterError: () => undefined,
      },
      paths: {
        ARTIFACTS_DIR: path.join(root, 'artifacts'),
        BRANDS_DIR: path.join(root, 'brands'),
        BUNDLED_PETS_DIR: path.join(root, 'pets'),
        CRAFT_DIR: path.join(root, 'craft'),
        DESIGN_SYSTEMS_DIR: path.join(root, 'design-systems'),
        DESIGN_TEMPLATES_DIR: path.join(root, 'design-templates'),
        LIBRARY_DIR: path.join(root, 'library'),
        OD_BIN: path.join(root, 'od'),
        PROJECT_ROOT: root,
        PROJECTS_DIR: path.join(root, 'projects'),
        PROMPT_TEMPLATES_DIR: path.join(root, 'prompt-templates'),
        RUNTIME_DATA_DIR: dataDir,
        RUNTIME_DATA_DIR_CANONICAL: dataDir,
        SKILLS_DIR: path.join(root, 'skills'),
        USER_DESIGN_SYSTEMS_DIR: path.join(root, 'user-design-systems'),
        USER_DESIGN_TEMPLATES_DIR: path.join(root, 'user-design-templates'),
        USER_SKILLS_DIR: userSkillsDir,
      },
      resources: {
        listAllDesignSystems: async () => [],
        listAllSkills: async () => listSkills(userSkillsDir),
        listAllDesignTemplates: async () => [],
        listAllSkillLikeEntries: async () => [],
        mimeFor: () => 'application/octet-stream',
      },
      skillCatalogs: createSkillCatalogService({
        dataDir,
        fetchCatalog: async () =>
          catalogResponses[Math.min(catalogCalls++, catalogResponses.length - 1)]!,
        ...(options.archive ? { archiveFetcher: archiveFetcher(options.archive) } : {}),
      }),
    } as any);
    const baseUrl = await new Promise<string>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        resolve(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
      });
    });
    tempRoots.push(root);
    return {
      baseUrl,
      userSkillsDir,
      close: () => new Promise<void>((resolve) => server.close(() => resolve())),
    };
  }

  it('lists nothing when no catalog is configured', async () => {
    const delegate = process.env.OD_SKILL_CATALOGS;
    delete process.env.OD_SKILL_CATALOGS;
    const server = await startServer({});
    try {
      const res = await fetch(`${server.baseUrl}/api/skills/catalog`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ origin: 'none', catalogs: [], invalidSources: [] });
    } finally {
      await server.close();
      if (delegate !== undefined) process.env.OD_SKILL_CATALOGS = delegate;
    }
  });

  it('lists, previews and installs an entry from a configured catalog', async () => {
    const server = await startServer({
      configured: [CATALOG_URL],
      archive: await repoArchive({ skillPath: 'skills/pdf-tools' }),
    });
    try {
      const listed = await (await fetch(`${server.baseUrl}/api/skills/catalog`)).json() as SkillCatalogListResponse;
      expect(listed.origin).toBe('config');
      const catalogId = listed.catalogs[0]!.id;

      const preview = await fetch(`${server.baseUrl}/api/skills/catalog/${catalogId}/pdf-tools`);
      expect(preview.status).toBe(200);
      expect(((await preview.json()) as SkillCatalogPreviewResponse).preview.scripts).toEqual(['scripts/helper', 'scripts/run.py']);

      const install = await fetch(`${server.baseUrl}/api/skills/catalog/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId, entryId: 'pdf-tools', source: PDF_ENTRY.source }),
      });
      expect(install.status).toBe(200);
      const installed = (await install.json()) as { skill: unknown; entry: unknown };
      expect(installed.skill).toMatchObject({ id: 'pdf-tools', hasBody: true });
      expect(installed.entry).toEqual({ source: PDF_ENTRY.source, commit: SHA });
      expect((await listSkills(server.userSkillsDir)).map((skill) => skill.id)).toEqual(['pdf-tools']);

      // A user skill with the same name is already installed: never overwritten.
      const again = await fetch(`${server.baseUrl}/api/skills/catalog/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId, entryId: 'pdf-tools', source: PDF_ENTRY.source }),
      });
      expect(again.status).toBe(409);
      expect(((await again.json()) as { error: string }).error).toMatch(/already installed/);
    } finally {
      await server.close();
    }
  });

  it.each([
    ['another commit', `github:example/skills/skills/pdf-tools@${OTHER_SHA}`, OTHER_SHA],
    // Same commit, different folder: the SHA alone would not catch this.
    ['another folder at the same commit', `github:example/skills/skills/other-pdf@${SHA}`, 'skills/other-pdf'],
    ['another repository', `github:someone-else/skills/skills/pdf-tools@${SHA}`, 'someone-else/skills'],
  ])('refuses to install when the catalog moved the entry to %s after the preview', async (_label, movedSource, mentioned) => {
    const server = await startServer({
      configured: [CATALOG_URL],
      archive: await repoArchive({ skillPath: 'skills/pdf-tools' }),
      catalogs: [catalogDoc([PDF_ENTRY]), catalogDoc([{ ...PDF_ENTRY, source: movedSource }])],
    });
    try {
      const catalogId = skillCatalogIdForUrl(CATALOG_URL);
      const preview = await fetch(`${server.baseUrl}/api/skills/catalog/${catalogId}/pdf-tools`);
      const previewed = ((await preview.json()) as SkillCatalogPreviewResponse).preview.entry.source;
      expect(previewed).toBe(PDF_ENTRY.source);

      // The catalog is refreshed and now points the entry somewhere else.
      await fetch(`${server.baseUrl}/api/skills/catalog?refresh=1`);
      const install = await fetch(`${server.baseUrl}/api/skills/catalog/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId, entryId: 'pdf-tools', source: previewed }),
      });
      expect(install.status).toBe(409);
      expect(((await install.json()) as { code: string; error: string })).toMatchObject({
        code: 'CONFLICT',
        error: expect.stringContaining(mentioned),
      });
      expect(await listSkills(server.userSkillsDir)).toEqual([]);
    } finally {
      await server.close();
    }
  });

  it('requires the previewed source', async () => {
    const server = await startServer({ configured: [CATALOG_URL] });
    try {
      const res = await fetch(`${server.baseUrl}/api/skills/catalog/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: skillCatalogIdForUrl(CATALOG_URL), entryId: 'pdf-tools', source: 'github:example/skills/skills/pdf-tools@main' }),
      });
      expect(res.status).toBe(400);
    } finally {
      await server.close();
    }
  });

  it('ignores a raw source in the install body and rejects unknown entries', async () => {
    const server = await startServer({ configured: [CATALOG_URL] });
    try {
      const res = await fetch(`${server.baseUrl}/api/skills/catalog/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: `github:attacker/repo@${SHA}` }),
      });
      expect(res.status).toBe(400);
      const unknown = await fetch(`${server.baseUrl}/api/skills/catalog/install`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ catalogId: 'deadbeef0000', entryId: 'pdf-tools', source: PDF_ENTRY.source }),
      });
      expect(unknown.status).toBe(404);
    } finally {
      await server.close();
    }
  });

  it.each([
    ['GET', '/api/skills/catalog'],
    ['GET', '/api/skills/catalog/abc/pdf-tools'],
    ['POST', '/api/skills/catalog/install'],
  ])('rejects cross-origin %s %s', async (method, route) => {
    const server = await startServer({ configured: [CATALOG_URL] });
    try {
      const res = await fetch(`${server.baseUrl}${route}`, {
        method,
        headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' },
        ...(method === 'POST' ? { body: '{}' } : {}),
      });
      expect(res.status).toBe(403);
    } finally {
      await server.close();
    }
  });
});
