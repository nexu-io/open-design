import { z } from 'zod';
import type { AdaptedShotSpec } from '../../../../packages/opentv-shared/remake-types.ts';

const cue = z.string().trim().min(1).max(320);
export const cutToNextSchema = z.object({
  kind: z.enum(['action', 'reaction']),
  leadOut: cue,
  nextFrame: cue,
  match: cue,
});

export const continuityDirection = [
  '同场连续两镜在前镜填写 cutToNext。action 表示同一人物接续动作，reaction 表示另一人物对上一镜作出反应。换场、跳时、独立蒙太奇、最后一镜省略此字段。',
  'cutToNext 的三个描述用英文，各不超过 24 词。leadOut 写切镜前的可见信号和收尾动作，nextFrame 写下一镜开头实际可见的姿态与构图，match 只写切点处共享的可见细节。不得写台词。',
  '系统将 leadOut 加入前镜动态指令，将 nextFrame 加入下镜首帧和动态指令，将 match 用于两镜。先核对这些信息与两镜 visualPrompt、motionPrompt 一致。',
].join('\n');

export function canConnectShots(
  shot: AdaptedShotSpec,
  next: AdaptedShotSpec | undefined,
  cut: NonNullable<AdaptedShotSpec['cutToNext']>,
): boolean {
  return Boolean(next && shot.sceneId && shot.sceneId === next.sceneId &&
    (cut.kind === 'reaction' || shot.characterIds.some(id => next.characterIds.includes(id))));
}

// A cut belongs to a pair, not to either shot in isolation. Keep the draft
// editable and compile it only when building the workflow.
export function directShots(draft: AdaptedShotSpec[]): AdaptedShotSpec[] {
  const shots = draft.map((shot, i) => ({ ...shot, index: i + 1 }));
  for (const [i, shot] of shots.entries()) {
    const cut = shot.cutToNext;
    const next = shots[i + 1];
    if (!cut) continue;
    if (!canConnectShots(shot, next, cut)) {
      delete shot.cutToNext;
      continue;
    }
    const opening = 'Opening composition: ' + cut.nextFrame + '\nAt the opening only, where visible: ' + cut.match;
    const resume = cut.kind === 'action'
      ? 'Continue the movement from this pose without restarting it.'
      : 'Show the visible response from this viewpoint.';
    // The end pose may not exist yet at the start (e.g. a prop changing hands).
    shot.motionPrompt += '\nBefore the cut: ' + cut.leadOut + '\nEnd pose, where visible: ' + cut.match;
    next.visualPrompt += '\n' + opening;
    next.motionPrompt = [opening, resume, next.motionPrompt].join('\n');
  }
  return shots;
}
