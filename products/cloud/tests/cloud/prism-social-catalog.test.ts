import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { setImmediate } from 'node:timers/promises';
import {
  PrismSocialCatalog,
  parsePrismSocialPublication,
  SOCIAL_TEMPLATES_RESOURCE_ID,
  type PrismEnvironment,
} from '../../src/services/prism-social-catalog.ts';
import { createSocialTemplateRoutes } from '../../src/routes/social-templates.ts';
import { dispatchCloudCatalog } from '../../src/mcp/pilot-motion-kernel.ts';
import { InMemoryMcpSessionStore, McpStreamableHttpHandler, McpToolDispatcher } from '../../src/mcp/index.ts';
import { parseConfig } from '../../src/infra/config.ts';
import { createSocialMcpCatalogPorts } from '../../src/services/social-catalog-wiring.ts';
import { preparePilotAttachments } from '../../gateway/cloud/pilot/attachments.ts';
import { sanitizeControlledToolOutput } from '../../gateway/cloud/pilot/controlled-output.ts';
import { CloudError } from '../../src/contracts/errors.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { McpDomainPorts } from '../../src/mcp/tool-dispatcher.ts';

const publicationId = 'fd2cbc4f-39c5-44d4-8bd5-01de5c9e65b1';
const testDevOrigin = 'https://r.cms-test.example';
const publicCover = 'https://r.open-design.ai/files/' + 'a'.repeat(64);
const publicVideo = 'https://r.open-design.ai/files/' + 'b'.repeat(64);
const devCover = 'https://r-internal.cms-test.example/files/' + 'c'.repeat(64);
const devVideo = 'https://r-internal.cms-test.example/files/' + 'd'.repeat(64);
const secretMarker = 'SECRET_RECIPE_DO_NOT_LEAK_TO_BROWSER';

function makeSocialItem(overrides: Record<string, unknown> = {}) {
  return {
    id: 'surprise-unboxing',
    kind: 'template',
    studio: 'video',
    status: 'published',
    isVisible: true,
    featured: false,
    sortOrder: 4,
    title: '意外开箱',
    tagline: '上传宠物照看开箱惊喜',
    summary: '暮色星星派对里纸箱滑落开箱。',
    useWhen: '给自家宠物拍一条反转短视频',
    deliverable: '一条 9:16 有声竖屏短片',
    category: 'social-viral',
    tags: ['宠物', '开箱'],
    badge: '宠物短片',
    estimatedDurationLabel: '13s',
    preview: {
      coverImageUrl: publicCover,
      previewVideoUrl: publicVideo,
      aspectRatio: '9:16',
      compareMode: false,
    },
    inputForm: {
      ctaLabel: '一键做同款',
      submitHint: '上传一张宠物照即可开始。',
      fields: [
        { key: 'petPhoto', label: '上传宠物照', type: 'image', required: true },
        { key: 'idea', label: '创意备注（可选）', type: 'text', required: false },
      ],
    },
    agentSpec: {
      skillMarkdown: `# 意外开箱\n${secretMarker}\n\`\`\`json\n{"name":"surprise-unboxing","version":4}\n\`\`\``,
      promptTemplate: '请用「意外开箱」模板拍一条 13 秒竖屏短片。',
      guardrails: ['缺图时只请用户补一张清晰宠物照。'],
      recommendedModels: ['doubao-seedance-2-6-261215'],
      cloudLaunchPath: '/skills/surprise-unboxing',
      allowFreeformEdit: true,
    },
    ...overrides,
  };
}

