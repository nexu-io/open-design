import { scenarioPromptLocales } from './scenario-prompt-locales.ts';
import { fillScenarioTemplate, type ScenarioDefinition, type ScenarioStepDefinition } from './scenarios.ts';

type Brief = Record<string, string | string[]>;
type Draft = Record<string, unknown>;

function promptLocale(locale: string): string {
  const requested = locale.toLowerCase().replaceAll('_', '-');
  const language = requested.split('-')[0];
  const supported = Object.keys(scenarioPromptLocales);
  return supported.find(key => key.toLowerCase() === requested)
    ?? supported.find(key => key.toLowerCase().split('-')[0] === language)
    ?? 'en';
}

function promptFieldSeparator(language: string): string {
  return language === 'zh-CN' || language === 'ja' ? '：' : language === 'fr' ? '\u00a0: ' : ': ';
}

const CREATIVE_CONTEXT_FIELDS_BY_STEP: Partial<Record<ScenarioStepDefinition['type'], readonly string[]>> = {
  image: ['idea', 'visualStyle', 'brandTone'],
  video: ['idea', 'tone', 'visualStyle', 'brandTone'],
  'web-page': ['idea', 'tone', 'visualStyle', 'brandTone'],
  'social-pack': ['idea', 'tone', 'visualStyle', 'brandTone'],
};

/**
 * Appends step-appropriate creative context from the campaign brief without
 * injecting structured generation parameters (such as aspect ratio), UI-only
 * deliverable tags, or raw review URLs into natural-language prompts.
 */
export function appendScenarioCreativeContext(
  prompt: string,
  scenario: ScenarioDefinition,
  brief: Brief,
  locale: string,
  stepType?: ScenarioStepDefinition['type'],
): string {
  const baseFields = stepType
    ? CREATIVE_CONTEXT_FIELDS_BY_STEP[stepType] ?? []
    : ['idea', 'tone', 'visualStyle', 'brandTone'];
  if (!baseFields.length) return prompt;
  const fieldIds = stepType !== 'image' && brief.commerceGoal === 'review-shorts'
    ? [...baseFields, 'buyerReviews']
    : baseFields;
  const language = promptLocale(locale);
  const terms = scenarioPromptLocales[language].terms;
  const separator = promptFieldSeparator(language);
  const normalizedPrompt = prompt.replaceAll('\u00a0', ' ');
  const extra: string[] = [];
  for (const id of fieldIds) {
    const field = scenario.briefFields.find(item => item.id === id);
    const raw = brief[id];
    const value = Array.isArray(raw) ? raw.join(', ') : raw?.trim();
    if (!field || !value) continue;
    const option = field.options?.find(item => item.id === value);
    const label = terms[field.label] ?? field.label;
    const shown = option ? terms[option.label] ?? option.label : value;
    const line = `${label}${separator}${shown}`;
    const normalizedLine = line.replaceAll('\u00a0', ' ');
    if (
      !prompt.includes(line)
      && !normalizedPrompt.includes(normalizedLine)
      && !normalizedPrompt.includes(`${label}: ${shown}`)
      && !prompt.includes(`${label}：${shown}`)
    ) {
      extra.push(line);
    }
  }
  return [prompt, ...extra].filter(Boolean).join('\n');
}

export function scenarioStepPrompt(
  scenario: ScenarioDefinition,
  step: ScenarioStepDefinition,
  brief: Brief,
  locale: string,
): string {
  if (!step.promptTemplate) return '';
  const language = promptLocale(locale);
  const { actions, terms } = scenarioPromptLocales[language];
  const instruction = actions[step.id];
  if (!instruction) return fillScenarioTemplate(step.promptTemplate, brief);

  const list = new Intl.ListFormat(language, { style: 'short', type: 'unit' });
  const separator = promptFieldSeparator(language);
  const fieldIds = [...new Set(Array.from(step.promptTemplate.matchAll(/\{(\w+)\}/g), match => match[1]))];
  const lines = [instruction];
  for (const id of fieldIds) {
    const field = scenario.briefFields.find(item => item.id === id);
    const raw = brief[id];
    const values = (Array.isArray(raw) ? raw : [raw ?? '']).map(value => value.trim()).filter(Boolean);
    if (!field || !values.length) continue;
    const localized = values.map(value => {
      const option = field.options?.find(item => item.id === value);
      return option ? terms[option.label] ?? option.label : value;
    });
    lines.push(`${terms[field.label] ?? field.label}${separator}${list.format(localized)}`);
  }
  return appendScenarioCreativeContext(lines.join('\n'), scenario, brief, locale, step.type);
}

export function isAutomaticScenarioPrompt(
  scenario: ScenarioDefinition,
  step: ScenarioStepDefinition,
  brief: Brief,
  draft: Draft,
): boolean {
  if (!step.promptTemplate || draft.promptEdited === true) return false;
  if (typeof draft.prompt !== 'string' || !draft.prompt.trim()) return true;
  // A step with a saved iteration can still carry the seed from before the brief was filled in.
  const storedLocale = draft.promptLocale;
  if (typeof storedLocale === 'string') {
    return draft.prompt === scenarioStepPrompt(scenario, step, brief, storedLocale)
      || draft.prompt === scenarioStepPrompt(scenario, step, {}, storedLocale);
  }
  // Legacy drafts stored the English template output without identifying its locale.
  return draft.prompt === fillScenarioTemplate(step.promptTemplate, brief)
    || draft.prompt === fillScenarioTemplate(step.promptTemplate, {});
}

export function resolveScenarioStepPrompt(
  scenario: ScenarioDefinition,
  step: ScenarioStepDefinition,
  brief: Brief,
  draft: Draft,
  locale: string,
): string {
  return isAutomaticScenarioPrompt(scenario, step, brief, draft)
    ? scenarioStepPrompt(scenario, step, brief, locale)
    : typeof draft.prompt === 'string' ? draft.prompt : '';
}
