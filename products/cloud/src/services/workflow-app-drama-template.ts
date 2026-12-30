import { CloudError } from '../contracts/errors.ts';
import { directorCast, directorReadings, directorSlots, withDirectorVoices } from './workflow-app-drama-casting.ts';
import { dramaPlannerVisuals } from './workflow-app-drama-visual.ts';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { commerceSchedule, fitCommerceSchedule } from '../../shared/drama-ad-template.ts';
import { incompatibleDramaClip } from '../../shared/drama-ad-video.ts';
import type { Model } from '../../shared/gateway.ts';
import { isDramaVoiceOnly } from '../../shared/drama-ad-timeline.ts';
import type { WorkflowAppDramaAdConfig, WorkflowAppDramaPlan } from '../../shared/workflow-apps.ts';
import { dialogueFromBeatLines, directorScene, estimateDramaSpeechSeconds, loadDramaAdDirectorSkill } from './workflow-app-drama-director.ts';
import { buildSrtFromBeats, type WorkflowAppLlmPlanInput } from './workflow-app-runner-helpers.ts';

const director = fileURLToPath(new URL('./commerce-dialogue/bridge.py', import.meta.url));
type Schedule = NonNullable<ReturnType<typeof commerceSchedule>>;

function templateVideo(models: readonly Model[], cfg: WorkflowAppDramaAdConfig) {
  const video = models.find(m => m.modality === 'video' && m.modelId === cfg.videoModel);
  if (!video || !['9:16', '16:9'].includes(cfg.aspectRatio)) {
    throw new Error(`The selected model is unavailable for the ${cfg.aspectRatio} template. Choose another model.`);
  }
  return video;
}

export function checkTemplateModel(
  models: readonly Model[], cfg: WorkflowAppDramaAdConfig, shots: readonly { durationSec: number }[],
): void {
  const issue = incompatibleDramaClip(templateVideo(models, cfg), shots, cfg.aspectRatio);
  if (issue !== undefined) {
    const reason = issue === 0 ? 'use a cast reference for this aspect ratio' : `render ${issue}s clips`;
    throw new Error(`The selected video model cannot ${reason}. Choose another model before generating.`);
  }
}

const ESTIMATE_CHANGED = 'The video estimate changed. Review the new clip count and price before generating.';

/** Legacy callers without a quote did not approve expanding the app's clip budget. */
export function checkUnquotedFeed(cfg: WorkflowAppDramaAdConfig, timeline?: Schedule['timeline']): void {
  if (timeline && timeline.shots.length > cfg.shotCount) {
    throw new CloudError('INVALID_ARGUMENT', ESTIMATE_CHANGED, { status: 400 });
  }
}

/** Refuse a changed clip count or duration before a paid call, even after a catalog refresh. */
export function verifyDramaEstimate(estimate: readonly number[], shots: readonly { durationSec: number }[]): void {
  if (estimate.length !== shots.length || shots.some((shot, i) => shot.durationSec !== estimate[i])) {
    throw new Error(ESTIMATE_CHANGED);
  }
}

export function confirmTemplateEstimate(
  schedule: Schedule, models: readonly Model[], cfg: WorkflowAppDramaAdConfig, estimate?: readonly number[],
  capped?: Schedule,
): Schedule {
  if (estimate) {
    schedule = fitCommerceSchedule(schedule, templateVideo(models, cfg), cfg.aspectRatio) ?? capped ?? schedule;
    verifyDramaEstimate(estimate, schedule.timeline.shots);
  } else if (schedule.templateId === 'commerce-dialogue/feed') {
    checkUnquotedFeed(cfg, schedule.timeline);
  }
  checkTemplateModel(models, cfg, schedule.timeline.shots);
  return schedule;
}

interface DirectedPlan {
  title: string;
  cast: string;
  continuity: string;
  keywords: string[];
  scenes: { name: string; camera: string; duration: number; lines: { text: string; start: number }[] }[];
  videos: { prompt: string; ratio: string; duration: number }[];
}

