import assert from 'node:assert/strict';
import test from 'node:test';
import { draftSocialPosts, scenarioStarterPage } from '../shared/scenario-content.ts';
import { findScenario } from '../shared/scenarios.ts';
import { scenarioStepPrompt, appendScenarioCreativeContext } from '../shared/scenario-prompts.ts';
import { prepareScenarioMediaParameters } from '../shared/scenario-media-parameters.ts';
import type { Model } from '../shared/gateway.ts';
import { scenarioDeliveryIssues } from '../shared/scenario-delivery.ts';
import { ScenarioRuns } from '../gateway/scenario-runs.ts';
import { fixture } from './fixtures.ts';
import { buildScenarioBundle } from '../gateway/scenario-bundle.ts';
import type { ScenarioHost } from '../gateway/scenario-runs.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { readFile } from 'node:fs/promises';

test('starter and social copy never infer prices, promotions, brands or localhost publishing links', () => {
  const recipes = ['sale', 'landing', 'link-in-bio', 'code-animation'] as const;
  for (const locale of ['en', 'zh-CN']) {
    const brief = {
      productName: 'Verified name',
      personaName: 'Verified creator',
      concept: 'Verified concept',
      idea: 'User-supplied benefit',
      tone: 'premium',
      pageUrl: 'http://localhost:5173/preview',
    };
    for (const recipe of recipes) {
      const html = scenarioStarterPage(recipe, brief, locale)[0].content;
      assert.match(html, /User-supplied benefit/, `${recipe} (${locale}) keeps user benefit`);
      assert.doesNotMatch(
        html,
        /\$79|\$129|BF2026|OpenMotion Studio|创意工作室|Nov 27|限时|LIMITED OFFER|localhost|127\.0\.0\.1/,
        `${recipe} (${locale}) never fabricates brand/promo or embeds localhost links`,
      );
    }
    const posts = draftSocialPosts(findScenario('black-friday')!, brief, ['linkedin', 'xiaohongshu'], { locale });
    for (const post of posts) {
      assert.doesNotMatch(JSON.stringify(post), /localhost|HolidayDeals|PromoDeals|LimitedOffer|限时特惠|年度必买|优惠攻略/);
      assert.equal(post.link, undefined);
    }
  }
  const withFacts = scenarioStarterPage('sale', { productName: 'Item', salePrice: '₩123', promoCode: 'MYCODE', brandName: 'My brand', pageUrl: 'https://shop.example.com/item' })[0].content;
  assert.match(withFacts, /₩123/); assert.match(withFacts, /MYCODE/); assert.match(withFacts, /My brand/); assert.match(withFacts, /https:\/\/shop\.example\.com\/item/);
  const landingWithFacts = scenarioStarterPage('landing', { productName: 'Item', brandName: 'My brand', pageUrl: 'https://shop.example.com/launch' })[0].content;
  assert.match(landingWithFacts, /My brand/); assert.match(landingWithFacts, /https:\/\/shop\.example\.com\/launch/);
});

