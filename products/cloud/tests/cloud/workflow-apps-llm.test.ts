import { commerceSchedule } from '../../shared/drama-ad-template.ts';
import { incompatibleDramaClip } from '../../shared/drama-ad-video.ts';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planDramaScript } from '../../shared/drama-ad-timeline.ts';
import {
  BUILTIN_WORKFLOW_APPS,
  extractDramaScriptSpeakers,
  estimateDramaVideoUsd,
  findDramaAdModelPreset,
} from '../../shared/workflow-apps.ts';
import type { Model } from '../../shared/gateway.ts';
import type { AuthContext } from '../../src/contracts/auth.ts';
import type { MediaJobPort } from '../../src/routes/models.ts';
import { buildAmrVideoSubmitPayload } from '../../src/services/amr-video-adaptation.ts';
import {
  compileDramaAdVideoPrompt,
  detectDramaScriptLanguage,
  estimateNaturalShotDurationSec,
  expandChineseSpokenNumbers,
  loadDramaAdDirectorSkill,
  shouldSendGenerateAudioTrue,
  snapVideoDurationToModel,
  verifyDramaSourceTimeline,
} from '../../src/services/workflow-app-drama-director.ts';
import {
  WorkflowAppLeaseLostError,
  createPilotWorkflowAppLlmPort,
  extractJsonObjectFromText,
  normalizeParsedDramaPlan,
  selectPilotTextModel,
} from '../../src/services/workflow-app-llm.ts';
import {
  WorkflowAppRunner,
  buildActorSnapshotFromAuth,
  buildInitialWorkflowRunState,
  compileDramaAdPlanFallback,
  createDefaultWorkflowAppLlmPort,
} from '../../src/services/workflow-app-runner.ts';
import { createMemoryWorkflowAppsStore } from '../../src/services/workflow-apps-store.ts';

const FAIRY_TALE_SCRIPT = [
  '(1) 7s',
  '外婆对大灰狼说道：你又偷偷跑去吃掉森林里的小动物，今天罚你不准出门',
  '(2) 6s',
  '小红帽对外婆说：外婆别生气，它就是追的剧迟迟不更新才捣乱的。',
  '(3) 10s',
  '外婆对大灰狼和小红帽说：用番茄免费小说啊，等不及更新直接在这看原著，体裁特别多，短剧、漫剧、小说啥都有，关键免费无广告！',
].join('\n');

const DRAMA_AD_CONFIG = BUILTIN_WORKFLOW_APPS.find((app) => app.slug === 'drama-ad')!.config.dramaAd!;

function makeAuth(overrides: Partial<AuthContext> = {}): AuthContext {
  return {
    userId: overrides.userId ?? '11111111-1111-4111-8111-111111111111',
    workspaceId: overrides.workspaceId ?? '22222222-2222-4222-8222-222222222222',
    workspaceType: 'personal',
    role: 'owner',
    authMode: 'oidc',
    scopes: ['assets:read', 'assets:write', 'media:generate'],
    authMethod: 'session_cookie',
    entry: 'web',
    authUserId: overrides.authUserId ?? 'auth_user_1',
    appUserId: overrides.appUserId ?? 'usr_amr_1',
    externalWorkspaceId: overrides.externalWorkspaceId ?? 'ws_amr_1',
    ...overrides,
  };
}

function makeFakePilotGrant(actor = 'usr_amr_1', workspace = 'ws_amr_1') {
  return {
    id: 'grant_123',
    actor,
    workspace,
    token: `amr-grant-${'A'.repeat(43)}`,
    expires: new Date(Date.now() + 600_000).toISOString(),
  };
}

function sampleFairyTaleLlmJson() {
  return {
    title: '小红帽与大灰狼的追剧风波',
    visualStyle: 'Warm 3D animated fairy-tale cottage cinema, rich woodland lighting, expressive character animation',
    continuityNote: '童话小屋场景，角色为外婆、大灰狼、小红帽，展示手机打开橘色小说阅读界面',
    productProp: 'Smartphone displaying an orange mobile reading app interface',
    lockedKeywords: ['番茄免费小说', '免费无广告'],
    characters: [
      {
        name: '外婆',
        appearance: 'Kind elderly fairy-tale grandmother with silver hair in a bun and round reading glasses',
        wardrobe: 'Warm patterned cottage shawl over a traditional storybook apron dress',
      },
      {
        name: '大灰狼',
        appearance: 'Expressive anthropomorphic grey wolf with fluffy ears and sheepish guilty eyes',
        wardrobe: 'Rustic woodland vest with patched pockets',
      },
      {
        name: '小红帽',
        appearance: 'Cheerful young fairy-tale girl with rosy cheeks and bright curious eyes',
        wardrobe: 'Classic crimson hooded cape over a cream village dress',
      },
    ],
    turnaroundPrompt:
      '3:2 character turnaround reference sheet of three 3D fairy-tale characters standing cleanly on a warm neutral studio backdrop: a kind silver-haired grandmother in a cottage shawl and apron dress, a sheepish anthropomorphic grey wolf in a rustic vest, and Little Red Riding Hood in a classic crimson hooded cape, with a smartphone showing an orange reading app icon nearby.',
    beats: [
      {
        index: 1,
        durationSec: 5,
        camera: 'Medium shot in cozy wooden forest cottage',
        action: 'Grandmother points sternly at the guilty grey wolf shrinking back on a wooden stool',
        dialogue: '外婆对大灰狼说道：你又偷偷跑去吃掉森林里的小动物，今天罚你不准出门',
        visualPrompt:
          '9:16 3D fairy-tale scene inside a cozy forest cottage: silver-haired grandmother scolds the sheepish anthropomorphic grey wolf sitting on a stool, warm lantern glow',
      },
      {
        index: 2,
        durationSec: 5,
        camera: 'Medium close-up reaction shot',
        action: 'Little Red Riding Hood gently hugs grandmother arm and explains with a playful smile',
        dialogue: '小红帽对外婆说：外婆别生气，它就是追的剧迟迟不更新才捣乱的。',
        visualPrompt:
          '9:16 3D fairy-tale shot: Little Red Riding Hood in crimson hooded cape comforts grandmother while the wolf nods eagerly in the background',
      },
      {
        index: 3,
        durationSec: 5,
        camera: 'Over-the-shoulder three-shot on glowing smartphone',
        action: 'Grandmother holds up a smartphone as wolf and Little Red Riding Hood lean in amazed',
        dialogue: '外婆对大灰狼和小红帽说：用番茄免费小说啊，等不及更新直接在这看原著，体裁特别多，短剧、漫剧、小说啥都有，关键免费无广告！',
        visualPrompt:
          '9:16 3D fairy-tale three-shot: grandmother shows a glowing smartphone reading app to the excited wolf and Little Red Riding Hood in the sunlit woodland cottage',
      },
    ],
  };
}

