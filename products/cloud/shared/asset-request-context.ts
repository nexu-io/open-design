import { mediaWorkbench, type MediaWorkbench } from './media-workbench.ts';

export type { MediaWorkbench as AssetGenerationWorkbench } from './media-workbench.ts';

/** Only the calling workbench can opt in. Tool arguments and model parameters are never routing hints. */
export function assetRequestContext(args: Record<string, unknown>, workbench?: MediaWorkbench) {
  if (args.action !== 'generate') return {};
  const selected = workbench === 'game' ? workbench : mediaWorkbench(workbench, args.modality);
  return selected ? { mediaWorkbench: selected } : {};
}
