import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { Sandbox } from './runtime.ts';

const view = z.enum(['quad', 'front', 'back', 'right', 'left', 'top', 'iso']);
const options = {
  unit: z.enum(['m', 'mm']).default('m'),
  views: z.union([view, z.array(view).min(1).max(7)]).default('quad'),
};
export const build = z.object({
  kind: z.literal('sculta-build'), ...options, strict: z.boolean().default(true),
  code: z.string().trim().min(1).max(65536),
});
export const render = z.object({
  kind: z.literal('sculta-render'), ...options, scriptAssetId: z.string().min(1),
});

// Follow server/media/sculta.ts buildScultaAsset's eval/scene/critique and render
// protocol. Only the service subtree ships, so callers send the selected preset code.
// The pinned WASM CLI disables filesystem imports. Re-render from the paired
// script as in renderScultaGlbView, never from a caller-supplied local path.
export async function sculta(s: Sandbox, job: z.output<typeof build | typeof render>, paired?: string) {
  const script = join(s.dir, 'scene.sculta');
  const glb = join(s.dir, 'scene.glb');
  if (job.kind === 'sculta-build') {
    await writeFile(script, job.code + '\n');
  } else {
    if (!paired || (await stat(paired)).size > 262145) throw new Error('Invalid Sculta script');
    await writeFile(script, await readFile(paired));
  }

  const previews = [];
  const views = typeof job.views === 'string' ? [job.views] : job.views;
  for (const angle of new Set(views)) {
    const file = join(s.dir, angle + '.png');
    const args = ['--scene', '--unit', job.unit, '--view', angle, '--size', '768'];
    if (job.kind === 'sculta-build' && !previews.length) {
      const report = await s.run(s.config.sculta, ['eval', ...args, job.strict ? '--strict' : '--no-strict',
        '--json', '--critique', '--out', glb, '--render', file, script]);
      if (!JSON.parse(report).ok || !(await stat(glb)).size) throw new Error('Sculta build failed');
    } else {
      await s.run(s.config.sculta, ['render', ...args, '--no-strict', '--out', file, script]);
    }
    if (!(await stat(file)).size) throw new Error('Sculta preview failed');
    previews.push({ angle, file });
  }
  return { glb, script, previews };
}
