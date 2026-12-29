import { getAllowedDurations, pickClosestDuration } from './model-capabilities.ts';
import type { ModelDescriptor } from './types.ts';

// Draft validation boundary. Model permissions still come from the live catalog.
export const MAX_EPISODE_SEC = 60;
export const MAX_SHOT_SEC = MAX_EPISODE_SEC;
export function runtimeSec(shots: { durationSec: number }[]): number {
  return shots.reduce((sum, s) => sum + s.durationSec, 0);
}

export function episodeLimitWarning(seconds: number): string {
  return seconds > MAX_EPISODE_SEC
    ? '按当前模型预计 ' + Math.ceil(seconds) + ' 秒，单集最多 ' + MAX_EPISODE_SEC + ' 秒。请缩短分镜、精简对白或换用支持更短时长的模型。'
    : '';
}

export function shootingDurations(model?: ModelDescriptor): number[] {
  // getAllowedDurations has generic editor defaults. Don't advertise those as
  // entitlements when a provider hasn't published its duration list.
  if (model?.available === false || !model?.capabilities?.durations?.length) return [];
  return getAllowedDurations(model).filter(n => n <= MAX_SHOT_SEC);
}

export function durationLabel(options: number[]): string {
  if (!options.length) return '';
  const continuous = options.length > 1 && options.every((n, i) => n === options[0] + i);
  return (continuous ? options[0] + '–' + options.at(-1) : options.join('/')) + ' 秒';
}

// A pacing estimate, not a TTS measurement. Count words for Latin dialogue so
// that a name or an English line isn't timed as individual Chinese characters.
export function speechSeconds(dialogue: string): number {
  const words = dialogue.match(/[a-z]+(?:['’][a-z]+)*/gi) ?? [];
  const other = dialogue.replace(/[a-z]+/gi, '').match(/[\p{L}\p{N}]/gu) ?? [];
  return Math.ceil(words.length / 2.5 + other.length / 4);
}

export interface ShotTimingInput {
  durationSec: number;
  dialogue: string;
  lines?: { text: string }[];
  // Present only on compiled shots whose duration changed. A second model
  // switch must start from the draft, not from the last model's clipped value.
  requestedDurationSec?: number;
}

export function planShotTiming(shot: ShotTimingInput, model?: ModelDescriptor) {
  const allowed = shootingDurations(model);
  const requested = shot.requestedDurationSec ?? shot.durationSec;
  const speechSec = speechSeconds(shot.lines ? shot.dialogue.replace(/^[^：:\n]+[：:]/gm, '') : shot.dialogue);
  if (shot.lines && allowed.includes(requested)) return { durationSec: requested, speechSec, requested };
  const fits = allowed.filter(n => n >= speechSec);
  const durationSec = fits.length
    ? pickClosestDuration(fits, requested)
    : allowed.at(-1) ?? requested;
  return { durationSec, speechSec, requested };
}

export function timingNote({ durationSec, speechSec, requested }: ReturnType<typeof planShotTiming>) {
  if (speechSec > durationSec) return `台词约需 ${speechSec} 秒，这一镜只有 ${durationSec} 秒。建议精简台词或换更长的模型。`;
  if (durationSec < requested) return `原计划 ${requested} 秒，按模型档位调整到 ${durationSec} 秒。可换模型保留动作时间。`;
  if (durationSec > requested) return `按${speechSec > requested ? '台词长度' : '模型档位'}从 ${requested} 秒调整到 ${durationSec} 秒。`;
  return '';
}

export function draftTimingDirection(model?: ModelDescriptor) {
  const options = shootingDurations(model);
  const limit = options.length
    ? `每镜 durationSec 仅从以下秒数中选择：${options.join('、')}。`
    : '根据表演长度估计每镜 durationSec，模型时长档位待开拍时核对。';
  return limit + '按动作难度和台词分配时间，短反应可短，连续动作给足完成时间，避免每镜等长或刻意用满上限。中文对白可按每秒约 4 字估时，另留停顿和反应时间。超时优先精简台词或把动作和反应分镜，保留因果。';
}

// Prefer a real dialogue exchange with room for a physical response. An absent
// duration list is not evidence that a provider can shoot long scenes.
export function supportsSceneTakes(model?: ModelDescriptor): boolean {
  return supportsTimedTakes(model) && shootingDurations(model).some(sec => sec >= 10);
}

export function supportsTimedTakes(model?: ModelDescriptor): boolean {
  return model?.modality === 'video' && model.available !== false && model.supportsAudioOutput === true &&
    Boolean(model.supportedModes?.some(m => m.replaceAll('_', '-') === 'text-to-video')) &&
    shootingDurations(model).length > 0;
}

export function preferredSceneModel(models: ModelDescriptor[]): ModelDescriptor | undefined {
  const eligible = models.filter(supportsSceneTakes);
  // Prefer a sound model with reference support and a transferable duration
  // range. The writer can still use any catalog model explicitly chosen.
  for (const id of ['wan-2.7', 'doubao-seedance-2-5-260628', 'doubao-seedance-2-5-flash-261115']) {
    const match = eligible.find(m => m.id === 'opendesign:' + id);
    if (match) return match;
  }
  return eligible.sort((a, b) => Math.max(...shootingDurations(b)) - Math.max(...shootingDurations(a)))[0];
}