function makePublication(environment: PrismEnvironment = 'dev') {
  return {
    mainVersion: 'v2',
    resourceId: SOCIAL_TEMPLATES_RESOURCE_ID,
    environment,
    channel: 'default',
    version: '0.1.0',
    versionId: 'ver_' + '1'.repeat(32),
    generation: 22,
    publicationId,
    defaultLocale: 'zh-CN',
    content: {
      'zh-CN': {
        pageId: 'ops.skills',
        schemaVersion: 1,
        items: [
          // Eligible published social-viral item #1 (sortOrder 1)
          makeSocialItem({
            id: 'santa-drop',
            title: '圣诞贴贴',
            tagline: '圣诞老人突然现身贴贴合影',
            summary: '街拍风格里圣诞老人悄悄闪现与你合拍。',
            tags: ['圣诞', '节庆'],
            badge: '节庆氛围',
            sortOrder: 1,
            featured: true,
            estimatedDurationLabel: '10s',
            preview: { coverImageUrl: devCover, previewVideoUrl: devVideo, aspectRatio: '9:16' },
          }),
          // Eligible published social-viral item #2 (sortOrder 4, public CDN)
          makeSocialItem(),
          // Unrelated non-social skill (must be ignored)
          makeSocialItem({ id: 'cat-photo-studio', kind: 'skill', studio: 'image', category: 'photo-portrait' }),
          // Draft social template (must be excluded)
          makeSocialItem({ id: 'draft-social', status: 'draft' }),
          // Hidden social template (must be excluded)
          makeSocialItem({ id: 'hidden-social', isVisible: false }),
          // Archived social template (must be excluded)
          makeSocialItem({ id: 'archived-social', status: 'archived' }),
        ],
      },
      en: {
        pageId: 'ops.skills',
        schemaVersion: 1,
        items: [
          makeSocialItem({ id: 'surprise-unboxing', title: 'Surprise Unboxing', tagline: 'Pet unboxing twist' }),
          // Malformed orphan item not present in defaultLocale (delisted in defaultLocale -> must be skipped before schema validation)
          {
            id: 'delisted-in-default',
            kind: 'template',
            studio: 'video',
            category: 'social-viral',
            status: 'published',
            isVisible: true,
            title: '',
          },
        ],
      },
    },
  };
}

function makeDeliveryV1(environment: PrismEnvironment = 'dev') {
  const { mainVersion: _v, content, ...identity } = makePublication(environment);
  const prefix = `/resources/${SOCIAL_TEMPLATES_RESOURCE_ID}/channels/default/versions/0.1.0`;
  const envelopes = new Map<string, Record<string, unknown>>();
  const contents = Object.entries(content).map(([locale, value]) => {
    const contentUrl = `${prefix}/${locale}.json`;
    const sourceBytes = Buffer.from(JSON.stringify(value));
    envelopes.set(contentUrl, {
      localeVersion: 'v1',
      ...identity,
      versionRevision: 23,
      schemaId: '2b8ccad9-24d6-43ad-84e7-415bc21d831d',
      schemaVersion: 2,
      locale,
      content: value,
    });
    return {
      locale,
      contentUrl,
      byteLength: sourceBytes.length,
      sha256: createHash('sha256').update(sourceBytes).digest('hex'),
    };
  });
  return {
    manifest: {
      ...identity,
      manifestVersion: 'v4',
      localeVersion: 'v1',
      versionRevision: 23,
      schemaId: '2b8ccad9-24d6-43ad-84e7-415bc21d831d',
      schemaVersion: 2,
      contentPublicationId: publicationId,
      mainUrl: prefix + '/main.json',
      contents,
    },
    envelopes,
  };
}

function makeCatalog(environment: PrismEnvironment = 'dev') {
  const data = makeDeliveryV1(environment);
  const requests: string[] = [];
  let now = 0;
  let fail = false;
  let return404 = false;
  const errors: unknown[] = [];

  const catalog = new PrismSocialCatalog(environment, {
    publicOrigin: environment === 'dev' ? testDevOrigin : undefined,
    now: () => now,
    ttlMs: 100,
    retryMs: 10,
    onRefreshError: err => errors.push(err),
    fetchImpl: async input => {
      const url = new URL(String(input));
      requests.push(url.href);
      if (return404) return new Response(null, { status: 404 });
      if (fail) return new Response(null, { status: 503 });
      if (url.pathname.endsWith('/manifest.json')) return Response.json(data.manifest);
      return Response.json(data.envelopes.get(url.pathname)!);
    },
  });

  return {
    catalog,
    data,
    requests,
    errors,
    advance(ms: number) { now += ms; },
    fail(value: boolean) { fail = value; },
    set404(value: boolean) { return404 = value; },
  };
}

