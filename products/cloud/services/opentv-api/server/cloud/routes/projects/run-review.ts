import { createHash } from 'node:crypto';
import type { Context } from 'hono';
import type { Pool } from 'pg';
import { z } from 'zod';
import { isWorkflowSource } from '../../../../../../packages/opentv-shared/node-validation.ts';
import { reviewRow, type RunReview } from '../../../../../../packages/opentv-shared/run-review.ts';
import type {
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  ModelDescriptor,
} from '../../../../../../packages/opentv-shared/types.ts';
import type { CloudEnv } from '../../auth/session.ts';
import { readCanvas } from '../../db/index.ts';
import type { Media } from '../../pilot/media.ts';

const runReviewBodySchema = z.object({
  mode: z.enum(['all', 'selected', 'downstream']).optional(),
  nodeIds: z.array(z.string().min(1).max(128)).max(200).optional(),
  expectedRevision: z.string().min(1).max(64).optional(),
});

function buildCanvasDocument(
  projectId: string,
  canvasId: string,
  rawGraph: Record<string, unknown> | null,
  revision: string,
): CanvasDocument {
  const g = rawGraph && typeof rawGraph === 'object' ? rawGraph : {};
  const nodes = Array.isArray(g.nodes) ? (g.nodes as CanvasNode[]) : [];
  const edges = Array.isArray(g.edges) ? (g.edges as CanvasEdge[]) : [];
  const now = new Date().toISOString();
  return {
    id: canvasId,
    projectId,
    name: typeof g.name === 'string' && g.name.trim() ? g.name.trim() : 'Canvas',
    revision,
    nodes,
    edges,
    viewport: (g.viewport && typeof g.viewport === 'object'
      ? (g.viewport as CanvasDocument['viewport'])
      : { x: 0, y: 0, zoom: 1 }),
    createdAt: typeof g.createdAt === 'string' ? g.createdAt : now,
    updatedAt: typeof g.updatedAt === 'string' ? g.updatedAt : now,
  };
}

export async function handleCloudRunReview(
  c: Context<CloudEnv>,
  db: Pool,
  projectId: string,
  canvasId: string,
  cloudMedia?: Pick<Media, 'catalog'>,
) {
  const workspaceId = c.get('actor').workspaceId;
  const storedCanvas = await readCanvas(db, workspaceId, projectId, canvasId);
  if (!storedCanvas) return c.notFound();

  let rawBody: unknown;
  try {
    rawBody = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON body' }, 400);
  }
  const parsed = runReviewBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return c.json({ error: 'INVALID_INPUT' }, 400);
  }
  const input = parsed.data;
  if (input.expectedRevision && input.expectedRevision !== storedCanvas.revision) {
    return c.json(
      { error: 'canvas_revision_conflict', currentRevision: storedCanvas.revision },
      409,
    );
  }

  const canvasDoc = buildCanvasDocument(
    projectId,
    canvasId,
    storedCanvas.graph as Record<string, unknown> | null,
    storedCanvas.revision,
  );
  const targets = new Set(
    input.nodeIds && input.nodeIds.length > 0
      ? input.nodeIds
      : canvasDoc.nodes.map(n => n.id),
  );
  const selected = canvasDoc.nodes.filter(n => targets.has(n.id));
  if (input.nodeIds && input.nodeIds.length > 0 && selected.length !== targets.size) {
    return c.json({ error: 'Check the selected nodes again.' }, 400);
  }

  let models: readonly ModelDescriptor[] = [];
  if (cloudMedia) {
    try {
      const catalog = await cloudMedia.catalog(c.get('actor'));
      models = catalog.map(item => ({
        id: item.id,
        name: item.name,
        displayName: item.displayName || item.name,
        modality: item.modality as ModelDescriptor['modality'],
        providerId: item.providerId || 'opendesign-account',
        providerKind: 'opendesign-account',
        categories: item.categories as ModelDescriptor['categories'],
        costTier: 'standard',
        description: item.description,
        available: true,
        supportedModes: item.supportedModes as ModelDescriptor['supportedModes'],
        capabilities: item.capabilities as ModelDescriptor['capabilities'],
      }));
    } catch {
      // fail-open: run-review degrades gracefully to curated preset capabilities if live catalog is momentarily unavailable
      models = [];
    }
  }

  const runnable = selected.filter(n => !isWorkflowSource(canvasDoc, n));
  const scheduled = new Set(runnable.map(n => n.id));
  const rows = runnable.map(node => reviewRow(canvasDoc, node, models, scheduled));
  const signature = createHash('sha256')
    .update(JSON.stringify([canvasId, storedCanvas.revision, input.nodeIds ?? 'all', rows]))
    .digest('hex');

  const review: RunReview = { rows, signature };
  return c.json(review);
}
