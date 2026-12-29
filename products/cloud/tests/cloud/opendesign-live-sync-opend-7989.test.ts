import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { OpenDesignHttpClient } from '../../src/services/opendesign-http-client.ts';
import type { PilotTurnClaims } from '../../src/auth/pilot-turn-token.ts';
import type { ChatProjectRecord } from '../../src/contracts/agent-chat-projects.ts';

interface FakeRemoteFile {
  path: string;
  content: Buffer;
  sha256: string;
}

interface FakeRemoteVersion {
  id: string;
  number: number;
  label: string;
  source: string;
  createdAt: number;
  summary: string | null;
  prompt: string | null;
  restoredFrom: string | null;
  entry: string;
  revision: string;
  files: Array<{ path: string; sha256: string; size: number }>;
}

/**
 * In-memory Contract 2 HTTP mock representing opendesign-api + Shelf where Pilot
 * can commit directly to Shelf (advancing `shelfRevision` ahead of PG `headRevision`).
 */
function createMockContract2Fetcher() {
  const projects = new Map<
    string,
    {
      id: string;
      title: string;
      scenario: string;
      entry: string;
      createdAt: number;
      updatedAt: number;
      templateId: string | null;
      designSystemId: string | null;
      trashedAt: number | null;
      shelfProjectId: string;
      headRevision: string;
      currentVersionId: string | null;
      versions: FakeRemoteVersion[];
    }
  >();
  const shelfHead = new Map<string, { revision: number; revisions: Map<string, Map<string, FakeRemoteFile>> }>();
  const receipts = new Map<string, { inputHash: string; result: unknown }>();
  const pilotTurnKeys: Array<string | undefined> = [];
  let snapshotCalls = 0;

  function makeFile(filePath: string, content: Buffer): FakeRemoteFile {
    return { path: filePath, content, sha256: createHash('sha256').update(content).digest('hex') };
  }

  function directShelfCommit(shelfProjectId: string, puts: Array<{ path: string; text: string }>): string {
    const shelf = shelfHead.get(shelfProjectId);
    assert.ok(shelf, `Shelf project ${shelfProjectId} must exist`);
    const prev = shelf.revisions.get(String(shelf.revision));
    const next = new Map(prev);
    for (const p of puts) {
      next.set(p.path, makeFile(p.path, Buffer.from(p.text, 'utf8')));
    }
    shelf.revision += 1;
    shelf.revisions.set(String(shelf.revision), next);
    return String(shelf.revision);
  }

  const fetcher: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const action = new URL(url).pathname.replace(/^\/api\/internal\/design\//, '');
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, any> : {};

    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

    switch (action) {
      case 'receipts/get': {
        const hit = receipts.get(String(body.key));
        return json(hit ? { found: true, inputHash: hit.inputHash, result: hit.result } : { found: false });
      }
      case 'receipts/put': {
        receipts.set(String(body.key), { inputHash: String(body.inputHash), result: body.result });
        return json({ ok: true });
      }
      case 'projects/get': {
        const proj = projects.get(String(body.projectId));
        if (!proj) return json({ project: null, currentVersionId: null, versions: [], comments: [] });
        return json({
          project: {
            id: proj.id,
            title: proj.title,
            scenario: proj.scenario,
            entry: proj.entry,
            createdAt: proj.createdAt,
            updatedAt: proj.updatedAt,
            templateId: proj.templateId,
            designSystemId: proj.designSystemId,
            trashedAt: proj.trashedAt,
            shelfProjectId: proj.shelfProjectId,
            headRevision: proj.headRevision,
            currentVersionId: proj.currentVersionId,
          },
          currentVersionId: proj.currentVersionId,
          versions: proj.versions,
          comments: [],
        });
      }
      case 'projects/create': {
        const p = body.project as Record<string, any>;
        const shelfProjectId = `shelf_${randomUUID().slice(0, 8)}`;
        const initialFiles = new Map<string, FakeRemoteFile>();
        for (const f of (body.files ?? []) as Array<{ path: string; contentBase64: string }>) {
          initialFiles.set(f.path, makeFile(f.path, Buffer.from(f.contentBase64, 'base64')));
        }
        shelfHead.set(shelfProjectId, { revision: 1, revisions: new Map([['1', initialFiles]]) });
        const v1Id = randomUUID();
        const v1: FakeRemoteVersion = {
          id: v1Id,
          number: 1,
          label: 'v1',
          source: 'create',
          createdAt: Date.now(),
          summary: '',
          prompt: null,
          restoredFrom: null,
          entry: p.entry || 'index.html',
          revision: '1',
          files: [...initialFiles.values()].map(f => ({ path: f.path, sha256: f.sha256, size: f.content.byteLength })),
        };
        projects.set(p.id, {
          id: p.id,
          title: p.title,
          scenario: p.scenario,
          entry: p.entry || 'index.html',
          createdAt: p.createdAt,
          updatedAt: p.updatedAt,
          templateId: p.templateId ?? null,
          designSystemId: p.designSystemId ?? null,
          trashedAt: null,
          shelfProjectId,
          headRevision: '1',
          currentVersionId: v1Id,
          versions: [v1],
        });
        return json({ project: { ...p, shelfProjectId, headRevision: '1', currentVersionId: v1Id }, revision: '1', versionId: v1Id });
      }
      case 'projects/save': {
        const p = body.project as Record<string, any>;
        const existing = projects.get(p.id);
        assert.ok(existing);
        existing.title = p.title;
        existing.entry = p.entry;
        existing.updatedAt = p.updatedAt;
        return json({ project: existing });
      }
      case 'projects/files/snapshot': {
        snapshotCalls += 1;
        const proj = projects.get(String(body.projectId));
        assert.ok(proj);
        const shelf = shelfHead.get(proj.shelfProjectId);
        assert.ok(shelf);
        const liveRev = String(shelf.revision);
        const liveFiles = shelf.revisions.get(liveRev)!;
        return json({
          revision: liveRev,
          files: [...liveFiles.values()].map(f => ({
            path: f.path,
            size: f.content.byteLength,
            sha256: f.sha256,
            mime: f.path.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8',
          })),
        });
      }
      case 'projects/files/read': {
        const proj = projects.get(String(body.projectId));
        assert.ok(proj);
        const shelf = shelfHead.get(proj.shelfProjectId);
        assert.ok(shelf);
        const rev = body.revision ? String(body.revision) : String(shelf.revision);
        const file = shelf.revisions.get(rev)?.get(String(body.filePath));
        if (!file) return json({ found: false });
        return json({ found: true, contentBase64: file.content.toString('base64'), contentType: 'text/html; charset=utf-8' });
      }
      case 'projects/versions/add': {
        const proj = projects.get(String(body.projectId));
        assert.ok(proj);
        const ver = body.version as FakeRemoteVersion;
        if (ver.source === 'agent') {
          assert.equal(body.requireCurrent, true);
          pilotTurnKeys.push(body.pilotTurnKey);
        }
        if (!proj.versions.some(v => v.revision === ver.revision)) {
          proj.versions.push(ver);
        }
        if (BigInt(ver.revision) >= BigInt(proj.headRevision)) {
          proj.headRevision = ver.revision;
          proj.currentVersionId = ver.id;
        }
        return json({ ok: true, versionId: ver.id });
      }
      default:
        return json({ error: `Unexpected route ${action}` }, 404);
    }
  };

  return {
    fetcher,
    pilotTurnKeys,
    directShelfCommit,
    getProject: (id: string) => projects.get(id),
    getSnapshotCalls: () => snapshotCalls,
  };
}

