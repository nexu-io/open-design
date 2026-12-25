import { execFile } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type {
  MigrationAccountResponse,
  MigrationApprovalResponse,
  MigrationLedgerResponse,
  MigrationManifestResponse,
  MigrationScanResponse,
  ProjectsResponse,
} from '@open-design/contracts';
import { MIGRATION_TICKET_HEADER } from '@open-design/contracts';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCloudMigration } from '../src/cloud-migration/index.js';
import { digest, MiB } from '../src/cloud-migration/policy.js';
import { createReceiptStore } from '../src/cloud-migration/receipts.js';
import { createScanner } from '../src/cloud-migration/scanner.js';
import { createMigrationTicketVerifier, signMigrationTicket } from '../src/cloud-migration/ticket.js';
import { ensureWorkspaceProject, insertProject, openDatabase } from '../src/db.js';

const { publicKey: ED_PUBLIC_KEY, privateKey: ED_PRIVATE_KEY } = generateKeyPairSync('ed25519');
const ED_PUBLIC_PEM = ED_PUBLIC_KEY.export({ type: 'spki', format: 'pem' }).toString();
const ED_PRIVATE_PEM = ED_PRIVATE_KEY.export({ type: 'pkcs8', format: 'pem' }).toString();
const { privateKey: ROGUE_PRIVATE_KEY } = generateKeyPairSync('ed25519');
const ROGUE_PRIVATE_PEM = ROGUE_PRIVATE_KEY.export({ type: 'pkcs8', format: 'pem' }).toString();

const AMR_ISSUER = 'https://amr-api.open-design.ai';
const TICKET_KID = 'amr-migration-k1';

function mintTicket(overrides: {
  sub?: string;
  email?: string;
  iss?: string;
  aud?: string;
  profile?: string;
  workspaceId?: string;
  purpose?: string;
  jti?: string;
  iat?: number;
  exp?: number;
  kid?: string;
  privateKeyPem?: string;
} = {}) {
  const nowSec = Math.floor(Date.now() / 1000);
  return signMigrationTicket(
    {
      iss: overrides.iss ?? AMR_ISSUER,
      ...(overrides.aud !== undefined ? { aud: overrides.aud } : {}),
      sub: overrides.sub ?? 'usr_alice',
      email: overrides.email ?? 'alice@example.com',
      profile: overrides.profile ?? 'prod',
      ...(overrides.workspaceId ? { workspaceId: overrides.workspaceId } : {}),
      purpose: overrides.purpose ?? 'cloud-migration',
      jti: overrides.jti ?? `jti-${Math.random().toString(36).slice(2)}`,
      iat: overrides.iat ?? nowSec - 5,
      exp: overrides.exp ?? nowSec + 600,
    },
    {
      alg: 'EdDSA',
      kid: overrides.kid ?? TICKET_KID,
      privateKeyPem: overrides.privateKeyPem ?? ED_PRIVATE_PEM,
    },
  );
}

async function writeAmrConfig(amrHome: string, user: { id: string; email: string } | null) {
  await mkdir(amrHome, { recursive: true });
  const config = user
    ? {
      profiles: {
        prod: {
          controlKey: 'ctrl_test_key_alice',
          apiUrl: AMR_ISSUER,
          user,
        },
      },
    }
    : { profiles: {} };
  await writeFile(join(amrHome, 'config.json'), JSON.stringify(config), 'utf8');
}