// Only a packaged local script receives untrusted text, always on stdin.
// No uploaded code, shell, API keys, identity tokens or media paths cross this boundary.
async function invoke<T>(data: object): Promise<T> {
  const input = JSON.stringify(data);
  if (Buffer.byteLength(input) > 1024 * 1024) throw new Error('Director input is too large.');
  return new Promise<T>((resolve, reject) => {
    const job = execFile('python3', ['-I', '-B', '-X', 'utf8', director], {
      env: {}, timeout: 15_000, maxBuffer: 2 * 1024 * 1024,
    }, (error, output) => {
      if (error) return reject(new Error('Could not run the commerce-dialogue director.', { cause: error }));
      try {
        const result = JSON.parse(output);
        if (result.error) return reject(new Error(result.error));
        resolve(result);
      } catch {
        reject(new Error('Invalid commerce-dialogue response.'));
      }
    });
    job.stdin?.on('error', reject);
    job.stdin?.end(input);
  });
}

function toPlan(
  { timeline, templateId, durationChoicesSec, maxClipSec }: Schedule,
  plan: DirectedPlan, aspectRatio: string, modelUsed: string, delivery: string[], visualStyle: string,
): WorkflowAppDramaPlan {
  if (plan.scenes.length !== timeline.shots.length || plan.videos.length !== plan.scenes.length) {
    throw new Error('Director scene count changed. Review the script before generating.');
  }
  const beats = plan.scenes.map((scene, i) => {
    const { durationSec, lines } = timeline.shots[i];
    const video = plan.videos[i];
    if (scene.duration !== durationSec || video.duration !== durationSec || video.ratio !== aspectRatio ||
        lines.length !== scene.lines.length || lines.some((line, j) =>
          line.text !== scene.lines[j].text || line.startSec !== scene.lines[j].start)) {
      throw new Error('Director timing differs from the preview. Review the script before generating.');
    }
    return {
      index: i + 1, durationSec, camera: scene.camera, action: scene.name, lines,
      dialogue: dialogueFromBeatLines(lines), visualPrompt: video.prompt,
      ...(delivery[i] && { deliveryGuide: delivery[i] }),
    };
  });
  return {
    templateId, title: plan.title, visualStyle,
    turnaroundPrompt: visualStyle && !plan.cast.includes(visualStyle) ? visualStyle + '\n' + plan.cast : plan.cast,
    continuityNote: plan.continuity, lockedKeywords: plan.keywords,
    sourceTimeline: true, timingVersion: 2, timingMode: timeline.timingMode, modelUsed,
    ...(durationChoicesSec && { durationChoicesSec }),
    ...(maxClipSec && { maxClipSec }),
    characters: timeline.roles.map(name => ({ name, appearance: '', wardrobe: '' })),
    beats, srt: buildSrtFromBeats(beats, plan.keywords),
  };
}

// The template times entire turns. Divide only the available speaking window
// into natural groups, never splitting decimals, thousands or currency units.
function clauseRanges(text: string, start: number, end: number): string[] {
  const clauses = text.split(/(?<=[。！？，、；!?;])|(?<=,)(?!\d)/u);
  const weights = clauses.map(clause => estimateDramaSpeechSeconds([clause])).filter(weight => weight > 0);
  if (weights.length < 2) return [];
  const total = weights.reduce((a, b) => a + b, 0);
  const span = Math.min(end - start, total + 0.2);
  if (span < 2.5) return [];
  let elapsed = 0;
  let from = start;
  const ranges: string[] = [];
  for (const weight of weights) {
    elapsed += weight;
    const until = start + span * elapsed / total;
    // Group quick interjections with their neighbours, including a short tail.
    if (elapsed < total && (until - from < 0.9 || start + span - until < 0.9)) continue;
    ranges.push(`${from.toFixed(2)}–${until.toFixed(2)}s`);
    from = until;
  }
  return ranges;
}

// A fixed slot may exceed the speech it contains. Keep the spoken clauses
// near their natural duration even if the script reserves time for action.
const MIN_SPEECH_SHARE = 0.6;

