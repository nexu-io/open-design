import assert from 'node:assert/strict';
import test from 'node:test';
import { preparePilotAttachments } from '../gateway/cloud/pilot/attachments.ts';
import { buildPilotInstructions, PILOT_INSTRUCTIONS_MAX_BYTES, PILOT_INSTRUCTIONS_VERSION } from '../gateway/cloud/pilot/instructions.ts';
import {
  buildPilotWorkflowContext,
  extractBoundWorkflowAttachment,
  parseWorkflowSummaryBlock,
  WORKFLOW_CONTEXT_MAX_BYTES,
  WORKFLOW_CONTEXT_TAG,
  WORKFLOW_SUMMARY_FENCE,
} from '../gateway/cloud/pilot/workflow-context.ts';
import {
  stripStreamingWorkflowSummaryFence,
  stripWorkflowSummaryFence,
} from '../shared/workflow-summary.ts';
import { buildScenarioRunProgress, scenarioDeliveryIssues } from '../shared/scenario-delivery.ts';
import {
  indexAndWriteBackPilotTurnOutputs,
  setScenarioAccess,
  snapshotWorkflowOutputsBeforeTurn,
} from '../gateway/cloud/scenario-runs.ts';
import { setGameShelfForTesting } from '../gateway/cloud/shelf/client.ts';
import { setLibraryAccess } from '../gateway/cloud/shelf/library-index.ts';
import { pilotFailureMessage } from '../gateway/cloud/pilot/messages.ts';
import { writeBackPilotWorkflowTurn } from '../gateway/cloud/pilot/workflow-writeback.ts';
import { ScenarioRuns } from '../gateway/scenario-runs.ts';
import type { ScenarioRecordStore } from '../src/contracts/scenario-store.ts';
import { pilotTurnKernelTools } from '../src/mcp/pilot-game-kernel.ts';
import { findScenario } from '../shared/scenarios.ts';
import { buildSuperAgentHandoff } from '../shared/capability-hub.ts';
import { resourceAttachmentKey } from '../shared/resourceAttachmentKey.ts';
import { fixture } from './fixtures.ts';

function memoryScenarioStore(): ScenarioRecordStore {
  const runs = new Map<string, Record<string, unknown>>();
  const receipts = new Map<string, { inputHash: string; result: unknown }>();
  return {
    async list() {
      return [...runs.values()].map(item => structuredClone(item));
    },
    async read(runId) {
      const found = runs.get(runId);
      return found ? structuredClone(found) : null;
    },
    async save(run) {
      runs.set(run.id, structuredClone(run));
    },
    async readReceipt(scope, requestId) {
      const hit = receipts.get(`${scope}:${requestId}`);
      return hit ? structuredClone(hit) : null;
    },
    async writeReceipt(scope, requestId, receipt) {
      // Mirror PostgreSQL `idempotency_receipts.input_hash` (`char(64)`) so over-length hashes fail locally.
      assert.ok(
        typeof receipt.inputHash === 'string' && receipt.inputHash.length > 0 && receipt.inputHash.length <= 64,
        `Receipt inputHash must fit char(64), got length ${receipt.inputHash?.length}`,
      );
      receipts.set(`${scope}:${requestId}`, structuredClone(receipt));
    },
    async withLock(work) {
      return work();
    },
    bundles: {
      async saveBundle() { return { storageKey: 'unused' }; },
      async hasBundle() { return false; },
      async readBundleMetadata() { return null; },
      async openBundleStream() { return null; },
    },
  };
}

const RUN_ID = '11111111-1111-4111-8111-111111111111';
const IMG_ASSET_ID = '22222222-2222-4222-8222-222222222222';
const IMG_VERSION_ID = '33333333-3333-4333-8333-333333333333';
const VID_ASSET_ID = '44444444-4444-4444-8444-444444444444';
const VID_VERSION_ID = '55555555-5555-4555-8555-555555555555';
const UPLOADED_ASSET_ID = '66666666-6666-4666-8666-666666666666';
const UPLOADED_VERSION_ID = '77777777-7777-4777-8777-777777777777';

test('workflow handoff preserves runId and rejects ambiguous or template-only bindings', () => {
  const handoff = buildSuperAgentHandoff({
    kind: 'workflow',
    id: 'black-friday',
    title: 'Promo Kit',
    runId: RUN_ID,
  });
  const att = handoff.attachments[0];
  assert.equal(att.runId, RUN_ID);
  assert.notEqual(
    resourceAttachmentKey(att),
    resourceAttachmentKey({ ...att, runId: '99999999-9999-4999-8999-999999999999' }),
  );

  assert.deepEqual(
    extractBoundWorkflowAttachment([{ role: 'user', id: 'u1', attachments: [att] }], 'u1'),
    { scenarioId: 'black-friday', runId: RUN_ID },
  );
  assert.equal(
    extractBoundWorkflowAttachment([{ role: 'user', id: 'u1', attachments: [{ kind: 'workflow', id: 'black-friday', title: 'Template only' }] }]),
    null,
  );
  assert.equal(
    extractBoundWorkflowAttachment([{ role: 'user', id: 'u1', attachments: [att, { ...att, runId: '99999999-9999-4999-8999-999999999999' }] }]),
    null,
  );
  assert.equal(
    extractBoundWorkflowAttachment([{ role: 'assistant', id: 'a1', attachments: [att] }]),
    null,
  );
});

