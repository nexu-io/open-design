import { isInteractiveWorkflowTemplate } from '../../../../packages/opentv-shared/interactive-cms.ts';
import {
  OPENTV_PRISM_INTERACTIVE_PAGE_ID,
  OPENTV_PRISM_PAGE_ID,
  UUID_PATTERN,
} from '../../../../packages/opentv-shared/prism-templates.ts';
import type { WorkflowTemplate } from '../../../../packages/opentv-shared/types.ts';
import { PrismTemplateCatalog, type PrismTemplateCatalogOptions } from './prism-templates.ts';

export const INTERACTIVE_PRISM_ALLOWED_PAGE_IDS: readonly string[] = [
  OPENTV_PRISM_INTERACTIVE_PAGE_ID,
  OPENTV_PRISM_PAGE_ID,
];

export function localizeWorkflowTemplate(template: WorkflowTemplate, locale?: string): WorkflowTemplate {
  if (!locale || !template.i18n) return template;
  const trimmed = locale.trim();
  const base = trimmed.split('-')[0]?.toLowerCase();
  const entry =
    template.i18n[trimmed] ??
    Object.entries(template.i18n).find(
      ([key]) => key.toLowerCase() === trimmed.toLowerCase() || (base && key.toLowerCase().startsWith(`${base}-`)),
    )?.[1];
  if (!entry) return template;
  return {
    ...template,
    name: entry.name || template.name,
    description: entry.description || template.description,
    badge: entry.badge ?? template.badge,
    posterTag: entry.posterTag ?? template.posterTag,
    tags: entry.tags?.length ? entry.tags : template.tags,
  };
}

/**
 * Create a physically isolated Prism catalog strictly for Interactive Film-Game templates.
 *
 * Returns `null` when no dedicated interactive Prism Resource UUID is configured (or Prism is off),
 * so interactive template fetches never hit or pollute the shared `templates.opentv` canvas catalog.
 */
export function createInteractivePrismCatalog(
  baseCatalog: PrismTemplateCatalog,
  input?: PrismTemplateCatalog | PrismTemplateCatalogOptions,
): PrismTemplateCatalog | null {
  const effective = input ?? baseCatalog.interactiveOverride;
  if (effective instanceof PrismTemplateCatalog) {
    return effective.mode === 'off' ? null : effective;
  }
  if (!effective && baseCatalog.hasChannelBaseUrlOverride) {
    return null;
  }
  const resourceId = (effective?.resourceId ?? baseCatalog.interactiveResourceId).trim();
  if (!resourceId || !UUID_PATTERN.test(resourceId)) {
    return null;
  }
  const env = effective?.env ?? baseCatalog.mode;
  if (env === 'off') return null;
  return new PrismTemplateCatalog({
    ...effective,
    env,
    resourceId,
    repoRoot: effective?.repoRoot ?? baseCatalog.repoRoot,
    cacheDir: effective?.cacheDir ?? baseCatalog.rawCacheDir,
    ...(effective?.fetcher ?? baseCatalog.customFetcher
      ? { fetcher: effective?.fetcher ?? baseCatalog.customFetcher }
      : {}),
    ...(effective?.envVars ?? baseCatalog.customEnvVars
      ? { envVars: effective?.envVars ?? baseCatalog.customEnvVars }
      : {}),
    allowedPageIds: effective?.allowedPageIds?.length
      ? effective.allowedPageIds
      : INTERACTIVE_PRISM_ALLOWED_PAGE_IDS,
  });
}

export async function listInteractiveWorkflowTemplatesWithStatus(
  interactiveCatalog: PrismTemplateCatalog | null,
  repoCatalog: PrismTemplateCatalog,
  opts: { locale?: string; refresh?: boolean } = {},
): Promise<{ templates: WorkflowTemplate[]; syncError: string | null }> {
  const locale = opts.locale ?? 'zh-CN';
  const [prismResult, repository] = await Promise.all([
    interactiveCatalog
      ? interactiveCatalog
          .listPrismTemplatesWithStatus(locale, Boolean(opts.refresh))
          .catch((error) => {
            // fail-open: offline dedicated interactive Prism falls back to local repository/built-in templates.
            return {
              templates: [] as WorkflowTemplate[],
              syncError: error instanceof Error ? error.message : String(error),
            };
          })
      : Promise.resolve({ templates: [] as WorkflowTemplate[], syncError: null }),
    repoCatalog.getRepositoryTemplates(Boolean(opts.refresh)).catch(() => {
      // fail-open: unreadable repository directory degrades to empty fallback list.
      return [] as WorkflowTemplate[];
    }),
  ]);
  const merged: WorkflowTemplate[] = [];
  const seen = new Set<string>();
  for (const item of prismResult.templates) {
    if (!item?.id || seen.has(item.id)) continue;
    seen.add(item.id);
    merged.push(item);
  }
  for (const item of repository) {
    if (!item?.id || seen.has(item.id) || !isInteractiveWorkflowTemplate(item)) continue;
    seen.add(item.id);
    merged.push(localizeWorkflowTemplate(item, locale));
  }
  return { templates: merged, syncError: prismResult.syncError };
}

export async function listInteractiveWorkflowTemplates(
  interactiveCatalog: PrismTemplateCatalog | null,
  repoCatalog: PrismTemplateCatalog,
  opts: { locale?: string; refresh?: boolean } = {},
): Promise<WorkflowTemplate[]> {
  const { templates } = await listInteractiveWorkflowTemplatesWithStatus(interactiveCatalog, repoCatalog, opts);
  return templates;
}
