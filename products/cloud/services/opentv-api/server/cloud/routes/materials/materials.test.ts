import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Hono } from 'hono';
import type { Pool } from 'pg';
import type { WorkspaceActor } from '../../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { prepareMediaEstimateSpec } from '../../pilot/media.ts';
import { modelEstimateRoutes, type EstimateMediaService } from '../models-estimate.ts';
import { materials } from './index.ts';

interface StoredPresetRow {
  workspace_id: string;
  preset_id: string;
  category: string;
  name: string;
  name_en: string;
  description: string;
  prompt_snippet: string;
  tags: string[];
  aspect_hint: string | null;
  swatch_colors: string[] | null;
  thumbnail_svg: string | null;
  character_sheet: Record<string, unknown> | null;
  created_by: string;
}

function createMaterialsMockDb(initial: StoredPresetRow[] = []) {
  const rows = [...initial];
  return {
    rows,
    pool: {
      async query(sql: string, params: unknown[] = []) {
        if (sql.includes('SELECT count(*)::int AS count FROM tv_material_presets')) {
          const ws = String(params[0]);
          return { rows: [{ count: rows.filter((r) => r.workspace_id === ws).length }], rowCount: 1 };
        }
        if (sql.includes('INSERT INTO tv_material_presets')) {
          const rec: StoredPresetRow = {
            workspace_id: String(params[0]),
            preset_id: String(params[1]),
            category: String(params[2]),
            name: String(params[3]),
            name_en: String(params[4]),
            description: String(params[5]),
            prompt_snippet: String(params[6]),
            tags: JSON.parse(String(params[7])),
            aspect_hint: (params[8] as string | null) ?? null,
            swatch_colors: params[9] ? JSON.parse(String(params[9])) : null,
            thumbnail_svg: (params[10] as string | null) ?? null,
            character_sheet: params[11] ? JSON.parse(String(params[11])) : null,
            created_by: String(params[12]),
          };
          rows.unshift(rec);
          return { rows: [rec], rowCount: 1 };
        }
        if (sql.includes('DELETE FROM tv_material_presets')) {
          const ws = String(params[0]);
          const pid = String(params[1]);
          const idx = rows.findIndex((r) => r.workspace_id === ws && r.preset_id === pid);
          if (idx < 0) return { rows: [], rowCount: 0 };
          rows.splice(idx, 1);
          return { rows: [], rowCount: 1 };
        }
        if (sql.includes('UPDATE tv_material_presets')) {
          const ws = String(params[0]);
          const pid = String(params[1]);
          const rec = rows.find((r) => r.workspace_id === ws && r.preset_id === pid);
          if (!rec) return { rows: [], rowCount: 0 };
          rec.category = String(params[2]);
          rec.name = String(params[3]);
          rec.name_en = String(params[4]);
          rec.description = String(params[5]);
          rec.prompt_snippet = String(params[6]);
          rec.tags = JSON.parse(String(params[7]));
          rec.aspect_hint = (params[8] as string | null) ?? null;
          rec.swatch_colors = params[9] ? JSON.parse(String(params[9])) : null;
          rec.thumbnail_svg = (params[10] as string | null) ?? null;
          rec.character_sheet = params[11] ? JSON.parse(String(params[11])) : null;
          return { rows: [rec], rowCount: 1 };
        }
        if (sql.includes('FROM tv_material_presets') && sql.includes('preset_id = $2')) {
          const ws = String(params[0]);
          const pid = String(params[1]);
          const found = rows.filter((r) => r.workspace_id === ws && r.preset_id === pid);
          return { rows: found, rowCount: found.length };
        }
        if (sql.includes('FROM tv_material_presets')) {
          const ws = String(params[0]);
          const hasCat = sql.includes('AND category = $2');
          const cat = hasCat ? String(params[1]) : undefined;
          const limit = Number(params[hasCat ? 2 : 1] ?? 200);
          const offset = Number(params[hasCat ? 3 : 2] ?? 0);
          const filtered = rows
            .filter((r) => r.workspace_id === ws && (!cat || r.category === cat))
            .slice(offset, offset + limit);
          return { rows: filtered, rowCount: filtered.length };
        }
        return { rows: [], rowCount: 0 };
      },
    } as unknown as Pool,
  };
}

