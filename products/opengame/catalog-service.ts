/**
 * Unified CatalogRegistry service powering opendesign_catalog.
 * Covers templates, skills, design systems, game assets, community, and L2 workflow docs
 * (enabling workflow discovery even for MCP hosts without resources/read).
 */
import type { WorkspaceStore } from './workspace.ts';
import type { OmTracking } from './shared/tracking.ts';
import { gameAssetCatalogDimensions, isGameAssetCatalogKind, type CatalogKind } from './shared/registries/types.ts';
import { describeGameRuntimeKitReference, listGameRuntimeKits } from './shared/game-runtime-kit.ts';
import { ToolInputError } from './shared/tool-input-error.ts';
import { templateCatalogFor } from './prism-templates.ts';
import {
  buildDesignSystemMcpDetail,
  buildDesignTemplateMcpDetail,
  designCatalog,
} from './shared/design-catalog.ts';
import { isShortFormTemplate, matchesTemplateCategory } from './shared/catalog.ts';
import { rankSearchResults } from './shared/fuzzy-search.ts';
import { GameError, gameProjectsFor, queryGameCommunityFeed } from './game-projects.ts';
import type { GameCard } from './shared/game-contract.ts';
import { gameTemplateEvidenceView, hasCommunityShowcaseBrief, lookupCommunityShowcaseDetail } from './shared/community-games.ts';
import { searchGameTemplateCards } from './shared/game-template-search.ts';
import type { CommunityFeedQuery } from './shared/game-community-feed.ts';
import { assetManage } from './gateway/capability-center.ts';
import { opendesignStartSkillByDomain, phase1WorkflowNames, readWorkflowResource, workflowRegistry } from './shared/workflow.ts';

export type CatalogQueryInput = {
  kind: CatalogKind;
  action: 'list' | 'search' | 'get';
  studio?: 'game' | 'design' | 'motion';
  id?: string;
  query?: string;
  scenario?: string;
  category?: string;
  referencePath?: string;
  limit?: number;
  cursor?: string;
  /** kind=community only: view, type, gamePlatform, region, topicId, tags, since, until, days. */
  filters?: CommunityFeedQuery;
};

function matchesQuery(fields: Array<string | undefined>, query?: string): boolean {
  if (!query || !query.trim()) return true;
  const q = query.trim().toLowerCase();
  return fields.some(f => typeof f === 'string' && f.toLowerCase().includes(q));
}

const DEFAULT_GAME_TEMPLATE_LIMIT = 20;
const MAX_GAME_TEMPLATE_LIMIT = 200;

function summarizeGameTemplateForCatalog(game: GameCard) {
  const zh = game.i18n?.['zh-CN'];
  const zhTitle = zh?.title?.trim() || undefined;
  const zhDescription = zh?.description?.trim() || undefined;
  const external = game.external
    ? {
        url: game.external.url,
        author: game.external.author,
        ...(game.external.postUrl ? { postUrl: game.external.postUrl } : {}),
        embeddable: game.external.embeddable,
      }
    : undefined;
  return {
    id: game.id,
    title: game.title,
    ...(zhTitle ? { zhTitle } : {}),
    description: game.description,
    ...(zhDescription ? { zhDescription } : {}),
    genre: game.genre,
    ...(game.genreId && game.genreId !== game.genre ? { genreId: game.genreId } : {}),
    ...(game.style ? { style: game.style } : {}),
    ...(game.orientation ? { orientation: game.orientation } : {}),
    source: game.source,
    ...(game.tags?.length ? { tags: game.tags } : {}),
    ...(game.editableKind ? { editableKind: game.editableKind } : {}),
    playUrl: game.playUrl,
    ...(external ? { external } : {}),
    ...(game.source === 'community' && hasCommunityShowcaseBrief(game.id) ? { hasRemixBrief: true } : {}),
  };
}

async function searchGameTemplates(
  store: WorkspaceStore,
  options: { query?: string; category?: string; limit?: number; cursor?: string },
) {
  const catalog = await gameProjectsFor(store.directory).catalog();
  const { matches, relaxed, catalogTotal } = searchGameTemplateCards(catalog.games ?? [], options);
  const effectiveLimit = typeof options.limit === 'number'
    ? Math.max(1, Math.min(MAX_GAME_TEMPLATE_LIMIT, Math.floor(options.limit)))
    : DEFAULT_GAME_TEMPLATE_LIMIT;
  const page = sliceCatalogItems(matches, effectiveLimit, options.cursor);
  return {
    total: page.total,
    catalogTotal,
    templates: page.items.map(summarizeGameTemplateForCatalog),
    nextCursor: page.nextCursor,
    ...(relaxed ? { matchMode: 'relaxed' as const } : {}),
  };
}

