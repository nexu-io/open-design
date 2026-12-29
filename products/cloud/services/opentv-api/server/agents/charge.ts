import { AsyncLocalStorage } from 'node:async_hooks';
import { MissingProviderCredentialsError } from '../providers/errors.ts';
import { quoteModelGenerationCostUsd } from '../../../../packages/opentv-shared/model-presets.ts';
import { applyNodeOverrides } from '../../../../packages/opentv-shared/node-validation.ts';
import type { AccountStatus, CanvasDocument, CanvasNode, ModelDescriptor } from '../../../../packages/opentv-shared/types.ts';

// Keep the snapshot server-side. The account scope rotates on credential or workspace changes.
export function chargeScope(account: AccountStatus) {
  return JSON.stringify([account.signedIn, account.userId, account.workspaceId, account.activeWorkspace?.workspaceId ?? null, account.accountScope]);
}

type RequiredProviders = Partial<Record<'image' | 'video' | 'audio', string>>;

function spec({ id, type, data }: CanvasNode, providers: RequiredProviders) {
  const required = type === 'image' || type === 'video' || type === 'audio' ? providers[type] : undefined;
  const provider = required === 'opendesign' ? 'opendesign-account' : required ?? data.providerId;
  return {
    id, type, provider, model: data.model, mode: data.mode,
    durationSec: data.durationSec ?? (type === 'video' ? 5 : undefined),
    resolution: data.resolution ?? (type === 'video' ? '720p' : undefined),
    aspectRatio: data.aspectRatio, audio: data.generateAudio ?? false, outscale: data.outscale,
    width: data.width, height: data.height, fps: data.fps, count: data.count ?? 1,
  };
}

export function chargeSnapshot(
  account: AccountStatus, canvas: CanvasDocument, tool: string, args: Record<string, unknown>, providers: RequiredProviders,
) {
  const ids = tool === 'opentv_run_node' ? [args.nodeId]
    : tool === 'opentv_run_workflow' ? args.nodeIds : [];
  const nodes = canvas.nodes.filter(node => tool !== 'opentv_extract_entities' &&
    (!Array.isArray(ids) || !ids.length || ids.includes(node.id)))
    .map(node => spec(applyNodeOverrides(node, tool === 'opentv_run_node'
      ? args.overrides as Record<string, unknown> | undefined : undefined), providers));
  // A BYOK-only approval must never authorize a fallback to OpenDesign.
  const usesAccount = !nodes.length || nodes.some(node =>
    node.type !== 'editor' && (!node.provider || node.provider === 'opendesign-account' || node.provider === 'opendesign'));
  return { tool, scope: usesAccount ? chargeScope(account) : null, canvasId: canvas.id, nodes };
}

export type ChargeSnapshot = ReturnType<typeof chargeSnapshot>;

export function chargeDetail(snapshot: ChargeSnapshot, models: ModelDescriptor[]) {
  return snapshot.nodes.map(node => {
    const model = models.find(m => m.id === node.model && (!node.provider || m.providerId === node.provider));
    const cost = model && (node.type === 'video' || node.type === 'image')
      ? quoteModelGenerationCostUsd(model, { durationSec: node.durationSec, resolution: node.resolution, count: Number(node.count) })
      : undefined;
    return [node.id, node.provider, node.model || node.type, node.mode, node.durationSec && node.durationSec + 's',
      node.resolution, node.aspectRatio, node.width && node.width + 'px W', node.height && node.height + 'px H',
      node.fps && node.fps + ' fps', node.outscale && node.outscale + '×', '×' + node.count,
      cost !== undefined && '≈ $' + cost].filter(Boolean).join(' · ');
  }).join('\n');
}

// Carries only the current tool's approval through the write queue and nested workflow calls.
export const activeCharge = new AsyncLocalStorage<ChargeSnapshot>();

export function checkChargeAccount(account: AccountStatus | undefined, workspaceId: string | undefined) {
  const approved = activeCharge.getStore();
  if (approved && (!account?.signedIn || approved.scope !== chargeScope(account) ||
      account.activeWorkspace?.workspaceId !== workspaceId)) {
    throw new MissingProviderCredentialsError('Billing workspace changed or unavailable. Confirm again. 扣费工作区已变更或不可用，请重新确认。');
  }
}

export function withOriginalSettings(canvas: CanvasDocument, original: CanvasDocument, approved: ChargeSnapshot) {
  const ids = new Set(approved.nodes.map(node => node.id));
  const nodes = canvas.nodes.map(node => {
    const prior = ids.has(node.id) && original.nodes.find(item => item.id === node.id);
    if (!prior) return node;
    const data = { ...node.data };
    for (const key of ['model', 'providerId', 'mode', 'durationSec', 'resolution', 'aspectRatio',
      'generateAudio', 'outscale', 'width', 'height', 'fps', 'count']) {
      if (key in prior.data) data[key] = prior.data[key];
      else delete data[key];
    }
    return { ...node, data };
  });
  return { ...canvas, nodes };
}
