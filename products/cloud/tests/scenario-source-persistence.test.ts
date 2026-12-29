import assert from 'node:assert/strict';
import test from 'node:test';
import { ScenarioRuns, type ScenarioHost } from '../gateway/scenario-runs.ts';
import { fixture } from './fixtures.ts';
import { findScenario, scenarioConcisePrompt } from '../shared/scenarios.ts';

test('product source contracts persist links and style without copying the previous product into a separate run', () => fixture(async store => {
  const runs = new ScenarioRuns(store.directory, store);
  const { run: original } = await runs.create({ requestId: 'source-old', scenarioId: 'black-friday', brief: {
    productName: 'Sample tote', idea: 'Sample selling point', salePrice: '$79', promoCode: 'SAMPLE', tone: 'premium',
  } });
  const brief = { pageUrl: 'https://shopping.naver.com/window-products/beauty/6816501251', productSource: 'link-only', tone: 'friendly', commerceGoal: 'usage-shorts', aspect: '9:16' };
  const { run: isolated } = await runs.create({ requestId: 'source-new', scenarioId: 'black-friday', brief });
  assert.notEqual(original.id, isolated.id);
  assert.deepEqual(isolated.brief, brief);
  assert.deepEqual(isolated.pool, []);
  assert.deepEqual((await runs.get(original.id)).run, original);
  const reloaded = new ScenarioRuns(store.directory, store);
  assert.deepEqual((await reloaded.get(isolated.id)).run.brief, brief);
  assert.deepEqual((await runs.create({ requestId: 'source-new', scenarioId: 'black-friday', brief })).run, isolated);
  const prompt = scenarioConcisePrompt(findScenario('black-friday')!, isolated);
  assert.match(prompt, /pageUrl=https:\/\/shopping\.naver\.com\/window-products\/beauty\/6816501251/);
  assert.match(prompt, /commerceGoal=usage-shorts/);
  assert.match(prompt, /aspect=9:16/);
}));

test('uploaded product and persona photos with role tags bind automatically to default image references', () => fixture(async store => {
  const runs = new ScenarioRuns(store.directory, store);
  const assetId = '11111111-1111-4111-8111-111111111111';
  const versionId = '22222222-2222-4222-8222-222222222222';
  const host = {
    origin: () => 'http://localhost',
    resolveAsset: async () => ({
      asset: { id: assetId, name: 'angle-1.png', modality: 'image' },
      version: { id: versionId, name: 'v1', sha256: 'deadbeef' },
      filename: 'angle-1.png',
    }),
  } as unknown as ScenarioHost;

  const { run: commerce } = await runs.create({ requestId: 'upload-bind-commerce', scenarioId: 'black-friday', brief: { productName: 'Cica Serum' } });
  const addedCommerce = await runs.addPool({
    runId: commerce.id,
    expectedRevision: commerce.revision,
    requestId: 'upload-bind-commerce-pool',
    items: [{ ref: { type: 'asset', assetId, versionId }, label: 'angle-1.png', tags: ['product', 'manual-upload'], stepId: null, source: 'upload' }],
  }, host);
  assert.deepEqual(addedCommerce.run.steps['product-images'].bindings.references, addedCommerce.poolItemIds);

  const { run: creator } = await runs.create({ requestId: 'upload-bind-persona', scenarioId: 'ai-influencer', brief: { personaName: 'Luna' } });
  const addedCreator = await runs.addPool({
    runId: creator.id,
    expectedRevision: creator.revision,
    requestId: 'upload-bind-persona-pool',
    items: [{ ref: { type: 'asset', assetId, versionId }, label: 'luna.png', tags: ['persona', 'manual-upload'], stepId: null, source: 'upload' }],
  }, host);
  assert.deepEqual(addedCreator.run.steps.persona.bindings.references, addedCreator.poolItemIds);
}));

test('all source fields are declared exactly once in the workflow schema', () => {
  for (const id of ['black-friday', 'design-full-chain', 'motion-full-chain', 'ai-influencer', 'gemini-4-neon']) {
    const scenario = findScenario(id)!;
    assert.equal(scenario.briefFields.filter(field => field.id === 'pageUrl').length, 1);
    assert.equal(scenario.briefFields.filter(field => field.id === 'productSource').length, 1);
    assert.equal(new Set(scenario.briefFields.map(field => field.id)).size, scenario.briefFields.length);
  }
});