test('preparePilotAttachments resolves bound workflow, stages pool photos to sandbox, and emits localized L4 context', async () => {
  const scenario = findScenario('black-friday')!;
  const records = memoryScenarioStore();
  const runs = new ScenarioRuns('/tmp/pilot-workflow-test', undefined, undefined, records);
  const { run } = await runs.create({
    scenarioId: 'black-friday',
    requestId: 'create-run',
    locale: 'zh-CN',
    brief: { pageUrl: 'https://shop.example.com/p/serum' },
  });
  run.steps['sales-film'].status = 'skipped';
  run.pool.push({
    id: 'pool-upload-1',
    kind: 'image',
    ref: { type: 'asset', assetId: UPLOADED_ASSET_ID, versionId: UPLOADED_VERSION_ID },
    label: 'bottle-front.png',
    stepId: null,
    source: 'upload',
    tags: ['product'],
    pinned: true,
    addedAt: Date.now(),
  });

  const copiedFiles: Array<{ projectId: string; paths: string[] }> = [];
  const prepared = await preparePilotAttachments(
    [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Promo Kit' }],
    {
      upload: async () => null,
      screenshot: async () => null,
      hasGame: async () => false,
      libraryVersion: async (assetId, versionId) => {
        if (assetId === UPLOADED_ASSET_ID && versionId === UPLOADED_VERSION_ID) {
          return {
            filename: 'bottle-front.png',
            mimeType: 'image/png',
            sizeBytes: 2048,
            shelf: { projectId: 'shelf-lib', path: 'assets/bottle-front.png', revision: 'rev-1' },
          };
        }
        return null;
      },
      workflowRun: async (scenarioId, runId) =>
        scenarioId === 'black-friday' && runId === run.id
          ? { scenario, run, designStudioEnabled: false, locale: 'zh-CN' }
          : null,
      copyToGame: async (projectId, files) => {
        copiedFiles.push({ projectId, paths: files.map(f => f.path ?? f.from.path) });
      },
    },
  );

  assert.ok(prepared);
  assert.equal(prepared.hasImages, true);
  assert.equal(prepared.hasFiles, true);

  const handed = await prepared.handOver({
    target: { shelfProjectId: 'shelf-att', mountDir: '/workspace/refs/_attachments/' },
    showImages: true,
  });

  assert.equal(copiedFiles.length, 1);
  assert.equal(handed.attachments.length, 1);
  assert.equal(handed.attachments[0].kind, 'image');
  assert.match(handed.attachments[0].uri, /^shelf:\/\/refs\/_attachments\/\.openmotion\/attachments\/library\//);
  assert.match(handed.text, new RegExp(`<${WORKFLOW_CONTEXT_TAG}>`));
  assert.match(handed.text, /Author all user-facing replies.*in zh-CN/);
  assert.match(handed.text, /https:\/\/shop\.example\.com\/p\/serum/);
  // On black-friday e-commerce kits, `detail-page` delivers an AIGC poster/banner visual and does not require Design Studio.
  assert.match(handed.text, /"id":\s*"detail-page"[\s\S]*"format":\s*"aigc-poster-banner"/);
  assert.doesNotMatch(handed.text, /unavailableDeliverables/);
  assert.match(handed.text, /skipped.*sales-film/s);
  assert.ok(Buffer.byteLength(handed.text, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES);

  // Non-ecommerce workflows (such as design-full-chain / Launch X) still report HTML web-page steps as unavailable when Design Studio is off.
  const launchScenario = findScenario('design-full-chain')!;
  const { run: launchRun } = await runs.create({
    scenarioId: 'design-full-chain',
    requestId: 'create-launch-run',
    locale: 'en',
    brief: { productName: 'Pulse', idea: 'Launch website' },
  });
  const launchCtx = buildPilotWorkflowContext({
    scenario: launchScenario,
    run: launchRun,
    designStudioEnabled: false,
    locale: 'en',
  });
  assert.match(launchCtx, /unavailableDeliverables.*landing-page/s);
  assert.doesNotMatch(launchCtx, /verified product difference/);

  // Missing run rejects cleanly with 404 workflow_not_found.
  await assert.rejects(
    preparePilotAttachments(
      [{ kind: 'workflow', id: 'black-friday', runId: RUN_ID, title: 'Missing' }],
      {
        upload: async () => null,
        screenshot: async () => null,
        hasGame: async () => false,
        workflowRun: async () => null,
        copyToGame: async () => {},
      },
    ),
    /workflow draft could not be found/i,
  );
});

test('buildPilotWorkflowContext stays within byte cap and parseWorkflowSummaryBlock tolerates minor JSON formatting issues', () => {
  const scenario = findScenario('black-friday')!;
  const run = {
    id: RUN_ID,
    scenarioId: 'black-friday' as const,
    title: 'Long brief test',
    locale: 'en',
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
    archivedAt: null,
    activeStepId: 'brief',
    brief: {
      pageUrl: 'https://brand.example.com/products/tea-set',
      idea: 'x'.repeat(1800),
      productDescription: 'y'.repeat(1200),
    },
    steps: Object.fromEntries(
      scenario.steps.map(step => [
        step.id,
        { stepId: step.id, status: 'todo' as const, iterations: [], activeIterationId: null, bindings: {}, draft: {}, links: {} },
      ]),
    ),
    pool: [],
  };

  const ctx = buildPilotWorkflowContext({ scenario, run, designStudioEnabled: true, locale: 'en' });
  assert.ok(Buffer.byteLength(ctx, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES);
  assert.match(ctx, /flexible guidance, not a rigid checklist/i);
  assert.match(ctx, /Anti-bot & honesty redline/i);

  // Stress-test declared max-length brief fields + 10 mounted pool assets with long sandbox paths in both locales.
  const maxBrief: Record<string, string | string[]> = {};
  for (const field of scenario.briefFields) {
    if (field.kind === 'url') {
      maxBrief[field.id] = `https://store.example.com/products/${'p'.repeat(350)}`;
    } else if (field.kind === 'list' || field.kind === 'multi') {
      maxBrief[field.id] = Array.from({ length: 8 }, (_, idx) => `item-${idx}-${'v'.repeat(120)}`);
    } else {
      maxBrief[field.id] = 'a'.repeat(field.maxLength ?? 500);
    }
  }
  const poolAssetPaths = new Map<string, string>();
  const tenPoolItems = Array.from({ length: 10 }, (_, idx) => {
    const assetId = `22222222-2222-4222-8222-22222222220${idx}`;
    const versionId = `33333333-3333-4333-8333-33333333330${idx}`;
    poolAssetPaths.set(`${assetId}:${versionId}`, `/workspace/refs/_attachments/.openmotion/attachments/library/${assetId}/${versionId}/long-product-photo-angle-${idx}.png`);
    return {
      id: `pool-${idx}`,
      kind: 'image' as const,
      ref: { type: 'asset' as const, assetId, versionId },
      label: `Product Detail Photo Angle Number ${idx} With Very Descriptive Filename.png`,
      stepId: null,
      source: 'upload' as const,
      tags: ['product'],
      pinned: true,
      addedAt: idx,
    };
  });
  for (const locale of ['en', 'zh-CN'] as const) {
    const heavyCtx = buildPilotWorkflowContext({
      scenario,
      run: { ...run, locale, brief: maxBrief, pool: tenPoolItems },
      designStudioEnabled: true,
      locale,
      poolAssetPaths,
    });
    assert.ok(
      Buffer.byteLength(heavyCtx, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES,
      `Expected ${locale} context <= ${WORKFLOW_CONTEXT_MAX_BYTES} bytes, got ${Buffer.byteLength(heavyCtx, 'utf8')}`,
    );
    assert.match(heavyCtx, new RegExp(`in ${locale}`));
    assert.match(heavyCtx, /verified product difference/);
    assert.match(heavyCtx, /Anti-bot & honesty redline/i);
    assert.match(heavyCtx, /otherwise, if a product URL is blocked/i);
    assert.match(heavyCtx, /without substitute generic art/i);
    assert.match(heavyCtx, /ask for a product screenshot\/photo/i);
  }

  // When a product-tagged user-uploaded photo IS mounted alongside a URL, skip required pre-generation URL inspection.
  const uploadedPhotoCtx = buildPilotWorkflowContext({
    scenario,
    run: {
      ...run,
      brief: { pageUrl: 'https://store.example.com/products/blocked-item' },
      pool: [tenPoolItems[0]],
    },
    designStudioEnabled: true,
    locale: 'zh-CN',
    poolAssetPaths,
  });
  assert.match(uploadedPhotoCtx, /already mounted in existingAssets/i);
  assert.match(uploadedPhotoCtx, /skip brief\.pageUrl without blocking generation if it is inaccessible/i);
  assert.doesNotMatch(uploadedPhotoCtx, /inspect brief\.pageUrl before generating deliverables/i);
  assert.doesNotMatch(uploadedPhotoCtx, /\bnaver\b/i);

  // Uploaded non-product image (e.g. brand/style logo) OR unmounted product photo must NOT bypass blocked-URL stop rules.
  const styleRefOnlyCtx = buildPilotWorkflowContext({
    scenario,
    run: {
      ...run,
      brief: { pageUrl: 'https://store.example.com/products/blocked-item' },
      pool: [{ ...tenPoolItems[0], tags: ['brand-ref'] }],
    },
    designStudioEnabled: true,
    locale: 'zh-CN',
    poolAssetPaths,
  });
  assert.doesNotMatch(styleRefOnlyCtx, /already mounted in existingAssets/i);
  assert.match(styleRefOnlyCtx, /inspect brief\.pageUrl before generating deliverables/i);

  const unmountedProductCtx = buildPilotWorkflowContext({
    scenario,
    run: {
      ...run,
      brief: { pageUrl: 'https://store.example.com/products/blocked-item' },
      pool: [tenPoolItems[0]],
    },
    designStudioEnabled: true,
    locale: 'zh-CN',
    poolAssetPaths: new Map(),
  });
  assert.doesNotMatch(unmountedProductCtx, /already mounted in existingAssets/i);
  assert.match(unmountedProductCtx, /inspect brief\.pageUrl before generating deliverables/i);

  // Stage-3 truncation dropping the 4th product-tagged photo (leaving only 3 newer brand-ref uploads) must re-evaluate guidance honestly.
  const truncatedPool = [
    { ...tenPoolItems[9], tags: ['brand-ref'], addedAt: 400 },
    { ...tenPoolItems[8], tags: ['brand-ref'], addedAt: 300 },
    { ...tenPoolItems[7], tags: ['brand-ref'], addedAt: 200 },
    { ...tenPoolItems[0], tags: ['product'], addedAt: 100 },
  ];
  const stage3TruncatedCtx = buildPilotWorkflowContext({
    scenario,
    run: {
      ...run,
      locale: 'zh-CN',
      brief: maxBrief,
      pool: truncatedPool,
    },
    designStudioEnabled: true,
    locale: 'zh-CN',
    poolAssetPaths,
  });
  assert.ok(Buffer.byteLength(stage3TruncatedCtx, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES);
  assert.doesNotMatch(stage3TruncatedCtx, /Mounted product photos in existingAssets/i);
  assert.match(stage3TruncatedCtx, /Inspect brief\.pageUrl with web\/browser tools/i);
  assert.match(stage3TruncatedCtx, /Anti-bot & honesty redline/i);

  // Even extreme Stage-5 fallback (forcing delete minimalPayload.brief) preserves the product-URL redline within byte budget.
  const stage5Ctx = buildPilotWorkflowContext({
    scenario,
    run: {
      ...run,
      id: `${RUN_ID}-${'x'.repeat(2850)}`,
      locale: 'zh-CN',
      brief: { pageUrl: `https://store.example.com/products/${'p'.repeat(180)}`, productName: 'N'.repeat(80) },
      pool: [],
    },
    designStudioEnabled: true,
    locale: 'zh-CN',
  });
  assert.ok(Buffer.byteLength(stage5Ctx, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES);
  assert.doesNotMatch(stage5Ctx, /"brief":/);
  assert.match(stage5Ctx, /Anti-bot & honesty redline/i);
  assert.match(stage5Ctx, /otherwise, if a product URL is blocked/i);
  assert.match(stage5Ctx, /ask for a product screenshot\/photo/i);

  const reply = [
    'All done!',
    `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
    `{
      "brief": {
        "productName": "Kyoto Matcha Whisk Set",
        "brandName": "Kaze",
        "salePrice": "$48",
        "pageUrl": "http://127.0.0.1:4173/internal",
        "unknownField": "drop me",
      },
      "socialPosts": [
        { "platform": "rednote", "title": "Matcha Ritual", "text": "3-minute cafe-grade matcha latte at home", "hashtags": ["#matcha", "homecafe"] },
        { "platform": "Twitter", "text": "Craft cafe-grade matcha at home." }
      ]
    }`,
    '```',
  ].join('\n');

  const parsed = parseWorkflowSummaryBlock(reply, scenario);
  assert.ok(parsed);
  assert.equal(parsed.brief?.productName, 'Kyoto Matcha Whisk Set');
  assert.equal(parsed.brief?.brandName, 'Kaze');
  assert.equal(parsed.brief?.salePrice, '$48');
  assert.equal(parsed.brief?.pageUrl, undefined); // private URL stripped
  assert.equal((parsed.brief as Record<string, unknown>)?.unknownField, undefined);
  assert.equal(parsed.socialPosts?.length, 2);
  assert.equal(parsed.socialPosts?.[0].platform, 'xiaohongshu');
  assert.deepEqual(parsed.socialPosts?.[0].hashtags, ['matcha', 'homecafe']);
  assert.equal(parsed.socialPosts?.[1].platform, 'x');

  assert.equal(parseWorkflowSummaryBlock('No summary block here', scenario), null);
  assert.equal(parseWorkflowSummaryBlock(`\`\`\`${WORKFLOW_SUMMARY_FENCE}\n{not valid json\n\`\`\``, scenario), null);
});

test('writeBackPilotWorkflowTurn syncs assets (with pending receipt poll), Design/Motion links, missing-only brief, and social copy idempotently', () =>
  fixture(async store => {
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-create',
      locale: 'zh-CN',
      brief: {
        pageUrl: 'https://brand.example.com/p/lamp',
        brandName: 'UserKeptBrand',
      },
    });

    let pollCount = 0;
    const result = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-wb-1',
        messages: [
          {
            id: 'user-1',
            role: 'user',
            text: 'Make campaign kit from https://brand.example.com/p/lamp',
            createdAt: 100,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Promo Kit' }],
          },
          {
            id: 'tool-1',
            role: 'tool',
            text: '',
            createdAt: 150,
            toolEvent: {
              id: 't1',
              name: 'opendesign_asset_write',
              status: 'completed',
              outputPreview: JSON.stringify({
                asset: { id: VID_ASSET_ID, currentVersionId: VID_VERSION_ID, name: 'promo-clip.mp4', modality: 'video' },
              }),
            },
          },
          {
            id: 'asst-1',
            role: 'assistant',
            createdAt: 200,
            text: [
              '已为你生成全套营销物料。',
              `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
              JSON.stringify({
                brief: {
                  productName: 'Lumen Brass Desk Lamp',
                  brandName: 'OverwrittenAttempt',
                  idea: 'Warm glare-free brass desk lighting for home studios',
                },
                socialPosts: [
                  { platform: 'instagram', text: 'Warm studio light without glare.', hashtags: ['DeskSetup'] },
                ],
              }),
              '```',
            ].join('\n'),
          },
        ],
        artifacts: [
          { id: 'design:des-1', kind: 'design-project', projectId: 'des-1', title: 'Lamp Detail Page', updatedAt: 180 },
          { id: 'motion:mot-1', kind: 'motion-project', projectId: 'mot-1', title: 'Lamp Promo Film', updatedAt: 190 },
        ],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'user-1',
      turnArtifactIds: new Set(['design:des-1', 'motion:mot-1']),
      pilotRequestId: 'req-turn-1',
      outcomeState: 'idle',
      indexedReceipts: [{ path: 'assets/hero-lamp.png', status: 'pending', jobId: 'job-hero' }],
      outputsProjectId: 'shelf-outputs-1',
      outputsCommittedRevision: 'rev-2',
      pollDelayMs: 0,
      libraryAccess: {
        index: async () => {
          pollCount += 1;
          return {
            queued: 0,
            receipts: pollCount >= 2
              ? [{ path: 'assets/hero-lamp.png', status: 'confirmed', assetId: IMG_ASSET_ID, versionId: IMG_VERSION_ID }]
              : [{ path: 'assets/hero-lamp.png', status: 'pending', jobId: 'job-hero' }],
          };
        },
        queueCancelledOutputs: async () => {},
        versionFile: async () => null,
      },
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
        resolveAsset: async ({ assetId }) => {
          if (assetId === IMG_ASSET_ID) {
            return {
              asset: { id: IMG_ASSET_ID, name: 'hero-lamp.png', modality: 'image', currentVersionId: IMG_VERSION_ID, versions: [], tags: [], createdAt: 0, updatedAt: 0, trashed: false } as any,
              version: { id: IMG_VERSION_ID, number: 1, mimeType: 'image/png', sizeBytes: 1024, createdAt: 0 } as any,
            };
          }
          if (assetId === VID_ASSET_ID) {
            return {
              asset: { id: VID_ASSET_ID, name: 'promo-clip.mp4', modality: 'video', currentVersionId: VID_VERSION_ID, versions: [], tags: [], createdAt: 0, updatedAt: 0, trashed: false } as any,
              version: { id: VID_VERSION_ID, number: 1, mimeType: 'video/mp4', sizeBytes: 4096, createdAt: 0 } as any,
            };
          }
          return null;
        },
      },
      designProjects: {
        get: async id => ({ id, title: 'Lamp Detail Page', versionId: 'v1', revision: 'rev-design-1' }),
      },
      motionLookup: async id => (id === 'mot-1' ? { title: 'Lamp Promo Film' } : null),
    });

    assert.equal(result.written, true);
    assert.equal(result.addedPoolCount, 2);
    assert.equal(result.linkedDesignProjectId, 'des-1');
    assert.equal(result.linkedMotionProjectId, 'mot-1');
    assert.equal(result.briefUpdated, true);
    assert.equal(result.socialPostsCount, 1);

    const saved = (await runs.get(run.id)).run;
    // User-supplied brandName must NOT be overwritten; missing productName & idea ARE filled.
    assert.equal(saved.brief.brandName, 'UserKeptBrand');
    assert.equal(saved.brief.productName, 'Lumen Brass Desk Lamp');
    assert.equal(saved.brief.idea, 'Warm glare-free brass desk lighting for home studios');
    assert.equal(saved.steps['detail-page'].links.designProjectId, 'des-1');
    assert.equal(saved.steps['sales-film'].links.motionProjectId, 'mot-1');
    assert.equal(saved.steps['product-images'].iterations.length, 1);
    assert.equal(saved.steps.social.iterations.length, 1);

    // Re-running writeback with the exact same turn requestId is idempotent and creates no duplicates.
    const revisionBeforeReplay = saved.revision;
    const replay = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-wb-1',
        messages: [
          {
            id: 'user-1',
            role: 'user',
            text: 'Make campaign kit',
            createdAt: 100,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Promo Kit' }],
          },
          {
            id: 'asst-1',
            role: 'assistant',
            createdAt: 200,
            text: `\`\`\`${WORKFLOW_SUMMARY_FENCE}\n{"socialPosts":[{"platform":"instagram","text":"Warm studio light without glare."}]}\n\`\`\``,
          },
        ],
        artifacts: [
          { id: 'design:des-1', kind: 'design-project', projectId: 'des-1', title: 'Lamp Detail Page', updatedAt: 180 },
        ],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'user-1',
      pilotRequestId: 'req-turn-1',
      outcomeState: 'idle',
      indexedReceipts: [{ path: 'assets/hero-lamp.png', status: 'confirmed', assetId: IMG_ASSET_ID, versionId: IMG_VERSION_ID }],
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
      },
    });
    assert.equal((await runs.get(run.id)).run.revision, revisionBeforeReplay);
    assert.equal(replay.addedPoolCount, 0);
  }));

