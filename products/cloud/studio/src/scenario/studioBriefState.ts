import type { ScenarioRun } from '../../../shared/scenario-runs';
import type { StudioStyleOption } from './scenarioStudios';

export function restoredStudioStyle(options: readonly StudioStyleOption[], values: Record<string, string>) {
  const fields = new Set(options.flatMap(option => Object.keys(option.patch)));
  const hasStyle = [...fields].some(field => values[field]?.trim());
  return options.find(option => Object.entries(option.patch).every(([field, value]) => values[field] === value))
    ?? (hasStyle ? null : options[0] ?? null);
}

/** Existing content stays in its original run when a different product source is selected. */
export function needsProductDraft(run: ScenarioRun | null, values: Record<string, string>, nextUrl: string, hasVisual: boolean) {
  if (values.pageUrl === nextUrl) return false;
  return hasVisual || Boolean(run?.pool.length)
    || Object.entries(values).some(([key, value]) => Boolean(value?.trim()) && [
      'pageUrl', 'productName', 'productDescription', 'brandName', 'idea', 'salePrice', 'originalPrice', 'promoCode', 'discountPercent', 'cta',
    ].includes(key))
    || Object.values(run?.steps ?? {}).some(step => step.iterations.length > 0);
}
