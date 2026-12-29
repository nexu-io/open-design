import {
  listBundledTemplateSummaries,
  resolveBundledTemplate,
  STARTER_TEMPLATES,
  type DesignTemplate,
  type DesignTemplateSummary,
} from './catalog.js';

export type { DesignTemplate, DesignTemplateSummary };

// The host can provide a reader for design-templates/ without exposing filesystem paths to callers.
export interface CatalogDeps {
  loadTemplates?: () => readonly DesignTemplate[] | Promise<readonly DesignTemplate[]>;
  designTemplatesDir?: string | null;
  designSystemsDir?: string | null;
}

export async function listTemplates(deps: CatalogDeps = {}): Promise<readonly DesignTemplate[]> {
  if (deps.loadTemplates) return deps.loadTemplates();
  const summaries = listBundledTemplateSummaries(deps.designTemplatesDir);
  if (summaries.length <= STARTER_TEMPLATES.length) return STARTER_TEMPLATES;
  return summaries.map(summary => ({
    ...summary,
    files: STARTER_TEMPLATES.find(item => item.templateId === summary.templateId)?.files ?? [],
  }));
}

export async function listTemplateSummaries(deps: CatalogDeps = {}): Promise<readonly DesignTemplateSummary[]> {
  if (deps.loadTemplates) {
    const items = await deps.loadTemplates();
    return items.map(({ files: _files, ...summary }) => summary);
  }
  return listBundledTemplateSummaries(deps.designTemplatesDir);
}

export async function resolveTemplate(deps: CatalogDeps, templateId: string): Promise<DesignTemplate | null> {
  if (deps.loadTemplates) {
    return (await deps.loadTemplates()).find(t => t.templateId === templateId) ?? null;
  }
  return resolveBundledTemplate(templateId, deps.designTemplatesDir);
}