function mountMaterials(pool: Pool, actorRef: { current: WorkspaceActor }) {
  const app = new Hono<CloudEnv>();
  app.use('*', async (c, next) => {
    c.set('actor', actorRef.current);
    await next();
  });
  app.route('/materials', materials(pool));
  return app;
}

describe('OPEND-8407: Cloud workspace-isolated Material Square presets CRUD', () => {
  it('supports create, category filter, update, workspace isolation, and delete', async () => {
    const db = createMaterialsMockDb();
    const actorRef: { current: WorkspaceActor } = {
      current: { workspaceId: 'ws-a', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true },
    };
    const app = mountMaterials(db.pool, actorRef);

    // Create character preset in ws-a
    const createRes = await app.request('http://opentv.test/materials/presets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        category: 'character',
        name: '沈清 · 赛博剑客',
        description: '冷峻女剑客主角',
        promptSnippet: 'cyberpunk swordswoman, silver hair, black gold coat',
        tags: ['主角', '赛博'],
        aspectHint: '9:16',
        characterSheet: {
          appearance: 'silver hair, sharp eyes',
          wardrobe: 'black trench coat with gold embroidery',
          voiceStyle: 'calm alto',
        },
      }),
    });
    assert.equal(createRes.status, 201);
    const { preset } = (await createRes.json()) as { preset: { id: string; source: string; characterSheet?: { wardrobe: string } } };
    assert.ok(preset.id.startsWith('user-preset-'));
    assert.equal(preset.source, 'user');
    assert.equal(preset.characterSheet?.wardrobe, 'black trench coat with gold embroidery');

    // List with category filter in ws-a
    const listChar = await app.request('http://opentv.test/materials/presets?category=character');
    assert.equal(listChar.status, 200);
    assert.equal(((await listChar.json()) as { presets: unknown[] }).presets.length, 1);

    const listStyle = await app.request('http://opentv.test/materials/presets?category=style');
    assert.equal(((await listStyle.json()) as { presets: unknown[] }).presets.length, 0);

    // Workspace B cannot see, update, or delete ws-a's preset
    actorRef.current = { workspaceId: 'ws-b', memberId: 'm-2', role: 'editor', appUserId: 'u-2', writable: true };
    const listB = await app.request('http://opentv.test/materials/presets');
    assert.equal(((await listB.json()) as { presets: unknown[] }).presets.length, 0);
    const delB = await app.request(`http://opentv.test/materials/presets/${preset.id}`, { method: 'DELETE' });
    assert.equal(delB.status, 404);

    // Workspace A can update & delete
    actorRef.current = { workspaceId: 'ws-a', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true };
    const patchRes = await app.request(`http://opentv.test/materials/presets/${preset.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '沈清 · 终版' }),
    });
    assert.equal(patchRes.status, 200);
    assert.equal(((await patchRes.json()) as { preset: { name: string } }).preset.name, '沈清 · 终版');

    const delA = await app.request(`http://opentv.test/materials/presets/${preset.id}`, { method: 'DELETE' });
    assert.equal(delA.status, 200);
    assert.deepEqual(await delA.json(), { ok: true });

    const listAfter = await app.request('http://opentv.test/materials/presets');
    assert.equal(((await listAfter.json()) as { presets: unknown[] }).presets.length, 0);
  });

  it('enforces per-workspace 200-preset cap with HTTP 409', async () => {
    const existing: StoredPresetRow[] = Array.from({ length: 200 }, (_, i) => ({
      workspace_id: 'ws-full',
      preset_id: `user-preset-${i}`,
      category: 'style',
      name: `Style ${i}`,
      name_en: `Style ${i}`,
      description: '',
      prompt_snippet: 'cinematic neon',
      tags: [],
      aspect_hint: null,
      swatch_colors: null,
      thumbnail_svg: null,
      character_sheet: null,
      created_by: 'm-1',
    }));
    const db = createMaterialsMockDb(existing);
    const app = mountMaterials(db.pool, {
      current: { workspaceId: 'ws-full', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true },
    });
    const res = await app.request('http://opentv.test/materials/presets', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ category: 'style', name: 'One Too Many', promptSnippet: 'neon' }),
    });
    assert.equal(res.status, 409);
  });
});