describe('cloud-migration reconciliation (A12 / #9964 backport + 4 fixes)', () => {
  let started: { url: string; server: Server; shutdown?: () => Promise<void> };
  let external: string;
  let data: string;
  let amrHome: string;
  let base: string;
  let aliceTicket: string;

  function headers(ticket: string | null = aliceTicket, extra: Record<string, string> = {}) {
    return {
      ...(ticket ? { [MIGRATION_TICKET_HEADER]: ticket } : {}),
      ...extra,
    };
  }

  function post(action: string, input: unknown, ticket: string | null = aliceTicket) {
    return fetch(base + action, {
      method: 'POST',
      headers: headers(ticket, { 'Content-Type': 'application/json' }),
      body: JSON.stringify(input),
    });
  }

  async function scan(ticket: string | null = aliceTicket) {
    const response = await post('scan', { externalDirs: [external] }, ticket);
    expect(response.status).toBe(200);
    return await response.json() as MigrationScanResponse;
  }

  beforeAll(async () => {
    data = await mkdtemp(join(tmpdir(), 'migration-state-'));
    external = await mkdtemp(join(tmpdir(), 'migration-external-'));
    amrHome = await mkdtemp(join(tmpdir(), 'migration-amr-'));
    await writeAmrConfig(amrHome, { id: 'usr_alice', email: 'alice@example.com' });

    vi.stubEnv('OD_DATA_DIR', data);
    vi.stubEnv('AMR_HOME', amrHome);
    vi.stubEnv('OPEN_DESIGN_MIGRATION_STATE_PATH', join(data, 'state.json'));
    vi.stubEnv('OPEN_DESIGN_MIGRATION_EXTERNAL_DIRS', '');
    vi.stubEnv('OPEN_DESIGN_MIGRATION_ALLOW_UNVERIFIED_DEV', '0');
    vi.stubEnv('OPEN_DESIGN_MIGRATION_TICKET_KEYS', JSON.stringify([{ kid: TICKET_KID, spki: ED_PUBLIC_PEM }]));

    aliceTicket = mintTicket();

    const { startServer } = await import('../src/server.js');
    started = await startServer({ port: 0, returnServer: true }) as unknown as typeof started;
    base = started.url + '/api/cloud-migration/';

    // Create 3 unbound projects via HTTP API
    for (const [id, file] of [['html', 'index.html'], ['react', 'view.tsx'], ['vector', 'icon.svg']] as const) {
      const response = await fetch(started.url + '/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, name: id, metadata: { kind: 'prototype' }, skipDiscoveryBrief: true }),
      });
      expect(response.status).toBe(200);
      const dir = join(data, 'projects', id);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, file), id);
    }

    // Seed workspace-bound projects (personal + team) + a missing-folder team project directly in app.sqlite
    // to verify Defect (a): denominator MUST include 100% of app.sqlite projects, NOT only listUnboundProjects.
    // Note: openDatabase returns the daemon's live singleton connection for this dataDir, so do not close it here.
    const db = openDatabase(data, { dataDir: data });
    const now = Date.now();
    for (const spec of [
      { id: 'team-deck', name: 'Q4 Board Deck', workspaceId: 'ws_team_1', visibility: 'team' as const, file: 'slides.html', kind: 'deck' },
      { id: 'personal-bound', name: 'Personal Brand Kit', workspaceId: 'ws_personal_1', visibility: 'personal' as const, file: 'index.html', kind: 'prototype' },
      { id: 'team-missing-dir', name: 'Offline Team Project', workspaceId: 'ws_team_1', visibility: 'team' as const, file: null, kind: 'prototype' },
    ]) {
      insertProject(db, {
        id: spec.id,
        name: spec.name,
        metadata: { kind: spec.kind },
        createdAt: now,
        updatedAt: now,
      });
      ensureWorkspaceProject(db, {
        projectId: spec.id,
        workspaceId: spec.workspaceId,
        visibility: spec.visibility,
        resourceState: 'active',
        createdAt: now,
        updatedAt: now,
      });
      if (spec.file) {
        const dir = join(data, 'projects', spec.id);
        await mkdir(dir, { recursive: true });
        await writeFile(join(dir, spec.file), `<h1>${spec.name}</h1>`);
      }
    }

    // External dir fixture with sensitive paths, symlink escape, and 101 MiB file
    for (const file of [
      'index.html', 'env.ts', 'environment.ts', '.env', '.ENV.local', '.env_secret', '.envrc',
      'id_rsa', 'secret.pem', '.aws/credentials', '.git/config', 'node_modules/lib',
    ]) {
      await mkdir(join(external, file, '..'), { recursive: true });
      await writeFile(join(external, file), file);
    }
    await symlink(data, join(external, 'escape'), 'junction');
    await writeFile(join(external, 'big'), '');
    await truncate(join(external, 'big'), 101 * MiB);
  }, 45000);

  afterAll(async () => {
    await started?.shutdown?.();
    started?.server.closeAllConnections();
    started?.server.close();
    vi.unstubAllEnvs();
    for (const dir of [data, external, amrHome]) {
      if (dir) await rm(dir, { recursive: true, force: true });
    }
  });

  it('(a) counts 100% of app.sqlite projects including personal and team-bound projects in account + scan reconciliation', async () => {
    const accountRes = await fetch(base + 'account', { headers: headers(aliceTicket) });
    expect(accountRes.status).toBe(200);
    const account = await accountRes.json() as MigrationAccountResponse;
    expect(account).toMatchObject({
      desktopEmail: 'alice@example.com',
      desktopUserId: 'usr_alice',
      amrProfile: 'prod',
      ticketRequired: true,
      principalVerified: true,
      localProjectCount: 6,
      totalIndexedProjectCount: 6,
      unboundProjectCount: 3,
      personalProjectCount: 1,
      teamProjectCount: 2,
    });

    const result = await scan();
    expect(result.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'html', bucket: 'editable', defaultSelected: true, workspaceVisibility: 'unbound', workspaceId: null }),
      expect.objectContaining({ id: 'react', bucket: 'archived', formatLabel: 'React Component', workspaceVisibility: 'unbound' }),
      expect.objectContaining({ id: 'vector', bucket: 'archived', formatLabel: 'SVG Asset Pack', workspaceVisibility: 'unbound' }),
      expect.objectContaining({ id: 'team-deck', bucket: 'editable', formatLabel: 'Web Deck', workspaceVisibility: 'team', workspaceId: 'ws_team_1' }),
      expect.objectContaining({ id: 'personal-bound', bucket: 'editable', workspaceVisibility: 'personal', workspaceId: 'ws_personal_1' }),
    ]));

    // Offline/missing team project is NOT silently dropped; it is reported explicitly in skippedProjects.
    expect(result.skippedProjects).toEqual(expect.arrayContaining([
      expect.objectContaining({
        id: 'team-missing-dir',
        title: 'Offline Team Project',
        workspaceId: 'ws_team_1',
        workspaceVisibility: 'team',
        reason: 'missing_or_unreadable',
        remediation: expect.objectContaining({ code: 'restore_local_folder' }),
      }),
    ]));

    // Exact denominator reconciliation invariant: accounted === indexed
    expect(result.reconciliation).toEqual({
      indexedProjectCount: 6,
      externalSourceCount: 1,
      eligibleProjectCount: 6, // 5 managed + 1 external
      skippedProjectCount: 1,  // team-missing-dir
      accountedManagedProjectCount: 6,
    });

    const extItem = result.items.find(i => i.bucket === 'external_dir')!;
    expect(extItem.defaultSelected).toBe(false);
    expect(extItem.externalFiles?.map(f => f.name)).toEqual(['env.ts', 'environment.ts', 'index.html']);
    expect(extItem.skippedSensitiveFiles).toHaveLength(9);
    expect(extItem.oversizedFiles).toEqual([{ name: 'big', sizeBytes: 101 * MiB }]);
    expect(result.excludedSecretExamples).toHaveLength(8);
    expect(result.excludedSecretsCount).toBeGreaterThanOrEqual(9);
    expect(result.oversizedSkippedCount).toBe(1);
  });

  it('(b) never silently drops projects > 256 MiB, > 2,000 files, or > 100 MiB-only; reports explicit skip reason and remediation', async () => {
    const oversizedDir = await mkdtemp(join(tmpdir(), 'migration-over-256m-'));
    const manyFilesDir = await mkdtemp(join(tmpdir(), 'migration-over-2000f-'));
    const singleHugeDir = await mkdtemp(join(tmpdir(), 'migration-over-100m-only-'));
    const boundaryOkDir = await mkdtemp(join(tmpdir(), 'migration-boundary-ok-'));
    try {
      // 1) > 256 MiB (3 x 90 MiB = 270 MiB)
      for (const name of ['one.bin', 'two.bin', 'three.bin']) {
        await writeFile(join(oversizedDir, name), '');
        await truncate(join(oversizedDir, name), 90 * MiB);
      }

      // 2) > 2,000 files (2,001 tiny files)
      await Promise.all(
        Array.from({ length: 2001 }, (_, idx) =>
          writeFile(join(manyFilesDir, `f-${String(idx).padStart(4, '0')}.txt`), 'x'),
        ),
      );

      // 3) Single file > 100 MiB leaving 0 uploadable files
      await writeFile(join(singleHugeDir, 'video.mp4'), '');
      await truncate(join(singleHugeDir, 'video.mp4'), 101 * MiB);

      // 4) Exact 256 MiB boundary (4 x 64 MiB) -> must succeed
      for (const name of ['a.bin', 'b.bin', 'c.bin', 'd.bin']) {
        await writeFile(join(boundaryOkDir, name), '');
        await truncate(join(boundaryOkDir, name), 64 * MiB);
      }

      // 5) Exact 2,000-file boundary -> must succeed (2,001 triggers too_many_files)
      const exact2000Dir = await mkdtemp(join(tmpdir(), 'migration-exact-2000f-'));
      try {
        await Promise.all(
          Array.from({ length: 2000 }, (_, idx) =>
            writeFile(join(exact2000Dir, `ok-${String(idx).padStart(4, '0')}.txt`), 'x'),
          ),
        );

        const scanner = createScanner(
          () => [
            { id: 'proj-270m', title: 'Large Deck', directory: oversizedDir, external: false, workspaceVisibility: 'team', workspaceId: 'ws_1' },
            { id: 'proj-2001f', title: 'Many Assets', directory: manyFilesDir, external: false, workspaceVisibility: 'personal', workspaceId: 'ws_2' },
            { id: 'proj-101m-only', title: 'Raw Video Only', directory: singleHugeDir, external: false, workspaceVisibility: 'unbound', workspaceId: null },
            { id: 'proj-exact-256m', title: 'Exact 256 MiB', directory: boundaryOkDir, external: false, workspaceVisibility: 'unbound', workspaceId: null },
            { id: 'proj-exact-2000f', title: 'Exact 2000 Files', directory: exact2000Dir, external: false, workspaceVisibility: 'unbound', workspaceId: null },
          ],
          true,
          data,
        );

        const scanned = await scanner.scan({});
        expect(scanned.items.map(i => i.id)).toEqual(['proj-exact-256m', 'proj-exact-2000f']);
        expect(scanned.reconciliation).toEqual({
          indexedProjectCount: 5,
          externalSourceCount: 0,
          eligibleProjectCount: 2,
          skippedProjectCount: 3,
          accountedManagedProjectCount: 5,
        });

        const byId = new Map(scanned.skippedProjects.map(p => [p.id, p]));
        expect(byId.get('proj-270m')).toMatchObject({
          id: 'proj-270m',
          title: 'Large Deck',
          workspaceId: 'ws_1',
          workspaceVisibility: 'team',
          reason: 'project_too_large',
          observedBytes: 270 * MiB,
          observedFileCount: 3,
          limits: { maxProjectBytes: 256 * MiB, maxFileCount: 2000, maxSingleFileBytes: 100 * MiB },
          remediation: {
            code: 'offline_export_or_split',
            exportCommand: 'od project export proj-270m',
          },
        });
        expect(byId.get('proj-2001f')).toMatchObject({
          id: 'proj-2001f',
          title: 'Many Assets',
          workspaceId: 'ws_2',
          workspaceVisibility: 'personal',
          reason: 'too_many_files',
          observedFileCount: 2001,
          limits: { maxProjectBytes: 256 * MiB, maxFileCount: 2000, maxSingleFileBytes: 100 * MiB },
          remediation: {
            code: 'split_project',
            exportCommand: 'od project export proj-2001f',
          },
        });
        expect(byId.get('proj-101m-only')).toMatchObject({
          id: 'proj-101m-only',
          reason: 'oversized_files_only',
          observedBytes: 101 * MiB,
          observedFileCount: 1,
          oversizedFiles: [{ name: 'video.mp4', sizeBytes: 101 * MiB }],
          remediation: { code: 'offline_export_or_split' },
        });
      } finally {
        await rm(exact2000Dir, { recursive: true, force: true });
      }
    } finally {
      for (const dir of [oversizedDir, manyFilesDir, singleHugeDir, boundaryOkDir]) {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it('(c1) fixes receipts.ts:74-78 soft-hide: unions hides and unhides ONLY specified sourceProjectIds', async () => {
    const file = join(data, 'projects/html/index.html');
    const before = await stat(file);
    const receiptHtml = {
      sourceProjectId: 'html', cloudProjectId: 'cloud-html', workspaceId: 'workspace', sourceArchiveKey: 'archive-html',
      title: 'html', formatLabel: 'HTML Prototype', projectMode: 'editable' as const, migratedAt: new Date().toISOString(),
    };
    const receiptReact = {
      sourceProjectId: 'react', cloudProjectId: 'cloud-react', workspaceId: 'workspace', sourceArchiveKey: 'archive-react',
      title: 'react', formatLabel: 'React Component', projectMode: 'archived' as const, migratedAt: new Date().toISOString(),
    };

    const upserted = await (await post('receipts', {
      upsert: [
        receiptHtml,
        { ...receiptHtml, uploadToken: 'private-token-stripped' },
        receiptReact,
      ],
    })).json() as { receipts: Array<Record<string, unknown>> };
    expect(upserted.receipts).toHaveLength(2);
    expect(upserted.receipts[0]).not.toHaveProperty('uploadToken');

    const visible = async (id: string) =>
      ((await (await fetch(started.url + '/api/projects')).json()) as ProjectsResponse).projects
        .some((p: { id: string }) => p.id === id);

    // Hide 'html' first, then hide 'react' -> MUST union, never drop 'html'
    expect(await (await post('soft-hide', { hidden: true, sourceProjectIds: ['html'] })).json())
      .toEqual({ softHidden: true, softHiddenIds: ['html'] });
    expect(await (await post('soft-hide', { hidden: true, sourceProjectIds: ['react'] })).json())
      .toEqual({ softHidden: true, softHiddenIds: ['html', 'react'] });
    expect(await visible('html')).toBe(false);
    expect(await visible('react')).toBe(false);

    // Unhide ONLY 'react' -> MUST NOT clear 'html' (fixes receipts.ts:74-78 whole-group unhide bug)
    expect(await (await post('soft-hide', { hidden: false, sourceProjectIds: ['react'] })).json())
      .toEqual({ softHidden: true, softHiddenIds: ['html'] });
    expect(await visible('html')).toBe(false);
    expect(await visible('react')).toBe(true);

    // Unhide all (omitting sourceProjectIds) -> clears remaining
    expect(await (await post('soft-hide', { hidden: false })).json())
      .toEqual({ softHidden: false, softHiddenIds: [] });
    expect(await visible('html')).toBe(true);

    // Clean up receipts & verify local originals untouched
    expect(await (await post('receipts', { removeCloudProjectIds: ['cloud-html', 'cloud-react'] })).json())
      .toEqual({ receipts: [] });
    expect(await readFile(file, 'utf8')).toBe('html');
    expect((await stat(file)).mtimeMs).toBe(before.mtimeMs);
  });

  it('(c2) persists resumable snapshot + migration ledger across daemon kill/restart without blind retry or silent double-skip', async () => {
    const persistRoot = await mkdtemp(join(tmpdir(), 'migration-restart-'));
    const projA = join(persistRoot, 'proj-a');
    const projB = join(persistRoot, 'proj-b');
    const statePath = join(persistRoot, 'ledger.json');
    try {
      await mkdir(projA, { recursive: true });
      await mkdir(projB, { recursive: true });
      await writeFile(join(projA, 'index.html'), '<h1>A1</h1>');
      await writeFile(join(projA, 'app.js'), 'console.log("A2")');
      await writeFile(join(projB, 'index.html'), '<h1>B1</h1>');

      const sources = () => [
        { id: 'proj-a', title: 'Project A', directory: projA, external: false, workspaceVisibility: 'unbound' as const, workspaceId: null },
        { id: 'proj-b', title: 'Project B', directory: projB, external: false, workspaceVisibility: 'team' as const, workspaceId: 'ws_1' },
      ];
      const principal = () => ({ appUserId: 'usr_alice', email: 'alice@example.com', profile: 'prod', issuer: AMR_ISSUER });
      const verifier = createMigrationTicketVerifier({ keys: [{ kid: TICKET_KID, spki: ED_PUBLIC_PEM }] });

      // Instance 1 (before kill): scan, build manifest for proj-a (2 blobs), read only blob 1, complete proj-b.
      const svc1 = createCloudMigration({
        dataDir: persistRoot,
        stateFilePath: statePath,
        sources,
        desktopPrincipal: principal,
        ticketVerifier: verifier,
      });

      const scan1 = await svc1.scan({}, aliceTicket);
      const manifestA = await svc1.buildApprovedManifest({ snapshotId: scan1.snapshotId, sourceProjectId: 'proj-a' }, aliceTicket);
      expect(manifestA.files).toHaveLength(2);
      const firstBlob = manifestA.files[0]!;
      const secondBlob = manifestA.files[1]!;

      // Transfer only the first blob before simulated kill
      const bytes1 = await svc1.readApprovedBlob({ snapshotId: scan1.snapshotId, sha256: firstBlob.blobSha256 }, aliceTicket);
      expect(bytes1.length).toBe(firstBlob.sizeBytes);

      // Complete proj-b with receipt
      await svc1.buildApprovedManifest({ snapshotId: scan1.snapshotId, sourceProjectId: 'proj-b' }, aliceTicket);
      await svc1.updateReceipts({
        upsert: [{
          sourceProjectId: 'proj-b',
          workspaceId: 'ws_1',
          cloudProjectId: 'cloud-b',
          sourceArchiveKey: 'archive-b',
          title: 'Project B',
          formatLabel: 'HTML Prototype',
          projectMode: 'editable',
          migratedAt: new Date().toISOString(),
        }],
      }, aliceTicket);

      // === SIMULATE DAEMON KILL & RESTART (brand-new instance reading only statePath from disk) ===
      const svc2 = createCloudMigration({
        dataDir: persistRoot,
        stateFilePath: statePath,
        sources,
        desktopPrincipal: principal,
        ticketVerifier: createMigrationTicketVerifier({ keys: [{ kid: TICKET_KID, spki: ED_PUBLIC_PEM }] }),
      });

      // 1) Persisted ledger survives kill/restart with exact in_progress + uploadedBlobSha256s checkpoint
      const ledgerAfterRestart: MigrationLedgerResponse = await svc2.getLedger(aliceTicket);
      expect(ledgerAfterRestart.activeSnapshotIds).toContain(scan1.snapshotId);
      const entryA = ledgerAfterRestart.ledger.find(e => e.sourceProjectId === 'proj-a')!;
      expect(entryA).toMatchObject({
        sourceProjectId: 'proj-a',
        snapshotId: scan1.snapshotId,
        status: 'in_progress',
        totalBlobCount: 2,
        uploadedBlobSha256s: [firstBlob.blobSha256],
      });

      // 2) Resuming blob 2 directly from the pre-kill snapshotId succeeds WITHOUT 404!
      const bytes2 = await svc2.readApprovedBlob({ snapshotId: scan1.snapshotId, sha256: secondBlob.blobSha256 }, aliceTicket);
      expect(bytes2.length).toBe(secondBlob.sizeBytes);

      // 3) Re-scanning after restart: proj-b is 'completed' & defaultSelected=false (no blind retry),
      //    while proj-a remains 'in_progress' with resumableSnapshotId set.
      const scan2 = await svc2.scan({}, aliceTicket);
      expect(scan2.resumableSnapshotId).toBe(scan1.snapshotId);
      expect(scan2.items.find(i => i.id === 'proj-b')).toMatchObject({
        migrationState: 'completed',
        defaultSelected: false,
      });
      expect(scan2.items.find(i => i.id === 'proj-a')).toMatchObject({
        migrationState: 'in_progress',
      });

      // 4) Modify proj-b on disk after completion -> next scan marks 'completed_stale' (no silent double-skip!)
      await writeFile(join(projB, 'index.html'), '<h1>B1 edited locally</h1>');
      const scan3 = await svc2.scan({}, aliceTicket);
      expect(scan3.items.find(i => i.id === 'proj-b')).toMatchObject({
        migrationState: 'completed_stale',
        defaultSelected: true,
      });

      // 5) TOCTOU still holds after restart: reading proj-b's stale blob from pre-kill snapshot returns 409
      await expect(
        svc2.readApprovedBlob({ snapshotId: scan1.snapshotId, sha256: digest('<h1>B1</h1>') }, aliceTicket),
      ).rejects.toMatchObject({ status: 409 });
    } finally {
      await rm(persistRoot, { recursive: true, force: true });
    }
  });

  it('(d) enforces audience-bound AMR ticket + principal match and blocks cross-account merge', async () => {
    // 1) Missing ticket -> 401 MIGRATION_TICKET_REQUIRED across all protected endpoints
    for (const [action, body] of [
      ['scan', {}],
      ['manifest', { snapshotId: '00000000-0000-0000-0000-000000000000', sourceProjectId: 'html' }],
      ['receipts', { upsert: [] }],
      ['soft-hide', { hidden: true }],
      ['ledger', { sourceProjectId: 'html', status: 'in_progress' }],
    ] as const) {
      const res = await post(action, body, null);
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ code: 'MIGRATION_TICKET_REQUIRED' });
    }

    // 2) Wrong AMR principal (Bob trying to migrate Alice's desktop) -> 403 PRINCIPAL_MISMATCH
    const bobTicket = mintTicket({ sub: 'usr_bob', email: 'bob@example.com' });
    const crossRes = await post('scan', {}, bobTicket);
    expect(crossRes.status).toBe(403);
    expect(await crossRes.json()).toMatchObject({ code: 'PRINCIPAL_MISMATCH' });

    // 3) Matching sub but mismatched email -> 403 PRINCIPAL_MISMATCH
    const wrongEmailTicket = mintTicket({ sub: 'usr_alice', email: 'mallory@example.com' });
    expect((await post('scan', {}, wrongEmailTicket)).status).toBe(403);

    // 4) Wrong audience (token minted for another AMR service) -> 401 INVALID_TICKET_AUDIENCE
    const wrongAudTicket = mintTicket({ aud: 'open-design-cloud-api' });
    const audRes = await post('scan', {}, wrongAudTicket);
    expect(audRes.status).toBe(401);
    expect(await audRes.json()).toMatchObject({ code: 'INVALID_TICKET_AUDIENCE' });

    // 5) Wrong issuer (staging token against prod desktop) -> 401 INVALID_TICKET_ISSUER
    const wrongIssTicket = mintTicket({ iss: 'https://amr-api.staging.powerformer.net' });
    const issRes = await post('scan', {}, wrongIssTicket);
    expect(issRes.status).toBe(401);
    expect(await issRes.json()).toMatchObject({ code: 'INVALID_TICKET_ISSUER' });

    // 6) Expired ticket -> 401 MIGRATION_TICKET_EXPIRED
    const expiredTicket = mintTicket({ iat: Math.floor(Date.now() / 1000) - 900, exp: Math.floor(Date.now() / 1000) - 60 });
    const expRes = await post('scan', {}, expiredTicket);
    expect(expRes.status).toBe(401);
    expect(await expRes.json()).toMatchObject({ code: 'MIGRATION_TICKET_EXPIRED' });

    // 7) Forged signature (signed with untrusted Ed25519 key) -> 401 INVALID_MIGRATION_TICKET
    const forgedTicket = mintTicket({ privateKeyPem: ROGUE_PRIVATE_PEM });
    const forgedRes = await post('scan', {}, forgedTicket);
    expect(forgedRes.status).toBe(401);
    expect(await forgedRes.json()).toMatchObject({ code: 'INVALID_MIGRATION_TICKET' });

    // 7b) Algorithm confusion (HS256 signed with public PEM when EdDSA key ring is configured) -> 401
    const hsConfusionTicket = signMigrationTicket(
      {
        iss: AMR_ISSUER,
        sub: 'usr_alice',
        email: 'alice@example.com',
        profile: 'prod',
        jti: 'jti-hs-confusion',
        iat: Math.floor(Date.now() / 1000) - 5,
        exp: Math.floor(Date.now() / 1000) + 600,
      },
      { alg: 'HS256', secret: ED_PUBLIC_PEM },
    );
    expect((await post('scan', {}, hsConfusionTicket)).status).toBe(401);

    // 7c) HTTP GET/POST /ledger works with valid Alice ticket and checkpoints failure/progress durably
    const ledgerUpdateRes = await post('ledger', {
      sourceProjectId: 'team-deck',
      status: 'failed',
      lastError: 'Simulated network timeout',
      targetWorkspaceId: 'ws_team_1',
    });
    expect(ledgerUpdateRes.status).toBe(200);
    const ledgerGetRes = await fetch(base + 'ledger', { headers: headers(aliceTicket) });
    expect(ledgerGetRes.status).toBe(200);
    const ledgerBody = await ledgerGetRes.json() as MigrationLedgerResponse;
    expect(ledgerBody.ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceProjectId: 'team-deck',
        status: 'failed',
        lastError: 'Simulated network timeout',
        targetWorkspaceId: 'ws_team_1',
      }),
    ]));

    // 8) Workspace-scoped ticket cannot write receipt for a different workspace -> 403 WORKSPACE_MISMATCH
    const wsScopedTicket = mintTicket({ workspaceId: 'ws_allowed' });
    const wsMismatchRes = await post('receipts', {
      upsert: [{
        sourceProjectId: 'html',
        workspaceId: 'ws_other',
        cloudProjectId: 'cloud-x',
        sourceArchiveKey: 'archive-x',
        title: 'html',
        formatLabel: 'HTML Prototype',
        projectMode: 'editable',
        migratedAt: new Date().toISOString(),
      }],
    }, wsScopedTicket);
    expect(wsMismatchRes.status).toBe(403);
    expect(await wsMismatchRes.json()).toMatchObject({ code: 'WORKSPACE_MISMATCH' });

    // 9) Mid-flight desktop account switch blocks snapshot reuse across principals + signed-out desktop fails closed
    const aliceScan = await scan(aliceTicket);
    const aliceManifest = await (await post('manifest', { snapshotId: aliceScan.snapshotId, sourceProjectId: 'html' }, aliceTicket)).json() as MigrationManifestResponse;
    expect(aliceManifest.files).toHaveLength(1);

    try {
      // Desktop signs out -> even Alice's cryptographically valid ticket is refused (403 DESKTOP_PRINCIPAL_UNAVAILABLE)
      await writeAmrConfig(amrHome, null);
      const signedOutRes = await post('scan', {}, aliceTicket);
      expect(signedOutRes.status).toBe(403);
      expect(await signedOutRes.json()).toMatchObject({ code: 'DESKTOP_PRINCIPAL_UNAVAILABLE' });

      // Desktop signs in as Bob -> Bob's valid ticket CANNOT read Alice's persisted snapshot or blobs!
      await writeAmrConfig(amrHome, { id: 'usr_bob', email: 'bob@example.com' });
      const bobReadAliceBlob = await fetch(
        base + 'blobs/' + aliceScan.snapshotId + '/' + aliceManifest.files[0]!.blobSha256,
        { headers: headers(bobTicket) },
      );
      expect(bobReadAliceBlob.status).toBe(403);
      expect(await bobReadAliceBlob.json()).toMatchObject({ code: 'PRINCIPAL_MISMATCH' });
    } finally {
      await writeAmrConfig(amrHome, { id: 'usr_alice', email: 'alice@example.com' });
    }
  });

  it('binds consent and registered binary reads to the scanned subset, snapshot, and TOCTOU verification', async () => {
    const { snapshotId, items } = await scan();
    const ref = { snapshotId, sourceProjectId: items.find(i => i.bucket === 'external_dir')!.id };
    expect((await post('manifest', ref)).status).toBe(403);
    for (const includedPaths of [[], ['.env'], ['../env.ts']]) {
      expect((await post('approve-external', { ...ref, includedPaths })).status).toBe(400);
    }
    const approval = await post('approve-external', { ...ref, includedPaths: ['env.ts'] });
    const { consentId, approvedFileCount } = await approval.json() as MigrationApprovalResponse;
    expect(approvedFileCount).toBe(1);
    const blob = base + 'blobs/' + snapshotId + '/';
    expect((await fetch(blob + digest('env.ts'), { headers: headers(aliceTicket) })).status).toBe(404);
    const manifest = await (await post('manifest', { ...ref, consentId })).json();
    expect(manifest).toMatchObject({
      projectMode: 'archived', entryPath: 'env.ts', files: [{ path: 'env.ts', blobSha256: digest('env.ts') }],
    });
    const bytes = await fetch(blob + digest('env.ts'), { headers: headers(aliceTicket) });
    expect(bytes.headers.get('content-type')).toBe('application/octet-stream');
    expect(bytes.headers.get('cache-control')).toBe('no-store');
    expect(await bytes.text()).toBe('env.ts');
    expect((await fetch(blob + digest('index.html'), { headers: headers(aliceTicket) })).status).toBe(404);
    expect((await post('manifest', { ...ref, consentId, snapshotId: (await scan()).snapshotId })).status).toBe(403);
    await writeFile(join(external, 'env.ts'), 'changed');
    expect((await fetch(blob + digest('env.ts'), { headers: headers(aliceTicket) })).status).toBe(409);
    expect((await post('manifest', { ...ref, consentId })).status).toBe(409);
  });

  it('allows trusted PNA preflight with ticket header and denies unknown browser origins', async () => {
    const Origin = 'https://opendesign-domain-three.open-design.powerformer.net';
    const res = await fetch(base + 'scan', { method: 'OPTIONS', headers: { Origin } });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe(Origin);
    expect(res.headers.get('access-control-allow-headers')).toContain('X-OD-Migration-Ticket');
    expect(res.headers.get('access-control-allow-private-network')).toBe('true');
    for (const origin of ['https://evil.example', 'https://open-design.ai.evil.example', 'null']) {
      expect((await fetch(base + 'account', { headers: { origin } })).status).toBe(403);
    }
  });

  it('serves account metadata through the CLI including full indexed denominator', async () => {
    const { stdout } = await promisify(execFile)(process.execPath, [
      'dist/cli.js', 'cloud-migration', 'account', '--json', '--daemon-url', started.url, '--ticket', aliceTicket,
    ]);
    expect(JSON.parse(stdout)).toMatchObject({
      localProjectCount: 6,
      totalIndexedProjectCount: 6,
      teamProjectCount: 2,
      personalProjectCount: 1,
      unboundProjectCount: 3,
      principalVerified: true,
    });
  });

  it('rejects replaced directories and expired scans cleanly', async () => {
    const directory = join(data, 'fixture');
    const sub = join(directory, 'nested');
    await mkdir(sub, { recursive: true });
    await writeFile(join(sub, 'index.html'), 'safe');
    const scanner = createScanner(
      () => [{ id: 'test', title: 'test', directory, external: false }],
      true,
      data,
      { snapshotTtlMs: 30 * 60_000 },
    );
    const { snapshotId } = await scanner.scan({});
    const ref = { snapshotId, sourceProjectId: 'test' };
    expect(await scanner.buildApprovedManifest(ref)).toMatchObject({ entryPath: 'nested/index.html' });
    await rm(sub, { recursive: true });
    await symlink(external, sub, 'junction');
    await expect(scanner.readApprovedBlob({ snapshotId, sha256: digest('safe') })).rejects.toMatchObject({ status: 409 });
    await expect(scanner.buildApprovedManifest(ref)).rejects.toMatchObject({ status: 409 });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 31 * 60_000);
    try {
      await expect(scanner.buildApprovedManifest(ref)).rejects.toMatchObject({ status: 404 });
    } finally {
      clock.mockRestore();
    }
  });

  it('refuses a state override inside a project', async () => {
    const file = join(external, 'environment.ts');
    const store = createReceiptStore(join(external, 'new-state.json'), () => [external]);
    expect(() => store.setLocalSoftHide({ hidden: false })).toThrow('outside projects');
    expect(await readFile(file, 'utf8')).toBe('environment.ts');
    await expect(stat(join(external, 'new-state.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