async function getGameTemplateDetail(
  store: WorkspaceStore,
  id: string,
  options: { templatesOnly?: boolean } = {},
) {
  try {
    const game = await gameProjectsFor(store.directory).get(id);
    if (!options.templatesOnly || game?.source === 'template') {
      return game;
    }
  } catch (error) {
    const isNotFound = error instanceof GameError && (error.code === 'GAME_NOT_FOUND' || error.status === 404);
    if (!isNotFound && !options.templatesOnly) {
      throw error;
    }
  }
  const communityDetail = lookupCommunityShowcaseDetail(id);
  if (communityDetail) return communityDetail;
  if (options.templatesOnly) return null;
  throw new GameError('Game not found', 404, 'GAME_NOT_FOUND');
}

function sliceCatalogItems<T>(
  items: T[],
  limit?: number,
  cursor?: string,
): { items: T[]; total: number; nextCursor: string | null } {
  const start = /^\d+$/.test(cursor ?? '') ? Number(cursor) : 0;
  const safeLimit = typeof limit === 'number' ? Math.max(1, Math.floor(limit)) : undefined;
  const sliced = safeLimit !== undefined
    ? items.slice(start, start + safeLimit)
    : items.slice(start);
  const nextCursor = safeLimit !== undefined && start + safeLimit < items.length
    ? String(start + safeLimit)
    : null;
  return {
    items: sliced,
    total: items.length,
    nextCursor,
  };
}

function listWorkflowCatalogEntries(studio?: 'game' | 'design' | 'motion') {
  const motionEntry = (!studio || studio === 'motion')
    ? [{
        id: 'motion/start',
        workflow: 'motion',
        section: 'start',
        uri: 'opendesign://workflow/motion/start',
        documentId: opendesignStartSkillByDomain.motion,
      }]
    : [];
  const registryItems = Object.entries(workflowRegistry)
    .filter(([wf]) => phase1WorkflowNames.includes(wf))
    .filter(([wf]) => !studio || (studio === 'motion' ? ['production', 'video', 'director', 'template', 'recreate', 'video-to-template'].includes(wf) : wf === studio))
    .flatMap(([workflow, def]) =>
      Object.keys(def.sections).map(section => ({
        id: `${workflow}/${section}`,
        workflow,
        section,
        uri: `opendesign://workflow/${workflow}/${section}`,
        documentId: section === 'start' && Object.hasOwn(opendesignStartSkillByDomain, workflow)
          ? opendesignStartSkillByDomain[workflow]
          : (def.sections as Record<string, string>)[section],
      })),
    );
  return [...motionEntry, ...registryItems];
}

function listGameSkillEntries(query?: string, limit?: number, cursor?: string) {
  const gameWorkflows = listWorkflowCatalogEntries('game')
    .filter(item => matchesQuery([item.id, item.workflow, item.section, item.uri, item.documentId], query));
  const gameSkills = [
    {
      id: 'opendesign',
      kind: 'skill' as const,
      studio: 'game' as const,
      title: 'OpenDesign',
      description: 'Unified OpenDesign Kernel v2 skill covering Game Studio, Design Studio, Motion Studio, and Media capabilities.',
      uri: 'opendesign://workflow/game/start',
      documentId: 'skills/opendesign/SKILL.md',
    },
    {
      id: 'openmotion-game',
      kind: 'skill' as const,
      studio: 'game' as const,
      title: 'OpenMotion Game Studio',
      description: 'Game Studio workflow skill for building, remixing, validating, playtesting, sourcing assets, and publishing 2D/3D/9:16 browser games.',
      uri: 'opendesign://workflow/game/start',
      documentId: opendesignStartSkillByDomain.game,
    },
    {
      id: 'opengame',
      kind: 'skill' as const,
      studio: 'game' as const,
      title: 'OpenGame',
      description: 'OpenGame skill alias for building, remixing, validating, playtesting, and publishing playable browser games.',
      uri: 'opendesign://workflow/game/start',
      documentId: opendesignStartSkillByDomain.game,
    },
  ].filter(item => matchesQuery([item.id, item.title, item.description, item.uri, item.documentId], query));
  const skillsPage = sliceCatalogItems(gameSkills, limit, cursor);
  const workflowsPage = sliceCatalogItems(gameWorkflows, limit, cursor);
  return {
    total: skillsPage.total,
    skills: skillsPage.items,
    workflowsTotal: workflowsPage.total,
    workflows: workflowsPage.items,
    nextCursor: skillsPage.nextCursor ?? workflowsPage.nextCursor,
  };
}