describe('OPEND-8408: Cloud real-time /models/estimate & /models/estimate-batch with TTL cache', () => {
  it('caches repeated workspace estimates, scales batchCount, and deduplicates batch queries', async () => {
    let amrCalls = 0;
    const mockMedia: EstimateMediaService = {
      prepareEstimate(data) {
        return prepareMediaEstimateSpec(data);
      },
      async estimateDetailed(_actor, data) {
        amrCalls += 1;
        const prepared = prepareMediaEstimateSpec(data);
        if (prepared.bareModel === 'nano-banana-3') {
          return {
            credits: 0,
            costUsd: 0,
            waived: true,
            exact: true,
            concurrency: 4,
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          };
        }
        const credits = prepared.modality === 'video' ? 6048 : prepared.modality === 'audio' ? 12 : 400;
        return {
          credits,
          costUsd: credits / 10_000,
          waived: false,
          exact: true,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        };
      },
    };

    const app = new Hono<CloudEnv>();
    app.use('*', async (c, next) => {
      c.set('actor', { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor', appUserId: 'u-1', writable: true });
      await next();
    });
    app.route('/models', modelEstimateRoutes(mockMedia));

    // 1. First paid video estimate hits AMR
    const r1 = await app.request('http://opentv.test/models/estimate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'opendesign:doubao-seedance-2-0-fast-260128', resolution: '720p', duration: 5, aspectRatio: '16:9' }),
    });
    assert.equal(r1.status, 200);
    const j1 = (await r1.json()) as { credits: number; costUsd: number; cached: boolean };
    assert.equal(j1.credits, 6048);
    assert.equal(j1.costUsd, 0.6048);
    assert.equal(j1.cached, false);
    assert.equal(amrCalls, 1);

    // 2. Identical spec with batchCount=3 hits cache (0 extra AMR calls!) and scales 3x
    const r2 = await app.request('http://opentv.test/models/estimate', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'opendesign:doubao-seedance-2-0-fast-260128', resolution: '720p', duration: 5, aspectRatio: '16:9', batchCount: 3 }),
    });
    const j2 = (await r2.json()) as { credits: number; unitCredits: number; cached: boolean };
    assert.equal(j2.credits, 18144);
    assert.equal(j2.unitCredits, 6048);
    assert.equal(j2.cached, true);
    assert.equal(amrCalls, 1);

    // 3. Batch estimate mixes cached video + waived image + audio TTS
    const rb = await app.request('http://opentv.test/models/estimate-batch', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        items: [
          { id: 'v1', model: 'opendesign:doubao-seedance-2-0-fast-260128', resolution: '720p', duration: 5, aspectRatio: '16:9' },
          { id: 'i1', model: 'opendesign:nano-banana-3', resolution: '1K', aspectRatio: '9:16' },
          { id: 'a1', model: 'opendesign:byteplus-tts-2', nodeType: 'audio', inputCharacters: 42 },
        ],
      }),
    });
    assert.equal(rb.status, 200);
    const jb = (await rb.json()) as { estimates: Array<{ id: string; credits: number; waived?: boolean; concurrency?: number }> };
    assert.equal(jb.estimates.length, 3);
    assert.equal(jb.estimates[0].credits, 6048);
    assert.equal(jb.estimates[1].credits, 0);
    assert.equal(jb.estimates[1].waived, true);
    assert.equal(jb.estimates[1].concurrency, 4);
    assert.equal(jb.estimates[2].credits, 12);
    assert.equal(amrCalls, 3);
  });

  it('omits ratio for auto/adaptive aspectRatio so AMR pricing/estimate never fails with model_unpriced', () => {
    const autoSpec = prepareMediaEstimateSpec({
      model: 'opendesign:doubao-seedance-2-0-fast-260128',
      nodeType: 'video',
      resolution: '720p',
      durationSec: 5,
      aspectRatio: 'auto',
    });
    assert.equal(autoSpec.amrBody?.ratio, undefined);

    const adaptiveSpec = prepareMediaEstimateSpec({
      model: 'opendesign:doubao-seedance-2-5-flash-261115',
      nodeType: 'video',
      resolution: '720p',
      durationSec: 5,
      aspectRatio: 'Adaptive',
    });
    assert.equal(adaptiveSpec.amrBody?.ratio, undefined);

    const explicitSpec = prepareMediaEstimateSpec({
      model: 'opendesign:doubao-seedance-2-0-fast-260128',
      nodeType: 'video',
      resolution: '720p',
      durationSec: 5,
      aspectRatio: '16:9',
    });
    assert.equal(explicitSpec.amrBody?.ratio, '16:9');
  });
});
