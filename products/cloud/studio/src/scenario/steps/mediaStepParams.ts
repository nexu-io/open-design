import type { Model } from '../../../../shared/gateway';
import { generationOptions, type GenerationOption } from '../../../../shared/generation-options';
import type { ScenarioRun } from '../../../../shared/scenario-runs';

export const durationKeys = new Set(['duration', 'duration_seconds', 'music_length_ms']);
const minimalFieldKeys = new Set(['aspect_ratio', 'ratio', 'image_size', 'n', 'num_images', 'voice', ...durationKeys]);

export function workflowMusicDurationField(model: Model | undefined) {
  if (model?.modelId === 'elevenlabs-music-v2' && model.mode === 'text-to-audio'
    && (model.provider === 'account' || model.provider === 'opendesign')) {
    const account = model.provider === 'account';
    const unit = account ? 1 : 1000;
    return {
      unit,
      field: { key: account ? 'duration' : 'music_length_ms', label: 'Duration (seconds)', kind: 'number', min: 3 * unit, max: 60 * unit, step: unit, default: 3 * unit } as const,
    };
  }
}

export function pickMinimalFields(model: Model | undefined, hasInputImage: boolean): GenerationOption[] {
  if (!model) return [];
  const options = generationOptions(model, hasInputImage);
  if (!options) return [];
  return options.fields.filter(
    field =>
      (field.kind === 'choice' && field.choices && field.choices.length > 0 && (minimalFieldKeys.has(field.key) || field.presentation === 'ratio' || field.presentation === 'count')) ||
      (field.kind === 'number' && (minimalFieldKeys.has(field.key) || field.presentation === 'count')),
  ).slice(0, 3);
}

export function findUpstreamScript(run: ScenarioRun | null): string {
  if (!run) return '';
  for (const stepState of Object.values(run.steps)) {
    const active = stepState.iterations.find(iter => iter.id === stepState.activeIterationId);
    const activeScript = active?.outputs.find((out): out is { type: 'script'; text: string } => out.type === 'script');
    if (activeScript?.text.trim()) return activeScript.text;
    for (let i = stepState.iterations.length - 1; i >= 0; i -= 1) {
      const out = stepState.iterations[i].outputs.find((item): item is { type: 'script'; text: string } => item.type === 'script');
      if (out?.text.trim()) return out.text;
    }
  }
  return '';
}

export function secondsDurationField(field: GenerationOption): GenerationOption | undefined {
  if (!durationKeys.has(field.key)) return;
  if (field.kind === 'choice' && field.choices?.every(choice => typeof choice.value === 'number')) return field;
  if (field.kind !== 'number' || field.min === undefined || field.max === undefined || field.max <= field.min) return;
  if (field.key !== 'music_length_ms') return field;
  return { ...field, min: field.min / 1000, max: field.max / 1000, step: (field.step ?? 1000) / 1000 };
}