async function searchMotionTemplates(
  store: WorkspaceStore,
  options: { query?: string; category?: string; limit?: number; cursor?: string },
) {
  const catalog = templateCatalogFor(store.directory);
  const all = await catalog.allTemplates();
  const byCategory = options.category
    ? all.filter(item => matchesTemplateCategory(item, options.category!))
    : all;
  const matched = options.query?.trim()
    ? rankSearchResults(byCategory, options.query, item => ({
        id: item.id,
        title: item.title,
        subtitle: item.subtitle,
        description: item.description,
        tags: [...item.tags, ...(item.uses ?? []), ...(item.styles ?? [])],
        aliases: item.searchAliases,
        author: item.authorName || item.author,
        extra: [...(item.industries ?? [])],
      })).map(entry => entry.item)
    : byCategory;
  const page = sliceCatalogItems(matched, options.limit, options.cursor);
  const templates = page.items.map(item => ({
    id: item.id,
    templateId: item.id,
    title: item.title,
    subtitle: item.subtitle,
    description: item.description,
    kind: item.kind,
    tags: item.tags,
    ...(item.duration !== undefined ? { duration: item.duration } : {}),
    ...(isShortFormTemplate(item) ? { shortForm: true } : {}),
    ...(item.author ? { author: item.author } : {}),
    ...(item.localSource ? { localSource: item.localSource } : {}),
  }));
  return {
    total: page.total,
    catalogTotal: all.length,
    templates,
    nextCursor: page.nextCursor,
    source: catalog.source,
  };
}