test('commerce step prompts carry step-appropriate creative context without injecting structured params or noise', () => {
  const scenario = findScenario('black-friday')!;
  const brief = { productName: 'Item', idea: 'A unique manual benefit', tone: 'premium', aspect: '9:16', commerceGoal: 'review-shorts', brandTone: 'Warm terracotta', buyerReviews: 'Battery lasts 2 days', reviewSourceUrl: 'https://shop.example.com/reviews' };
  const imageStep = scenario.steps.find(step => step.id === 'product-images')!;
  const videoStep = scenario.steps.find(step => step.id === 'sales-film')!;

  // Pure image steps keep visual/creative context and exclude aspect params, copy tone, deliverable tags, review walls, and raw URLs.
  const imgEn = scenarioStepPrompt(scenario, imageStep, brief, 'en');
  assert.match(imgEn, /A unique manual benefit/);
  assert.match(imgEn, /Warm terracotta/);
  assert.doesNotMatch(imgEn, /9:16|review-shorts|Buyer review Shorts|Battery lasts 2 days|https:\/\/shop\.example\.com\/reviews|30.second|30s|\$79|BF2026/);
  assert.equal(appendScenarioCreativeContext(imgEn, scenario, brief, 'en', imageStep.type), imgEn);

  // Video steps keep creative context, tone, and review evidence for review-shorts, while omitting structured aspect params and raw URLs.
  const vidEn = scenarioStepPrompt(scenario, videoStep, brief, 'en');
  assert.match(vidEn, /A unique manual benefit/);
  assert.match(vidEn, /Premium/);
  assert.match(vidEn, /Warm terracotta/);
  assert.match(vidEn, /Battery lasts 2 days/);
  assert.doesNotMatch(vidEn, /9:16|https:\/\/shop\.example\.com\/reviews|30.second|30s|\$79|BF2026/);
  assert.equal(appendScenarioCreativeContext(vidEn, scenario, brief, 'en', videoStep.type), vidEn);

  // Non-English prompts keep consistent localized separators without duplicating fields or leaking raw English labels.
  const frVid = scenarioStepPrompt(scenario, videoStep, brief, 'fr');
  const frIdeaLines = frVid.split('\n').filter(line => line.startsWith('Idée principale'));
  assert.equal(frIdeaLines.length, 1, 'French sales-film prompt must not duplicate Idée principale');
  assert.match(frVid, /Idée principale\u00a0: A unique manual benefit/);
  assert.match(frVid, /Orientation de la palette créative\u00a0: Warm terracotta/);
  assert.match(frVid, /Éléments justifiant les avis acheteurs\u00a0: Battery lasts 2 days/);
  assert.doesNotMatch(frVid, /9:16|https:\/\/shop\.example\.com\/reviews/);
  assert.equal(appendScenarioCreativeContext(frVid, scenario, brief, 'fr', videoStep.type), frVid);
});

test('first-frame model parameters omit conflicting fixed ratios while text-to-video keeps supported choices', () => {
  const model: Model = { id: 'account:wan-2.7', provider: 'account', modelId: 'wan-2.7', label: 'Wan', modality: 'video', mode: 'image-to-video', source: 'builtin', supportsImageReference: true, nativeOptions: { ratios: ['16:9','9:16'], durations: [5, 10] } };
  const params = prepareScenarioMediaParameters(model, { ratio: '9:16', duration: 5 }, true);
  assert.equal(params.ratio, undefined);
  assert.equal(params.duration, 5);
  assert.equal(prepareScenarioMediaParameters(model, { ratio: '9:16', duration: 5 }, false).ratio, '9:16');
  assert.throws(() => prepareScenarioMediaParameters(model, { duration: 30 }, true));
});

test('partial exports describe failures and missing outputs in the receipt, manifest and archive', () => fixture(async store => {
  const runs = new ScenarioRuns(store.directory, store);
  const { run } = await runs.create({ scenarioId: 'black-friday', requestId: 'partial-export-facts', brief: { productName: 'Item' } });
  run.steps['product-images'].iterations = [{ id: 'failed-image', number: 1, source: 'generated', createdAt: 0, inputs: [], outputs: [], job: { jobId: 'failed-job', state: 'failed', model: 'test', modality: 'image', error: 'Insufficient balance' } }];
  run.steps['product-images'].activeIterationId = 'failed-image';
  run.steps['detail-page'].status = 'done';
  const issues = scenarioDeliveryIssues(run, findScenario('black-friday')!);
  const failedIssue = issues.find(issue => issue.state === 'failed');
  assert.equal(failedIssue?.message, 'Insufficient balance');
  assert.ok(issues.some(issue => issue.stepId === 'detail-page' && issue.state === 'missing'));
  const bundle = await buildScenarioBundle(store.directory, { origin: () => 'http://localhost' } as ScenarioHost, run, findScenario('black-friday')!, { requestId: 'partial-export-zip' });
  assert.equal(bundle.partial, true); assert.deepEqual(bundle.issues, issues);
  const entries = readProjectZip(await readFile(bundle.archivePath));
  const status = [...entries].find(([name]) => name.endsWith('/DELIVERY-STATUS.md'))![1].toString();
  assert.match(status, /Insufficient balance/); assert.match(status, /missing/);
  const manifest = JSON.parse([...entries].find(([name]) => name.endsWith('/manifest.json'))![1].toString());
  assert.equal(manifest.delivery.partial, true);
  assert.deepEqual(manifest.delivery.issues, issues);
}));