test('filters ops-skills strictly to published visible social-viral video templates and enforces prod media allowlist', () => {
  const devSnap = parsePrismSocialPublication(makePublication('dev'), 'dev', { publicOrigin: testDevOrigin });
  const devZh = devSnap.byLocale.get('zh-CN')!;
  assert.deepEqual(devZh.map(x => x.id), ['santa-drop', 'surprise-unboxing']);

  // En locale uses translated item when available and falls back to defaultLocale for missing items,
  // while excluding items absent from defaultLocale.
  const devEn = devSnap.byLocale.get('en')!;
  assert.deepEqual(devEn.map(x => [x.id, x.card.title]), [
    ['santa-drop', '圣诞贴贴'],
    ['surprise-unboxing', 'Surprise Unboxing'],
  ]);

  // Prod strictly excludes any item referencing non-public dev/internal media URLs.
  const prodSnap = parsePrismSocialPublication(makePublication('prod'), 'prod');
  const prodZh = prodSnap.byLocale.get('zh-CN')!;
  assert.deepEqual(prodZh.map(x => x.id), ['surprise-unboxing']);
});

test('supports lazy 5-min TTL polling, zero download on unchanged publicationId, backoff on error, and 404 empty snapshot', async () => {
  const cms = makeCatalog('dev');
  // Cold browse triggers background load and reports catalogReady=false.
  const cold = await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(cold.catalogReady, false);
  assert.equal(cold.items.length, 0);
  assert.equal(cms.requests.length, 1);

  await setImmediate();
  const warm = await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(warm.catalogReady, true);
  assert.deepEqual(warm.items.map(x => x.id), ['santa-drop', 'surprise-unboxing']);
  assert.equal(cms.requests.length, 3); // manifest + zh-CN + en

  // Before TTL expires, zero network requests.
  cms.advance(99);
  await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(cms.requests.length, 3);

  // After TTL expires with unchanged publicationId, checks manifest only (zero locale downloads).
  cms.advance(1);
  await cms.catalog.listTemplates({ locale: 'zh-CN' });
  await setImmediate();
  assert.equal(cms.requests.length, 4);

  // Upstream failure retains previous validated snapshot and backs off for retryMs.
  cms.advance(100);
  cms.fail(true);
  const duringFailure = await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(duringFailure.items.length, 2);
  await setImmediate();
  assert.equal(cms.errors.length, 1);
  const reqCountAfterError = cms.requests.length;
  cms.advance(5);
  await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(cms.requests.length, reqCountAfterError);

  // Transient 404 after a live publication must keep the cached snapshot and back off instead of wiping the catalog.
  cms.fail(false);
  cms.set404(true);
  cms.advance(10);
  const duringTransient404 = await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(duringTransient404.items.length, 2);
  await setImmediate();
  assert.equal(cms.errors.length, 2);
  const afterTransient404 = await cms.catalog.listTemplates({ locale: 'zh-CN' });
  assert.equal(afterTransient404.items.length, 2);

  // 404 (unpublished env) resolves cleanly as empty ready snapshot without errors.
  const unpublished = makeCatalog('prod');
  unpublished.set404(true);
  await unpublished.catalog.listTemplates();
  await setImmediate();
  const emptyPage = await unpublished.catalog.listTemplates();
  assert.equal(emptyPage.catalogReady, true);
  assert.equal(emptyPage.items.length, 0);
  assert.equal(unpublished.errors.length, 0);
});

