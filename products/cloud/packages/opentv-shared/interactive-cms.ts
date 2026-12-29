import interactiveCopy from './interactive-copy.json' with { type: 'json' };
import type {
  BranchInteractionMode,
  InteractiveTemplateDifficulty,
  InteractiveTemplateKind,
  InteractiveTemplateMeta,
  InteractiveTemplateTopology,
  StoryAspectRatio,
  StoryNodeRole,
} from './interactive-types.ts';
import type { CanvasEdge, CanvasNode, WorkflowTemplate } from './types.ts';

/**
 * Shared Prism CMS <-> Interactive Film-Game template metadata contract.
 *
 * Interactive CMS templates live inside the existing Prism `templates.opentv`
 * catalog with standard schema v2 fields plus the canonical `interactive-story`
 * marker tag and structured `ig-*` metadata tags so zero Prism schema migration
 * is required.
 */
export const INTERACTIVE_STORY_TEMPLATE_TAG = 'interactive-story';
export const INTERACTIVE_META_TAG_PREFIX = 'ig-';

export type InteractiveCmsGenreKey = keyof typeof interactiveCopy.genres;

const VALID_DIFFICULTIES = new Set<InteractiveTemplateDifficulty>(['beginner', 'intermediate', 'advanced']);
const VALID_KINDS = new Set<InteractiveTemplateKind>(['playable', 'skeleton']);
const VALID_TOPOLOGY_ROLES = new Set<StoryNodeRole>(['main', 'branch', 'converge', 'ending']);

export function encodeInteractiveTopologyWorkflow(
  topology: InteractiveTemplateTopology,
): { nodes: CanvasNode[]; edges: CanvasEdge[] } {
  return {
    nodes: topology.nodes.map((node) => ({
      id: node.id,
      type: 'text',
      position: { x: node.x, y: node.y },
      data: {
        label: node.id,
        nodeType: 'text',
        status: 'idle',
        igRole: node.role,
        ...(node.hasChoice ? { igHasChoice: true } : {}),
      },
    })),
    edges: topology.edges.map((edge) => ({
      id: `${edge.from}->${edge.to}`,
      source: edge.from,
      target: edge.to,
      ...(edge.dashed ? { animated: true } : {}),
    })),
  };
}

