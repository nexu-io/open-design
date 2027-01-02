import type { PoolItem, ScenarioRun } from '../../../shared/scenario-runs';
import { scenarioConcisePrompt, type ScenarioBriefField, type ScenarioDefinition, type ScenarioId, type ScenarioPromptIntegration } from '../../../shared/scenarios';
import { buildSuperAgentHandoff, type SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { needsProductDraft } from './studioBriefState';
import { parseQuickProductUrl } from './studioShowcaseData';

type TranslateFn = (key: string, params?: Record<string, string | number>) => string;

function applyPendingQuickUrlPatch(params: {
  quickUrl: string;
  freshValues: Record<string, string>;
  scenarioId: ScenarioId;
  isZh: boolean;
  update: (patch: Record<string, string>) => void;
}): boolean {
  const rawQuickUrl = params.quickUrl.trim();
  if (!rawQuickUrl || rawQuickUrl === (params.freshValues.pageUrl ?? '').trim()) return false;
  const parsedQuick = parseQuickProductUrl(rawQuickUrl, params.scenarioId, params.isZh);
  if (!parsedQuick) return false;
  const patch = { ...parsedQuick.patch, productSource: parsedQuick.isSample ? 'sample' : 'link-only' };
  Object.assign(params.freshValues, patch);
  params.update(patch);
  return true;
}

/** Auto-applies a valid unsaved URL on an empty draft; returns false when confirmation or fix is required. */
export function resolvePendingUrlBeforeLaunch(params: {
  urlEdited: boolean;
  quickUrl: string;
  savedUrl: string | undefined;
  run: ScenarioRun | null;
  freshValues: Record<string, string>;
  hasVisual: boolean;
  scenarioId: ScenarioId;
  isZh: boolean;
  update: (patch: Record<string, string>) => void;
}): 'ok' | 'applied' | 'blocked' {
  const raw = params.quickUrl.trim();
  if (!params.urlEdited || raw === (params.savedUrl ?? '')) return 'ok';
  const parsed = parseQuickProductUrl(raw, params.scenarioId, params.isZh);
  if (!parsed || needsProductDraft(params.run, params.freshValues, parsed.patch.pageUrl, params.hasVisual)) {
    return 'blocked';
  }
  return applyPendingQuickUrlPatch({
    quickUrl: params.quickUrl,
    freshValues: params.freshValues,
    scenarioId: params.scenarioId,
    isZh: params.isZh,
    update: params.update,
  }) ? 'applied' : 'blocked';
}

export function buildScenarioAgentHandoff(params: {
  scenario: ScenarioDefinition;
  run: ScenarioRun;
  idea?: string;
  t: TranslateFn;
  locale: string;
  integration?: ScenarioPromptIntegration | null;
  sourceStudio: SuperAgentHandoffPayload['sourceStudio'];
  submission?: SuperAgentHandoffPayload['submission'];
}) {
  const { scenario, run, idea, t, locale, integration, sourceStudio, submission } = params;
  const visible = (idea ?? '').trim();
  const pageUrl = typeof run?.brief?.pageUrl === 'string' ? run.brief.pageUrl.trim() : '';
  const productName = typeof run?.brief?.productName === 'string' ? run.brief.productName.trim() : '';
  const brandName = typeof run?.brief?.brandName === 'string' ? run.brief.brandName.trim() : '';

  const detailLines = [
    pageUrl ? `${t('Product or source URL')}: ${pageUrl}` : '',
    productName && !visible.includes(productName) ? `${t('Product name')}: ${productName}` : '',
    visible,
  ].filter(Boolean);

  const combined = detailLines.join('\n');
  const prompt = combined
    ? t('Make the full kit for this workflow: {idea}', { idea: combined })
    : t('Make the full kit for this workflow');

  let urlHost = '';
  if (pageUrl) {
    try {
      urlHost = new URL(pageUrl).hostname.replace(/^www\./i, '');
    } catch {
      // fail-open: fall back to other title candidates when URL cannot be parsed.
      urlHost = '';
    }
  }
  const title = (productName || brandName || urlHost || visible.split('\n')[0]?.trim() || t(scenario.title)).slice(0, 60);
  const hiddenInstructions = scenarioConcisePrompt(scenario, run, { locale, integration });
  const handoff = buildSuperAgentHandoff({
    kind: 'workflow', id: scenario.id, title: t(scenario.title), subtitle: t(scenario.subtitle),
    category: scenario.category, runId: run.id,
  }, { prompt, hiddenInstructions, locale, autoSend: true, newChat: true });
  return { title, payload: { ...handoff, sourceStudio, submission } };
}

export function hasScenarioLaunchInput(params: {
  values: Record<string, string>;
  inputFields: readonly ScenarioBriefField[];
  productImageCount: number;
  referenceCount: number;
  poolItems: readonly PoolItem[];
}): boolean {
  const { values, inputFields, productImageCount, referenceCount, poolItems } = params;
  if ((values.pageUrl ?? '').trim()) return true;
  if (
    productImageCount > 0
    || referenceCount > 0
    || poolItems.some(item => item.kind === 'image' && (item.source === 'upload' || item.tags.includes('product')))
  ) {
    return true;
  }
  return Boolean(
    (values.idea ?? '').trim()
    || (values.productName ?? '').trim()
    || (values.brandName ?? '').trim()
    || inputFields.some(field => Boolean((values[field.id] ?? '').trim())),
  );
}

/** True when an enabled video deliverable has not yet landed in the run outputs. */
export function hasPendingVideoDeliverable(
  deliverables: readonly { id: string; type: string }[],
  run: ScenarioRun | null,
  poolItems: readonly PoolItem[],
): boolean {
  if (!run) return false;
  return deliverables.some(step =>
    step.type === 'video'
    && run.steps[step.id]?.status !== 'skipped'
    && !poolItems.some(item => item.stepId === step.id && item.kind === 'video')
    && !(run.steps[step.id]?.iterations ?? []).some(iter => iter.outputs.some(out => out.type === 'pool')),
  );
}