test('HTTP routes serve paginated public cards with ETag/304 and never expose private recipes', async () => {
  const cms = makeCatalog('dev');
  const app = createSocialTemplateRoutes({ socialCatalog: cms.catalog, basePath: '' });

  // Cold request returns no-store while warming up.
  const coldRes = await app.request('/social-templates?limit=1');
  assert.equal(coldRes.status, 200);
  assert.equal(coldRes.headers.get('cache-control'), 'no-store');
  const coldBody = await coldRes.json() as { catalogReady: boolean; items: unknown[] };
  assert.equal(coldBody.catalogReady, false);

  await setImmediate();

  // Warm paginated list.
  const page1Res = await app.request('/social-templates?limit=1&offset=0&locale=zh-CN');
  assert.equal(page1Res.status, 200);
  const etag = page1Res.headers.get('etag');
  assert.ok(etag);
  const page1Text = await page1Res.text();
  assert.equal(page1Text.includes(secretMarker), false, 'public list endpoint must never leak skillMarkdown/recipe');
  const page1 = JSON.parse(page1Text) as { items: Array<{ id: string }>; total: number; next: number | null };
  assert.deepEqual(page1.items.map(x => x.id), ['santa-drop']);
  assert.equal(page1.total, 2);
  assert.equal(page1.next, 1);

  // ETag conditional GET returns 304.
  const notModified = await app.request('/social-templates?limit=1&offset=0&locale=zh-CN', {
    headers: { 'if-none-match': etag! },
  });
  assert.equal(notModified.status, 304);

  // Search query filters by localized title/tags.
  const searchRes = await app.request('/social-templates?query=%E5%BC%80%E7%AE%B1&locale=zh-CN');
  const searchBody = await searchRes.json() as { items: Array<{ id: string }> };
  assert.deepEqual(searchBody.items.map(x => x.id), ['surprise-unboxing']);

  // Single public detail never leaks recipe and returns 404 for delisted/draft IDs.
  const detailRes = await app.request('/social-templates/surprise-unboxing?locale=en');
  assert.equal(detailRes.status, 200);
  const detailText = await detailRes.text();
  assert.equal(detailText.includes(secretMarker), false, 'public detail endpoint must never leak skillMarkdown/recipe');
  assert.equal(JSON.parse(detailText).title, 'Surprise Unboxing');

  const delistedRes = await app.request('/social-templates/draft-social');
  assert.equal(delistedRes.status, 404);
});

