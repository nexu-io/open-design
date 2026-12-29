import { localizeTemplateInputs } from './template-inputs.ts';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { isWorkflowSource, collectConsumedNodeMediaRefs, NodeValidationError, applyNodeOverrides, validateCanvasWorkflowInputs } from '../../../../packages/opentv-shared/node-validation.ts';
import type { AssetRef, CanvasDocument, CanvasNode, ModelDescriptor, ProjectMetadata } from '../../../../packages/opentv-shared/types.ts';
import { reviewModel, reviewRow, type RunChoice, type RunConfirmation, type RunReview } from '../../../../packages/opentv-shared/run-review.ts';
import type { VideoSpec, WorkflowScope } from '../../../../packages/opentv-shared/workflow-scope.ts';
import { CanvasRevisionConflictError, type ProjectStore } from '../projects/store.ts';
import { resolveInputAsset, type ProjectAccess } from '../projects/source-access.ts';
import { assertValidMediaInputs } from '../media/validate-media.ts';

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function fileDigest(store: ProjectStore, projectId: string, relativePath: string, canAccessProject: ProjectAccess | undefined) {
  const path = await resolveInputAsset(store, projectId, relativePath, canAccessProject);
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

// Exclude execution state and the available versions. Editing the request, its incoming
// connections or the selected upstream take must invalidate the previous result.
export async function captureRunInputs(store: ProjectStore, project: ProjectMetadata, canvas: CanvasDocument, node: CanvasNode,
  canAccessProject: ProjectAccess | undefined, plannedUpstreamNodeIds?: ReadonlySet<string>) {
  const { status, stale, staleSince, staleReason, errorMessage, errorCode, takeHistory, activeTakeIndex,
    lastJobId, lastCostUsd, lastDurationMs, outputAssets, outputText, ...inputs } = node.data;
  const incoming = canvas.edges.filter(edge => edge.target === node.id).map(edge => {
    const source = canvas.nodes.find(n => n.id === edge.source);
    return [edge, source?.data.activeTakeIndex, source?.data.outputText, source?.data.outputAssets, source?.data.prompt];
  });
  canvas = await localizeTemplateInputs(store, project, canvas, node, plannedUpstreamNodeIds, canAccessProject);
  const files: string[] = [];
  for (const ref of collectConsumedNodeMediaRefs(canvas, node, { entities: project.entities, plannedUpstreamNodeIds })) {
    try {
      files.push(await fileDigest(store, ref.sourceProjectId || project.id, ref.relativePath, canAccessProject));
    } catch {
      throw new NodeValidationError('无法读取输入素材，请检查原文件。 Check the source file before running.', 'media_input_missing');
    }
  }
  // Keep the inputs observed before dispatch. The gateway may resolve a
  // different video spec, but files and upstream takes can change in flight.
  return structuredClone({
    projectId: project.id, canvasId: canvas.id, nodeId: node.id, inputs, incoming,
    aspectRatio: project.aspectRatio, entities: project.entities, lock: canvas.consistencyLock, files,
  });
}

export function fingerprint(snapshot: Awaited<ReturnType<typeof captureRunInputs>>, spec?: Partial<VideoSpec>) {
  const { projectId, canvasId, nodeId, inputs, incoming, aspectRatio, entities, lock, files } = snapshot;
  const request = {
    ...inputs,
    ...(spec?.durationSec !== undefined ? { durationSec: spec.durationSec } : {}),
    ...(spec?.resolution !== undefined ? { resolution: spec.resolution } : {}),
  };
  return digest([projectId, canvasId, nodeId, request, incoming, aspectRatio, entities, lock, files]);
}

export async function takeFingerprints(store: ProjectStore, projectId: string, inputs: string | undefined, assets: AssetRef[],
  canAccessProject: ProjectAccess | undefined) {
  const files = [];
  for (const ref of assets) {
    files.push([ref.id, ref.relativePath, await fileDigest(store, ref.sourceProjectId || projectId, ref.relativePath, canAccessProject)]);
  }
  return {
    inputFingerprint: inputs ? digest([inputs, files]) : undefined,
    outputDigest: digest(files.map((file, index) => [assets[index].kind, file[2]])),
  };
}

export async function reviewRun(store: ProjectStore, projectId: string, canvasId: string, scope: WorkflowScope,
  revision: string, models: readonly ModelDescriptor[], canAccessProject: ProjectAccess): Promise<RunReview> {
  const project = await store.getProject(projectId);
  const canvas = await store.getCanvas(projectId, canvasId);
  if (!revision || revision !== canvas.revision) throw new CanvasRevisionConflictError(revision, canvas.revision ?? '');
  const targets = new Set('nodeIds' in scope ? scope.nodeIds : canvas.nodes.map(n => n.id));
  const selected = canvas.nodes.filter(n => targets.has(n.id));
  if (!selected.length || targets.size !== selected.length) throw new NodeValidationError('Check the selected nodes again.');
  const nodes = selected.filter(n => !isWorkflowSource(canvas, n));
  const scheduled = new Set(nodes.map(node => node.id));
  const rows = nodes.map(node => reviewRow(canvas, node, models, scheduled));
  const verified = new Map<string, string>();
  for (const [i, node] of nodes.entries()) {
    const takes = node.data.takeHistory ?? [];
    const take = takes[node.data.activeTakeIndex ?? takes.length - 1];
    const assets = node.data.outputAssets;
    if (rows[i].state !== 'run' || node.data.stale || node.data.status !== 'completed' ||
        !take?.inputFingerprint || !assets?.length || !['image', 'video'].includes(node.type) ||
        take.modelId !== node.data.model || (node.data.providerId && take.providerId !== node.data.providerId)) continue;
    try {
      const input = fingerprint(await captureRunInputs(store, project, canvas, node, canAccessProject));
      if (take.inputFingerprint !== (await takeFingerprints(store, projectId, input, assets, canAccessProject)).inputFingerprint) continue;
      for (const ref of assets) {
        if (ref.kind !== 'image' && ref.kind !== 'video') throw new Error('Unexpected take output');
        const absPath = await resolveInputAsset(store, ref.sourceProjectId || projectId, ref.relativePath, canAccessProject);
        await assertValidMediaInputs([{ kind: ref.kind, absPath }]);
      }
      rows[i].state = 'reuse';
      verified.set(node.id, input);
    } catch {
      // A missing or damaged prior result must be regenerated.
    }
  }
  const byId = new Map(rows.map(row => [row.id, row]));
  const pending = rows.filter(row => row.state !== 'reuse');
  for (const row of pending) {
    for (const edge of canvas.edges) {
      const downstream = edge.source === row.id && byId.get(edge.target);
      if (downstream && downstream.state === 'reuse') {
        downstream.state = 'run';
        verified.delete(downstream.id);
        pending.push(downstream);
      }
    }
  }
  // Only rerun nodes may supply future inputs. All other references have to exist now.
  const planned = new Set(pending.map(row => row.id));
  const inputs = [];
  for (const [i, node] of nodes.entries()) {
    const model = reviewModel(node, models);
    const input = verified.get(node.id) ?? fingerprint(await captureRunInputs(store, project, canvas, node, canAccessProject, planned));
    const alternatives = rows[i].choices.flatMap(choice => choice.model
      ? models.filter(m => m.id === choice.model && m.providerId === model?.providerId)
        .map(m => [m.id, m.supportedModes, m.capabilities])
      : []);
    inputs.push([input, model?.providerId, model?.id, model?.available, model?.supportedModes, model?.capabilities,
      model && models.includes(model), alternatives]);
  }
  return { rows, signature: digest([canvas.id, revision, scope, rows, inputs]) };
}

export function confirmRun(review: RunReview, confirmation: RunConfirmation, canvas: CanvasDocument,
  models: readonly ModelDescriptor[], project: ProjectMetadata) {
  const invalid = () => new NodeValidationError('画布、输入或可用规格已变化，请重新检查。 Recheck the canvas, inputs and available settings.');
  if (!confirmation || review.signature !== confirmation.signature || !confirmation.selections ||
      typeof confirmation.selections !== 'object' || Array.isArray(confirmation.selections)) throw invalid();
  const overrides = new Map<string, RunChoice>();
  const nodeIds: string[] = [];
  for (const row of review.rows) {
    if (row.state === 'reuse') continue;
    nodeIds.push(row.id);
    if (row.state !== 'blocked') continue;
    const index = confirmation.selections[row.id];
    if (!Object.hasOwn(confirmation.selections, row.id) || !Number.isInteger(index) || !row.choices[index]) throw invalid();
    overrides.set(row.id, row.choices[index]);
  }
  if (!nodeIds.length || !overrides.size || Object.keys(confirmation.selections).length !== overrides.size) throw invalid();
  const snapshot = { ...canvas, nodes: canvas.nodes.map(n => applyNodeOverrides(n, { ...overrides.get(n.id) })) };
  const issue = validateCanvasWorkflowInputs(snapshot, nodeIds, 'zh-CN', project.entities, models);
  if (issue) throw new NodeValidationError(issue.message, issue.code);
  return { nodeIds, overrides, snapshot };
}
