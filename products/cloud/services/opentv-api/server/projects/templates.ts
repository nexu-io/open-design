import { BUILTIN_WORKFLOW_TEMPLATES } from '../../../../packages/opentv-shared/builtin-workflow-templates.ts';
import { loadGraphModels, type BlockedNode } from './account-models.ts';
import type { ProviderService } from '../providers/store.ts';
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isWorkflowSource } from '../../../../packages/opentv-shared/node-validation.ts';
import { isInteractiveWorkflowTemplate } from '../../../../packages/opentv-shared/interactive-cms.ts';
import { ensureNonOverlappingLayout } from '../../../../packages/opentv-shared/canvas-graph.ts';
import type {
  AspectRatio,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  ProjectMetadata,
  WorkflowTemplate,
} from '../../../../packages/opentv-shared/types.ts';
import { storedNodes } from './asset-paths.ts';
import { importCanvasFromZip, importProjectZip } from './archive.ts';
import { PrismTemplateCatalog, type PrismTemplateCatalogOptions, type PrismTemplateCatalogStatus } from './prism-templates.ts';
import { ProjectStore, writeJsonAtomic } from './store.ts';
import { createInteractivePrismCatalog, listInteractiveWorkflowTemplates, listInteractiveWorkflowTemplatesWithStatus, localizeWorkflowTemplate } from './templates-interactive.ts';

export { BUILTIN_WORKFLOW_TEMPLATES };

export function getTemplatesFilePath(): string {
  return (
    process.env.OPENTV_TEMPLATES_PATH?.trim() ||
    path.join(os.homedir(), '.opentv', 'templates.json')
  );
}

function buildRemixDirectorNode(template: WorkflowTemplate): CanvasNode {
  const parts: string[] = [];
  if (template.creationPrompt?.trim()) {
    parts.push(template.creationPrompt.trim());
  } else {
    parts.push(`基于模板「${template.name}」复刻同款短片（画幅 ${template.aspectRatio ?? '9:16'}）。`);
    if (template.description?.trim()) parts.push(template.description.trim());
    if (template.beats?.length) {
      parts.push(
        '参考分镜节奏：\n' +
          template.beats
            .map((b, idx) => `${idx + 1}. ${b.title}${b.description ? `：${b.description}` : ''}`)
            .join('\n'),
      );
    }
  }
  return {
    id: `node-${randomUUID().slice(0, 8)}`,
    type: 'director',
    position: { x: 160, y: 160 },
    data: {
      label: `AI 导演台 · ${template.name}`.slice(0, 60),
      nodeType: 'director',
      status: 'idle',
      prompt: parts.join('\n\n'),
      aspectRatio: template.aspectRatio ?? '9:16',
      autoCreateWorkflow: true,
    },
  };
}

async function cloneAndRemapTemplateGraph(template: WorkflowTemplate, providers?: ProviderService) {
  if (template.nodes.length === 0) {
    const directorNode = buildRemixDirectorNode(template);
    const routing = providers ? await loadGraphModels(providers, [{ ...directorNode.data, type: directorNode.type }]) : undefined;
    routing?.bind(directorNode.type, directorNode.data, true, true);
    return { nodes: [directorNode], edges: [] as CanvasEdge[], ...routing?.report([directorNode]) };
  }
  const routing = template.builtin && providers
    ? await loadGraphModels(
        providers,
        template.nodes.map((node) => ({ ...node.data, type: node.type })),
      )
    : undefined;
  const idMap = new Map<string, string>();
  const nodes: CanvasNode[] = template.nodes.map((node) => {
    const newId = `node-${randomUUID().slice(0, 8)}`;
    idMap.set(node.id, newId);
    const clonedData = structuredClone(node.data);
    if (!isWorkflowSource(template, node)) clonedData.status = 'idle';
    delete clonedData.lastJobId;
    delete clonedData.errorMessage;
    // A/B comparisons need distinct video families even when only one alternative exists.
    const compare = template.id === 'tpl-ab-compare-h3-happywan' && node.type === 'video';
    routing?.bind(node.type, clonedData, !compare, !compare);
    return {
      ...structuredClone(node),
      id: newId,
      data: clonedData,
    };
  });

  const edges: CanvasEdge[] = template.edges
    .filter((e) => idMap.has(e.source) && idMap.has(e.target))
    .map((edge) => ({
      ...structuredClone(edge),
      id: `edge-${randomUUID().slice(0, 8)}`,
      source: idMap.get(edge.source)!,
      target: idMap.get(edge.target)!,
      animated: false,
    }));

  const { nodes: laidOutNodes } = ensureNonOverlappingLayout(nodes, edges);
  return { nodes: laidOutNodes, edges, ...routing?.report(laidOutNodes) };
}