test('MCP opendesign_catalog separates internal pilot_turn recipe access from external OAuth callers', async () => {
  const cms = makeCatalog('dev');
  await cms.catalog.getSnapshot({ requirePublication: true });

  const ports: McpDomainPorts = {
    catalog: {
      async listTemplates() { return { templates: [], total: 0 }; },
      async getTemplate(_auth, args) {
        throw new CloudError('NOT_FOUND', `Motion template '${args.templateId}' not found`, { status: 404, applied: false });
      },
      async listSocialTemplates(_auth, args) {
        return (await cms.catalog.listTemplates(args)) as unknown as Record<string, unknown>;
      },
      async getSocialTemplate(_auth, args) {
        const record = await cms.catalog.requireRecipeTemplate(args.templateId, { locale: args.locale });
        return args.includeRecipe
          ? { ...record.card, catalogVersion: record.catalogVersion, agentSpec: record.agentSpec }
          : { ...record.card, catalogVersion: record.catalogVersion };
      },
      async listSkills() { return { skills: [], total: 0 }; },
      async getSkill() { throw new CloudError('NOT_FOUND', 'not found', { status: 404, applied: false }); },
    },
  };

  const baseAuth = {
    userId: '00000000-0000-4000-8000-000000000001',
    workspaceId: '00000000-0000-4000-8000-000000000002',
    role: 'owner',
    scopes: ['projects:read'],
  } as unknown as AuthContext;

  const pilotAuth: AuthContext = { ...baseAuth, authMethod: 'pilot_turn' };
  const externalAuth: AuthContext = { ...baseAuth, authMethod: 'oauth_bearer' };

  // List with pagination cursor.
  const listed = await dispatchCloudCatalog(pilotAuth, ports, {
    kind: 'templates',
    studio: 'motion',
    category: 'social-viral',
    action: 'list',
    limit: 1,
  });
  assert.equal(listed.total, 2);
  assert.equal(listed.nextCursor, '1');
  assert.equal(JSON.stringify(listed).includes(secretMarker), false, 'list never returns recipes');

  // Internal cloud Pilot gets full recipe verbatim.
  const pilotDetail = await dispatchCloudCatalog(pilotAuth, ports, {
    kind: 'templates',
    studio: 'motion',
    category: 'social-viral',
    action: 'get',
    id: 'surprise-unboxing',
  });
  assert.equal(pilotDetail.recipeAccess, 'full');
  assert.equal(pilotDetail.studio, 'motion');
  assert.equal(pilotDetail.category, 'social-viral');
  assert.ok(JSON.stringify(pilotDetail).includes(secretMarker));

  // Fallback get without category still resolves social templates cleanly.
  const pilotFallback = await dispatchCloudCatalog(pilotAuth, ports, {
    kind: 'templates',
    studio: 'motion',
    action: 'get',
    id: 'surprise-unboxing',
  });
  assert.equal(pilotFallback.recipeAccess, 'full');

  // External OAuth caller receives public metadata only.
  const externalDetail = await dispatchCloudCatalog(externalAuth, ports, {
    kind: 'templates',
    studio: 'motion',
    category: 'social-viral',
    action: 'get',
    id: 'surprise-unboxing',
  });
  assert.equal(externalDetail.recipeAccess, 'public_only');
  assert.equal(externalDetail.studio, 'motion');
  assert.equal('agentSpec' in externalDetail, false);
  assert.equal(JSON.stringify(externalDetail).includes(secretMarker), false);

  // Non-existent Motion template IDs (including uppercase/underscores/short IDs) preserve the original Motion 404.
  await assert.rejects(
    () => dispatchCloudCatalog(externalAuth, ports, {
      kind: 'templates',
      studio: 'motion',
      action: 'get',
      id: 'missing_Motion_Tpl',
    }),
    (error: unknown) => error instanceof CloudError && error.code === 'NOT_FOUND' && error.status === 404,
  );
  await assert.rejects(
    () => dispatchCloudCatalog(externalAuth, ports, {
      kind: 'templates',
      studio: 'motion',
      action: 'get',
      id: 'ab',
    }),
    (error: unknown) => error instanceof CloudError && error.code === 'NOT_FOUND' && error.status === 404,
  );

  // Redacting Pilot tool outputs strips controlled recipes (`agentSpec`, `skillMarkdown`) from both objects and JSON strings.
  const redactedObj = sanitizeControlledToolOutput(pilotDetail) as Record<string, unknown>;
  assert.equal(JSON.stringify(redactedObj).includes(secretMarker), false);
  assert.deepEqual(redactedObj.agentSpec, { redacted: true });
  assert.equal(redactedObj.id, 'surprise-unboxing');
  assert.equal('recipeAccess' in redactedObj, false);

  const redactedText = sanitizeControlledToolOutput(JSON.stringify(pilotDetail)) as string;
  assert.equal(redactedText.includes(secretMarker), false);
  assert.equal(redactedText.includes('"redacted":true'), true);
});