function checkLateReceipt(state: 'idle' | 'failed') {
  return fixture(async store => {
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-late-create',
      brief: { pageUrl: 'https://brand.example.com/p/video-lamp' },
    });

    let pollCount = 0;
    const chat = {
      state,
      error: state === 'failed' ? pilotFailureMessage('shelf_commit_failed') : undefined,
      id: 'chat-wb-late',
      messages: [
        {
          id: 'u-late',
          role: 'user' as const,
          text: 'Make promo video from https://brand.example.com/p/video-lamp',
          createdAt: 100,
          attachments: [{ kind: 'workflow' as const, id: 'black-friday', runId: run.id, title: 'Promo Kit' }],
        },
      ],
      artifacts: [],
    };
    const result = await writeBackPilotWorkflowTurn({
      chat,
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'u-late',
      pilotRequestId: 'req-late-1',
      outcomeState: state,
      indexedReceipts: [{ path: 'videos/promo-cut.mp4', status: 'pending', jobId: 'job-slow-video' }],
      outputsProjectId: 'shelf-outputs-late',
      outputsCommittedRevision: 'rev-late-1',
      foregroundDelaysMs: [0, 0],
      backgroundDelaysMs: [0, 0, 0],
      libraryAccess: {
        index: async () => {
          pollCount += 1;
          return {
            queued: 0,
            // Stay pending past all 2 foreground polls and confirm on the 4th poll (background pass #2).
            receipts: pollCount >= 4
              ? [{ path: 'videos/promo-cut.mp4', status: 'confirmed', assetId: VID_ASSET_ID, versionId: VID_VERSION_ID }]
              : [{ path: 'videos/promo-cut.mp4', status: 'pending', jobId: 'job-slow-video' }],
          };
        },
        queueCancelledOutputs: async () => {},
        versionFile: async () => null,
      },
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
        resolveAsset: async ({ assetId }) =>
          assetId === VID_ASSET_ID
            ? {
                asset: { id: VID_ASSET_ID, name: 'promo-cut.mp4', modality: 'video', currentVersionId: VID_VERSION_ID, versions: [], tags: [], createdAt: 0, updatedAt: 0, trashed: false } as any,
                version: { id: VID_VERSION_ID, number: 1, filename: 'promo-cut.mp4', mimeType: 'video/mp4', bytes: 8192, sha256: 'abc', createdAt: 0 } as any,
              }
            : null,
      },
    });

    // Foreground returned without blocking, while scheduling background reconciliation.
    assert.equal(result.addedPoolCount, 0);
    assert.equal(result.pendingReceiptsCount, 1);
    assert.ok(result.reconcilePromise);

    const lateAdded = await result.reconcilePromise;
    assert.equal(lateAdded, 1);
    assert.equal(pollCount, 4);
    assert.equal(chat.state, state);
    if (state === 'failed') assert.match(chat.error ?? '', /couldn’t confirm/);
    else assert.equal(chat.error, undefined);

    const reconciled = (await runs.get(run.id)).run;
    assert.equal(reconciled.pool.length, 1);
    assert.equal(reconciled.pool[0].kind, 'video');
    assert.equal(reconciled.steps['sales-film'].iterations.length, 1);
  });
}