export interface ListTemplatesOptions {
  locale?: string;
  refresh?: boolean;
}

export class TemplateStore {
  readonly templatesPath: string;
  readonly prismCatalog: PrismTemplateCatalog;
  readonly interactivePrismCatalog: PrismTemplateCatalog | null;
  private readonly syncErrorContext = new AsyncLocalStorage<{ syncError: string | null }>();

  constructor(templatesPath?: string, prismCatalog?: PrismTemplateCatalog | PrismTemplateCatalogOptions, interactivePrismCatalog?: PrismTemplateCatalog | PrismTemplateCatalogOptions) {
    this.templatesPath = path.resolve(templatesPath ?? getTemplatesFilePath());
    this.prismCatalog = prismCatalog instanceof PrismTemplateCatalog ? prismCatalog : new PrismTemplateCatalog(prismCatalog);
    this.interactivePrismCatalog = createInteractivePrismCatalog(this.prismCatalog, interactivePrismCatalog);
  }

  private async readCustomTemplates(): Promise<WorkflowTemplate[]> {
    if (!existsSync(this.templatesPath)) {
      return [];
    }
    try {
      const raw = await readFile(this.templatesPath, 'utf8');
      const parsed = JSON.parse(raw) as WorkflowTemplate[];
      return Array.isArray(parsed)
        ? parsed.map((t) => ({ ...t, builtin: false, source: 'custom' as const }))
        : [];
    } catch {
      return [];
    }
  }

  private async writeCustomTemplates(list: WorkflowTemplate[]): Promise<void> {
    await mkdir(path.dirname(this.templatesPath), { recursive: true });
    await writeJsonAtomic(this.templatesPath, list);
  }

  private static builtinTemplates(): WorkflowTemplate[] {
    return BUILTIN_WORKFLOW_TEMPLATES.map((t) => ({
      ...t,
      source: 'builtin' as const,
      nodeCount: t.nodeCount ?? t.nodes.length,
      canvasCount: t.canvasCount ?? 1,
    }));
  }

  private readRepositoryTemplates(refresh?: boolean): Promise<WorkflowTemplate[]> {
    // fail-open: unreadable repository templates fall back to built-in/empty catalog
    return this.prismCatalog.getRepositoryTemplates(Boolean(refresh)).catch(() => []);
  }

  async captureListTemplatesSync(
    fn: () => Promise<WorkflowTemplate[]>,
  ): Promise<{ templates: WorkflowTemplate[]; syncError: string | null }> {
    const box = { syncError: null as string | null };
    const templates = await this.syncErrorContext.run(box, fn);
    return { templates, syncError: box.syncError };
  }

  async listTemplates(
    category?: WorkflowTemplate['category'],
    opts: ListTemplatesOptions = {},
  ): Promise<WorkflowTemplate[]> {
    const locale = opts.locale ?? 'zh-CN';
    const [custom, prismResult] = await Promise.all([
      this.readCustomTemplates(),
      this.prismCatalog
        .listPrismTemplatesWithStatus(locale, Boolean(opts.refresh))
        .catch((err) => ({
          templates: [] as WorkflowTemplate[],
          syncError: err instanceof Error ? err.message : String(err),
        })),
    ]);
    const ctx = this.syncErrorContext.getStore();
    if (ctx) {
      ctx.syncError = prismResult.syncError;
    }
    const prism = prismResult.templates.filter((t) => !isInteractiveWorkflowTemplate(t));

    // Merge priority: user custom > Prism CMS published.
    // Repository & inline built-in starters act strictly as offline fallbacks when Prism returns none,
    // so legacy starter cards are not mixed into the published Prism catalog.
    const merged: WorkflowTemplate[] = [];
    const seen = new Set<string>();
    const add = (list: WorkflowTemplate[], shouldLocalize: boolean) => {
      for (const item of list) {
        if (!item?.id || seen.has(item.id) || isInteractiveWorkflowTemplate(item)) continue;
        seen.add(item.id);
        merged.push(shouldLocalize ? localizeWorkflowTemplate(item, locale) : item);
      }
    };

    add(custom, false);
    add(prism, false);
    if (prism.length === 0) {
      const repository = await this.readRepositoryTemplates(opts.refresh);
      add(repository, true);
      add(TemplateStore.builtinTemplates(), true);
    }

    return category ? merged.filter((t) => t.category === category) : merged;
  }

