import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { link, rm, writeFile } from 'node:fs/promises';
import { isTemplateMedia, mediaHealthKey } from '../../../../packages/opentv-shared/media-refs.ts';
import { collectConsumedNodeMediaRefs, formatMediaInputDiagnostics, NodeValidationError } from '../../../../packages/opentv-shared/node-validation.ts';
import { templateMediaErrors } from '../../../../packages/opentv-shared/template-media-errors.ts';
import type { CanvasDocument, CanvasNode, ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';
import { assertValidMediaInputs } from '../media/validate-media.ts';
import { cacheTemplateMedia } from '../media/template-media.ts';
import { downloadTemplateBytes } from '../projects/prism-templates.ts';
import { templateMediaSource } from '../projects/asset-paths.ts';
import { resolveInputAsset, type ProjectAccess } from '../projects/source-access.ts';
import type { ProjectStore } from '../projects/store.ts';

// Resolve only consumed outputs on an execution snapshot. The original graph
// keeps its external URLs; a second consumer can reuse the verified local file.
export async function localizeTemplateInputs(
  store: ProjectStore, project: ProjectMetadata, canvas: CanvasDocument, node: CanvasNode,
  planned?: ReadonlySet<string>, access?: ProjectAccess, signal?: AbortSignal,
) {
  const sources = new Set(canvas.edges.filter(e => e.target === node.id && !planned?.has(e.source)).map(e => e.source));
  const candidates = canvas.nodes.filter(n => sources.has(n.id) && n.data.outputAssets?.some(isTemplateMedia));
  if (!candidates.length) return canvas;
  const consumed = new Set(collectConsumedNodeMediaRefs(canvas, node, {
    entities: project.entities, plannedUpstreamNodeIds: planned,
  }).map(ref => mediaHealthKey(ref.kind, ref.relativePath)));
  const nodes = [...canvas.nodes];
  for (const source of candidates) {
    const outputAssets = [...source.data.outputAssets!];
    for (const [i, ref] of outputAssets.entries()) {
      if (!isTemplateMedia(ref) || !consumed.has(mediaHealthKey(ref.kind, ref.relativePath))) continue;
      const templateSource = templateMediaSource(ref);
      if (templateSource) {
        // Video and audio share the restricted download/validation/cache path
        // owned by the template media cache, including existing WAV support.
        try {
          await cacheTemplateMedia(store, project, templateSource, signal, access);
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof NodeValidationError) throw error;
          throw new NodeValidationError(templateMediaErrors.download, 'editor_missing_media');
        }
        outputAssets[i] = { ...ref, relativePath: templateSource.cachePath };
        continue;
      }
      const hash = createHash('sha256').update(ref.url).digest('hex');
      const relativePath = `assets/template-${hash}.${ref.relativePath.split('.').pop()}`;
      const file = await resolveInputAsset(store, project.id, relativePath, access);
      if (!existsSync(file)) {
        const temporary = file + '.' + randomUUID();
        try {
          const bytes = await downloadTemplateBytes(ref.url, 64 * 1024 * 1024, signal);
          await writeFile(temporary, bytes, { flag: 'wx' });
          await assertValidMediaInputs([{ absPath: temporary, kind: ref.kind, label: ref.name }], { signal });
          await link(temporary, file).catch(error => { if (error.code !== 'EEXIST') throw error; });
        } catch (error) {
          signal?.throwIfAborted();
          if (error instanceof NodeValidationError) throw error;
          const issue = formatMediaInputDiagnostics([{ ...ref, reason: 'missing' }], 'zh-CN');
          throw new NodeValidationError(issue.message, issue.code);
        } finally {
          await rm(temporary, { force: true });
        }
      }
      outputAssets[i] = { ...ref, relativePath };
    }
    nodes[canvas.nodes.indexOf(source)] = { ...source, data: { ...source.data, outputAssets } };
  }
  return { ...canvas, nodes };
}