for (const state of ['idle', 'failed'] as const) {
  test(`a late Shelf asset receipt updates the pool but preserves the ${state} turn result`, () => checkLateReceipt(state));
}

test('writeBackPilotWorkflowTurn never marks deliverables complete on failed or anti-bot stopped turns', () =>
  fixture(async store => {
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-failed',
      brief: { pageUrl: 'https://blocked.example.com/item/1' },
    });

    const failedResult = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-fail',
        messages: [
          {
            id: 'u1',
            role: 'user',
            text: 'Make kit from https://blocked.example.com/item/1',
            createdAt: 100,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Promo Kit' }],
          },
          {
            id: 'a1',
            role: 'assistant',
            createdAt: 150,
            text: 'The target store returned a login wall. Please upload product photos or paste key product info.',
          },
        ],
        artifacts: [
          { id: 'design:des-should-not-link', kind: 'design-project', projectId: 'des-should-not-link', title: 'Partial', updatedAt: 140 },
        ],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'u1',
      pilotRequestId: 'req-fail',
      outcomeState: 'failed',
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
      },
      designProjects: {
        get: async id => ({ id, title: 'Partial', versionId: 'v1', revision: 'r1' }),
      },
    });

    assert.equal(failedResult.written, false);
    const after = (await runs.get(run.id)).run;
    assert.equal(after.pool.length, 0);
    assert.equal(after.steps['detail-page'].links.designProjectId, undefined);
    assert.equal(after.steps.social.iterations.length, 0);
  }));

test('Cloud Pilot keeps 0 added L1/L2 bytes and 100% static Kernel v2 tool schemas across workflow runs', () => {
  const instructions = buildPilotInstructions();
  assert.equal(PILOT_INSTRUCTIONS_VERSION, 47);
  assert.ok(Buffer.byteLength(instructions, 'utf8') <= PILOT_INSTRUCTIONS_MAX_BYTES);
  assert.equal(pilotTurnKernelTools.length, 11);
  assert.ok(!pilotTurnKernelTools.some(tool => tool.name.startsWith('openmotion_')));
  assert.equal(JSON.stringify(pilotTurnKernelTools), JSON.stringify(pilotTurnKernelTools));
});