test('OPEND-7989: OpenDesignHttpClient + DesignProjects + getDesign(syncAgentChange) sync direct Shelf edits', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'od-7989-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  const mock = createMockContract2Fetcher();
  const client = new OpenDesignHttpClient({
    baseUrl: 'http://opendesign.invalid',
    serviceToken: 'svc-token-7989',
    fetcher: mock.fetcher,
  });
  const workspaceId = randomUUID();
  const userId = randomUUID();
  const stores = client.createStoresForOwner({ workspaceId, userId });
  // Computed specifiers keep `tsc -p tsconfig.cloud.json` from pulling non-strict root modules into strict cloud checks.
  const designProjectsModPath = '../../' + 'design-projects.ts';
  const gameToolsModPath = '../../gateway/cloud/' + 'game-tools.ts';
  const { designProjectsFor } = (await import(designProjectsModPath)) as {
    designProjectsFor: (rootDir: string) => {
      setStores(stores: Record<string, unknown>): void;
      create(input: { requestId: string; scenario: string; title: string }): Promise<{ id: string; revision: string; [key: string]: unknown }>;
      shelfProject(id: string): Promise<string | undefined>;
      recordAgentChange(
        id: string, origin?: string, tracking?: { chatId?: string; turnId?: string; pilotRequestId?: string },
      ): Promise<{ version: unknown; savedVersionId?: string; project: { revision: string; files: unknown[] } }>;
      readRawFile(id: string, rel: string): Promise<{ body: Buffer }>;
    };
  };
  const { createCloudGameTools } = (await import(gameToolsModPath)) as {
    createCloudGameTools: (deps: Record<string, unknown>) => {
      getDesign(claims: PilotTurnClaims, id: string, opts?: { syncAgentChange?: boolean }): Promise<{ revision: string }>;
    };
  };

  const designs = designProjectsFor(dir);
  designs.setStores({ ...stores, local: false });

  // Create initial project (rev 1)
  const created = await designs.create({
    requestId: 'create-7989',
    scenario: 'prototype',
    title: 'Fixture Page',
  });
  const shelfProjectId = await designs.shelfProject(created.id);
  assert.ok(shelfProjectId);
  assert.equal(created.revision, '1');

  // Simulate Pilot committing 6 files directly to Shelf (rev 2)
  const rev2 = mock.directShelfCommit(shelfProjectId, [
    { path: 'index.html', text: '<!doctype html><html><body><h1>Initial Heading</h1></body></html>' },
    { path: 'styles.css', text: 'body { margin: 0; }' },
    { path: 'script.js', text: 'window.__ok = true;' },
    { path: 'fixture.md', text: '# Fixture' },
    { path: 'README.md', text: '# Readme' },
    { path: 'meta.json', text: '{}' },
  ]);
  assert.equal(rev2, '2');

  // files.revision must read live Shelf HEAD ('2'), not stale PG headRevision ('1').
  assert.equal(await stores.files.revision({ ...created, shelfProjectId } as unknown as Parameters<typeof stores.files.revision>[0]), '2');

  // recordAgentChange picks up rev 2 and records v2 in opendesign-api.
  const rec2 = await designs.recordAgentChange(created.id);
  assert.ok(rec2.version, 'recordAgentChange must create v2');
  assert.equal(rec2.project.revision, '2');
  assert.equal(rec2.project.files.length, 6);
  assert.equal(mock.getProject(created.id)?.headRevision, '2');

  // Simulate Pilot editing only h1 directly in Shelf (rev 3) and then calling opendesign_present -> getDesign(syncAgentChange: true).
  const rev3 = mock.directShelfCommit(shelfProjectId, [
    { path: 'index.html', text: '<!doctype html><html><body><h1>Edited H1 Heading</h1></body></html>' },
  ]);
  assert.equal(rev3, '3');

  const mountedProjects: ChatProjectRecord[] = [
    { studio: 'design', projectId: created.id, shelfProjectId, access: 'rw', addedAt: Date.now() },
  ];
  const tools = createCloudGameTools({
    storeFor: async () => ({ directory: dir }),
    shelf: undefined,
    projects: {
      forOwner: () => ({
        list: async () => mountedProjects,
        add: async (_chatId: string, project: Omit<ChatProjectRecord, 'addedAt'>) => ({ ...project, addedAt: Date.now() }),
        remove: async () => {},
      }),
    },
  });

  const claims: PilotTurnClaims = {
    chatId: 'chat-7989',
    turnId: 'turn-7989',
    workspaceId,
    userId,
  };

  // Plain read-only getDesign must NOT advance PG headRevision yet.
  const roRead = await tools.getDesign(claims, created.id);
  assert.equal(roRead.revision, '3');
  assert.equal(mock.getProject(created.id)?.headRevision, '2');

  // opendesign_present calls getDesign(..., { syncAgentChange: true }) which records v3 immediately.
  const synced = await tools.getDesign(claims, created.id, { syncAgentChange: true });
  assert.equal(synced.revision, '3');
  assert.equal(mock.getProject(created.id)?.headRevision, '3');
  assert.equal(mock.getProject(created.id)?.versions.length, 3);
  const turn = { chatId: claims.chatId, pilotRequestId: claims.turnId };
  const completion = await designs.recordAgentChange(created.id, '', turn);
  assert.equal(completion.version, null);
  assert.ok(completion.savedVersionId);
  assert.equal(completion.savedVersionId, mock.getProject(created.id)?.currentVersionId);
  const unrelated = await designs.recordAgentChange(created.id, '', { ...turn, chatId: 'other-chat' });
  assert.equal(unrelated.savedVersionId, undefined);
  const rawLatest = await designs.readRawFile(created.id, 'index.html');
  assert.ok(rawLatest.body.toString('utf8').includes('Edited H1 Heading'));

  // OPEND-9587: separate saves at presentation and completion share only the turn key.
  for (const identity of [turn, { ...turn, pilotRequestId: 'next' }, { ...turn, chatId: 'other-chat' }]) {
    mock.directShelfCommit(shelfProjectId, [{ path: 'index.html', text: JSON.stringify(identity) }]);
    await designs.recordAgentChange(created.id, '', identity);
  }
  const [unknown, present, end, next, other] = mock.pilotTurnKeys;
  assert.equal(unknown, undefined);
  assert.match(present!, /^[a-f0-9]{64}$/);
  assert.equal(end, present);
  assert.equal(new Set([present, next, other]).size, 3);
  assert.equal(new Set(mock.getProject(created.id)?.versions.map(v => v.id)).size, 6);
});
