import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  buildPilotInput,
  buildPilotInputWithMetrics,
  CAPABILITY_RUN_SCHEMA_RULE,
  DESIGN_RUNTIME_GUIDANCE_TAG,
  EXTERNAL_URL_FETCH_RULE,
  EXTERNAL_URL_WEB_RESEARCH_RULE,
  formatTurnContext,
  formatTvCanvasTurnContext,
  HISTORY_TAG,
  measurePilotInputBytes,
  MOTION_MCP_SCHEMA_RULE,
  pilotDesignRuntimeGuidance,
  PUBLISH_CONTEXT_TAG,
  TV_ADAPTATION_TAG,
} from '../gateway/cloud/pilot/input.ts';
import { buildPilotWorkflowTemplateContext } from '../gateway/cloud/pilot/workflow-context.ts';
import { findScenario } from '../shared/scenarios.ts';
import {
  mergeToolMeta,
  pilotTurnKernelTools,
} from '../src/mcp/pilot-game-kernel.ts';
import { pilotTurnTools } from '../src/mcp/pilot-turn-tools.ts';
import { evaluateKernelGates, OPENDESIGN_KERNEL_TOOLS } from '../shared/opendesign-kernel-tools.ts';
import { KERNEL_GATE_LIMITS } from '../shared/registries/types.ts';
import { callTool, rpc, setup } from './cloud/mcp-pilot-turn.fixture.ts';

const SHELF_COMMIT_META_KEY = 'opendesign/shelfCommit';

function baseGuidanceParams(overrides: Partial<Parameters<typeof pilotDesignRuntimeGuidance>[0]> = {}) {
  return {
    entryMode: 'super-agent' as const,
    hasWritableDesignProject: false,
    hasReadOnlyDesignProject: false,
    isFollowUpTurn: false,
    isSlidesDeck: false,
    attachedTemplateIds: [] as string[],
    ...overrides,
  };
}