describe('Workflow Apps user-billed Pilot LLM planner & prompt de-poisoning', () => {
  it('calls user-billed AMR Pilot with mediaPolicy=forbid, retries transient poll 502, parses fenced JSON, and revokes grant', async () => {
    const issued: Array<{ actor: string; workspace: string }> = [];
    const revoked: string[] = [];
    const pilotRequests: Array<{ url: string; method: string; auth: string | null; body: unknown }> = [];
    let pollCalls = 0;
    const directed = {
      ...sampleFairyTaleLlmJson(), scenePrompt: '林间木屋，右窗透入暖光。', sceneReferenceIndices: [2],
    };
    const { originalTiming, smartTiming } = loadDramaAdDirectorSkill().meta.en;

    const llm = createPilotWorkflowAppLlmPort({
      config: {
        PILOT_URLS: 'http://amr-pilot.internal:8080/',
        AMR_API_INTERNAL_URL: 'http://amr-api.internal',
        OPENDESIGN_API_URL: 'https://amr-api.example.test',
        OPENGAME_INTERNAL_API_TOKEN: 'svc-token',
      },
      amrPilotAuth: {
        async resolveIdentity() {
          throw new Error('should use appUserId + externalWorkspaceId directly');
        },
        async issuePilotGrant(identity) {
          issued.push(identity);
          return makeFakePilotGrant(identity.actor, identity.workspace);
        },
        async revokePilotGrant(grant) {
          revoked.push(grant.id);
        },
      },
      fetchImpl: async (url, init) => {
        const href = String(url);
        const method = init?.method ?? 'GET';
        const headers = new Headers(init?.headers);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        pilotRequests.push({ url: href, method, auth: headers.get('authorization'), body });

        if (href.endsWith('/v1/models')) {
          return Response.json({
            models: [
              { provider: 'openai', id: 'gpt-5', label: 'GPT-5', default: false },
              { provider: 'google', id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', default: true },
            ],
          });
        }
        if (href.endsWith('/v1/sessions') && method === 'POST') {
          return Response.json({ sessionId: 'sess_drama_1' });
        }
        if (href.endsWith('/v1/sessions/sess_drama_1/inputs') && method === 'POST') {
          return Response.json({ commandId: 'cmd_1' });
        }
        if (href.includes('/v1/sessions/sess_drama_1/inputs?requestId=')) {
          pollCalls += 1;
          if (pollCalls === 1) return Response.json({ state: 'processing' });
          if (pollCalls === 2) return Response.json({ error: { code: 'unavailable', message: 'restarting' } }, { status: 502 });
          return Response.json({ state: 'completed', finalCursor: 'cur_3', reason: null });
        }
        if (href.includes('/v1/sessions/sess_drama_1/history?limit=50')) {
          return Response.json({
            items: [
              { type: 'user', text: 'Analyze...' },
              { type: 'assistant', text: `\`\`\`json\n${JSON.stringify(directed)}\n\`\`\`` },
            ],
            next: null,
          });
        }
        throw new Error(`Unexpected Pilot call: ${method} ${href}`);
      },
      pollInitialMs: 1,
      pollMaxMs: 2,
      timeoutMs: 5_000,
    });

    assert.ok(llm);
    const plan = await llm.planDramaAd({
      title: '童话追剧脚本',
      script: FAIRY_TALE_SCRIPT,
      hasSceneReference: true, visualRequirements: '图1用于人物，图2只用于环境。', visualReferenceCount: 2,
      config: DRAMA_AD_CONFIG,
      requestId: 'run_1_llm_plan',
      actor: makeAuth(),
    });

    assert.deepEqual(issued, [{ actor: 'usr_amr_1', workspace: 'ws_amr_1' }]);
    assert.deepEqual(revoked, ['grant_123']);
    assert.equal(plan.modelUsed, 'google/gemini-3.8-flash');
    assert.equal(plan.scenePrompt, directed.scenePrompt);
    assert.deepEqual(plan.sceneReferenceIndices, [2]);
    assert.deepEqual(
      plan.characters.map((c) => c.name),
      ['外婆', '大灰狼', '小红帽'],
    );
    assert.equal(plan.sourceTimeline, true);
    assert.equal(plan.timingMode, 'original');
    assert.equal(plan.timingVersion, 2);
    assert.deepEqual(plan.beats.map((beat) => beat.durationSec), [7, 6, 10]);
    verifyDramaSourceTimeline(FAIRY_TALE_SCRIPT, 6, plan.beats);
    assert.match(plan.turnaroundPrompt ?? '', /Little Red Riding Hood/);
    assert.match(plan.srt, /番茄免费小说/);

    // Verify user-scoped Bearer grant and mediaPolicy=forbid with zero sandbox mounts/tools.
    const createReq = pilotRequests.find((r) => r.url.endsWith('/v1/sessions'));
    assert.ok(createReq);
    assert.equal(createReq.auth, `Bearer amr-grant-${'A'.repeat(43)}`);
    const createBody = createReq.body as Record<string, unknown>;
    assert.equal(createBody.mounts, undefined);
    assert.equal(createBody.mcp, undefined);
    assert.ok(String(createBody.instructions).includes(originalTiming));
    assert.match(String(createBody.instructions), /sceneReferenceIndices.*mixed-purpose/);

    const inputReq = pilotRequests.find((r) => r.url.endsWith('/v1/sessions/sess_drama_1/inputs') && r.method === 'POST');
    assert.ok(inputReq);
    const prompt = String((inputReq.body as Record<string, unknown>).text);
    assert.equal(pilotRequests.filter(r => r.url.endsWith('/inputs') && r.method === 'POST').length, 1);
    assert.ok(prompt.includes(FAIRY_TALE_SCRIPT));
    assert.doesNotMatch(prompt, /advisoryRoleRoster/);
    const metadata = JSON.parse(prompt.split('Input metadata JSON:')[1].split('\n\n')[0]);
    assert.equal(metadata.artDirection.referenceCount, 2);
    assert.match(prompt, /"scenePrompt"/);
    assert.match(prompt, /"sceneReferenceIndices"/);
    assert.ok(metadata.lockedTimeline.length > 0);
    for (const shot of metadata.lockedTimeline) for (const line of shot.lines) {
      assert.ok(line.id && line.text);
      assert.equal('speaker' in line, false);
    }
    assert.match(prompt, /"voices"/);
    assert.doesNotMatch(prompt, /key prop\/product appearance/);
    assert.doesNotMatch([createBody.instructions, prompt].join('\n'), /requiredOnScreenSpeakers|skincare|knitwear/i);
    assert.match(prompt, /"lockedTimeline"/);
    assert.match(prompt, /"timingMode": "original"/);
    assert.match(prompt, /"requiredBeatCount": 3/);
    assert.match(prompt, /"plannedTotalSec": 23/);
    assert.doesNotMatch(prompt.split('Required JSON schema:')[1], /"lines"|"durationSec"|"dialogue"/);
    assert.deepEqual((inputReq.body as Record<string, unknown>).mediaPolicy, { version: 1, mode: 'forbid' });
    assert.ok(prompt.includes(originalTiming));
    assert.ok(!prompt.includes(smartTiming));
    assert.doesNotMatch(prompt, /"hasProductReference": true/);

    const smart = await llm.planDramaAd({
      title: 'Smart timing', script: FAIRY_TALE_SCRIPT, config: DRAMA_AD_CONFIG,
      timingMode: 'smart', hasProductReference: true, requestId: 'run_smart', actor: makeAuth(),
    });
    const lastBody = (path: string) => pilotRequests.filter(r => r.url.endsWith(path)).at(-1)!.body as Record<string, string>;
    const timedPrompt = lastBody('/inputs').text;
    assert.ok(lastBody('/v1/sessions').instructions.includes(smartTiming));
    assert.ok(timedPrompt.includes(smartTiming));
    assert.match(timedPrompt, /"hasProductReference": true/);
    assert.ok(!timedPrompt.includes(originalTiming));
    assert.match(timedPrompt, /"timingMode": "smart"/);
    assert.match(timedPrompt, /"plannedTotalSec": 19/);
    assert.equal(smart.timingMode, 'smart');
    assert.deepEqual(smart.sceneReferenceIndices, []);
    assert.equal(smart.timingVersion, 2);
    assert.deepEqual(smart.beats.map(beat => beat.durationSec), [5, 5, 9]);
    verifyDramaSourceTimeline(FAIRY_TALE_SCRIPT, 6, smart.beats, 'smart');
    assert.throws(() => verifyDramaSourceTimeline(FAIRY_TALE_SCRIPT, 6, smart.beats), /mismatch|no longer matches/);

    directed.beats = [{ ...directed.beats[0], dialogue: '', action: '森林清晨薄雾' }];
    const untimedScript = '外婆：你好，小红帽。\n小红帽：外婆你好！';
    const untimed = await llm.planDramaAd({
      title: 'Greeting', script: untimedScript, config: DRAMA_AD_CONFIG,
      requestId: 'run_untimed', actor: makeAuth(),
    });
    assert.ok(lastBody('/inputs').text.includes(smartTiming));
    assert.match(lastBody('/inputs').text, /"lockedTimeline"/);
    assert.equal(untimed.timingMode, 'smart');
    assert.equal(untimed.timingVersion, 2);
    assert.equal(untimed.sourceTimeline, true);
    assert.equal(untimed.beats[0].dialogue, '外婆: 你好，小红帽。\n小红帽: 外婆你好！');
    verifyDramaSourceTimeline(untimedScript, 6, untimed.beats);

    directed.scenePrompt = '淡墨林梢，清晨薄雾。';
    const freeform = await llm.planDramaAd({
      title: 'Forest', script: '森林清晨薄雾，镜头掠过树梢。', config: DRAMA_AD_CONFIG,
      requestId: 'run_silent', actor: makeAuth(),
    });
    assert.ok(lastBody('/v1/sessions').instructions.includes(smartTiming));
    const silentPrompt = lastBody('/inputs').text;
    assert.ok(silentPrompt.includes(smartTiming));
    assert.match(silentPrompt, /Keep silent shots silent/);
    assert.doesNotMatch(silentPrompt, /"lockedTimeline"/);
    assert.equal(freeform.timingMode, 'smart');
    assert.equal(freeform.scenePrompt, directed.scenePrompt);
    assert.equal(freeform.timingVersion, 2);
    assert.equal(freeform.sourceTimeline, undefined);
    assert.equal(freeform.beats[0].dialogue, '');
    assert.equal(freeform.srt.trim(), '');
  });

  it('routes the production director through Pilot with its own system prompt, no media tools and a scoped grant', async () => {
    const script = '(1) 7s\n店长：这是刚送来的新茶。\n(2) 5s\n店长（画外）：看茶叶慢慢展开。';
    let grants = 0;
    const llm = createPilotWorkflowAppLlmPort({
      config: { PILOT_URLS: 'http://pilot.test', AMR_API_INTERNAL_URL: 'http://amr.test',
        OPENDESIGN_API_URL: 'https://amr.example.test', OPENGAME_INTERNAL_API_TOKEN: 'fake' },
      amrPilotAuth: {
        async resolveIdentity() { throw new Error('unexpected'); },
        async issuePilotGrant() { grants++; return makeFakePilotGrant(); },
        async revokePilotGrant() { grants--; },
      },
      fetchImpl: async (url, init) => {
        const href = String(url);
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (href.endsWith('/v1/models')) return Response.json({ models: [
          { provider: 'default', id: DRAMA_AD_CONFIG.llmModel }, { provider: 'amr', id: 'deepseek-v4-flash' },
        ] });
        if (href.endsWith('/v1/sessions')) {
          assert.equal(body.modelId, 'deepseek-v4-flash');
          assert.match(body.instructions, /你为专业信息流广告团队做前期导演/);
          assert.doesNotMatch(body.instructions, /Required JSON schema/);
          return Response.json({ sessionId: 'session' });
        }
        if (href.endsWith('/inputs')) {
          assert.equal(body.mediaPolicy.mode, 'forbid');
          assert.equal(JSON.parse(body.text).source, script);
          return Response.json({ commandId: 'cmd' });
        }
        if (href.includes('/inputs?')) return Response.json({ state: 'completed' });
        if (!href.includes('/history?')) throw new Error('unexpected route');
        return Response.json({ items: [{ type: 'assistant', text: JSON.stringify({
          title: '茶', cast: '店长三视图', continuity: '店长在茶桌后面。',
          shots: [{ name: '递茶', camera: '0秒 店长递茶。' }, { name: '近景', camera: '0秒 桌上茶叶展开。' }],
        }) }] });
      },
    });
    assert.ok(llm?.commerceDirector);
    const plan = await llm.planDramaAd({ script, title: 'Tea', actor: makeAuth(), requestId: 'tea',
      config: DRAMA_AD_CONFIG, commerce: commerceSchedule(script) });
    assert.equal(grants, 0);
    assert.equal(plan.modelUsed, 'amr/deepseek-v4-flash');
    assert.equal(plan.templateId, 'commerce-dialogue/locked');
    assert.match(plan.beats[1].visualPrompt, /画外店长/);
    assert.deepEqual(plan.beats.map(beat => beat.durationSec), [7, 5]);
  });

  it('uses the same effective timing and exact captions in the fixture and fallback planners', async () => {
    const input = {
      title: 'Fixed', script: FAIRY_TALE_SCRIPT, config: DRAMA_AD_CONFIG,
      requestId: 'fixture_original',
    };
    const fallback = compileDramaAdPlanFallback(input);
    const requests: Array<{ timingMode: string; performanceDirection: string }> = [];
    const llm = createDefaultWorkflowAppLlmPort({
      apiUrl: 'https://fixture.example.test', apiKey: 'fixture',
      fetchImpl: async (_url, init) => {
        requests.push(JSON.parse(JSON.parse(String(init?.body)).messages[1].content));
        return Response.json({ choices: [{ message: { content: JSON.stringify({
          ...sampleFairyTaleLlmJson(), title: 'Fixture', srt: 'Ignore this',
        }) } }] });
      },
    });
    const fixture = await llm.planDramaAd(input);
    assert.equal(fixture.title, 'Fixture');
    const { en, zh } = loadDramaAdDirectorSkill().meta;
    assert.equal(requests[0].timingMode, 'original');
    assert.ok(requests[0].performanceDirection.includes(en.originalTiming));
    for (const plan of [fixture, fallback]) {
      assert.equal(plan.timingMode, 'original');
      assert.equal(plan.timingVersion, 2);
      assert.equal(plan.sourceTimeline, true);
      verifyDramaSourceTimeline(input.script, 6, plan.beats, 'original');
      assert.match(plan.srt, / --> 00:00:23,000/);
      const prompt = compileDramaAdVideoPrompt({ plan, shot: plan.beats[2], script: input.script });
      assert.match(prompt, /立即接话/);
      assert.ok(prompt.includes(plan.beats[2].lines![0].text));
    }
    const smartInput = { ...input, timingMode: 'smart' as const, requestId: 'fixture_smart' };
    const smartFixture = await llm.planDramaAd(smartInput);
    assert.equal(smartFixture.title, 'Fixture');
    assert.equal(requests[1].timingMode, 'smart');
    assert.ok(requests[1].performanceDirection.includes(en.smartTiming));
    for (const plan of [smartFixture, compileDramaAdPlanFallback(smartInput)]) {
      assert.equal(plan.timingMode, 'smart');
      assert.equal(plan.timingVersion, 2);
      verifyDramaSourceTimeline(input.script, 6, plan.beats, 'smart');
      assert.match(plan.srt, / --> 00:00:19,000/);
      const prompt = compileDramaAdVideoPrompt({ plan, shot: plan.beats[0], script: input.script });
      assert.ok(prompt.includes(zh.smartTiming));
      assert.ok(!prompt.includes(zh.originalTiming));
    }
    const silent = compileDramaAdPlanFallback({ ...input, script: '手冲咖啡慢动作空镜' });
    assert.equal(silent.sourceTimeline, undefined);
    assert.equal(silent.timingMode, 'smart');
    assert.equal(silent.timingVersion, 2);
    assert.equal(silent.beats[0].dialogue, '');
    assert.equal(silent.srt.trim(), '');
  });

  it('resolves AMR identity when appUserId is absent, fails loudly on 402/error without template fallback, and always revokes grant', async () => {
    const resolvedSubjects: string[] = [];
    const revoked: string[] = [];

    const llm = createPilotWorkflowAppLlmPort({
      config: {
        PILOT_URLS: 'http://amr-pilot.internal:8080',
        AMR_API_INTERNAL_URL: 'http://amr-api.internal',
        OPENDESIGN_API_URL: 'https://amr-api.example.test',
        OPENGAME_INTERNAL_API_TOKEN: 'svc-token',
      },
      amrPilotAuth: {
        async resolveIdentity(authUserId) {
          resolvedSubjects.push(authUserId);
          return { actor: 'usr_resolved', workspace: 'ws_resolved' };
        },
        async issuePilotGrant(identity) {
          return makeFakePilotGrant(identity.actor, identity.workspace);
        },
        async revokePilotGrant(grant) {
          revoked.push(grant.id);
        },
      },
      fetchImpl: async (url) => {
        const href = String(url);
        if (href.endsWith('/v1/models')) {
          return Response.json({ models: [{ provider: 'google', id: 'gemini-3.8-flash', default: true }] });
        }
        return Response.json(
          { error: { code: 'insufficient_balance', message: 'Not enough credits' } },
          { status: 402 },
        );
      },
      pollInitialMs: 1,
      pollMaxMs: 2,
    });

    assert.ok(llm);
    await assert.rejects(
      llm.planDramaAd({
        title: '童话脚本',
        script: FAIRY_TALE_SCRIPT,
        config: DRAMA_AD_CONFIG,
        requestId: 'run_402_llm_plan',
        actor: makeAuth({ appUserId: null, externalWorkspaceId: null, authUserId: 'oidc_sub_42' }),
      }),
      /Insufficient balance/,
    );
    assert.deepEqual(resolvedSubjects, ['oidc_sub_42']);
    assert.deepEqual(revoked, ['grant_123']);

    // Missing PILOT_URLS or service token disables Pilot LLM port cleanly.
    assert.equal(
      createPilotWorkflowAppLlmPort({
        config: {
          PILOT_URLS: '',
          AMR_API_INTERNAL_URL: 'http://amr-api.internal',
          OPENDESIGN_API_URL: 'https://amr-api.example.test',
          OPENGAME_INTERNAL_API_TOKEN: 'svc-token',
        },
      }),
      undefined,
    );
  });

  it('wires LLM turnaroundPrompt with anti-text guardrail and selects role=reference + 9:16 for multi-ref video models while honoring usesInputImageRatio', async () => {
    const scenarios: Array<{
      label: string;
      videoModel: Model;
      expectedRole: 'reference' | 'first_frame';
      expectedRatio: string | undefined;
    }> = [
      {
        label: 'magi-2 multi-ref allows fixed 9:16 ratio',
        videoModel: {
          id: 'opendesign:magi-2',
          provider: 'opendesign',
          modelId: 'magi-2',
          label: 'Magi 2',
          modality: 'video',
          mode: 'text-to-video',
          maxInputImages: 10,
          nativeOptions: {
            max_input_images: 10,
            ratios: { default: '16:9', values: ['16:9', '9:16'] },
            durations: { default: 5, values: [5] },
          },
          source: 'live',
        },
        expectedRole: 'reference',
        expectedRatio: '9:16',
      },
      {
        label: 'seedance 2.6 multi-ref allows fixed 9:16 ratio for reference role',
        videoModel: {
          id: 'opendesign:doubao-seedance-2-6-261215',
          provider: 'opendesign',
          modelId: 'doubao-seedance-2-6-261215',
          label: 'Seedance 2.6',
          modality: 'video',
          mode: 'text-to-video',
          maxInputImages: 9,
          nativeOptions: {
            max_input_images: 9,
            ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
            durations: { default: 5, values: [5] },
          },
          source: 'live',
        },
        expectedRole: 'reference',
        expectedRatio: '9:16',
      },
      {
        label: 'seedance 2.5 flash inherits the sheet ratio and is rejected before generating the sheet',
        videoModel: {
          id: 'opendesign:doubao-seedance-2-5-flash-261115',
          provider: 'opendesign',
          modelId: 'doubao-seedance-2-5-flash-261115',
          label: 'Seedance 2.5 Flash',
          modality: 'video',
          mode: 'text-to-video',
          maxInputImages: 5,
          nativeOptions: {
            max_input_images: 5,
            ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
            durations: { default: 5, values: [5] },
          },
          source: 'live',
        },
        expectedRole: 'reference',
        expectedRatio: undefined,
      },
      {
        label: 'single-frame models cannot turn a landscape sheet into a fixed portrait reference',
        videoModel: {
          id: 'opendesign:single-frame-video',
          provider: 'opendesign',
          modelId: 'single-frame-video',
          label: 'Single Frame Video',
          modality: 'video',
          mode: 'text-to-video',
          maxInputImages: 1,
          nativeOptions: {
            max_input_images: 1,
            ratios: { default: '16:9', values: ['16:9', '9:16'] },
            durations: { default: 5, values: [5] },
          },
          source: 'live',
        },
        expectedRole: 'first_frame',
        expectedRatio: undefined,
      },
    ];

    for (const scenario of scenarios) {
      const store = createMemoryWorkflowAppsStore();
      const submitted: Array<Record<string, unknown>> = [];
      let jobSeq = 0;
      const mediaJobs: Pick<MediaJobPort, 'submitGeneration' | 'getJob' | 'cancelJob'> = {
        async submitGeneration(_auth, input) {
          submitted.push(input);
          const id = `job_${++jobSeq}`;
          return {
            job: {
              id,
              state: 'completed',
              assetId: `asset_${id}`,
              versionId: `ver_${id}`,
            },
          };
        },
        async getJob() {
          throw new Error('unexpected poll');
        },
        async cancelJob() {
          return {};
        },
      };

      const auth = makeAuth();
      const plan = sampleFairyTaleLlmJson();
      const runner = new WorkflowAppRunner({
        store,
        mediaJobs,
        listModels: async () => [scenario.videoModel],
        llm: {
          async planDramaAd() {
            return {
              ...plan,
              modelUsed: 'google/gemini-3.8-flash',
              srt: '1\n00:00:00,000 --> 00:00:05,000\nLine 1\n',
            };
          },
        },
        readAssetBytes: async () => Buffer.from('mp4-bytes'),
        stitcher: {
          async stitchDramaAd() {
            return {
              cleanStorageKey: 'clean.mp4',
              cleanBytes: 10,
              finalStorageKey: 'final.mp4',
              finalBytes: 10,
              usedFfmpeg: true,
              durationSec: 15,
            };
          },
        },
      });

      const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
      const [created] = await store.createRuns(
        { workspaceId: auth.workspaceId, userId: auth.userId },
        [
          {
            batchId: 'batch_llm_e2e',
            appSlug: 'drama-ad',
            title: '童话脚本',
            mode: 'auto',
            input: {
              title: '童话脚本',
              script: FAIRY_TALE_SCRIPT,
              videoModel: scenario.videoModel.modelId,
            },
            state: buildInitialWorkflowRunState(appDef, 'auto'),
            actorSnapshot: buildActorSnapshotFromAuth(auth),
          },
        ],
      );

      assert.equal(await runner.tickOnce(), true); // Stage 1A: plan
      assert.equal(await runner.tickOnce(), true); // Stage 1B: turnaround
      if (scenario.expectedRatio === undefined) {
        const blocked = await store.getRun(auth, 'drama-ad', created.runId);
        assert.equal(blocked?.status, 'failed', scenario.label);
        assert.match(blocked?.errorMessage ?? '', /aspect ratio/);
        assert.deepEqual(submitted, [], scenario.label);
        continue;
      }
      assert.equal(await runner.tickOnce(), true); // Stage 2A: shots

      const imageSub = submitted.find((s) => s.modality === 'image');
      assert.ok(imageSub, `${scenario.label}: expected image submission`);
      const imgPrompt = String(imageSub.prompt);
      assert.match(imgPrompt, /Little Red Riding Hood/);
      assert.match(imgPrompt, /no speech bubbles/i);
      assert.equal(/cream knitwear|product packaging|cosmetic/i.test(imgPrompt), false);

      const videoSub = submitted.find((s) => s.modality === 'video');
      assert.ok(videoSub, `${scenario.label}: expected video submission`);
      assert.deepEqual(videoSub.references, [
        { assetId: 'asset_job_1', versionId: 'ver_job_1', role: scenario.expectedRole },
      ]);
      const parameters = videoSub.parameters as Record<string, unknown>;
      assert.equal(parameters.ratio, scenario.expectedRatio, scenario.label);
      // The workflow chooses the role before submission. Verify the AMR wire
      // request too, including the absence of ratio for a first frame.
      const payload = buildAmrVideoSubmitPayload({
        jobId: 'job_2', modality: 'video', mode: 'text-to-video',
        modelId: scenario.videoModel.modelId, prompt: String(videoSub.prompt),
        parameters, inputs: [{ remoteAssetId: 'med_turnaround_1', role: scenario.expectedRole }],
      }, parameters);
      assert.deepEqual(payload.images, [{ asset_id: 'med_turnaround_1', role: scenario.expectedRole }]);
      assert.equal(payload.ratio, scenario.expectedRatio, scenario.label);
      if (scenario.expectedRatio === undefined) assert.ok(!Object.hasOwn(payload, 'ratio'));
    }
  });

  it('extracts Chinese narrative speakers cleanly and never injects hardcoded knitwear or skincare packaging in fallback planner', () => {
    assert.deepEqual(extractDramaScriptSpeakers('外婆对大灰狼说道'), ['外婆', '大灰狼']);
    assert.deepEqual(extractDramaScriptSpeakers('小红帽对外婆说'), ['小红帽', '外婆']);
    assert.deepEqual(extractDramaScriptSpeakers('外婆对大灰狼和小红帽说'), ['外婆', '大灰狼', '小红帽']);

    const fallbackPlan = compileDramaAdPlanFallback({
      title: '童话脚本',
      script: FAIRY_TALE_SCRIPT,
      config: DRAMA_AD_CONFIG,
    });
    assert.deepEqual(
      fallbackPlan.characters.map((c) => c.name),
      ['外婆', '大灰狼', '小红帽'],
    );
    const serialized = JSON.stringify(fallbackPlan);
    assert.equal(/Warm cream knitwear|urban protagonist|Macro hero product texture|Closing product hero packshot/i.test(serialized), false);
    assert.equal(/hero product packaging/i.test(DRAMA_AD_CONFIG.turnaroundPromptPrefix), false);
  });

  it('extracts JSON objects and picks best entitled Pilot text models cleanly', () => {
    assert.deepEqual(extractJsonObjectFromText('Here is JSON:\n```json\n{"a":1}\n```'), { a: 1 });
    assert.deepEqual(extractJsonObjectFromText('Note: {"b":2} done.'), { b: 2 });
    assert.equal(extractJsonObjectFromText('not json at all'), null);

    const models = [
      { provider: 'openai', id: 'gpt-5', default: false },
      { provider: 'anthropic', id: 'claude-sonnet-4-6', default: true },
      { provider: 'google', id: 'gemini-3.8-flash', default: false },
    ];
    assert.equal(selectPilotTextModel(models, 'gemini-3.8-flash')?.id, 'gemini-3.8-flash');
    assert.equal(selectPilotTextModel(models, 'nonexistent-model')?.id, 'gemini-3.8-flash');
    assert.equal(selectPilotTextModel([{ provider: 'anthropic', id: 'claude-sonnet-4-6', default: true }], 'missing')?.id, 'claude-sonnet-4-6');
  });

  it('maps Pilot input failure reason codes, clamps beat count to config.shotCount, and cancels Pilot turn when run lease is lost', async () => {
    // 1. Clamp verbose LLM beats to configured shotCount (prevents cost overrun beyond 6-shot estimate).
    const verbose = {
      ...sampleFairyTaleLlmJson(),
      beats: Array.from({ length: 10 }, (_, idx) => ({
        index: idx + 1,
        durationSec: 5,
        camera: `Shot ${idx + 1}`,
        action: `Action ${idx + 1}`,
        dialogue: `Line ${idx + 1}`,
        visualPrompt: `Prompt ${idx + 1}`,
      })),
    };
    const clamped = normalizeParsedDramaPlan(verbose, {
      title: 'Verbose',
      config: { ...DRAMA_AD_CONFIG, shotCount: 6 },
    });
    assert.equal(clamped.beats.length, 6);

    // 2. Map status.reason='quota_exceeded' (when status.error is absent) to friendly top-up guidance.
    const revokedReason: string[] = [];
    const quotaLlm = createPilotWorkflowAppLlmPort({
      config: {
        PILOT_URLS: 'http://amr-pilot.internal:8080',
        AMR_API_INTERNAL_URL: 'http://amr-api.internal',
        OPENDESIGN_API_URL: 'https://amr-api.example.test',
        OPENGAME_INTERNAL_API_TOKEN: 'svc-token',
      },
      amrPilotAuth: {
        async resolveIdentity() {
          return { actor: 'usr_1', workspace: 'ws_1' };
        },
        async issuePilotGrant(identity) {
          return makeFakePilotGrant(identity.actor, identity.workspace);
        },
        async revokePilotGrant(grant) {
          revokedReason.push(grant.id);
        },
      },
      fetchImpl: async (url, init) => {
        const href = String(url);
        const method = init?.method ?? 'GET';
        if (href.endsWith('/v1/models')) return Response.json({ models: [{ provider: 'google', id: 'gemini-3.8-flash', default: true }] });
        if (href.endsWith('/v1/sessions') && method === 'POST') return Response.json({ sessionId: 'sess_q' });
        if (href.endsWith('/v1/sessions/sess_q/inputs') && method === 'POST') return Response.json({ commandId: 'cmd_q' });
        return Response.json({ state: 'failed', reason: 'quota_exceeded', finalCursor: null });
      },
      pollInitialMs: 1,
      pollMaxMs: 2,
    });
    assert.ok(quotaLlm);
    await assert.rejects(
      quotaLlm.planDramaAd({
        title: 'Quota test',
        script: FAIRY_TALE_SCRIPT,
        config: DRAMA_AD_CONFIG,
        requestId: 'run_quota',
        actor: makeAuth(),
      }),
      /Insufficient balance/,
    );
    assert.deepEqual(revokedReason, ['grant_123']);

    // 3. Cancel Pilot turn & abort cleanly without clobbering cancelled run when heartbeat reports lease loss.
    const cancelledUrls: string[] = [];
    const revokedCancel: string[] = [];
    const cancelLlm = createPilotWorkflowAppLlmPort({
      config: {
        PILOT_URLS: 'http://amr-pilot.internal:8080',
        AMR_API_INTERNAL_URL: 'http://amr-api.internal',
        OPENDESIGN_API_URL: 'https://amr-api.example.test',
        OPENGAME_INTERNAL_API_TOKEN: 'svc-token',
      },
      amrPilotAuth: {
        async resolveIdentity() {
          return { actor: 'usr_1', workspace: 'ws_1' };
        },
        async issuePilotGrant(identity) {
          return makeFakePilotGrant(identity.actor, identity.workspace);
        },
        async revokePilotGrant(grant) {
          revokedCancel.push(grant.id);
        },
      },
      fetchImpl: async (url, init) => {
        const href = String(url);
        const method = init?.method ?? 'GET';
        if (href.endsWith('/v1/models')) return Response.json({ models: [{ provider: 'google', id: 'gemini-3.8-flash', default: true }] });
        if (href.endsWith('/v1/sessions') && method === 'POST') return Response.json({ sessionId: 'sess_cancel' });
        if (href.endsWith('/v1/sessions/sess_cancel/inputs') && method === 'POST') return Response.json({ commandId: 'cmd_c' });
        if (href.endsWith('/v1/sessions/sess_cancel/cancel') && method === 'POST') {
          cancelledUrls.push(href);
          return Response.json({ commandId: 'cmd_cancel' });
        }
        return Response.json({ state: 'processing' });
      },
      pollInitialMs: 2,
      pollMaxMs: 2,
      heartbeatIntervalMs: 1,
    });
    assert.ok(cancelLlm);
    await assert.rejects(
      cancelLlm.planDramaAd({
        title: 'Cancel test',
        script: FAIRY_TALE_SCRIPT,
        config: DRAMA_AD_CONFIG,
        requestId: 'run_cancel',
        actor: makeAuth(),
        onHeartbeat: async () => false,
      }),
      WorkflowAppLeaseLostError,
    );
    assert.equal(cancelledUrls.length, 1);
    assert.deepEqual(revokedCancel, ['grant_123']);
  });

  it('expands whole grouped amounts for speech without converting only a suffix of unsupported values', () => {
    assert.equal(expandChineseSpokenNumbers('原价1,299元，现价1,099.50元。'), '原价一千二百九十九元，现价一千零九十九点五零元。');
    assert.equal(expandChineseSpokenNumbers('1,250块9到手。'), '一千二百五十块九到手。');
    const unsupported = '128,000元，123456元，99.999元，1,23元，9块999。';
    assert.equal(expandChineseSpokenNumbers(unsupported), unsupported);
  });

  it('loads AI Director Skill, compiles Chinese/English/silent video prompts with continuity + spoken dialogue schedule, and enables generate_audio + adaptive duration', async () => {
    const skill = loadDramaAdDirectorSkill();
    assert.match(skill.directorSkill, /Core Creative Principles/);
    assert.match(skill.videoGuideZh, /中文普通话/);
    assert.match(skill.videoGuideZhSilent, /无人物对白/);

    // Language detection across zh / en / other
    assert.equal(detectDramaScriptLanguage(FAIRY_TALE_SCRIPT), 'zh');
    assert.equal(detectDramaScriptLanguage('Girl: Hey what are you doing?\nAlien: Trying yam chips.'), 'en');
    assert.equal(detectDramaScriptLanguage('おばあさん：こんにちは、オオカミさん。'), 'other');

    // Chinese spoken number expansion for native-audio models
    assert.equal(expandChineseSpokenNumbers('今天39块9四袋380克，1元带回家，限时9.9元'), '今天三十九块九四袋三百八十克，一元带回家，限时九点九元');

    // Compile Chinese dialogue video prompt: GUIDE + continuityNote + camera + 对白时间表
    const zhPrompt = compileDramaAdVideoPrompt({
      plan: {
        ...sampleFairyTaleLlmJson(),
        continuityNote: '童话木屋暖光，外婆在左、大灰狼在右；外婆为慈祥略带严厉的老年女声，大灰狼为憨厚低沉男声。',
        srt: '',
      },
      shot: {
        camera: '0-2秒 中景推镜，外婆叉腰指着木凳上的大灰狼。',
        dialogue: '外婆：今天罚你不准出门，39块9都买不来自由！',
        lines: [{ speaker: '外婆', text: '今天罚你不准出门，39块9都买不来自由！', startSec: 0.1 }],
        visualPrompt: '0-2秒 中景推镜，外婆叉腰指着木凳上的大灰狼，木门吱呀作响。',
        durationSec: 7,
      },
      script: FAIRY_TALE_SCRIPT,
    });
    assert.match(zhPrompt, /中文普通话/);
    assert.match(zhPrompt, /外婆为慈祥略带严厉的老年女声/);
    assert.match(zhPrompt, /对白时间表：0\.1秒 外婆：“今天罚你不准出门，三十九块九都买不来自由！”/);

    // Silent shot uses silent guide without dialogue schedule
    const silentPrompt = compileDramaAdVideoPrompt({
      plan: { ...sampleFairyTaleLlmJson(), continuityNote: '童话森林清晨薄雾。', srt: '' },
      shot: { camera: '缓慢航拍穿过林间晨雾。', dialogue: '', visualPrompt: '缓慢航拍穿过林间晨雾，鸟鸣声。', durationSec: 5 },
      script: '童话森林清晨的空镜画面',
    });
    assert.match(silentPrompt, /本段无人物对白/);
    assert.equal(silentPrompt.includes('对白时间表'), false);

    // English dialogue shot uses English guide + Dialogue schedule
    const enPrompt = compileDramaAdVideoPrompt({
      plan: {
        ...sampleFairyTaleLlmJson(),
        continuityNote: 'Bright kitchen, crisp lively female voice and calm alien voice.',
        srt: '',
      },
      shot: {
        camera: '0-3s close-up crunch reaction',
        dialogue: 'Girl: Wait, this is so crispy!',
        lines: [{ speaker: 'Girl', text: 'Wait, this is so crispy!', startSec: 0.12 }],
        visualPrompt: 'Close-up on girl biting a crispy chip with bright eyes.',
        durationSec: 6,
      },
      script: 'Girl: Wait, this is so crispy!',
    });
    assert.match(enPrompt, /Spoken dialogue is clear, natural English/);
    assert.match(enPrompt, /Dialogue schedule: 0\.12s Girl: "Wait, this is so crispy!"/);

    // Adaptive duration estimation & model snapping + generate_audio toggle detection
    const longLineDur = estimateNaturalShotDurationSec(
      { dialogue: '用番茄免费小说啊，等不及更新直接在这看原著，体裁特别多，短剧、漫剧、小说啥都有，关键免费无广告！' },
      'zh',
    );
    assert.ok(longLineDur >= 8 && longLineDur <= 10, `Expected 8-10s for long line, got ${longLineDur}`);

    const seedance26: Model = {
      id: 'opendesign:doubao-seedance-2-6-261215',
      provider: 'opendesign',
      modelId: 'doubao-seedance-2-6-261215',
      label: 'Seedance 2.6',
      modality: 'video',
      mode: 'text-to-video',
      maxInputImages: 9,
      nativeOptions: {
        max_input_images: 9,
        ratios: { default: '16:9', values: ['16:9', '9:16', 'adaptive'] },
        durations: { default: 5, values: [4, 5, 6, 7, 8, 9, 10] },
      },
      source: 'live',
    };
    const magi2: Model = {
      id: 'opendesign:magi-2',
      provider: 'opendesign',
      modelId: 'magi-2',
      label: 'Magi 2',
      modality: 'video',
      mode: 'text-to-video',
      maxInputImages: 10,
      nativeOptions: {
        max_input_images: 10,
        ratios: { default: '16:9', values: ['16:9', '9:16'] },
        durations: { default: 5, values: [4, 5, 6, 7, 8, 9, 10] },
      },
      source: 'live',
    };
    assert.equal(shouldSendGenerateAudioTrue(seedance26, true), true);
    assert.equal(shouldSendGenerateAudioTrue(magi2, true), false);
    assert.deepEqual(snapVideoDurationToModel(9, seedance26, true), { paramDuration: 9, effectiveSec: 9 });

    // Product/scenery-only plan without characters[] still succeeds (zero rigid character constraint)
    const characterless = normalizeParsedDramaPlan(
      {
        title: '晨雾咖啡',
        visualStyle: '电影感慢动作产品微距',
        continuityNote: '深木色吧台暖侧光，无人物出镜，仅有手冲水流与咖啡香气拟音。',
        turnaroundPrompt: '3:2 手冲咖啡壶与深烘咖啡豆实拍静物参考图，无文字无水印。',
        characters: [],
        beats: [
          { index: 1, durationSec: 5, camera: '微距特写', action: '热水冲入咖啡粉', dialogue: '', visualPrompt: '微距慢动作手冲咖啡' },
        ],
      },
      { title: '晨雾咖啡', script: '手冲咖啡慢动作空镜', config: DRAMA_AD_CONFIG },
    );
    assert.equal(characterless.characters.length, 0);
    assert.equal(characterless.beats.length, 1);

    const timedExcerpt = '(1) 9s\n外婆对大灰狼和小红帽说：用番茄免费小说啊，等不及更新直接在这看原著，体裁特别多，关键免费无广告！';
    // End-to-end runner check: Seedance 2.6 receives generate_audio=true, adaptive duration, and compiled Chinese director prompt!
    const store = createMemoryWorkflowAppsStore();
    const submitted: Array<Record<string, unknown>> = [];
    let seq = 0;
    const runner = new WorkflowAppRunner({
      store,
      mediaJobs: {
        async submitGeneration(_actor, input) {
          submitted.push(input);
          const id = `job_dir_${++seq}`;
          return { job: { id, state: 'completed', assetId: `a_${id}`, versionId: `v_${id}` } };
        },
        async getJob() {
          throw new Error('unexpected poll');
        },
        async cancelJob() {
          return {};
        },
      },
      listModels: async () => [seedance26],
      llm: {
        async planDramaAd() {
          return normalizeParsedDramaPlan(
            {
              ...sampleFairyTaleLlmJson(),
              beats: [
                {
                  index: 1,
                  durationSec: 9,
                  camera: '0-3秒 木屋中景，外婆叉腰训斥大灰狼；3-9秒 切手机阅读界面微距。',
                  action: '外婆展示手机',
                  dialogue: '外婆：用番茄免费小说啊，等不及更新直接在这看原著，体裁特别多，短剧、漫剧、小说啥都有，关键免费无广告！',
                  lines: [
                    {
                      speaker: '外婆',
                      text: '用番茄免费小说啊，等不及更新直接在这看原著，体裁特别多，短剧、漫剧、小说啥都有，关键免费无广告！',
                      startSec: 0.1,
                    },
                  ],
                  visualPrompt: '0-3秒 暖光木屋中景，银发外婆拿着手机向大灰狼展示，语气爽朗。',
                },
              ],
            },
            { title: '童话追剧', script: timedExcerpt, config: DRAMA_AD_CONFIG },
            'google/gemini-3.8-flash',
          );
        },
      },
      readAssetBytes: async () => Buffer.from('mp4'),
      stitcher: {
        async stitchDramaAd() {
          return { cleanStorageKey: 'c.mp4', cleanBytes: 10, finalStorageKey: 'f.mp4', finalBytes: 10, usedFfmpeg: true, durationSec: 9 };
        },
      },
    });
    const auth = makeAuth();
    const appDef = (await store.getApp('drama-ad', auth.workspaceId))!;
    await store.createRuns(
      { workspaceId: auth.workspaceId, userId: auth.userId },
      [
        {
          batchId: 'batch_dir',
          appSlug: 'drama-ad',
          title: '童话追剧',
          mode: 'auto',
          input: { title: '童话追剧', script: timedExcerpt, videoModel: 'doubao-seedance-2-6-261215' },
          state: buildInitialWorkflowRunState(appDef, 'auto'),
          actorSnapshot: buildActorSnapshotFromAuth(auth),
        },
      ],
    );
    assert.equal(await runner.tickOnce(), true); // plan
    assert.equal(await runner.tickOnce(), true); // turnaround
    assert.equal(await runner.tickOnce(), true); // shots
    const vid = submitted.find((s) => s.modality === 'video');
    assert.ok(vid);
    const params = vid.parameters as Record<string, unknown>;
    assert.equal(params.generate_audio, true);
    assert.equal(params.ratio, '9:16');
    assert.equal(params.duration, 9);
    assert.match(String(vid.prompt), /中文普通话/);
    assert.match(String(vid.prompt), /对白时间表：0\.1秒 外婆：“用番茄免费小说啊/);
  });
});

describe('Script-owned dialogue and timing', () => {
  const script = '(1) 6s\n卖家看向镜头说道：今天9.9元。\n买家：真的？\n(2) 4s\n旁白：抢完即止。';
  const input = { script, title: 'Market', config: DRAMA_AD_CONFIG };
  const output = {
    characters: [
      { name: '卖家', appearance: '短发' },
      { name: '买家', appearance: '长发' },
      { name: '旁白', appearance: '不可见', voiceOnly: true },
    ],
    continuityNote: '晴天路口。',
    srt: 'wrong subtitles',
    beats: [
      { index: 1, camera: '中景', durationSec: 10, dialogue: '改写了',
        lines: [{ speaker: '买家', text: '19.9元', startSec: 3 }] },
      { index: 2, camera: '特写' },
    ],
  };

  it('checks the live reference role, ratio and every exact duration before spending on the cast', async () => {
    const restricted: Model = {
      id: 'opendesign:short', provider: 'opendesign', source: 'live', modelId: 'short',
      label: 'Short', modality: 'video', mode: 'text-to-video', maxInputImages: 1,
      nativeOptions: { max_input_images: 5, durations: [4, 5, 10], ratios: ['9:16'] },
    };
    const shots = [4, 10, 6].map(durationSec => ({ durationSec }));
    assert.equal(incompatibleDramaClip(restricted, shots), 6);
    const options = { durations: [4, 5, 6, 7, 8, 9, 10], image_roles: ['reference'] };
    assert.equal(incompatibleDramaClip({ ...restricted, nativeOptions: options }, shots), undefined);
    assert.equal(incompatibleDramaClip({ ...restricted, nativeOptions: { ...options, ratios: ['16:9'] } }, shots), 0);
    assert.equal(incompatibleDramaClip({ ...restricted, nativeOptions: { ...options, image_roles: ['first_frame'] } }, shots), 0);
    const store = createMemoryWorkflowAppsStore();
    const actor = makeAuth();
    const app = (await store.getApp('drama-ad', actor.workspaceId))!;
    const [run] = await store.createRuns(actor, [{
      batchId: 'batch_short', appSlug: app.slug, title: input.title, mode: 'auto',
      input: { title: input.title, script, videoModel: restricted.modelId },
      state: buildInitialWorkflowRunState(app, 'auto'), actorSnapshot: buildActorSnapshotFromAuth(actor),
    }]);
    let submissions = 0;
    const runner = new WorkflowAppRunner({
      store, listModels: async () => [restricted],
      llm: { planDramaAd: async () => normalizeParsedDramaPlan(output, input) },
      mediaJobs: {
        async submitGeneration() { submissions++; throw new Error('Unexpected paid job'); },
        async getJob() { throw new Error('unexpected poll'); },
        async cancelJob() { return {}; },
      },
    });
    await runner.tickOnce();
    await runner.tickOnce();
    assert.equal(submissions, 0);
    const failed = await store.getRun(actor, app.slug, run.runId);
    assert.match(failed?.errorMessage ?? '', /cannot render 6s clips/);
  });

  it('keeps program timing, speaker and original price even if the visual planner supplies different dialogue or captions', () => {
    const plan = normalizeParsedDramaPlan(output, input);
    assert.equal(plan.sourceTimeline, true);
    assert.deepEqual(plan.characters.map(ch => ch.name), ['卖家', '买家']);
    assert.equal(plan.continuityNote, output.continuityNote);
    const fallback = normalizeParsedDramaPlan({ ...output, continuityNote: undefined }, input);
    assert.match(fallback.continuityNote ?? '', /卖家.*买家/);
    assert.doesNotMatch(fallback.continuityNote ?? '', /旁白/);
    assert.deepEqual(plan.beats.map(beat => beat.durationSec), [6, 4]);
    assert.equal(plan.beats[0].dialogue, '卖家: 今天9.9元。\n买家: 真的？');
    assert.match(plan.srt, /今天9\.9元。/);
    assert.match(plan.srt, /00:00:06,100 --> 00:00:10,000\n抢完即止。/);
    assert.doesNotMatch(plan.srt, /wrong|买家|旁白|19\.9/);
    verifyDramaSourceTimeline(script, 6, plan.beats);
    for (const patch of [{ speaker: '买家' }, { text: '不要改价' }, { startSec: 3 }]) {
      const lines = plan.beats[0].lines!;
      const edited = { ...plan.beats[0], lines: [{ ...lines[0], ...patch }, ...lines.slice(1)] };
      assert.throws(() => verifyDramaSourceTimeline(script, 6, [edited, plan.beats[1]]), /mismatch/);
    }
    assert.throws(() => verifyDramaSourceTimeline(script, 6, plan.beats.slice(1)), /no longer matches/);
  });

  it('resumes a saved fixed-time plan without applying the new scheduling algorithm', () => {
    const script = '(1) 4s\nMina: It was a long way home from the forest, but we made it before dinner.';
    const old = planDramaScript(script, 6, 'legacy').shots.map((shot, i) => ({
      index: i + 1, durationSec: shot.durationSec, lines: shot.lines,
      dialogue: shot.lines.map((line) => `${line.speaker}: ${line.text}`).join('\n'),
    }));
    verifyDramaSourceTimeline(script, 6, old, 'legacy');
    assert.throws(() => verifyDramaSourceTimeline(script, 6, old, 'smart'), /mismatch|no longer matches/);
  });

  it('revalidates the saved first-generation smart schedule without applying the new ad cadence', () => {
    const old = planDramaScript(FAIRY_TALE_SCRIPT, 6, 'smart-v1').shots.map((shot, i) => ({
      index: i + 1, durationSec: shot.durationSec, lines: shot.lines,
      dialogue: shot.lines.map((line) => `${line.speaker}: ${line.text}`).join('\n'),
    }));
    assert.deepEqual(old.map(beat => beat.durationSec), [7, 6, 5, 6]);
    verifyDramaSourceTimeline(FAIRY_TALE_SCRIPT, 6, old, 'smart-v1');
    assert.throws(() => verifyDramaSourceTimeline(FAIRY_TALE_SCRIPT, 6, old, 'smart'), /mismatch|no longer matches/);
  });

  it('preserves all quoted short shots across generic planning and resume', () => {
    const source = Array.from({ length: 10 }, (_, i) =>
      'Alex: I brought a book for the library number ' + i + '.').join('\n');
    const preview = planDramaScript(source, 6, 'smart', 5);
    assert.ok(preview.shots.length > 6);
    const plan = normalizeParsedDramaPlan({
      characters: [{ name: 'Alex', wardrobe: 'Green sweater' }],
      beats: preview.shots.map((_, i) => ({ index: i + 1, camera: 'Follow Alex.' })),
    }, { ...input, script: source, timingMode: 'smart', maxClipSec: 5 });
    assert.equal(plan.maxClipSec, 5);
    assert.deepEqual(plan.beats.map(b => b.durationSec), preview.shots.map(s => s.durationSec));
    assert.ok(plan.beats.every(b => b.durationSec <= 5));
    verifyDramaSourceTimeline(source, 6, plan.beats, plan.timingMode, undefined, plan.maxClipSec, plan.voiceReadings);
  });

  it('keeps the director cast independent of scene cues, aliases and shared or off-camera lines', () => {
    const source = [
      '(1) 6s', 'From the corridor: Doors closing!', 'Alex and Sam: Wait!',
      '(2) 4s', 'Mia (VO): We made it.', 'Action: Mia steps inside and hugs them.',
    ].join('\n');
    const plan = normalizeParsedDramaPlan({
      characters: [
        { name: 'Alex Rivera', wardrobe: 'Red coat' },
        { name: 'Sam', wardrobe: 'Blue sweater' },
        { name: 'Mia', appearance: 'Curly hair' },
        { name: 'Narrator', appearance: 'Disembodied voice', voiceOnly: true },
      ],
      continuityNote: 'The station announcement is heard off camera. Alex Rivera, Sam and Mia share the lift.',
      beats: [
        { index: 1, camera: 'Track Alex and Sam rushing in.', voices: [
          { speaker: 'Station PA', delivery: 'off' }, { speaker: 'Alex Rivera and Sam', delivery: 'group' },
        ] },
        { index: 2, camera: 'Mia hugs them.', voices: [{ speaker: 'Mia', delivery: 'off' }] },
      ],
    }, { ...input, script: source });
    assert.deepEqual(plan.characters.map(ch => ch.name), ['Alex Rivera', 'Sam', 'Mia']);
    assert.doesNotMatch(plan.continuityNote!, /From the corridor|Narrator/);
    assert.deepEqual(plan.beats.map(beat => beat.durationSec), [6, 4]);
    assert.deepEqual(plan.beats.flatMap(beat => beat.lines!.map(line => line.text)),
      ['Doors closing!', 'Wait!', 'We made it.']);
    assert.deepEqual(plan.beats.flatMap(beat => beat.lines!.map(line => line.speaker)),
      ['Station PA', 'Alex Rivera and Sam', 'Mia']);
    assert.match(compileDramaAdVideoPrompt({ plan, shot: plan.beats[0] }), /Station PA \(V\.O\.\)/);
    verifyDramaSourceTimeline(source, 6, plan.beats, plan.timingMode, undefined, undefined, plan.voiceReadings);
  });

  it('rejects missing, extra or reversed directions and unusable character information before generating media', () => {
    for (const beats of [output.beats.slice(1), [...output.beats, output.beats[1]], [...output.beats].reverse()]) {
      assert.throws(() => normalizeParsedDramaPlan({ ...output, beats }, input), /scheduled shots|out-of-order/);
    }
    for (const characters of [[], null, [{ name: 'No description' }], [{ name: '旁白', appearance: '不可见', voiceOnly: true }]]) {
      assert.throws(() => normalizeParsedDramaPlan({ ...output, characters, turnaroundPrompt: '  ' }, input),
        /neither character descriptions nor a turnaround prompt/);
    }
  });

  it('preserves directed camera choices without keyword overrides', () => {
    const plan = { ...normalizeParsedDramaPlan(output, input), productProp: '手机、纸袋' };
    const shot = { ...plan.beats[0], camera: '手机屏幕特写', visualPrompt: '双手合拢' };
    const prompt = compileDramaAdVideoPrompt({ plan, shot, script });
    assert.match(prompt, /手机屏幕特写/);
    assert.doesNotMatch(prompt, /只见设备背面或侧边/);
    assert.match(prompt, /只用空手比划/);
    assert.match(prompt, /今天九点九元/);
    const other = compileDramaAdVideoPrompt({ plan, shot: plan.beats[1], script: '她提到了手机。' });
    assert.doesNotMatch(other, /设备拍法/);
    const silent = compileDramaAdVideoPrompt({
      plan: { ...plan, continuityNote: '', productProp: 'tablet' },
      shot: { durationSec: 4, dialogue: '', camera: 'A tablet in the left hand', visualPrompt: '' },
    });
    assert.match(silent, /A tablet in the left hand/);
    assert.doesNotMatch(silent, /Show only the device edge or back/);
    assert.doesNotMatch(silent, /Dialogue schedule/);
  });

  it('never silently truncates a spoken line at the generation prompt boundary', () => {
    const plan = normalizeParsedDramaPlan(output, input);
    assert.throws(() => compileDramaAdVideoPrompt({
      plan, shot: { ...plan.beats[0], visualPrompt: 'X'.repeat(20000) },
    }), /model limit/);
  });

  it('prices the actual number of clips and uses the whole-ad estimate only without a plan', () => {
    const preset = findDramaAdModelPreset('magi2');
    assert.equal(estimateDramaVideoUsd(preset, 5), 0.55);
    assert.equal(estimateDramaVideoUsd(preset), 0.64);
    assert.equal(estimateDramaVideoUsd(preset, 0), 0.64);
  });
});