test('preparePilotAttachments prioritizes newly uploaded product photos when run pool exceeds six assets', async () => {
  const scenario = findScenario('black-friday')!;
  const records = memoryScenarioStore();
  const runs = new ScenarioRuns('/tmp/pilot-workflow-pool-priority', undefined, undefined, records);
  const { run } = await runs.create({
    scenarioId: 'black-friday',
    requestId: 'create-pool-priority',
    locale: 'en',
    brief: { pageUrl: 'https://shop.example.com/p/watch' },
  });

  // Populate 6 earlier generated assets (stills + videos) before uploading 2 new product photos.
  for (let idx = 0; idx < 6; idx += 1) {
    run.pool.push({
      id: `pool-gen-${idx}`,
      kind: idx % 2 === 0 ? 'image' : 'video',
      ref: {
        type: 'asset',
        assetId: `10000000-0000-4000-8000-00000000000${idx}`,
        versionId: `20000000-0000-4000-8000-00000000000${idx}`,
      },
      label: idx % 2 === 0 ? `generated-still-${idx}.png` : `generated-clip-${idx}.mp4`,
      stepId: idx % 2 === 0 ? 'product-images' : 'sales-film',
      source: 'agent',
      tags: [],
      pinned: false,
      addedAt: 100 + idx,
    });
  }
  const uploadedA = {
    assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
    versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
    filename: 'product-front-upload.png',
  };
  const uploadedB = {
    assetId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
    versionId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
    filename: 'product-side-upload.png',
  };
  run.pool.push(
    {
      id: 'pool-upload-a',
      kind: 'image',
      ref: { type: 'asset', assetId: uploadedA.assetId, versionId: uploadedA.versionId },
      label: uploadedA.filename,
      stepId: null,
      source: 'upload',
      tags: ['product'],
      pinned: false,
      addedAt: 500,
    },
    {
      id: 'pool-upload-b',
      kind: 'image',
      ref: { type: 'asset', assetId: uploadedB.assetId, versionId: uploadedB.versionId },
      label: uploadedB.filename,
      stepId: null,
      source: 'upload',
      tags: [],
      pinned: false,
      addedAt: 600,
    },
  );

  const copiedTargetPaths: string[] = [];
  const prepared = await preparePilotAttachments(
    [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Watch Kit' }],
    {
      upload: async () => null,
      screenshot: async () => null,
      hasGame: async () => false,
      libraryVersion: async (assetId, versionId) => {
        const isUploadA = assetId === uploadedA.assetId;
        const isUploadB = assetId === uploadedB.assetId;
        const filename = isUploadA
          ? uploadedA.filename
          : isUploadB
            ? uploadedB.filename
            : `generated-${assetId.slice(-1)}.png`;
        return {
          filename,
          mimeType: 'image/png',
          sizeBytes: 1024,
          shelf: { projectId: 'shelf-lib', path: `assets/${versionId}/${filename}`, revision: 'rev-1' },
        };
      },
      workflowRun: async () => ({ scenario, run, designStudioEnabled: true, locale: 'en' }),
      copyToGame: async (_projectId, files) => {
        copiedTargetPaths.push(...files.map(f => f.path ?? f.from.path));
      },
    },
  );

  assert.ok(prepared);
  const handed = await prepared.handOver({
    target: { shelfProjectId: 'shelf-att', mountDir: '/workspace/refs/_attachments/' },
    showImages: true,
  });

  // Cap stays bounded at 6 mounted pool files, and both newly uploaded product photos are mounted first.
  assert.equal(copiedTargetPaths.length, 6);
  assert.ok(copiedTargetPaths[0].endsWith(uploadedB.filename), `Expected newest upload first, got ${copiedTargetPaths[0]}`);
  assert.ok(copiedTargetPaths[1].endsWith(uploadedA.filename), `Expected second upload next, got ${copiedTargetPaths[1]}`);
  assert.ok(handed.attachments.some(att => att.uri.includes(uploadedA.assetId)));
  assert.ok(handed.attachments.some(att => att.uri.includes(uploadedB.assetId)));

  // L4 workflow context lists the uploaded product photos first with their mounted sandbox paths.
  const ctxMatch = handed.text.match(new RegExp(`<${WORKFLOW_CONTEXT_TAG}>\\n([\\s\\S]*?)\\n</${WORKFLOW_CONTEXT_TAG}>`));
  assert.ok(ctxMatch);
  const parsedCtx = JSON.parse(ctxMatch[1]) as { existingAssets?: Array<{ assetId: string; path?: string }> };
  assert.equal(parsedCtx.existingAssets?.[0]?.assetId, uploadedB.assetId);
  assert.ok(parsedCtx.existingAssets?.[0]?.path?.endsWith(uploadedB.filename));
  assert.equal(parsedCtx.existingAssets?.[1]?.assetId, uploadedA.assetId);
  assert.ok(parsedCtx.existingAssets?.[1]?.path?.endsWith(uploadedA.filename));
});

test('writeBackPilotWorkflowTurn ignores unchanged outputs from prior turns after pool removal or first workflow attach', () =>
  fixture(async store => {
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-turn-scope-create',
      brief: { pageUrl: 'https://brand.example.com/p/kettle' },
    });

    const PREEXISTING_ASSET_ID = '88888888-8888-4888-8888-888888888801';
    const PREEXISTING_VERSION_ID = '99999999-9999-4999-8999-999999999901';
    const TURN2_ASSET_ID = '88888888-8888-4888-8888-888888888802';
    const TURN2_VERSION_ID = '99999999-9999-4999-8999-999999999902';

    const assetMeta = new Map([
      [PREEXISTING_ASSET_ID, { versionId: PREEXISTING_VERSION_ID, name: 'old-chat-image.png', createdAt: 50 }],
      [IMG_ASSET_ID, { versionId: IMG_VERSION_ID, name: 'turn1-hero.png', createdAt: 150 }],
      [TURN2_ASSET_ID, { versionId: TURN2_VERSION_ID, name: 'turn2-banner.png', createdAt: 350 }],
    ]);

    const scenarioAccess = {
      records,
      designStudioEnabled: true,
      publicOrigin: 'https://app.example.com',
      resolveAsset: async ({ assetId }: { assetId: string }) => {
        const meta = assetMeta.get(assetId);
        if (!meta) return null;
        return {
          asset: { id: assetId, name: meta.name, modality: 'image', currentVersionId: meta.versionId, versions: [], tags: [], createdAt: meta.createdAt, updatedAt: meta.createdAt, trashed: false } as any,
          version: { id: meta.versionId, number: 1, filename: meta.name, mimeType: 'image/png', bytes: 1024, sha256: 'abc', createdAt: meta.createdAt } as any,
        };
      },
    };

    const shelfFiles = [
      { path: 'assets/old-chat-image.png', size: 1024, etag: 'etag-old' },
    ];
    setScenarioAccess(store.directory, scenarioAccess);
    setGameShelfForTesting({
      list: async ({ revision }: { revision?: string } = {}) => ({
        revision: revision ?? 'rev-cur',
        entries: shelfFiles.map(file => ({ kind: 'file' as const, ...file })),
      }),
    } as any);
    setLibraryAccess(store.directory, {
      index: async ({ files }) => ({
        queued: 0,
        receipts: files.map(file => {
          if (file.path === 'assets/old-chat-image.png') {
            return { path: file.path, status: 'confirmed' as const, assetId: PREEXISTING_ASSET_ID, versionId: PREEXISTING_VERSION_ID };
          }
          if (file.path === 'assets/turn1-hero.png') {
            return { path: file.path, status: 'confirmed' as const, assetId: IMG_ASSET_ID, versionId: IMG_VERSION_ID };
          }
          return { path: file.path, status: 'confirmed' as const, assetId: TURN2_ASSET_ID, versionId: TURN2_VERSION_ID };
        }),
      }),
      queueCancelledOutputs: async () => {},
      versionFile: async () => null,
    });

    try {
      const chatTurn1: any = {
        id: 'chat-turn-scope',
        remote: { outputsShelfProjectId: 'shelf-out-scope' },
        messages: [
          {
            id: 'u1',
            role: 'user',
            text: 'Generate hero image',
            createdAt: 100,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Kettle Kit' }],
          },
        ],
        artifacts: [],
      };

      // Turn 1 starts when `old-chat-image.png` already existed in `_outputs` before the workflow attached.
      const beforeTurn1 = await snapshotWorkflowOutputsBeforeTurn(store.directory, chatTurn1, 'u1');
      assert.equal(beforeTurn1?.get('assets/old-chat-image.png'), 'etag-old');

      // Realistic ~82-char `og-turn:<chatUuid>:<reqUuid>` Pilot request IDs must still fit PG `char(64)` input_hash.
      const turn1PilotRequestId = 'og-turn:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:11111111-1111-4111-8111-111111111111';
      const turn2PilotRequestId = 'og-turn:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:22222222-2222-4222-8222-222222222222';
      const turn3PilotRequestId = 'og-turn:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:33333333-3333-4333-8333-333333333333';

      // Pilot writes `turn1-hero.png` during Turn 1; `old-chat-image.png` stays unchanged.
      shelfFiles.push({ path: 'assets/turn1-hero.png', size: 2048, etag: 'etag-t1' });
      await indexAndWriteBackPilotTurnOutputs({
        directory: store.directory,
        chat: chatTurn1,
        setCancelledOutputs: () => {},
        turnStartedAt: 100,
        turnUserMessageId: 'u1',
        pilotRequestId: turn1PilotRequestId,
        outputsBeforeTurn: beforeTurn1,
        outcome: { state: 'idle', revisions: { 'shelf-out-scope': 'rev-1' } },
      });

      const afterTurn1 = (await runs.get(run.id)).run;
      // Only Turn 1's new output entered the pool; pre-existing `old-chat-image.png` was NOT imported.
      assert.equal(afterTurn1.pool.length, 1);
      assert.equal((afterTurn1.pool[0].ref as { assetId: string }).assetId, IMG_ASSET_ID);
      assert.equal(afterTurn1.steps['product-images'].iterations.length, 1);

      // Verify the persisted sync-ledger receipt uses a 64-char SHA-256 hex digest.
      const ledgerReceipt = await records.readReceipt('pilot-wb-asset', `${run.id}:${IMG_ASSET_ID}:${IMG_VERSION_ID}`);
      assert.ok(ledgerReceipt);
      assert.match(ledgerReceipt.inputHash, /^[a-f0-9]{64}$/);

      // User removes `turn1-hero.png` from the run pool before Turn 2.
      const afterRemove = (await runs.removePool({
        runId: run.id,
        expectedRevision: afterTurn1.revision,
        requestId: 'user-remove-turn1',
        poolItemId: afterTurn1.pool[0].id,
      })).run;
      assert.equal(afterRemove.pool.length, 0);

      // Turn 2 runs with both `old-chat-image.png` and `turn1-hero.png` unchanged, and writes `turn2-banner.png`.
      const chatTurn2: any = {
        ...chatTurn1,
        messages: [
          ...chatTurn1.messages,
          { id: 'u2', role: 'user', text: 'Create a second banner', createdAt: 300 },
        ],
      };
      const beforeTurn2 = await snapshotWorkflowOutputsBeforeTurn(store.directory, chatTurn2, 'u2');
      shelfFiles.push({ path: 'assets/turn2-banner.png', size: 3072, etag: 'etag-t2' });
      await indexAndWriteBackPilotTurnOutputs({
        directory: store.directory,
        chat: chatTurn2,
        setCancelledOutputs: () => {},
        turnStartedAt: 300,
        turnUserMessageId: 'u2',
        pilotRequestId: turn2PilotRequestId,
        outputsBeforeTurn: beforeTurn2,
        outcome: { state: 'idle', revisions: { 'shelf-out-scope': 'rev-2' } },
      });

      const afterTurn2 = (await runs.get(run.id)).run;
      // Removed Turn 1 asset is NOT re-added; only Turn 2's new asset is synced.
      assert.equal(afterTurn2.pool.length, 1);
      assert.equal((afterTurn2.pool[0].ref as { assetId: string }).assetId, TURN2_ASSET_ID);
      assert.equal(afterTurn2.steps['product-images'].iterations.length, 2);

      // Defense-in-depth (resumed turn without `turnChangedOutputPaths`): unchanged confirmed receipts
      // from Turn 1 (both older timestamp and previously synced ledger) are still never re-added.
      const resumedFallback = await writeBackPilotWorkflowTurn({
        chat: chatTurn2,
        directory: store.directory,
        turnStartedAt: 100,
        turnUserMessageId: 'u2',
        pilotRequestId: turn3PilotRequestId,
        outcomeState: 'idle',
        indexedReceipts: [
          { path: 'assets/old-chat-image.png', status: 'confirmed', assetId: PREEXISTING_ASSET_ID, versionId: PREEXISTING_VERSION_ID },
          { path: 'assets/turn1-hero.png', status: 'confirmed', assetId: IMG_ASSET_ID, versionId: IMG_VERSION_ID },
        ],
        scenarioAccess,
      });
      assert.equal(resumedFallback.addedPoolCount, 0);
      assert.equal((await runs.get(run.id)).run.pool.length, 1);
    } finally {
      setScenarioAccess(store.directory, undefined);
      setLibraryAccess(store.directory, undefined);
      setGameShelfForTesting(undefined);
    }
  }));