describe('Pilot L4 prompt rules (OPEND-9191 Items #1 & #5)', () => {
  it('fixes CAPABILITY_RUN_SCHEMA_RULE without the broken 12-field enum while keeping required model= and all 4 valid rules', () => {
    assert.doesNotMatch(CAPABILITY_RUN_SCHEMA_RULE, /\bsourcePath\b/);
    assert.doesNotMatch(CAPABILITY_RUN_SCHEMA_RULE, /\breferences\b/);
    assert.doesNotMatch(CAPABILITY_RUN_SCHEMA_RULE, /ONLY valid top-level fields/i);

    assert.match(
      CAPABILITY_RUN_SCHEMA_RULE,
      /opendesign_discover\(target="models",\s*action="describe",\s*model=<modelId>\)/,
    );

    // Preserve the 4 valid business/cross-field rules:
    // (a) model-specific options inside parameters: { ... } while model stays top-level
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /INSIDE `parameters: \{ \.\.\. \}` \(NEVER as top-level fields/);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /keep `model` at top-level \(NOT inside `parameters`\)/);
    // (b) size, output, and aspect_ratio+resolution inside parameters are mutually exclusive
    assert.match(
      CAPABILITY_RUN_SCHEMA_RULE,
      /inside `parameters` treat `size`, `output`, and `aspect_ratio`\+`resolution` as strictly mutually exclusive/,
    );
    // (c) >= 2 writable projects mounted -> qualify filename as projects/<projectId>/assets/<name>
    assert.match(
      CAPABILITY_RUN_SCHEMA_RULE,
      /≥ 2 writable projects are mounted, qualify `filename` as `"projects\/<projectId>\/assets\/<name>"`/,
    );
    // (d) prefer inline SVG/CSS for UI icons, badges, and decorative chrome
    assert.match(
      CAPABILITY_RUN_SCHEMA_RULE,
      /prefer crisp inline SVG\/CSS for UI icons, badges, and decorative chrome/,
    );
    // (e) OPEND-9271: explicit guidance for reference_images capability selection and sound-effects/music top-level prompt
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /reference_images.*image-edit/i);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /Omit optional quality.*published for this model.*low or medium, never retry high/);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /shot-image or text-to-image has a zero limit.*image-edit/);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /single published output pair.*generation vs edit/);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /correct the input at most once, then stop/);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /sound-effects.*music.*top-level `prompt`|`sound-effects`.*`music`.*top-level `prompt`/i);
    assert.match(CAPABILITY_RUN_SCHEMA_RULE, /parameters\.text/i);
  });

  it('fixes MOTION_MCP_SCHEMA_RULE to remove bogus adjacency and blanket omit-requestId instructions', () => {
    assert.doesNotMatch(MOTION_MCP_SCHEMA_RULE, /right next to/i);
    assert.doesNotMatch(MOTION_MCP_SCHEMA_RULE, /omit `requestId`/i);

    // Preserves optimistic locking and cloud-managed non-/workspace clarity
    assert.match(MOTION_MCP_SCHEMA_RULE, /`expectedRevision`, and `expectedVersionId` for optimistic locking/);
    assert.match(MOTION_MCP_SCHEMA_RULE, /cloud Motion projects are NOT mounted on `\/workspace\/` disk/);
    // Accurately describes requestId behavior for writes, export requests, and export cancel
    assert.match(MOTION_MCP_SCHEMA_RULE, /`requestId` is auto-synthesized when omitted/);
    assert.match(MOTION_MCP_SCHEMA_RULE, /preserved when explicitly passed/);
    assert.match(MOTION_MCP_SCHEMA_RULE, /required for `export` `cancel`/);
  });

  it('splits EXTERNAL_URL_FETCH_RULE cleanly between web-clone fallback and real-product screenshot stop rule across cloud entry modes', () => {
    // Web-clone/inspiration path keeps original-page fallback
    assert.match(EXTERNAL_URL_FETCH_RULE, /web-clone or visual-inspiration URLs/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /design a complete high-craft original page inspired by the brand\/brief/i);
    // Real-product ad/e-commerce path overrides delivery & clarification:forbid, forbids generic/substitute art, asks concisely for screenshot/photo
    assert.match(EXTERNAL_URL_FETCH_RULE, /real-product marketing, ad, or e-commerce visuals/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /overrides default delivery pressure and `clarification: forbid`/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /ground the deliverable directly in that image and skip fetching inaccessible URLs/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /extract only the real product subject.*excluding browser chrome, UI buttons, and page-card layout/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /rate limit \(429\)/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /STOP immediately without generating any substitute or generic campaign\/platform artwork/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /1–2 plain, jargon-free sentences/i);
    assert.match(EXTERNAL_URL_FETCH_RULE, /paste or upload a product photo or product-page screenshot/i);
    // General rule: must not hardcode specific marketplace/site names
    assert.doesNotMatch(EXTERNAL_URL_FETCH_RULE, /\b(naver|taobao|amazon|shopify|coupang)\b/i);

    for (const entryMode of ['super-agent', 'image', 'motion', 'brand', 'website'] as const) {
      const guidance = pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode }));
      assert.ok(guidance, `expected guidance for entryMode=${entryMode}`);
      assert.ok(guidance.includes(EXTERNAL_URL_FETCH_RULE), `entryMode=${entryMode} must include EXTERNAL_URL_FETCH_RULE`);
      assert.ok(!guidance.includes('opendesign_web_research'), `entryMode=${entryMode} must omit opendesign_web_research when disabled`);
      assert.equal(pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode, webResearchEnabled: false })), guidance);

      const withWebResearch = pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode, webResearchEnabled: true }));
      assert.ok(withWebResearch, `expected guidance for entryMode=${entryMode} with webResearchEnabled`);
      assert.ok(withWebResearch.includes(EXTERNAL_URL_WEB_RESEARCH_RULE), `entryMode=${entryMode} must include EXTERNAL_URL_WEB_RESEARCH_RULE when enabled`);
      assert.equal(withWebResearch, guidance.replace(EXTERNAL_URL_FETCH_RULE, EXTERNAL_URL_WEB_RESEARCH_RULE));
      assert.match(withWebResearch, /opendesign_web_research\(action="scrape"/);
      assert.match(withWebResearch, /opendesign_web_research\(action="search"/);
    }
  });

  it('preserves full provided URLs without guessing truncated params and honors workflow precedence in assembled L4 input', () => {
    const rule = EXTERNAL_URL_WEB_RESEARCH_RULE;
    assert.match(rule, /^External web research & URL rule:/);
    assert.match(rule, /first scrape.*full provided URL unchanged.*without guessing missing or truncated parameters/i);
    assert.match(rule, /as many focused web research queries as needed/i);
    assert.match(rule, /Unless an active workflow brief instructs stopping immediately or a user-provided product photo\/screenshot already covers the product, fall back to `search`/i);
    assert.match(rule, /honoring any stricter stop rule in an active workflow brief/i);
    assert.match(rule, /\(a\) For web-clone or visual-inspiration URLs.*create a complete high-craft original deliverable in the requested format/i);

    // Real assembled L4 coexistence check: workflow template context + webResearchEnabled design guidance
    const scenario = findScenario('black-friday');
    assert.ok(scenario, 'expected black-friday scenario');
    const workflowContext = buildPilotWorkflowTemplateContext({
      scenario,
      designStudioEnabled: true,
    });
    const designGuidance = pilotDesignRuntimeGuidance(baseGuidanceParams({
      entryMode: 'super-agent',
      webResearchEnabled: true,
    }));
    const assembled = buildPilotInput({
      text: 'https://example.com/product/123',
      attachments: workflowContext,
      designGuidance,
    });
    assert.match(assembled, /<opendesign_workflow_context>/);
    assert.match(assembled, /stop immediately/i);
    assert.match(assembled, /Unless an active workflow brief instructs stopping immediately/i);
    assert.match(assembled, /honoring any stricter stop rule in an active workflow brief/i);
    assert.match(assembled, /skip URL scraping or search fallback for product recovery/i);
  });

  it('checks returned page validity even on ok:true without over-blocking nav login links or readable out-of-stock pages', () => {
    const rule = EXTERNAL_URL_WEB_RESEARCH_RULE;
    assert.match(rule, /statusCode.*metadata\.title.*markdown.*even on `ok: true`/i);
    assert.match(rule, /removed listings lacking item details\/photos/i);
    assert.match(rule, /navigation login button alone with full public content is readable/i);
    assert.match(rule, /out-of-stock page that still shows full specs and photos remains usable for reference or analysis/i);
  });

  it('scopes physical-product stop rules cleanly and blocks non-product uploads from bypassing product verification', () => {
    const rule = EXTERNAL_URL_WEB_RESEARCH_RULE;
    assert.match(rule, /\(b\) Only when the requested deliverable must faithfully depict a specific real physical product/i);
    assert.match(rule, /use it directly and skip URL scraping or search fallback for product recovery/i);
    assert.match(rule, /Logos, style references, price-only screenshots, or unrelated attachments do not satisfy this requirement/i);
    assert.match(rule, /independently verifiable official brand site, official storefront\/authorized channel, or equivalent official page on the same platform/i);
    assert.match(rule, /Unless a user-provided photo or screenshot clearly shows the requested product, STOP if you cannot verify both the exact product and a usable real product image/i);
    assert.match(rule, /unverified third-party sellers, deal sites, forums, or price aggregators remain/i);
    assert.match(rule, /Never use unverified seller images, cached posts, or substitute artwork/i);
    assert.match(rule, /When stopping for missing or unverifiable product evidence, reply in 1–2 plain, jargon-free sentences/i);
  });

  it('separates allowed commercial-claim sources from forbidden snippet/third-party sources cleanly', () => {
    const rule = EXTERNAL_URL_WEB_RESEARCH_RULE;
    const claimClause = rule.slice(rule.indexOf('Verify commercial claims independently'));
    const [allowPart, forbidPart] = claimClause.split('Matching product identity across channels');
    assert.ok(allowPart && forbidPart, 'expected separate allowlist and cross-channel/denylist clauses');
    // Allowlist covers user prompt, explicit user-entered brief fields, user product-page screenshot, and live official page for exact variant+channel
    assert.match(allowPart, /user['’]s prompt/i);
    assert.match(allowPart, /explicit user-entered brief fields/i);
    assert.match(allowPart, /user-uploaded product-page screenshot/i);
    assert.match(allowPart, /live accessible official page for the exact pictured product, variant, and sales channel/i);
    // Allowlist must NOT admit search snippets, third-party posts, or campaign roundups
    assert.doesNotMatch(allowPart, /search snippets|third-party posts|campaign roundups|price aggregators/i);
    // Denylist explicitly blocks cross-channel price reuse and snippets/third-party posts
    assert.match(forbidPart, /never makes another channel['’]s price or promo valid/i);
    assert.match(forbidPart, /search snippets, third-party posts, and campaign roundups never suffice/i);
  });

  it('distinguishes evidence actually inspected from previews and unsupported conclusions', () => {
    const rule = EXTERNAL_URL_WEB_RESEARCH_RULE;
    assert.match(rule, /distinguish full scraped text from truncated text.*title\/description\/cover/i);
    assert.match(rule, /never claim to have read pages not individually scraped or inaccessible private design files/i);
    assert.match(rule, /never claim shot-by-shot analysis or recreation without viewing source video footage/i);
    assert.match(rule, /never assert conversion impact without data/i);
  });

  it('keeps research and video guidance host-agnostic, generic, and compatible with open research', () => {
    const video = readFileSync(new URL('../skills-v2/video/SKILL.md', import.meta.url), 'utf8');
    const workflow = video.split('## 2.')[1]?.split('## 3.')[0] ?? '';
    assert.match(workflow, /Use project references first:.*available project sources and the relevant Tier-3 references/i);
    assert.match(workflow, /Avoid web lookups for routine animation framework documentation or schemas/i);
    assert.match(workflow, /use web research when the brief genuinely requires external evidence or inspection of supplied links/i);
    // Video skill must stay host-agnostic (no local filesystem assumption, no MCP tool names)
    assert.doesNotMatch(workflow, /local project files|opendesign_web_research/i);
    for (const rule of [EXTERNAL_URL_WEB_RESEARCH_RULE, workflow]) {
      assert.doesNotMatch(rule, /\b(naver|taobao|meizu|jd|etsy|hyperframes|amazon|shopify|coupang|allorigins|codetabs|corsproxy|dns\.google)\b/i);
    }
  });

  it('scopes MOTION_MCP_SCHEMA_RULE out of pure image/audio/brand/design turns and keeps it on motion, super-agent, or active Motion projects', () => {
    for (const entryMode of ['image', 'audio', 'brand'] as const) {
      const pure = pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode }));
      assert.ok(pure, `expected sandbox hygiene guidance for entryMode=${entryMode}`);
      assert.ok(pure.includes(CAPABILITY_RUN_SCHEMA_RULE), `expected CAPABILITY_RUN_SCHEMA_RULE for entryMode=${entryMode}`);
      assert.ok(!pure.includes(MOTION_MCP_SCHEMA_RULE), `entryMode=${entryMode} must omit MOTION_MCP_SCHEMA_RULE`);
      assert.doesNotMatch(pure, /opendesign_file_write|avoid redundant back-to-back cloud MP4 re-exports/);

      const withMotion = pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode, hasMotionProject: true }));
      assert.ok(withMotion, `expected guidance for entryMode=${entryMode} with active Motion project`);
      assert.ok(withMotion.includes(MOTION_MCP_SCHEMA_RULE), `entryMode=${entryMode} with active Motion project must keep MOTION_MCP_SCHEMA_RULE`);
      assert.ok(
        Buffer.byteLength(pure, 'utf8') < Buffer.byteLength(withMotion, 'utf8'),
        `pure ${entryMode} guidance should be smaller than when Motion rule is included`,
      );
    }

    for (const entryMode of ['motion', 'super-agent'] as const) {
      const guidance = pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode }));
      assert.ok(guidance, `expected guidance for entryMode=${entryMode}`);
      assert.ok(guidance.includes(MOTION_MCP_SCHEMA_RULE), `entryMode=${entryMode} must keep MOTION_MCP_SCHEMA_RULE`);
      assert.ok(guidance.includes(CAPABILITY_RUN_SCHEMA_RULE), `entryMode=${entryMode} must keep CAPABILITY_RUN_SCHEMA_RULE`);
    }

    // Pure Design turn omits Motion rules unless a Motion project is active.
    const pureDesign = pilotDesignRuntimeGuidance(baseGuidanceParams({
      entryMode: 'website',
      hasWritableDesignProject: true,
      isFollowUpTurn: true,
    }));
    assert.ok(pureDesign);
    assert.ok(!pureDesign.includes(MOTION_MCP_SCHEMA_RULE));
    const designWithMotion = pilotDesignRuntimeGuidance(baseGuidanceParams({
      entryMode: 'website',
      hasWritableDesignProject: true,
      hasMotionProject: true,
      isFollowUpTurn: true,
    }));
    assert.ok(designWithMotion);
    assert.ok(designWithMotion.includes(MOTION_MCP_SCHEMA_RULE));

    // Active Motion project on non-design/non-hygiene turns still receives Motion guidance (except publish turns).
    const gameWithMotion = pilotDesignRuntimeGuidance(baseGuidanceParams({
      entryMode: 'game',
      hasMotionProject: true,
    }));
    assert.ok(gameWithMotion);
    assert.ok(gameWithMotion.includes(MOTION_MCP_SCHEMA_RULE));
    assert.equal(
      pilotDesignRuntimeGuidance(baseGuidanceParams({
        entryMode: 'game',
        hasMotionProject: true,
        hasPublishInstructions: true,
      })),
      undefined,
    );
  });

  it('measures exact per-block and total UTF-8 byte telemetry across all assembled L4 XML blocks', () => {
    const turnContext = formatTurnContext('motion', undefined, []);
    const designGuidance = pilotDesignRuntimeGuidance(baseGuidanceParams({ entryMode: 'motion' }))!;
    const tvCanvas = { projectId: 'tv-1', nodeCount: 2, aspectRatio: '9:16' };
    const parts = {
      text: '生成一段 12 秒动效视频 🚀',
      attachments: '<opendesign_attachments>\n- ref: 封面.png\n</opendesign_attachments>',
      turnContext,
      tvCanvas,
      tvAdaptation: 'Adapt hook & pacing for 9:16 竖屏短剧',
      publishInstructions: 'Run final verification before release.',
      designGuidance,
      summary: '前期已确认品牌主色与字体风格。',
    };

    const built = buildPilotInputWithMetrics(parts);
    const plain = buildPilotInput(parts);
    const metricsOnly = measurePilotInputBytes(parts);

    assert.equal(built.input, plain);
    assert.deepEqual(built.metrics, metricsOnly);

    const expectedTotal = Buffer.byteLength(plain, 'utf8');
    assert.equal(built.metrics.totalBytes, expectedTotal);

    const expectedOrder = [
      'text',
      'attachments',
      'turnContext',
      'tvCanvas',
      'tvAdaptation',
      'publishInstructions',
      'designGuidance',
      'summary',
    ] as const;
    assert.deepEqual(
      built.metrics.presentBlocks.map(block => block.key),
      [...expectedOrder],
    );

    const expectedTextBytes = Buffer.byteLength(parts.text, 'utf8');
    const expectedAttachmentsBytes = Buffer.byteLength(parts.attachments, 'utf8');
    const expectedTurnContextBytes = Buffer.byteLength(turnContext, 'utf8');
    const expectedTvCanvasBytes = Buffer.byteLength(formatTvCanvasTurnContext(tvCanvas)!, 'utf8');
    const expectedTvAdaptationBytes = Buffer.byteLength(
      `<${TV_ADAPTATION_TAG}>\n${parts.tvAdaptation}\n</${TV_ADAPTATION_TAG}>`,
      'utf8',
    );
    const expectedPublishBytes = Buffer.byteLength(
      `<${PUBLISH_CONTEXT_TAG}>\n${parts.publishInstructions}\n</${PUBLISH_CONTEXT_TAG}>`,
      'utf8',
    );
    const expectedDesignBytes = Buffer.byteLength(
      `<${DESIGN_RUNTIME_GUIDANCE_TAG}>\n${designGuidance}\n</${DESIGN_RUNTIME_GUIDANCE_TAG}>`,
      'utf8',
    );
    const expectedSummaryBytes = Buffer.byteLength(
      `<${HISTORY_TAG}>\nEarlier messages in this conversation were compacted into this summary:\n${parts.summary}\n</${HISTORY_TAG}>`,
      'utf8',
    );

    assert.equal(built.metrics.blocks.text, expectedTextBytes);
    assert.equal(built.metrics.blocks.attachments, expectedAttachmentsBytes);
    assert.equal(built.metrics.blocks.turnContext, expectedTurnContextBytes);
    assert.equal(built.metrics.blocks.tvCanvas, expectedTvCanvasBytes);
    assert.equal(built.metrics.blocks.tvAdaptation, expectedTvAdaptationBytes);
    assert.equal(built.metrics.blocks.publishInstructions, expectedPublishBytes);
    assert.equal(built.metrics.blocks.designGuidance, expectedDesignBytes);
    assert.equal(built.metrics.blocks.summary, expectedSummaryBytes);

    const expectedAppended =
      expectedAttachmentsBytes
      + expectedTurnContextBytes
      + expectedTvCanvasBytes
      + expectedTvAdaptationBytes
      + expectedPublishBytes
      + expectedDesignBytes
      + expectedSummaryBytes;
    assert.equal(built.metrics.appendedBytes, expectedAppended);
    assert.equal(built.metrics.separatorBytes, (expectedOrder.length - 1) * 2);
    assert.equal(
      built.metrics.blocks.text + built.metrics.appendedBytes + built.metrics.separatorBytes,
      built.metrics.totalBytes,
    );

    // Minimal text-only turn reports zero appended/separator bytes and strips NUL cleanly.
    const minimal = buildPilotInputWithMetrics({ text: 'hello\0世界', summary: '   ' });
    assert.equal(minimal.input, 'hello世界');
    assert.equal(minimal.metrics.totalBytes, Buffer.byteLength('hello世界', 'utf8'));
    assert.equal(minimal.metrics.blocks.text, minimal.metrics.totalBytes);
    assert.equal(minimal.metrics.appendedBytes, 0);
    assert.equal(minimal.metrics.separatorBytes, 0);
    assert.equal(minimal.metrics.blocks.summary, 0);
    assert.deepEqual(minimal.metrics.presentBlocks, [{ key: 'text', bytes: minimal.metrics.totalBytes }]);
  });
});