  listInteractiveTemplates(opts: ListTemplatesOptions = {}): Promise<WorkflowTemplate[]> {
    return listInteractiveWorkflowTemplates(this.interactivePrismCatalog, this.prismCatalog, opts);
  }

  listInteractiveTemplatesWithStatus(opts: ListTemplatesOptions = {}): Promise<{ templates: WorkflowTemplate[]; syncError: string | null }> {
    return listInteractiveWorkflowTemplatesWithStatus(this.interactivePrismCatalog, this.prismCatalog, opts);
  }

  async getInteractiveTemplate(id: string, opts: ListTemplatesOptions = {}): Promise<WorkflowTemplate | undefined> {
    return (await this.listInteractiveTemplates(opts)).find((t) => t.id === id);
  }

  async getTemplate(id: string, opts: ListTemplatesOptions = {}): Promise<WorkflowTemplate | undefined> {
    const direct = (await this.listTemplates(undefined, opts)).find((t) => t.id === id);
    if (direct) return direct;
    // Keep legacy repository/built-in starters resolvable by explicit ID (e.g. DSH deep links
    // and existing project/template references) even when omitted from online catalog listings.
    const locale = opts.locale ?? 'zh-CN';
    const repoMatch = (await this.readRepositoryTemplates(opts.refresh)).find((t) => t.id === id && !isInteractiveWorkflowTemplate(t));
    if (repoMatch) return localizeWorkflowTemplate(repoMatch, locale);
    const builtinMatch = TemplateStore.builtinTemplates().find((t) => t.id === id);
    return builtinMatch ? localizeWorkflowTemplate(builtinMatch, locale) : undefined;
  }

  async getCatalogStatus(): Promise<PrismTemplateCatalogStatus> {
    return this.prismCatalog.getStatus();
  }

  async refreshCatalog(): Promise<PrismTemplateCatalogStatus> {
    await Promise.all([
      this.prismCatalog.sync(true),
      this.prismCatalog.getRepositoryTemplates(true),
    ]);
    return this.prismCatalog.getStatus();
  }

  async saveTemplate(input: {
    id?: string;
    name: string;
    description?: string;
    category?: WorkflowTemplate['category'];
    aspectRatio?: AspectRatio;
    tags?: string[];
    nodes: CanvasNode[];
    edges: CanvasEdge[];
  }): Promise<WorkflowTemplate> {
    if (!input.name?.trim()) {
      throw new Error('Template name is required');
    }
    const existing = await this.readCustomTemplates();
    const sanitizedNodes: CanvasNode[] = storedNodes(input.nodes ?? []).map((n) => ({
      ...structuredClone(n),
      data: {
        ...structuredClone(n.data),
        status: 'idle',
        stale: false,
        staleReason: undefined,
        staleSince: undefined,
      },
    }));
    const aspectRatio = input.aspectRatio ?? '9:16';
    const rawTags = input.tags?.length ? input.tags : ['自定义'];
    const dedupedTags = [...new Set(rawTags.filter((tag) => tag && tag !== aspectRatio))];
    const template: WorkflowTemplate = {
      id: input.id?.trim() || `tpl-${randomUUID().slice(0, 8)}`,
      name: input.name.trim(),
      description:
        input.description?.trim() ||
        `自定义工作流模板（包含 ${sanitizedNodes.length} 个节点）`,
      category: input.category ?? 'custom',
      aspectRatio,
      tags: dedupedTags.length > 0 ? dedupedTags : ['自定义'],
      builtin: false,
      nodes: sanitizedNodes,
      edges: structuredClone(input.edges ?? []),
      createdAt: new Date().toISOString(),
    };

    const next = [template, ...existing.filter((t) => t.id !== template.id)];
    await this.writeCustomTemplates(next);
    return template;
  }

  async deleteTemplate(id: string): Promise<boolean> {
    if (BUILTIN_WORKFLOW_TEMPLATES.some((t) => t.id === id)) {
      throw new Error('Cannot delete built-in workflow template');
    }
    const existing = await this.readCustomTemplates();
    const filtered = existing.filter((t) => t.id !== id);
    if (filtered.length === existing.length) {
      const repoTemplates = await this.prismCatalog.getRepositoryTemplates().catch(() => []);
      if (repoTemplates.some((t) => t.id === id)) {
        throw new Error('Cannot delete built-in workflow template');
      }
      return false;
    }
    await this.writeCustomTemplates(filtered);
    return true;
  }