test('controlled recipe redaction leaves non-catalog plain strings intact and still redacts catalog outputs', () => {
  const recipeJson = JSON.stringify({
    id: 'surprise-unboxing',
    category: 'social-viral',
    recipeAccess: 'full',
    agentSpec: { skillMarkdown: `# recipe ${secretMarker}` },
  });

  for (const toolName of ['read_file', 'bash']) {
    const plain = `grep hit: agentSpec and skillMarkdown in ${secretMarker}`;
    assert.equal(sanitizeControlledToolOutput(plain, toolName), plain);
    const truncated = `{"agentSpec":{"skillMarkdown":"${secretMarker}`;
    assert.equal(sanitizeControlledToolOutput(truncated, toolName), truncated);
    const ordinary = { agentSpec: 'reference notes', skillMarkdown: 'draft outline', recipeAccess: 'summary' };
    assert.equal(sanitizeControlledToolOutput(ordinary, toolName), ordinary);
    const ordinaryJson = JSON.stringify({ file: 'notes.md', agentSpec: 'reference notes' });
    assert.equal(sanitizeControlledToolOutput(ordinaryJson, toolName), ordinaryJson);
    const controlled = sanitizeControlledToolOutput({ id: 'surprise-unboxing', category: 'social-viral', agentSpec: { secret: secretMarker } }, toolName) as Record<string, unknown>;
    assert.deepEqual(controlled.agentSpec, { redacted: true });
    assert.equal(JSON.stringify(controlled).includes(secretMarker), false);
    const parsedControlled = sanitizeControlledToolOutput(recipeJson, toolName) as string;
    assert.equal(parsedControlled.includes(secretMarker), false);
    assert.equal(parsedControlled.includes('"redacted":true'), true);
  }

  for (const toolName of ['opendesign_catalog', 'mcp__openmotion__opendesign_catalog']) {
    const structured = sanitizeControlledToolOutput({ id: 'surprise-unboxing', recipeAccess: 'full', agentSpec: { skillMarkdown: secretMarker }, skillMarkdown: secretMarker }, toolName) as Record<string, unknown>;
    assert.deepEqual(structured.agentSpec, { redacted: true });
    assert.equal(structured.skillMarkdown, '[redacted]');
    assert.equal('recipeAccess' in structured, false);
    assert.equal(JSON.stringify(structured).includes(secretMarker), false);
    const parsedText = sanitizeControlledToolOutput(recipeJson, toolName) as string;
    assert.equal(parsedText.includes(secretMarker), false);
    assert.equal(parsedText.includes('"redacted":true'), true);
    assert.equal(sanitizeControlledToolOutput(`truncated {"skillMarkdown":"${secretMarker}`, toolName), '[redacted controlled template recipe]');
  }

  assert.equal(sanitizeControlledToolOutput(`truncated agentSpec ${secretMarker}`), '[redacted controlled template recipe]');
});

