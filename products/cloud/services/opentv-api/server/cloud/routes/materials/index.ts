import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { AspectRatio, MaterialCategory, MaterialPreset } from '../../../../../../packages/opentv-shared/types.ts';
import { file } from '../assets/media.ts';
import { body, digest, name, router } from '../projects/common.ts';

const fields = 'material_id, name, blob_sha256';
const MAX_PRESETS_PER_WORKSPACE = 200;

const MATERIAL_CATEGORIES = ['character', 'style', 'palette', 'composition', 'rhythm', 'camera'] as const;
const ASPECT_RATIOS = ['16:9', '9:16', '1:1', '4:3', '3:4', '2.39:1'] as const;

const characterSheetSchema = z.object({
  appearance: z.string().trim().min(1).max(2000),
  wardrobe: z.string().trim().min(1).max(2000),
  voiceStyle: z.string().trim().max(500).optional(),
});

const createPresetSchema = z.object({
  category: z.enum(MATERIAL_CATEGORIES),
  name: z.string().trim().min(1).max(120),
  nameEn: z.string().trim().max(120).optional(),
  description: z.string().trim().max(1000).optional().default(''),
  promptSnippet: z.string().trim().min(1).max(4000),
  tags: z.array(z.string().trim().min(1).max(40)).max(12).optional().default([]),
  aspectHint: z.enum(ASPECT_RATIOS).optional(),
  swatchColors: z.array(z.string().trim().min(1).max(32)).max(8).optional(),
  thumbnailSvg: z.string().max(16_000).optional(),
  characterSheet: characterSheetSchema.optional(),
});

const updatePresetSchema = createPresetSchema.partial();

interface PresetRow {
  preset_id: string;
  category: string;
  name: string;
  name_en: string;
  description: string;
  prompt_snippet: string;
  tags: unknown;
  aspect_hint: string | null;
  swatch_colors: unknown;
  thumbnail_svg: string | null;
  character_sheet: unknown;
}

const presetColumns =
  'preset_id, category, name, name_en, description, prompt_snippet, tags, aspect_hint, swatch_colors, thumbnail_svg, character_sheet';

function rowToPreset(row: PresetRow): MaterialPreset {
  const tags = Array.isArray(row.tags) ? row.tags.filter((t): t is string => typeof t === 'string') : [];
  const swatchColors = Array.isArray(row.swatch_colors)
    ? row.swatch_colors.filter((s): s is string => typeof s === 'string')
    : undefined;
  const characterSheet =
    row.character_sheet && typeof row.character_sheet === 'object' && !Array.isArray(row.character_sheet)
      ? (row.character_sheet as MaterialPreset['characterSheet'])
      : undefined;
  return {
    id: row.preset_id,
    category: row.category as MaterialCategory,
    name: row.name,
    nameEn: row.name_en || row.name,
    description: row.description ?? '',
    promptSnippet: row.prompt_snippet,
    tags,
    source: 'user',
    ...(row.aspect_hint ? { aspectHint: row.aspect_hint as AspectRatio } : {}),
    ...(swatchColors && swatchColors.length > 0 ? { swatchColors } : {}),
    ...(row.thumbnail_svg ? { thumbnailSvg: row.thumbnail_svg } : {}),
    ...(characterSheet ? { characterSheet } : {}),
  };
}

