export type AssetGenerationWorkbench = 'game';

/** Only the calling workbench can opt in. Tool arguments and model parameters are never routing hints. */
export function assetRequestContext(args: Record<string, unknown>, workbench?: AssetGenerationWorkbench) {
  return args.action === 'generate' && workbench === 'game' ? { mediaWorkbench: workbench } : {};
}
