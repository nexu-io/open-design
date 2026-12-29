import type { HostMapping } from '../../../build/resolve-host.ts';

export default [
  { from: 'studio/src/motion/ModelAssetPreview.tsx', to: './Preview.tsx', exports: ['ModelAssetPreview'] },
  { from: 'studio/src/motion/gameAssetPreview/InterchangePreview.tsx', to: './Preview.tsx', exports: ['default'] },
  { from: 'studio/src/motion/modelThumbnail.ts', to: './thumbnail.ts', exports: ['useModelThumbnail'] },
] as const satisfies readonly HostMapping[];