export function materials(db: Pool) {
  const app = router();

  // OPEND-8407: Workspace-isolated custom text/character/style presets (mounted before /:id).
  app.get('/presets', async (c) => {
    const ws = c.get('actor').workspaceId;
    const rawCat = c.req.query('category')?.trim();
    const category = rawCat && (MATERIAL_CATEGORIES as readonly string[]).includes(rawCat) ? rawCat : undefined;
    const rawLimit = Number(c.req.query('limit') ?? MAX_PRESETS_PER_WORKSPACE);
    const rawOffset = Number(c.req.query('offset') ?? 0);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(MAX_PRESETS_PER_WORKSPACE, Math.trunc(rawLimit))) : MAX_PRESETS_PER_WORKSPACE;
    const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;

    const { rows } = category
      ? await db.query<PresetRow>(
          `SELECT ${presetColumns} FROM tv_material_presets
           WHERE workspace_id = $1 AND category = $2
           ORDER BY created_at DESC, preset_id ASC
           LIMIT $3 OFFSET $4`,
          [ws, category, limit, offset],
        )
      : await db.query<PresetRow>(
          `SELECT ${presetColumns} FROM tv_material_presets
           WHERE workspace_id = $1
           ORDER BY created_at DESC, preset_id ASC
           LIMIT $2 OFFSET $3`,
          [ws, limit, offset],
        );
    return c.json({ presets: rows.map(rowToPreset) });
  });

  app.post('/presets', async (c) => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const input = await body(c, createPresetSchema);
    const { rows: [countRow] } = await db.query<{ count: string | number }>(
      'SELECT count(*)::int AS count FROM tv_material_presets WHERE workspace_id = $1',
      [actor.workspaceId],
    );
    if (Number(countRow?.count ?? 0) >= MAX_PRESETS_PER_WORKSPACE) {
      return c.json(
        { error: 'preset_limit_reached', message: `Workspace custom preset limit (${MAX_PRESETS_PER_WORKSPACE}) reached.` },
        409,
      );
    }
    const presetId = `user-preset-${randomUUID().replace(/-/g, '').slice(0, 12)}`;
    const { rows } = await db.query<PresetRow>(
      `INSERT INTO tv_material_presets (
         workspace_id, preset_id, category, name, name_en, description, prompt_snippet,
         tags, aspect_hint, swatch_colors, thumbnail_svg, character_sheet, created_by
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10::jsonb,$11,$12::jsonb,$13)
       RETURNING ${presetColumns}`,
      [
        actor.workspaceId,
        presetId,
        input.category,
        input.name,
        input.nameEn?.trim() || input.name,
        input.description ?? '',
        input.promptSnippet,
        JSON.stringify(input.tags ?? []),
        input.aspectHint ?? null,
        input.swatchColors ? JSON.stringify(input.swatchColors) : null,
        input.thumbnailSvg ?? null,
        input.characterSheet ? JSON.stringify(input.characterSheet) : null,
        actor.memberId,
      ],
    );
    return c.json({ preset: rowToPreset(rows[0]) }, 201);
  });

  app.patch('/presets/:presetId', async (c) => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const ws = actor.workspaceId;
    const presetId = c.req.param('presetId');
    const patch = await body(c, updatePresetSchema);
    const existing = await db.query<PresetRow>(
      `SELECT ${presetColumns} FROM tv_material_presets WHERE workspace_id = $1 AND preset_id = $2`,
      [ws, presetId],
    );
    if (!existing.rows.length) return c.notFound();
    const cur = rowToPreset(existing.rows[0]);
    const { rows } = await db.query<PresetRow>(
      `UPDATE tv_material_presets
       SET category = $3, name = $4, name_en = $5, description = $6, prompt_snippet = $7,
           tags = $8::jsonb, aspect_hint = $9, swatch_colors = $10::jsonb,
           thumbnail_svg = $11, character_sheet = $12::jsonb, updated_at = now()
       WHERE workspace_id = $1 AND preset_id = $2
       RETURNING ${presetColumns}`,
      [
        ws,
        presetId,
        patch.category ?? cur.category,
        patch.name ?? cur.name,
        patch.nameEn?.trim() || (patch.name ?? cur.nameEn),
        patch.description ?? cur.description,
        patch.promptSnippet ?? cur.promptSnippet,
        JSON.stringify(patch.tags ?? cur.tags),
        patch.aspectHint ?? cur.aspectHint ?? null,
        (patch.swatchColors ?? cur.swatchColors) ? JSON.stringify(patch.swatchColors ?? cur.swatchColors) : null,
        patch.thumbnailSvg ?? cur.thumbnailSvg ?? null,
        (patch.characterSheet ?? cur.characterSheet) ? JSON.stringify(patch.characterSheet ?? cur.characterSheet) : null,
      ],
    );
    return c.json({ preset: rowToPreset(rows[0]) });
  });

  app.delete('/presets/:presetId', async (c) => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const ws = actor.workspaceId;
    const presetId = c.req.param('presetId');
    const { rowCount } = await db.query(
      'DELETE FROM tv_material_presets WHERE workspace_id = $1 AND preset_id = $2',
      [ws, presetId],
    );
    return rowCount ? c.json({ ok: true }) : c.notFound();
  });

  app.get('/', async c => {
    const { rows } = await db.query(`SELECT ${fields} FROM tv_materials WHERE workspace_id = $1 ORDER BY name, material_id`,
      [c.get('actor').workspaceId]);
    return c.json({ materials: rows });
  });
  app.post('/', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const input = await body(c, z.object({ name, blobSha256: digest }));
    const { rows } = await db.query(`INSERT INTO tv_materials(workspace_id, material_id, blob_sha256, name)
      SELECT workspace_id, $2, sha256, $4 FROM tv_workspace_blobs WHERE workspace_id = $1 AND sha256 = $3
      RETURNING ${fields}`, [c.get('actor').workspaceId, randomUUID(), input.blobSha256, input.name]);
    return rows.length ? c.json(rows[0], 201) : c.notFound();
  });
  app.on('GET', ['/:id', '/:id/file'], async c => {
    const { rows } = await db.query(`SELECT ${fields} FROM tv_materials WHERE workspace_id = $1 AND material_id = $2`,
      [c.get('actor').workspaceId, c.req.param('id')]);
    if (!rows.length) return c.notFound();
    return c.req.path.endsWith('/file') ? file(c, db, rows[0]) : c.json(rows[0]);
  });
  app.delete('/:id', async c => {
    const actor = c.get('actor');
    if (!actor.writable) return c.json({ error: 'read_only' }, 403);
    const { rowCount } = await db.query('DELETE FROM tv_materials WHERE workspace_id = $1 AND material_id = $2',
      [actor.workspaceId, c.req.param('id')]);
    return rowCount ? c.body(null, 204) : c.notFound();
  });
  return app;
}