export async function dispatchCatalogQuery(
  store: WorkspaceStore,
  input: CatalogQueryInput,
  options: {
    origin: string;
    tracking?: OmTracking;
    importAssets: (args: any, opts?: any) => Promise<any>;
  },
): Promise<unknown> {
  const { kind, action, studio, id, query, scenario, category, referencePath, limit, cursor } = input;

  if (kind === 'workflows') {
    if (action === 'get') {
      if (!id) throw new ToolInputError('id (workflow URI, domain/section, or documentId) is required for workflows get', 'id', 'missing');
      if (id.includes('://')) {
        const res = await readWorkflowResource(id, store.directory);
        if (res.mimeType === 'application/json') {
          return { uri: res.uri, ...JSON.parse(res.text) };
        }
        return { uri: res.uri, mimeType: res.mimeType, content: res.text };
      }
      const catalogEntry = listWorkflowCatalogEntries().find(item => item.documentId === id || item.id === id);
      let uri = catalogEntry?.uri;
      if (!uri) {
        // Also resolve legacy raw workflowRegistry document paths if supplied directly.
        for (const [workflow, def] of Object.entries(workflowRegistry)) {
          if (!phase1WorkflowNames.includes(workflow)) continue;
          const matchedSection = Object.entries(def.sections).find(([, docPath]) => docPath === id)?.[0];
          if (matchedSection) {
            uri = `opendesign://workflow/${workflow}/${matchedSection}`;
            break;
          }
        }
      }
      if (!uri) {
        const parts = id.split('/');
        const domain = parts[0];
        const section = parts[1] ?? 'start';
        uri = `opendesign://workflow/${domain}/${section}`;
      }
      const res = await readWorkflowResource(uri, store.directory);
      if (res.mimeType === 'application/json') {
        return { uri: res.uri, ...JSON.parse(res.text) };
      }
      return { uri: res.uri, mimeType: res.mimeType, content: res.text };
    }
    const items = listWorkflowCatalogEntries(studio)
      .filter(item => matchesQuery([item.id, item.workflow, item.section, item.uri, item.documentId], query));
    const page = sliceCatalogItems(items, limit, cursor);
    return {
      kind: 'workflows',
      total: page.total,
      items: page.items,
      nextCursor: page.nextCursor,
    };
  }

  if (kind === 'community') {
    if (action === 'get') {
      if (!id) throw new ToolInputError('id is required for community get', 'id', 'missing');
      return { kind: 'community', ...(await queryGameCommunityFeed({ id })) };
    }
    const offset = /^\d+$/.test(cursor ?? '') ? Number(cursor) : 0;
    const result = await queryGameCommunityFeed({ ...(input.filters ?? {}), ...(query ? { query } : {}), ...(limit ? { limit: Math.min(limit, 50) } : {}), offset });
    return { kind: 'community', ...result, nextCursor: 'nextOffset' in result && result.nextOffset !== null ? String(result.nextOffset) : null };
  }

  if (kind === 'design_systems') {
    const catalog = designCatalog();
    if (action === 'get') {
      if (!id) throw new ToolInputError('id is required for design_systems get', 'id', 'missing');
      const lookup = buildDesignSystemMcpDetail(catalog, id, referencePath);
      if (lookup.kind === 'not_found') throw new Error(`NOT_FOUND: Design system ${id} not found`);
      if (lookup.kind === 'reference_not_found') {
        throw new Error(`NOT_FOUND: Design system file ${id}/${lookup.referencePath} not found`);
      }
      return lookup.payload;
    }
    const systems = catalog.systems({ q: query, category });
    const page = sliceCatalogItems(systems, limit, cursor);
    return {
      kind: 'design_systems',
      total: page.total,
      systems: page.items,
      nextCursor: page.nextCursor,
    };
  }

  if (isGameAssetCatalogKind(kind)) {
    if (action === 'get') {
      if (kind === 'audio') {
        throw new ToolInputError(
          'Audio catalog packs are source-only; use opendesign_catalog(kind="audio", action="list"|"search") and use the returned sourceUrl instead of acquire_catalog',
          'action',
          'invalid_combination',
        );
      }
      throw new ToolInputError('Use opendesign_asset_write(action="acquire_catalog") to adopt a downloadable catalog asset', 'action', 'invalid_combination');
    }
    return assetManage(
      store,
      {
        action: 'search_models',
        dimension: gameAssetCatalogDimensions[kind],
        ...(query ? { query } : {}),
        ...(cursor ? { cursor } : {}),
      },
      options.importAssets,
      options.origin,
      options.tracking,
    );
  }

  if (kind === 'skills') {
    if (studio === 'design') {
      const catalog = designCatalog();
      if (action === 'get') {
        if (!id) throw new ToolInputError('id is required for design skill get', 'id', 'missing');
        if (referencePath) {
          const ref = catalog.skillReference(id, referencePath);
          if (ref === null) throw new Error(`NOT_FOUND: Skill reference ${id}/${referencePath} not found`);
          return { id, referencePath, content: ref };
        }
        const detail = catalog.skill(id);
        if (!detail) throw new Error(`NOT_FOUND: Design skill ${id} not found`);
        return { skill: detail };
      }
      const skills = catalog.skills({ scenario, q: query });
      const page = sliceCatalogItems(skills, limit, cursor);
      return {
        kind: 'skills',
        studio: 'design',
        total: page.total,
        skills: page.items,
        nextCursor: page.nextCursor,
      };
    }
    if (action === 'get') {
      if (!id) throw new ToolInputError('id is required for skills get', 'id', 'missing');
      if (studio === 'game' && id === 'game' && (referencePath === 'kits' || referencePath === 'kits/')) {
        return {
          studio,
          id,
          referencePath,
          runtimeKits: listGameRuntimeKits(),
          installHint: 'Install runtime kits server-side via create(runtimeKits=[...]) or opendesign_asset_write(action="acquire_catalog", catalogId="game-kit:<id>", params={ projectId }). Raw source code is not returned through catalog.',
        };
      }
      if (studio === 'game' && id === 'game' && referencePath?.startsWith('kits/')) {
        const runtimeKit = describeGameRuntimeKitReference(referencePath);
        return { studio, id, referencePath, runtimeKit, installHint: runtimeKit.installHint };
      }
      if (studio !== 'motion' && studio !== 'game') {
        const catalog = designCatalog();
        const designDetail = catalog.skill(id);
        if (designDetail) {
          if (referencePath) {
            const ref = catalog.skillReference(id, referencePath);
            if (ref === null) throw new Error(`NOT_FOUND: Skill reference ${id}/${referencePath} not found`);
            return { studio: 'design', id, referencePath, content: ref };
          }
          return { studio: 'design', skill: designDetail };
        }
      }
      return templateCatalogFor(store.directory).skillDetail(id, { kernelMode: 'v2' });
    }
    if (studio === 'game') {
      return {
        kind: 'skills',
        studio: 'game',
        ...listGameSkillEntries(query, limit, cursor),
      };
    }
    if (studio === 'motion') {
      const motionIndex = await templateCatalogFor(store.directory).skillIndex();
      return {
        kind: 'skills',
        studio: 'motion',
        motion: motionIndex,
      };
    }
    const [motionIndex, designSkills] = await Promise.all([
      templateCatalogFor(store.directory).skillIndex(),
      Promise.resolve(designCatalog().skills({ scenario, q: query })),
    ]);
    const designPage = sliceCatalogItems(designSkills, limit, cursor);
    return {
      kind: 'skills',
      ...(motionIndex ? { motion: motionIndex } : {}),
      design: designPage.items,
      designTotal: designPage.total,
      designNextCursor: designPage.nextCursor,
      game: listGameSkillEntries(query, limit, cursor),
    };
  }

  // kind === 'templates'
  if (action === 'get') {
    if (!id) throw new ToolInputError('id is required for templates get', 'id', 'missing');
    if (studio === 'design') {
      const lookup = buildDesignTemplateMcpDetail(designCatalog(), id, referencePath);
      if (lookup.kind === 'not_found') throw new Error(`NOT_FOUND: Design template ${id} not found`);
      if (lookup.kind === 'reference_not_found') {
        throw new Error(`NOT_FOUND: Design template file ${id}/${lookup.referencePath} not found`);
      }
      return { studio: 'design', ...lookup.payload };
    }
    if (studio === 'game') {
      const game = await getGameTemplateDetail(store, id);
      return { studio: 'game', template: game && gameTemplateEvidenceView(game, referencePath) };
    }
    if (studio === 'motion') {
      return templateCatalogFor(store.directory).detail(id);
    }
    // Auto-detect across design -> game (built-in templates + community showcase) -> motion
    const designLookup = buildDesignTemplateMcpDetail(designCatalog(), id, referencePath);
    if (designLookup.kind === 'reference_not_found') {
      throw new Error(`NOT_FOUND: Design template file ${id}/${designLookup.referencePath} not found`);
    }
    if (designLookup.kind === 'ok') {
      return { studio: 'design', ...designLookup.payload };
    }
    const gameDetail = await getGameTemplateDetail(store, id, { templatesOnly: true });
    if (gameDetail) return { studio: 'game', template: gameTemplateEvidenceView(gameDetail, referencePath) };
    return templateCatalogFor(store.directory).detail(id);
  }

  if (studio === 'design') {
    return { kind: 'templates', studio: 'design', ...designCatalog().templates({ scenario, q: query, limit, cursor }) };
  }
  if (studio === 'game') {
    return {
      kind: 'templates',
      studio: 'game',
      ...(await searchGameTemplates(store, { query, category, limit, cursor })),
    };
  }
  if (studio === 'motion') {
    const hasFilter = action === 'search' || Boolean(query?.trim()) || typeof limit === 'number' || Boolean(category) || Boolean(cursor);
    if (hasFilter) {
      return {
        kind: 'templates',
        studio: 'motion',
        ...(await searchMotionTemplates(store, { query, category, limit, cursor })),
      };
    }
    return { kind: 'templates', studio: 'motion', ...(await templateCatalogFor(store.directory).index()) };
  }
  const hasFilter = action === 'search' || Boolean(query?.trim()) || typeof limit === 'number' || Boolean(category) || Boolean(cursor);
  const [motionResult, designTemplates, gameTemplates] = await Promise.all([
    hasFilter
      ? searchMotionTemplates(store, { query, category, limit: limit ?? 20, cursor })
      : templateCatalogFor(store.directory).index(),
    Promise.resolve(designCatalog().templates({ scenario, q: query, limit: limit ?? 20, cursor })),
    searchGameTemplates(store, { query, category, limit: limit ?? 20, cursor }),
  ]);
  return {
    kind: 'templates',
    motion: motionResult,
    design: designTemplates,
    game: gameTemplates,
  };
}