describe('Pilot Kernel v2 tool descriptions & _meta[opendesign/shelfCommit] (OPEND-9191 Items #5 & #6)', () => {
  it('keeps Flare limits on the capability tool and model names out of general guidance', () => {
    const run = OPENDESIGN_KERNEL_TOOLS.find(tool => tool.name === 'opendesign_capability_run');
    assert.ok(run);
    assert.match(run.description, /Flare quality is optional.*low, medium/);
    assert.match(run.description, /Flare shot-image\/text-to-image take no images/);
    assert.doesNotMatch(CAPABILITY_RUN_SCHEMA_RULE, /flare/i);
  });

  it('updates opendesign_file_write and opendesign_studio_action descriptions accurately within kernel gates', () => {
    const fileWrite = pilotTurnKernelTools.find(tool => tool.name === 'opendesign_file_write');
    const studioAction = pilotTurnKernelTools.find(tool => tool.name === 'opendesign_studio_action');
    assert.ok(fileWrite);
    assert.ok(studioAction);

    assert.doesNotMatch(fileWrite.description, /omit requestId/i);
    assert.match(fileWrite.description, /requestId is optional/i);
    assert.match(fileWrite.description, /auto-generated/i);

    assert.doesNotMatch(studioAction.description, /omit requestId/i);
    assert.match(studioAction.description, /requestId optional\/auto on request, required for cancel/i);

    const gates = evaluateKernelGates(pilotTurnTools());
    assert.equal(gates.ok, true, JSON.stringify(gates.violations));
    assert.ok(gates.maxSingleToolBytes <= KERNEL_GATE_LIMITS.maxSingleToolBytes);
    assert.ok(gates.totalPayloadBytes <= KERNEL_GATE_LIMITS.maxTotalPayloadBytes);
  });

  it('attaches _meta["opendesign/shelfCommit"] = false ONLY to opendesign_catalog and opendesign_file_read while preserving existing _meta', () => {
    assert.deepEqual(
      mergeToolMeta({ existingFlag: true, custom: 'keep' }, { [SHELF_COMMIT_META_KEY]: false }),
      { existingFlag: true, custom: 'keep', [SHELF_COMMIT_META_KEY]: false },
    );
    assert.deepEqual(
      mergeToolMeta(undefined, { [SHELF_COMMIT_META_KEY]: false }),
      { [SHELF_COMMIT_META_KEY]: false },
    );

    const allowed = new Set(['opendesign_catalog', 'opendesign_file_read']);
    for (const tool of pilotTurnKernelTools) {
      if (allowed.has(tool.name)) {
        assert.equal(
          tool._meta?.[SHELF_COMMIT_META_KEY],
          false,
          `${tool.name} must advertise _meta["${SHELF_COMMIT_META_KEY}"] === false`,
        );
      } else {
        assert.equal(
          tool._meta?.[SHELF_COMMIT_META_KEY],
          undefined,
          `${tool.name} must NOT set _meta["${SHELF_COMMIT_META_KEY}"]`,
        );
      }
    }
  });

  it('preserves _meta["opendesign/shelfCommit"] === false over in-process HTTP MCP tools/list ONLY for opendesign_catalog and opendesign_file_read', async () => {
    const { app, token } = setup();
    const response = await rpc(
      app,
      { jsonrpc: '2.0', id: 42, method: 'tools/list', params: {} },
      { Authorization: `Bearer ${token}` },
    );
    assert.equal(response.status, 200);

    const payload = (await response.json()) as {
      jsonrpc: string;
      id: number;
      result: {
        tools: Array<{
          name: string;
          description: string;
          _meta?: Record<string, unknown>;
        }>;
      };
    };

    const byName = new Map(payload.result.tools.map(tool => [tool.name, tool]));
    assert.equal(byName.size, 11);

    // Allowed tools preserve _meta["opendesign/shelfCommit"] === false across HTTP JSON-RPC serialization.
    assert.equal(byName.get('opendesign_catalog')?._meta?.[SHELF_COMMIT_META_KEY], false);
    assert.equal(byName.get('opendesign_file_read')?._meta?.[SHELF_COMMIT_META_KEY], false);

    // Tools that may depend on fresh sandbox files or mutate workspace state MUST NOT disable shelfCommit.
    for (const mustNotDisable of [
      'opendesign_verify',
      'opendesign_present',
      'opendesign_asset_write',
      'opendesign_publish',
      'opendesign_project_read',
      'opendesign_asset_read',
      'opendesign_project_write',
      'opendesign_file_write',
      'opendesign_studio_action',
    ]) {
      const tool = byName.get(mustNotDisable);
      assert.ok(tool, `expected ${mustNotDisable} in HTTP tools/list response`);
      assert.equal(
        tool._meta?.[SHELF_COMMIT_META_KEY],
        undefined,
        `${mustNotDisable} must NOT carry _meta["${SHELF_COMMIT_META_KEY}"] over HTTP tools/list`,
      );
    }

    // Updated tool descriptions survive HTTP tools/list cleanly.
    const fileWriteDesc = byName.get('opendesign_file_write')?.description ?? '';
    const studioActionDesc = byName.get('opendesign_studio_action')?.description ?? '';
    assert.doesNotMatch(fileWriteDesc, /omit requestId/i);
    assert.doesNotMatch(studioActionDesc, /omit requestId/i);
    assert.match(studioActionDesc, /required for cancel/i);
  });

  it('returns actionable UNSUPPORTED_ACTION with concrete valid call examples on unsupported studio="design" project_write actions', async () => {
    const { app, token, creations } = setup();
    const res = await callTool(app, token, 'opendesign_project_write', {
      studio: 'design',
      action: 'update_meta',
      projectId: 'design-1',
      title: 'Renamed',
    }, null);
    assert.equal(res.result.isError, true);
    const err = res.result.structuredContent.error as {
      code?: string;
      status?: number;
      applied?: boolean;
      message?: string;
      details?: Record<string, unknown>;
    };
    assert.equal(err.code, 'UNSUPPORTED_ACTION');
    assert.equal(err.status, 400);
    assert.equal(err.applied, false);
    assert.match(err.message ?? '', /UNSUPPORTED_ACTION/);
    assert.match(err.message ?? '', /opendesign_project_write\(studio="design", action="create"/);
    assert.match(err.message ?? '', /opendesign_present\(target="artifact", studio="design", projectId="<projectId>"\)/);
    assert.deepEqual(err.details?.supportedActions, ['create']);
    assert.equal(creations.length, 0);
  });
});