function guidePacing(shots: Schedule['timeline']['shots']): string[] {
  const meta = loadDramaAdDirectorSkill().meta.zh.pacing;
  const continues = (i: number) => {
    const last = shots[i]?.lines.at(-1);
    return last && last.speaker === shots[i + 1]?.lines[0]?.speaker && !/[。！？!?….][”’"]?$/u.test(last.text.trim());
  };
  return shots.map((shot, i) => {
    if (!shot.lines.length) return '';
    const spoken = estimateDramaSpeechSeconds(shot.lines.map(line => line.text));
    const share = spoken / (shot.durationSec - shot.lines[0].startSec);
    const cues = [share > 1 ? meta.dense : share < MIN_SPEECH_SHARE ? meta.sparse : meta.steady];
    if (continues(i - 1)) cues.push(meta.carryIn);
    for (const [j, line] of shot.lines.entries()) {
      const end = shot.lines[j + 1]?.startSec ?? shot.durationSec - 0.08;
      const ranges = clauseRanges(line.text, line.startSec, end);
      if (ranges.length > 1) {
        cues.push(meta.line.replace('{line}', String(j + 1)).replace('{ranges}', ranges.join(', ')));
      }
    }
    if (continues(i)) cues.push(meta.carryOut);
    return cues.join('');
  });
}

function lockedScenes(timeline: Schedule['timeline']) {
  return timeline.shots.map(shot => ({
    duration: shot.durationSec,
    lines: shot.lines.map(line => ({
      text: line.text, start: line.startSec,
      speaker: line.offscreen && !isDramaVoiceOnly(line.speaker) ? loadDramaAdDirectorSkill().meta.zh.offscreenPrefix + line.speaker : line.speaker,
    })),
  }));
}

/** Keep AMR Pilot as the only planner transport. The template owns both sides of the JSON contract. */
export async function commercePlanner(input: WorkflowAppLlmPlanInput) {
  const schedule = input.commerce;
  if (!schedule) return undefined;
  const locked = directorSlots(schedule.timeline).map(shot => ({
    duration: shot.durationSec,
    lines: shot.lines.map(({ id, text, startSec }) => ({ id, text, start: startSec })),
  }));
  const source = { script: input.script, direction: input.adaptationNote, aspectRatio: input.config.aspectRatio, locked };
  const request = await invoke<{ model: string; instructions: string; text: string }>(source);
  const meta = loadDramaAdDirectorSkill().meta.zh.pacing;
  const cues = guidePacing(schedule.timeline.shots);
  const payload = JSON.parse(request.text) as { scenes: { pacing?: string }[] };
  Object.assign(payload, dramaPlannerVisuals(input));
  if (input.hasSceneReference) Object.assign(payload, {
    environment: 'A fixed location image accompanies video shots. Keep the same geometry, entrances and light across angles. Avoid inventing set changes. Respect any location change explicitly written in the script.',
  });
  for (const [i, scene] of payload.scenes.entries()) {
    if (cues[i]) scene.pacing = meta.camera + cues[i];
  }
  return {
    ...request,
    text: JSON.stringify(payload),
    async complete(answer: Record<string, unknown>, model: string) {
      const roles = directorCast(answer.characters);
      // Older answers omitted the name array. Reuse a credit for delivery only
      // when the director independently used it in both descriptions.
      const { cast, continuity } = answer;
      const credits = answer.characters === undefined && typeof cast === 'string' && typeof continuity === 'string'
        ? schedule.timeline.shots.flatMap(shot => shot.lines.map(line => line.speaker))
          .filter(name => cast.includes(name) && continuity.includes(name))
        : roles;
      const voiceReadings = directorReadings(input.script, schedule.timeline,
        Array.isArray(answer.shots) ? answer.shots : [], credits, true);
      const timeline = withDirectorVoices(schedule.timeline, voiceReadings);
      const plan = await invoke<DirectedPlan>({ ...source, locked: lockedScenes(timeline), answer });
      const delivery = guidePacing(timeline.shots).map(cue => cue && meta.performance + cue);
      const resolved = { ...timeline, roles };
      return {
        ...toPlan({ ...schedule, timeline: resolved }, plan, source.aspectRatio, model, delivery,
          typeof answer.visualStyle === 'string' ? answer.visualStyle.trim().slice(0, 400) : ''),
        ...directorScene(answer, input),
        ...(voiceReadings && { voiceReadings }),
      };
    },
  };
}