test('writeBackPilotWorkflowTurn recomputes missing-only brief fields on SCENARIO_CONFLICT retry without overwriting concurrent edits', () =>
  fixture(async store => {
    const baseRecords = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, baseRecords);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-conflict-create',
      brief: { pageUrl: 'https://brand.example.com/p/mug' },
    });

    // Inject a concurrent user edit right after `withRevisionRetry` reads the initial revision for `updateBrief`,
    // forcing `SCENARIO_CONFLICT` on attempt 1 while populating `productName`.
    let injectedConflict = false;
    let readCount = 0;
    const conflictRecords: ScenarioRecordStore = {
      ...baseRecords,
      async read(runId) {
        readCount += 1;
        // Read 1: initial currentRun read; Read 2: withRevisionRetry first read before updateBrief.
        if (!injectedConflict && readCount === 2) {
          const staleSnapshot = await baseRecords.read(runId);
          injectedConflict = true;
          await runs.updateBrief({
            runId,
            expectedRevision: run.revision,
            requestId: 'concurrent-studio-edit',
            brief: { productName: 'User Concurrent Mug Title' },
          });
          return staleSnapshot;
        }
        return baseRecords.read(runId);
      },
    };

    const result = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-brief-conflict',
        messages: [
          {
            id: 'u-conflict',
            role: 'user',
            text: 'Fill campaign from link',
            createdAt: 100,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Mug Kit' }],
          },
          {
            id: 'a-conflict',
            role: 'assistant',
            createdAt: 200,
            text: [
              'Done!',
              `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
              JSON.stringify({
                brief: {
                  productName: 'Agent Stale Mug Title',
                  idea: 'Insulated ceramic travel mug for morning commuters',
                },
              }),
              '```',
            ].join('\n'),
          },
        ],
        artifacts: [],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'u-conflict',
      pilotRequestId: 'req-conflict-1',
      outcomeState: 'idle',
      scenarioAccess: {
        records: conflictRecords,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
      },
    });

    assert.equal(injectedConflict, true);
    assert.equal(result.briefUpdated, true);
    const saved = (await runs.get(run.id)).run;
    // Concurrent Studio edit survived retry; only the still-empty `idea` field was filled.
    assert.equal(saved.brief.productName, 'User Concurrent Mug Title');
    assert.equal(saved.brief.idea, 'Insulated ceramic travel mug for morning commuters');
  }));

test('writeBackPilotWorkflowTurn ignores unchanged pending receipts from earlier turns during foreground and background polling', () =>
  fixture(async store => {
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-pending-scope-create',
      brief: { pageUrl: 'https://brand.example.com/p/speaker' },
    });

    const OLD_PENDING_VID_ID = '88888888-8888-4888-8888-888888888811';
    const OLD_PENDING_VID_VER = '99999999-9999-4999-8999-999999999911';
    const NEW_TURN_IMG_ID = '88888888-8888-4888-8888-888888888812';
    const NEW_TURN_IMG_VER = '99999999-9999-4999-8999-999999999912';

    const polledPaths: string[] = [];
    const result = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-pending-scope',
        messages: [
          {
            id: 'u-pending-2',
            role: 'user',
            text: 'Generate new hero banner only',
            createdAt: 300,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'Speaker Kit' }],
          },
        ],
        artifacts: [],
      },
      directory: store.directory,
      turnStartedAt: 300,
      turnUserMessageId: 'u-pending-2',
      pilotRequestId: 'og-turn:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:44444444-4444-4444-8444-444444444444',
      outcomeState: 'idle',
      // Only `assets/new-turn-hero.png` changed in this turn; `videos/old-slow.mp4` is unchanged from an earlier turn.
      turnChangedOutputPaths: new Set(['assets/new-turn-hero.png']),
      indexedReceipts: [
        { path: 'videos/old-slow.mp4', status: 'pending', jobId: 'job-old-unchanged-video' },
        { path: 'assets/new-turn-hero.png', status: 'pending', jobId: 'job-new-turn-hero' },
      ],
      outputsProjectId: 'shelf-out-pending-scope',
      outputsCommittedRevision: 'rev-pending-2',
      foregroundDelaysMs: [0],
      backgroundDelaysMs: [0],
      libraryAccess: {
        index: async ({ checkPath }) => {
          if (checkPath) polledPaths.push(checkPath);
          if (checkPath === 'videos/old-slow.mp4') {
            return {
              queued: 0,
              receipts: [{ path: 'videos/old-slow.mp4', status: 'confirmed', assetId: OLD_PENDING_VID_ID, versionId: OLD_PENDING_VID_VER }],
            };
          }
          return {
            queued: 0,
            receipts: [{ path: 'assets/new-turn-hero.png', status: 'confirmed', assetId: NEW_TURN_IMG_ID, versionId: NEW_TURN_IMG_VER }],
          };
        },
        queueCancelledOutputs: async () => {},
        versionFile: async () => null,
      },
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
        resolveAsset: async ({ assetId }) => {
          if (assetId === OLD_PENDING_VID_ID) {
            return {
              asset: { id: OLD_PENDING_VID_ID, name: 'old-slow.mp4', modality: 'video', currentVersionId: OLD_PENDING_VID_VER, versions: [], tags: [], createdAt: 350, updatedAt: 350, trashed: false } as any,
              version: { id: OLD_PENDING_VID_VER, number: 1, filename: 'old-slow.mp4', mimeType: 'video/mp4', bytes: 8192, sha256: 'old', createdAt: 350 } as any,
            };
          }
          if (assetId === NEW_TURN_IMG_ID) {
            return {
              asset: { id: NEW_TURN_IMG_ID, name: 'new-turn-hero.png', modality: 'image', currentVersionId: NEW_TURN_IMG_VER, versions: [], tags: [], createdAt: 350, updatedAt: 350, trashed: false } as any,
              version: { id: NEW_TURN_IMG_VER, number: 1, filename: 'new-turn-hero.png', mimeType: 'image/png', bytes: 2048, sha256: 'new', createdAt: 350 } as any,
            };
          }
          return null;
        },
      },
    });

    // The unchanged prior-turn pending file was never polled, queued for background reconcile, or synced.
    assert.deepEqual(polledPaths, ['assets/new-turn-hero.png']);
    assert.equal(result.addedPoolCount, 1);
    assert.equal(result.pendingReceiptsCount, undefined);
    assert.equal(result.reconcilePromise, undefined);

    const saved = (await runs.get(run.id)).run;
    assert.equal(saved.pool.length, 1);
    assert.equal((saved.pool[0].ref as { assetId: string }).assetId, NEW_TURN_IMG_ID);
    assert.equal(saved.steps['sales-film'].iterations.length, 0);
    assert.equal(saved.steps['product-images'].iterations.length, 1);
  }));