export function decodeInteractiveTopologyWorkflow(
  nodes: CanvasNode[] | undefined,
  edges: CanvasEdge[] | undefined,
): InteractiveTemplateTopology | undefined {
  if (!Array.isArray(nodes) || nodes.length === 0) return undefined;
  const validNodes = nodes.filter(
    (node): node is CanvasNode =>
      Boolean(node && typeof node.id === 'string' && node.id.trim()) &&
      typeof node.position?.x === 'number' && Number.isFinite(node.position.x) &&
      typeof node.position?.y === 'number' && Number.isFinite(node.position.y),
  );
  if (validNodes.length === 0) return undefined;

  const nodeIds = new Set(validNodes.map((n) => n.id));
  const outDegree = new Map<string, number>();
  const decodedEdges: InteractiveTemplateTopology['edges'] = [];
  const seenEdges = new Set<string>();
  for (const edge of Array.isArray(edges) ? edges : []) {
    if (!edge || typeof edge.source !== 'string' || typeof edge.target !== 'string') continue;
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) continue;
    const key = `${edge.source}\0${edge.target}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    outDegree.set(edge.source, (outDegree.get(edge.source) ?? 0) + 1);
    decodedEdges.push({
      from: edge.source,
      to: edge.target,
      ...(edge.animated ? { dashed: true } : {}),
    });
  }

  const allNormalized = validNodes.every(
    (n) => n.position.x >= 0 && n.position.x <= 100 && n.position.y >= 0 && n.position.y <= 100,
  );
  const xs = validNodes.map((n) => n.position.x);
  const ys = validNodes.map((n) => n.position.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const round1 = (value: number) => Math.round(value * 10) / 10;

  return {
    nodes: validNodes.map((node) => {
      const rawRole = typeof node.data?.igRole === 'string' ? (node.data.igRole as StoryNodeRole) : undefined;
      const deg = outDegree.get(node.id) ?? 0;
      const role: StoryNodeRole =
        rawRole && VALID_TOPOLOGY_ROLES.has(rawRole)
          ? rawRole
          : deg === 0 && decodedEdges.length > 0
            ? 'ending'
            : 'main';
      const hasChoice =
        typeof node.data?.igHasChoice === 'boolean'
          ? node.data.igHasChoice
          : deg > 1;
      const x = allNormalized
        ? round1(node.position.x)
        : spanX > 0 ? round1(8 + ((node.position.x - minX) / spanX) * 84) : 50;
      const y = allNormalized
        ? round1(node.position.y)
        : spanY > 0 ? round1(12 + ((node.position.y - minY) / spanY) * 76) : 50;
      return {
        id: node.id,
        x,
        y,
        role,
        ...(hasChoice ? { hasChoice: true } : {}),
      };
    }),
    edges: decodedEdges,
  };
}

export function isInteractiveWorkflowTemplate(template: Pick<WorkflowTemplate, 'id' | 'tags'> | null | undefined): boolean {
  if (!template || !Array.isArray(template.tags)) return false;
  return template.tags.some((tag) => typeof tag === 'string' && tag.trim().toLowerCase() === INTERACTIVE_STORY_TEMPLATE_TAG);
}

export interface BuildInteractivePrismTagsInput {
  genre?: InteractiveCmsGenreKey | string;
  difficulty?: InteractiveTemplateDifficulty;
  kind?: InteractiveTemplateKind;
  endings?: number;
  interactions?: number;
  modes?: BranchInteractionMode[];
  displayTags?: string[];
}

export function buildInteractivePrismTags(input: BuildInteractivePrismTagsInput): string[] {
  const tags: string[] = [INTERACTIVE_STORY_TEMPLATE_TAG];
  const kind: InteractiveTemplateKind = input.kind && VALID_KINDS.has(input.kind) ? input.kind : 'playable';
  tags.push(`ig-kind:${kind}`);
  if (input.genre?.trim()) {
    tags.push(`ig-genre:${input.genre.trim().toLowerCase()}`);
  }
  if (input.difficulty && VALID_DIFFICULTIES.has(input.difficulty)) {
    tags.push(`ig-difficulty:${input.difficulty}`);
  }
  if (typeof input.endings === 'number' && Number.isInteger(input.endings) && input.endings > 0) {
    tags.push(`ig-endings:${input.endings}`);
  }
  if (typeof input.interactions === 'number' && Number.isInteger(input.interactions) && input.interactions >= 0) {
    tags.push(`ig-interactions:${input.interactions}`);
  }
  for (const mode of input.modes ?? []) {
    if (mode) tags.push(`ig-mode:${mode}`);
  }
  for (const raw of input.displayTags ?? []) {
    const clean = raw.trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (lower === INTERACTIVE_STORY_TEMPLATE_TAG || lower.startsWith(INTERACTIVE_META_TAG_PREFIX)) continue;
    tags.push(clean);
  }
  return [...new Set(tags)];
}

function parseNonNegativeInt(raw: string): number | undefined {
  if (!/^\d{1,5}$/.test(raw)) return undefined;
  const parsed = Number.parseInt(raw, 10);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
}

function resolveGenreLabel(genreSlug: string | undefined, locale: string): string | undefined {
  if (!genreSlug) return undefined;
  const key = genreSlug.toLowerCase() as InteractiveCmsGenreKey;
  const entry = Object.prototype.hasOwnProperty.call(interactiveCopy.genres, key)
    ? interactiveCopy.genres[key]
    : undefined;
  if (!entry) return genreSlug;
  return locale.toLowerCase().startsWith('en') ? entry.en : entry.zh;
}

export function workflowTemplateToInteractiveMeta(
  template: WorkflowTemplate,
  locale = 'zh-CN',
): InteractiveTemplateMeta {
  let kind: InteractiveTemplateKind = 'playable';
  let difficulty: InteractiveTemplateDifficulty | undefined;
  let genreSlug: string | undefined;
  let endingCount: number | undefined;
  let interactionCount: number | undefined;
  const visibleTags: string[] = [];

  for (const rawTag of template.tags ?? []) {
    if (typeof rawTag !== 'string') continue;
    const tag = rawTag.trim();
    if (!tag) continue;
    const lower = tag.toLowerCase();
    if (lower === INTERACTIVE_STORY_TEMPLATE_TAG) continue;
    if (lower.startsWith('ig-kind:')) {
      const val = lower.slice('ig-kind:'.length) as InteractiveTemplateKind;
      if (VALID_KINDS.has(val)) kind = val;
      continue;
    }
    if (lower.startsWith('ig-difficulty:')) {
      const val = lower.slice('ig-difficulty:'.length) as InteractiveTemplateDifficulty;
      if (VALID_DIFFICULTIES.has(val)) difficulty = val;
      continue;
    }
    if (lower.startsWith('ig-genre:')) {
      genreSlug = lower.slice('ig-genre:'.length) || undefined;
      continue;
    }
    if (lower.startsWith('ig-endings:')) {
      const parsed = parseNonNegativeInt(lower.slice('ig-endings:'.length));
      if (parsed && parsed > 0) endingCount = parsed;
      continue;
    }
    if (lower.startsWith('ig-interactions:')) {
      const parsed = parseNonNegativeInt(lower.slice('ig-interactions:'.length));
      if (parsed !== undefined) interactionCount = parsed;
      continue;
    }
    if (lower.startsWith(INTERACTIVE_META_TAG_PREFIX)) {
      continue;
    }
    visibleTags.push(tag);
  }

  const aspectRatio: StoryAspectRatio = template.aspectRatio === '9:16' ? '9:16' : '16:9';
  const hasRealVideo = Boolean(template.bundleSha256 || template.bundleUrl || template.previewVideoUrl);
  const category = resolveGenreLabel(genreSlug, locale) ?? template.posterTag;
  const subtitle = template.badge || template.durationLabel || template.episodesLabel || '';
  const topology = decodeInteractiveTopologyWorkflow(template.nodes, template.edges);

  return {
    id: template.id,
    title: template.name,
    subtitle,
    description: template.description,
    aspectRatio,
    nodeCount: template.nodeCount ?? template.nodes.length,
    endingCount: endingCount ?? 1,
    ...(interactionCount !== undefined ? { interactionCount } : {}),
    tags: visibleTags,
    kind,
    ...(category ? { category } : {}),
    difficulty: difficulty ?? (hasRealVideo ? 'intermediate' : 'beginner'),
    ...(template.featured ? { featured: true } : {}),
    ...(topology ? { topology } : {}),
    source: template.source === 'prism' ? 'prism' : 'repository',
    ...(template.coverImageUrl ? { coverUrl: template.coverImageUrl } : {}),
    ...(template.previewVideoUrl ? { previewVideoUrl: template.previewVideoUrl } : {}),
    hasRealVideo,
    ...(template.bundleBytes ? { bundleBytes: template.bundleBytes } : {}),
    ...(template.author ? { author: template.author } : {}),
    ...(template.badge ? { badge: template.badge } : {}),
  };
}
