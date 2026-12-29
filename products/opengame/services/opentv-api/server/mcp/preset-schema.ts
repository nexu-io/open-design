import { z } from 'zod';
export { normalizeNodeStylePresets } from '../../../../packages/opentv-shared/node-presets.ts';

export const STYLE_PRESETS_SCHEMA = z
  .object({
    styleId: z.string().optional(),
    paletteId: z.string().optional(),
    compositionId: z.string().optional(),
    rhythmId: z.string().optional(),
    cameraId: z.string().optional(),
    characterIds: z.array(z.string()).optional(),
    styleIds: z.array(z.string()).optional(),
    paletteIds: z.array(z.string()).optional(),
    compositionIds: z.array(z.string()).optional(),
    rhythmIds: z.array(z.string()).optional(),
    cameraIds: z.array(z.string()).optional(),
  })
  .optional();