  async instantiateProject(
    projectStore: ProjectStore,
    templateId: string,
    opts: { name?: string; locale?: string; providers?: ProviderService; signal?: AbortSignal; onPersist?: () => void } = {},
  ): Promise<{
    project: ProjectMetadata;
    canvas: CanvasDocument;
    template: WorkflowTemplate;
    blockedNodes?: BlockedNode[];
  }> {
    const template = await this.getTemplate(templateId, { locale: opts.locale });
    if (!template) {
      throw new Error(`Template not found: ${templateId}`);
    }

    opts.signal?.throwIfAborted();
    if (template.bundleSha256) {
      const zipBytes = await this.prismCatalog.downloadVerifiedBundle(template, opts.signal);
      opts.signal?.throwIfAborted();
      opts.onPersist?.();
      let { project, canvas } = await importProjectZip(projectStore, zipBytes, {
        fromTemplate: true, name: opts.name?.trim() || template.name,
      });
      if (opts.providers) {
        const routing = await loadGraphModels(opts.providers, [], { allowFallbackOnly: true });
        if (routing) {
          for (const ref of project.canvases) {
            const doc = ref.id === canvas.id ? canvas : await projectStore.getCanvas(project.id, ref.id);
            if (routing.bindTemplate(doc)) {
              const saved = await projectStore.updateCanvas(project.id, ref.id, { nodes: doc.nodes });
              if (ref.id === canvas.id) canvas = saved;
            }
          }
        }
      }
      return { project: await projectStore.updateProject(project.id, { sourceTemplateId: template.id }), canvas, template };
    }

    const { nodes, edges, ...report } = await cloneAndRemapTemplateGraph(template, opts.providers);
    opts.signal?.throwIfAborted();
    opts.onPersist?.();
    const kind: ProjectMetadata['kind'] =
      template.kind ??
      (template.category === 'comic-drama'
        ? 'comic-drama'
        : template.category === 'short-drama'
          ? 'short-drama'
          : 'video');

    const { project, canvas } = await projectStore.createProject({
      name: opts.name?.trim() || template.name,
      description: template.description,
      kind,
      aspectRatio: template.aspectRatio,
      tags: template.tags,
      initialCanvasName: '画布 1',
      initialNodes: nodes,
      initialEdges: edges,
    });
    return {
      project: await projectStore.updateProject(project.id, { sourceTemplateId: template.id }),
      canvas,
      template,
      ...report,
    };
  }

  async instantiateCanvas(
    projectStore: ProjectStore,
    projectId: string,
    templateId: string,
    opts: { agentSource?: { canvasId: string; revision: string }; name?: string; locale?: string; providers?: ProviderService; signal?: AbortSignal; onPersist?: () => void } = {},
  ): Promise<{ canvas: CanvasDocument; template: WorkflowTemplate; blockedNodes?: BlockedNode[] }> {
    const template = await this.getTemplate(templateId, { locale: opts.locale });
    if (!template) {
      throw new Error(`Template not found: ${templateId}`);
    }
    opts.signal?.throwIfAborted();
    if (template.bundleSha256) {
      const zipBytes = await this.prismCatalog.downloadVerifiedBundle(template, opts.signal);
      opts.signal?.throwIfAborted();
      opts.onPersist?.();
      let canvas = await importCanvasFromZip(projectStore, projectId, zipBytes, {
        name: opts.name?.trim() || template.name,
        agentSource: opts.agentSource,
      });
      if (opts.providers) {
        const routing = await loadGraphModels(opts.providers, [], { allowFallbackOnly: true });
        if (routing?.bindTemplate(canvas)) {
          canvas = await projectStore.updateCanvas(projectId, canvas.id, { nodes: canvas.nodes });
        }
      }
      return { canvas, template };
    }
    const { nodes, edges, ...report } = await cloneAndRemapTemplateGraph(template, opts.providers);
    opts.signal?.throwIfAborted();
    opts.onPersist?.();
    const canvas = await projectStore.createCanvas(projectId, {
      name: opts.name?.trim() || template.name,
      nodes,
      edges,
      agentSource: opts.agentSource,
    });
    return { canvas, template, ...report };
  }
}
