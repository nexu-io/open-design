import type { WorkflowAppDramaPlan, WorkflowAppShotState } from './workflow-apps.ts';

export const MAX_DRAMA_SHOT_EDIT = 4_000;

/** A retry can renumber clips. Require the stable slot and reviewed version as well as the display index. */
export interface DramaShotEdit {
  readonly slot: string;
  readonly version: number;
  readonly turnaroundVersion: number;
  readonly prompt: string;
}

/**
 * The commerce director stores a complete, ready-to-send prompt. Expose only its camera
 * block. Never replace incidental occurrences of the same words in dialogue or continuity.
 * Legacy prompts without an unambiguous boundary still support an unedited reroll.
 */
export function dramaShotEditor(shot: WorkflowAppShotState, plan: WorkflowAppDramaPlan) {
  const camera = shot.camera?.trim() ?? '';
  const visual = shot.visualPrompt;
  if (!plan.templateId) {
    const text = camera && !visual.includes(camera) ? [camera, visual.trim()].filter(Boolean).join('\n') : visual.trim();
    return { text, apply: (prompt: string) => ({ camera: prompt, visualPrompt: prompt }) };
  }
  if (!camera) return undefined;
  const context = plan.continuityNote ? '\n' + plan.continuityNote : '';
  const block = context + '\n' + camera + '\n';
  const start = visual.indexOf(block);
  if (start < 0 || start !== visual.lastIndexOf(block)) return undefined;
  const offset = start + context.length + 1;
  return {
    text: camera,
    apply: (prompt: string) => ({
      camera: prompt,
      visualPrompt: visual.slice(0, offset) + prompt + visual.slice(offset + camera.length),
    }),
  };
}