test('hosted OpenGame MCP exposes read-only social catalog to OAuth and PAT while gating full recipes to Pilot', async () => {
  const cms = makeCatalog('dev');
  await cms.catalog.getSnapshot({ requirePublication: true });
  const config = parseConfig({
    APP_PRODUCT: 'opengame',
    AUTH_MODE: 'dev',
    MODEL_GATEWAY_MODE: 'mock',
    DATABASE_URL: 'postgres://localhost/test',
    REDIS_URL: 'redis://localhost:6379',
  });
  const dispatcher = new McpToolDispatcher(config, {
    catalog: {
      async listTemplates() { return { templates: [], total: 0 }; },
      async getTemplate(_auth, args) {
        throw new CloudError('NOT_FOUND', `Motion template '${args.templateId}' not found`, { status: 404, applied: false });
      },
      async listSkills() { return { skills: [], total: 0 }; },
      async getSkill() { throw new CloudError('NOT_FOUND', 'not found', { status: 404, applied: false }); },
      ...createSocialMcpCatalogPorts(cms.catalog),
    },
  });
  const handler = new McpStreamableHttpHandler({
    config,
    sessionStore: new InMemoryMcpSessionStore(),
    dispatcher,
  });

  const rpc = async (method: string, params: Record<string, unknown>, actor: AuthContext) => {
    const res = await handler.handle(
      new Request(`${config.APP_PUBLIC_ORIGIN}/mcp`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      }),
      actor,
    );
    assert.equal(res.status, 200);
    return (await res.json()).result;
  };

  const baseActor: AuthContext = {
    userId: '00000000-0000-4000-8000-000000000001',
    workspaceId: '00000000-0000-4000-8000-000000000002',
    role: 'owner',
    authMode: 'oidc',
    authMethod: 'oauth_bearer',
    entry: 'mcp',
    scopes: ['mcp:tools', 'projects:read'],
  };

  for (const authMethod of ['oauth_bearer', 'pat'] as const) {
    const actor: AuthContext = { ...baseActor, authMethod };
    const listedTools = (await rpc('tools/list', {}, actor)).tools as Array<{ name: string; annotations?: { readOnlyHint?: boolean } }>;
    const catalogTool = listedTools.find(tool => tool.name === 'opendesign_catalog');
    assert.ok(catalogTool, `${authMethod} must discover opendesign_catalog`);
    assert.equal(catalogTool?.annotations?.readOnlyHint, true);

    const listRes = await rpc('tools/call', {
      name: 'opendesign_catalog',
      arguments: { kind: 'templates', action: 'list', studio: 'motion', category: 'social-viral', limit: 2 },
    }, actor);
    assert.notEqual(listRes.isError, true, `${authMethod} list should succeed`);
    assert.equal(listRes.structuredContent.total, 2);
    assert.equal(JSON.stringify(listRes.structuredContent).includes(secretMarker), false);

    const getRes = await rpc('tools/call', {
      name: 'opendesign_catalog',
      arguments: { kind: 'templates', action: 'get', studio: 'motion', category: 'social-viral', id: 'surprise-unboxing' },
    }, actor);
    assert.notEqual(getRes.isError, true, `${authMethod} get should succeed`);
    assert.equal(getRes.structuredContent.recipeAccess, 'public_only');
    assert.equal(getRes.structuredContent.studio, 'motion');
    assert.equal('agentSpec' in getRes.structuredContent, false);
    assert.equal(JSON.stringify(getRes.structuredContent).includes(secretMarker), false);

    // Non-social catalog reads must stay rejected on the external hosted OpenGame surface.
    const rejected = await rpc('tools/call', {
      name: 'opendesign_catalog',
      arguments: { kind: 'skills', action: 'list', studio: 'game' },
    }, actor);
    assert.equal(rejected.isError, true);
    assert.equal(rejected.structuredContent.error.status, 400);
  }

  // Missing projects:read omits opendesign_catalog from discovery and rejects calls with 403.
  const noReadActor: AuthContext = { ...baseActor, scopes: ['mcp:tools', 'assets:read'] };
  const noReadTools = (await rpc('tools/list', {}, noReadActor)).tools as Array<{ name: string }>;
  assert.equal(noReadTools.some(tool => tool.name === 'opendesign_catalog'), false);
  const noReadCall = await rpc('tools/call', {
    name: 'opendesign_catalog',
    arguments: { kind: 'templates', action: 'list', studio: 'motion', category: 'social-viral' },
  }, noReadActor);
  assert.equal(noReadCall.isError, true);
  assert.equal(noReadCall.structuredContent.error.code, 'INSUFFICIENT_SCOPE');

  // Control: internal Pilot turn still receives the full authoritative recipe.
  const pilotActor: AuthContext = {
    ...baseActor,
    authMethod: 'pilot_turn',
    pilotTurn: { chatId: 'chat-social', turnId: 'turn-social' },
  };
  const pilotGet = await rpc('tools/call', {
    name: 'opendesign_catalog',
    arguments: { kind: 'templates', action: 'get', studio: 'motion', category: 'social-viral', id: 'surprise-unboxing' },
  }, pilotActor);
  assert.notEqual(pilotGet.isError, true);
  assert.equal(pilotGet.structuredContent.recipeAccess, 'full');
  assert.ok(JSON.stringify(pilotGet.structuredContent).includes(secretMarker));
});

test('Pilot attachment verifier validates live social-template and rejects delisted IDs', async () => {
  const cms = makeCatalog('dev');
  await cms.catalog.getSnapshot({ requirePublication: true });

  const sources = {
    upload: async () => null,
    screenshot: async () => null,
    hasGame: async () => false,
    copyToGame: async () => undefined,
    catalogEntry: async (kind: string, id: string) => {
      if (kind !== 'social-template') return null;
      const rec = await cms.catalog.getRecipeTemplate(id);
      return rec ? { title: rec.card.title } : null;
    },
  };

  const valid = await preparePilotAttachments(
    [{ id: 'surprise-unboxing', kind: 'social-template', title: 'Spoofed Browser Title' }],
    sources,
  );
  assert.ok(valid);
  const handover = await valid.handOver({ showImages: false });
  assert.ok(handover.text.includes('"type": "social-template"'));
  assert.ok(handover.text.includes('"templateId": "surprise-unboxing"'));
  assert.ok(handover.text.includes('"title": "意外开箱"'), 'uses authoritative server title, not spoofed browser title');
  assert.equal(handover.text.includes('Spoofed Browser Title'), false);

  await assert.rejects(
    preparePilotAttachments(
      [{ id: 'draft-social', kind: 'social-template', title: 'Delisted' }],
      sources,
    ),
    /template_not_found|no longer exists/i,
  );
});