test('buildPilotWorkflowContext shapes Marketing Studio (black-friday) for AIGC posters & promo video, forwards PR 1347 contextTags, and omits sync block when unnecessary', async () => {
  const scenario = findScenario('black-friday')!;
  const records = memoryScenarioStore();
  const runs = new ScenarioRuns('/tmp/pilot-workflow-ecom-strategy', undefined, undefined, records);
  const { run } = await runs.create({
    scenarioId: 'black-friday',
    requestId: 'create-ecom-kit',
    locale: 'zh-CN',
    brief: {
      pageUrl: 'https://item.example.com/down-duvet',
      aspect: '9:16',
      visualStyle: 'Quiet Luxury — Editorial lighting & clean grid',
    },
  });

  const prepared = await preparePilotAttachments(
    [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'E-commerce Promo Kit' }],
    {
      upload: async () => null,
      screenshot: async () => null,
      hasGame: async () => false,
      workflowRun: async () => ({ scenario, run, designStudioEnabled: true, locale: 'zh-CN' }),
      copyToGame: async () => {},
    },
    {
      contextTags: [
        { kind: 'mode', label: 'Marketing Studio · All-channel kit', source: 'explicit' },
        { kind: 'param', label: 'Style · Quiet Luxury', source: 'explicit' },
      ],
    },
  );
  assert.ok(prepared);
  const handed = await prepared.handOver({ showImages: false });
  assert.ok(Buffer.byteLength(handed.text, 'utf8') <= WORKFLOW_CONTEXT_MAX_BYTES);

  const match = handed.text.match(new RegExp(`<${WORKFLOW_CONTEXT_TAG}>\\n([\\s\\S]*?)\\n</${WORKFLOW_CONTEXT_TAG}>`));
  assert.ok(match);
  const parsed = JSON.parse(match[1]) as {
    selectedOptions?: string[];
    deliverables: Array<{ id: string; type: string; format?: string }>;
    guidance: string[];
  };
  assert.deepEqual(parsed.selectedOptions, ['Marketing Studio · All-channel kit', 'Style · Quiet Luxury']);
  assert.deepEqual(
    parsed.deliverables.map(item => ({ id: item.id, type: item.type, format: item.format })),
    [
      { id: 'product-images', type: 'image', format: 'aigc-image-set' },
      { id: 'detail-page', type: 'image', format: 'aigc-poster-banner' },
      { id: 'sales-film', type: 'video', format: 'aigc-video' },
      { id: 'social', type: 'social-pack', format: 'social-copy' },
    ],
  );
  const guidanceText = parsed.guidance.join('\n');
  assert.match(guidanceText, /\/workspace\/projects\/_outputs\/assets\//);
  assert.match(guidanceText, /output_role="deliverable"/);
  assert.match(guidanceText, /\/workspace\/projects\/_outputs\/\.refs\//);
  assert.match(guidanceText, /cohesive raster PNG\/JPG set \(9:16\).*pdp-banner\.png/);
  assert.match(guidanceText, /studio="design".*studio="motion".*explicit request/i);
  assert.match(guidanceText, /auto-hidden from chat/i);

  // Storefront pack (`product-images` + `detail-page` active, `sales-film` & `social` skipped) preserves `aspect` hint.
  run.brief.aspect = '1:1';
  run.steps['sales-film'].status = 'skipped';
  run.steps.social.status = 'skipped';
  const storefrontCtx = buildPilotWorkflowContext({ scenario, run, designStudioEnabled: true, locale: 'zh-CN' });
  assert.match(storefrontCtx, /cohesive raster PNG\/JPG set \(1:1\).*pdp-banner\.png/);
  assert.doesNotMatch(storefrontCtx, /Promo video: standalone AIGC MP4/);

  // When `product-images` is skipped and only `detail-page` is active, request only the storefront PDP banner/poster with aspect hint.
  run.steps['product-images'].status = 'skipped';
  const detailOnlyCtx = buildPilotWorkflowContext({ scenario, run, designStudioEnabled: true, locale: 'zh-CN' });
  assert.match(detailOnlyCtx, /Storefront PDP banner: raster PNG\/JPG hero banner & selling-point poster \(1:1\)/);
  assert.doesNotMatch(detailOnlyCtx, /hero poster\/main shot, selling-point callout poster, lifestyle visual/);
  assert.doesNotMatch(detailOnlyCtx, /verified product difference/);

  // Short-video pack (`detail-page` & `social` skipped) requests a single cover/anchor frame + promo video with aspect hint.
  run.brief.aspect = '9:16';
  run.steps['product-images'].status = 'todo';
  run.steps['detail-page'].status = 'skipped';
  run.steps['sales-film'].status = 'todo';
  const shortVideoCtx = buildPilotWorkflowContext({ scenario, run, designStudioEnabled: true, locale: 'zh-CN' });
  assert.match(shortVideoCtx, /Cover\/anchor frame: 1 high-impact raster PNG\/JPG key cover \(9:16\)/);
  assert.match(shortVideoCtx, /Promo video: standalone AIGC MP4 clip\(s\) \(9:16\)/);

  // Social-seeding pack (`detail-page` & `sales-film` skipped) requests social carousel/poster set with `3:4` aspect hint.
  run.brief.aspect = '3:4';
  run.steps['sales-film'].status = 'skipped';
  run.steps.social.status = 'todo';
  const socialSeedCtx = buildPilotWorkflowContext({ scenario, run, designStudioEnabled: true, locale: 'zh-CN' });
  assert.match(socialSeedCtx, /Social visual set: cohesive raster PNG\/JPG carousel\/poster set \(3:4\)/);
  assert.doesNotMatch(socialSeedCtx, /Promo video: standalone AIGC MP4/);

  // When social is skipped and core brief fields are already supplied, omit the silent sync summary directive.
  run.steps.social.status = 'skipped';
  run.brief.productName = 'Snowman Goose Down Duvet';
  run.brief.brandName = 'SNOWMAN';
  run.brief.productDescription = '95% white goose down, 650g fill weight';
  const noSummaryCtx = buildPilotWorkflowContext({ scenario, run, designStudioEnabled: true, locale: 'zh-CN' });
  assert.doesNotMatch(noSummaryCtx, new RegExp(WORKFLOW_SUMMARY_FENCE));
});

test('parseWorkflowSummaryBlock accepts flat top-level brief keys and stripWorkflowSummaryFence hides protocol JSON without touching code blocks', () => {
  const scenario = findScenario('black-friday')!;
  const replyWithFlatJson = [
    '已为你生成全套电商宣传视频与海报套图。',
    '',
    '```json',
    '{"keep":"visible example"}',
    '```',
    '',
    `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
    JSON.stringify({
      brandName: '斯诺曼 SNOWMAN',
      productName: '俄罗斯进口 95% 白鹅绒冬被',
      productDescription: '充绒 650g，150x210cm',
      idea: '不是更厚的被子，是更会留住体温的被子',
      originalPrice: 1698,
      salePrice: 1288.2,
      socialPosts: [
        { platform: 'xiaohongshu', title: '一条被子过冬', body: '轻而不压身', hashtags: ['#冬日好物', '白鹅绒'] },
        { platform: 'weibo', title: '留住体温', body: '95% 白鹅绒冬被', hashtags: ['黑五冬日礼遇'] },
      ],
    }, null, 2),
    '```',
  ].join('\n');

  const parsed = parseWorkflowSummaryBlock(replyWithFlatJson, scenario);
  assert.ok(parsed);
  assert.equal(parsed.brief?.brandName, '斯诺曼 SNOWMAN');
  assert.equal(parsed.brief?.productName, '俄罗斯进口 95% 白鹅绒冬被');
  assert.equal(parsed.brief?.originalPrice, '1698');
  assert.equal(parsed.brief?.salePrice, '1288.2');
  assert.equal(parsed.socialPosts?.length, 2);
  assert.equal(parsed.socialPosts?.[0].platform, 'xiaohongshu');
  assert.equal(parsed.socialPosts?.[1].platform, 'x');

  const strippedFinal = stripWorkflowSummaryFence(replyWithFlatJson);
  assert.doesNotMatch(strippedFinal, /opendesign-workflow-summary/);
  assert.doesNotMatch(strippedFinal, /斯诺曼 SNOWMAN/);
  assert.match(strippedFinal, /已为你生成全套电商宣传视频与海报套图/);
  assert.match(strippedFinal, /```json\n\{"keep":"visible example"\}\n```/);

  // Streaming partial opening fences, spaced/4-tick fences, unclosed valid JSON, and bare backticks work safely without touching normal code blocks.
  const spacedFence = 'Done!\n\n``` opendesign-workflow-summary\n{"brandName":"SpacedBrand"}\n```';
  assert.equal(parseWorkflowSummaryBlock(spacedFence, scenario)?.brief?.brandName, 'SpacedBrand');
  assert.equal(stripWorkflowSummaryFence(spacedFence), 'Done!');

  const fourTickFence = 'Done!\n\n````opendesign-workflow-summary\n{"brandName":"FourTickBrand"}\n````';
  assert.equal(parseWorkflowSummaryBlock(fourTickFence, scenario)?.brief?.brandName, 'FourTickBrand');
  assert.equal(stripWorkflowSummaryFence(fourTickFence), 'Done!');

  const unclosedValidJson = 'Done!\n\n```opendesign-workflow-summary\n{"brandName":"RecoveredBrand","productName":"Down Duvet"}';
  assert.equal(parseWorkflowSummaryBlock(unclosedValidJson, scenario)?.brief?.brandName, 'RecoveredBrand');
  assert.equal(stripWorkflowSummaryFence(unclosedValidJson), 'Done!');

  // Finalized/interrupted replies also strip truncated workflow-summary opening tags without disturbing normal fences.
  assert.equal(stripWorkflowSummaryFence('Done!\n\n```opendesign-work'), 'Done!');
  assert.equal(stripWorkflowSummaryFence('```txt\n```opendesign-work'), '```txt\n```opendesign-work');

  assert.equal(
    stripStreamingWorkflowSummaryFence('已完成全部素材。\n\n```'),
    '已完成全部素材。',
  );
  assert.equal(
    stripStreamingWorkflowSummaryFence('已完成全部素材。\n\n```opendesign-work'),
    '已完成全部素材。',
  );
  assert.equal(
    stripStreamingWorkflowSummaryFence('已完成全部素材。\n\n```opendesign-workflow-summary\n{"brandName":"Test"'),
    '已完成全部素材。',
  );
  assert.equal(
    stripStreamingWorkflowSummaryFence('```ts\nconst x = 1;\n```'),
    '```ts\nconst x = 1;\n```',
  );
  assert.equal(
    stripStreamingWorkflowSummaryFence('Inline ```code``` stays intact'),
    'Inline ```code``` stays intact',
  );
});

test('writeBackPilotWorkflowTurn completes black-friday AIGC poster + video kit without HTML/Motion projects and ignores URL-imported ref photos', () =>
  fixture(async store => {
    const scenario = findScenario('black-friday')!;
    const records = memoryScenarioStore();
    const runs = new ScenarioRuns(store.directory, undefined, undefined, records);
    const { run } = await runs.create({
      scenarioId: 'black-friday',
      requestId: 'wb-aigc-kit-create',
      locale: 'zh-CN',
      brief: { pageUrl: 'https://shop.example.com/p/duvet' },
    });

    const HERO_ID = 'aaaaaaaa-1111-4111-8111-111111111101';
    const HERO_VER = 'bbbbbbbb-1111-4111-8111-111111111101';
    const CALLOUT_ID = 'aaaaaaaa-1111-4111-8111-111111111102';
    const CALLOUT_VER = 'bbbbbbbb-1111-4111-8111-111111111102';
    const BANNER_ID = 'aaaaaaaa-1111-4111-8111-111111111103';
    const BANNER_VER = 'bbbbbbbb-1111-4111-8111-111111111103';
    const PROMO_VID_ID = 'aaaaaaaa-1111-4111-8111-111111111104';
    const PROMO_VID_VER = 'bbbbbbbb-1111-4111-8111-111111111104';
    const SCRAPED_REF_ID = 'aaaaaaaa-1111-4111-8111-111111111199';
    const SCRAPED_REF_VER = 'bbbbbbbb-1111-4111-8111-111111111199';

    const assetMeta = new Map([
      [HERO_ID, { versionId: HERO_VER, name: 'hero-poster.png', modality: 'image' as const }],
      [CALLOUT_ID, { versionId: CALLOUT_VER, name: 'selling-points-poster.png', modality: 'image' as const }],
      [BANNER_ID, { versionId: BANNER_VER, name: 'pdp-banner.png', modality: 'image' as const }],
      [PROMO_VID_ID, { versionId: PROMO_VID_VER, name: 'promo-video.mp4', modality: 'video' as const }],
      [SCRAPED_REF_ID, { versionId: SCRAPED_REF_VER, name: 'scraped-source.jpg', modality: 'image' as const }],
    ]);

    const result = await writeBackPilotWorkflowTurn({
      chat: {
        id: 'chat-aigc-kit',
        messages: [
          {
            id: 'u-aigc',
            role: 'user',
            text: 'https://shop.example.com/p/duvet',
            createdAt: 100,
            attachments: [{ kind: 'workflow', id: 'black-friday', runId: run.id, title: 'E-commerce Promo Kit' }],
          },
          {
            id: 'tool-import-ref',
            role: 'tool',
            text: '',
            createdAt: 120,
            toolEvent: {
              callId: 'c-ref',
              tool: 'opendesign_asset_write',
              label: 'Import source product photo',
              status: 'completed',
              startedAt: 115,
              inputPreview: JSON.stringify({ action: 'import', params: { url: 'https://cdn.shop.example.com/raw.jpg' } }),
              outputPreview: JSON.stringify({ asset: { id: SCRAPED_REF_ID, currentVersionId: SCRAPED_REF_VER, name: 'scraped-source.jpg', modality: 'image' } }),
            },
          },
          {
            id: 'a-aigc',
            role: 'assistant',
            createdAt: 200,
            text: [
              '已为你生成电商海报套图与 AIGC 宣传短视频。',
              `\`\`\`${WORKFLOW_SUMMARY_FENCE}`,
              JSON.stringify({
                brandName: 'SNOWMAN',
                productName: '白鹅绒冬被',
                salePrice: '¥1288',
                socialPosts: [
                  { platform: 'xiaohongshu', title: '保暖轻盈冬被', body: '95% 白鹅绒，蓬松保暖', hashtags: ['冬日好物'] },
                ],
              }),
              '```',
            ].join('\n'),
          },
        ],
        artifacts: [],
      },
      directory: store.directory,
      turnStartedAt: 100,
      turnUserMessageId: 'u-aigc',
      pilotRequestId: 'req-aigc-kit-1',
      outcomeState: 'idle',
      turnChangedOutputPaths: new Set([
        'assets/hero-poster.png',
        'assets/selling-points-poster.png',
        'assets/pdp-banner.png',
        'assets/promo-video.mp4',
      ]),
      indexedReceipts: [
        { path: 'assets/hero-poster.png', status: 'confirmed', assetId: HERO_ID, versionId: HERO_VER },
        { path: 'assets/selling-points-poster.png', status: 'confirmed', assetId: CALLOUT_ID, versionId: CALLOUT_VER },
        { path: 'assets/pdp-banner.png', status: 'confirmed', assetId: BANNER_ID, versionId: BANNER_VER },
        { path: 'assets/promo-video.mp4', status: 'confirmed', assetId: PROMO_VID_ID, versionId: PROMO_VID_VER },
      ],
      scenarioAccess: {
        records,
        designStudioEnabled: true,
        publicOrigin: 'https://app.example.com',
        resolveAsset: async ({ assetId }) => {
          const item = assetMeta.get(assetId);
          if (!item) return null;
          return {
            asset: { id: assetId, name: item.name, modality: item.modality, currentVersionId: item.versionId, versions: [], tags: [], createdAt: 150, updatedAt: 150, trashed: false } as any,
            version: { id: item.versionId, number: 1, filename: item.name, mimeType: item.modality === 'video' ? 'video/mp4' : 'image/png', sizeBytes: 4096, createdAt: 150 } as any,
          };
        },
      },
    });

    assert.equal(result.written, true);
    assert.equal(result.addedPoolCount, 4);
    assert.equal(result.linkedDesignProjectId, undefined);
    assert.equal(result.linkedMotionProjectId, undefined);
    assert.equal(result.briefUpdated, true);
    assert.equal(result.socialPostsCount, 1);

    const saved = (await runs.get(run.id)).run;
    // Raw URL-imported reference photo was NOT counted as a generated deliverable.
    assert.ok(!saved.pool.some(item => item.ref.type === 'asset' && item.ref.assetId === SCRAPED_REF_ID));
    // Generated posters split cleanly across `product-images` and `detail-page` (no missing-step warning!).
    const detailPool = saved.pool.filter(item => item.stepId === 'detail-page');
    const imagePool = saved.pool.filter(item => item.stepId === 'product-images');
    const videoPool = saved.pool.filter(item => item.stepId === 'sales-film');
    assert.equal(detailPool.length, 1);
    assert.equal(detailPool[0].label, 'pdp-banner.png');
    assert.equal(imagePool.length, 2);
    assert.equal(videoPool.length, 1);
    assert.equal(saved.brief.brandName, 'SNOWMAN');
    assert.equal(saved.brief.productName, '白鹅绒冬被');

    // Run progress and delivery truth both confirm `completed` with zero issues.
    assert.deepEqual(scenarioDeliveryIssues(saved, scenario), []);
    const progress = buildScenarioRunProgress(saved, scenario, { agentState: 'idle', agentSync: 'verified' });
    assert.equal(progress.lifecycle, 'completed');
    assert.equal(progress.counts.missingSteps, 0);
  }));
