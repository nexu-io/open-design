import { reviewCommentsPrompt } from '../shared/review-comments.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cloudMcpCapabilities } from '../studio/src/motion/mcpCloudGuide.ts';
import { mcpCapabilities, mcpScenarios, platformExportExample, mcpBenefits, mcpReviewGuide, mcpFaq, mcpClientComparison } from '../studio/src/motion/mcpCapabilities.ts';
import { cloudMcpCapabilities, cloudMcpFaq } from '../studio/src/motion/mcpCloudGuide.ts';
import { assetNamingInstruction } from '../shared/asset-names.ts';
import { settledAudioInstruction } from '../shared/external-media-mcp.ts';
import { phase1Tools } from '../shared/phase1-tools.ts';
import { cloudPhase1Tools } from '../shared/cloud-phase1-tools.ts';
import { agentGuide, buildCloudIntegrationInfo, claudeDesktopManualConnection, integrationConfig, isIntegrationInfo, isStreamableHttpTransport, manualConnection, setupPrompt, supportsChatgptCloud, type IntegrationInfo } from '../shared/integration.ts';
import { imageFeaturePrompt } from '../shared/image-features.ts';
import { videoFeatureParameters, videoFeaturePrompt } from '../shared/video-features.ts';
import { findScenario, scenarioAgentPrompt, scenarioRecipeTools } from '../shared/scenarios.ts';
import { NON_ENGLISH_LOCALES } from '../studio/src/i18n/manifest.ts';

function loadMcpUiTranslations(): Record<string, Record<string, string>> {
  return Object.fromEntries(
    NON_ENGLISH_LOCALES.map(locale => [
      locale,
      JSON.parse(readFileSync(new URL(`../studio/src/i18n/mcp-ui/${locale}.json`, import.meta.url), 'utf8')),
    ]),
  );
}

test('MCP onboarding covers every public domain tool and scenarios only compose real tools', () => {
  const described = mcpCapabilities.flatMap(capability => [...capability.tools]);
  assert.deepEqual([...new Set(described)].sort(), phase1Tools.map(tool => tool.name).sort());
  for (const capability of mcpCapabilities) assert.equal(new Set(capability.tools).size, capability.tools.length);
});

test('Streamable HTTP /mcp integration info validates and configures all clients including ChatGPT Cloud', () => {
  const localHttp = buildCloudIntegrationInfo({
    publicOrigin: 'http://127.0.0.1:4173',
    version: '1.0.0',
    workspaceId: 'ws-dev',
    authMode: 'dev',
    tools: cloudPhase1Tools('http://127.0.0.1:4173'),
  });
  assert.equal(isIntegrationInfo(localHttp), true);
  assert.equal(localHttp.mcpProfile, 'phase1-cloud');
  assert.ok(!localHttp.tools.some(tool => tool.name.startsWith('opendesign_')));
  assert.deepEqual(localHttp.tools.filter(tool => tool.name.startsWith('openmotion_game_')).map(tool => tool.name), ['openmotion_game_community']);
  assert.equal(isStreamableHttpTransport(localHttp.transport), true);
  assert.equal(localHttp.transport.type === 'streamable-http' && localHttp.transport.url, 'http://127.0.0.1:4173/mcp');
  assert.equal(supportsChatgptCloud(localHttp), false);
  assert.throws(() => integrationConfig(localHttp, 'chatgpt'), /HTTPS/);
  assert.match(manualConnection(localHttp, 'codex', 'en'), /codex mcp add openmotion --url 'http:\/\/127\.0\.0\.1:4173\/mcp'/);
  assert.match(manualConnection(localHttp, 'claude', 'en'), /claude mcp add --transport http --scope user openmotion 'http:\/\/127\.0\.0\.1:4173\/mcp'/);
  assert.match(claudeDesktopManualConnection(localHttp, 'en'), /public HTTPS Streamable HTTP URL/);
  assert.match(integrationConfig(localHttp, 'mcp').text, /"type": "http"/);
  assert.match(integrationConfig(localHttp, 'deepseek').text, /transport: streamable-http/);
  assert.doesNotMatch(setupPrompt(localHttp, 'codex', 'en'), /docker exec -i/);
  assert.match(setupPrompt(localHttp, 'codex', 'en'), /upload_ticket/);
  assert.match(setupPrompt(localHttp, 'codex', 'en'), /Wait for my creative brief/);
  assert.doesNotMatch(setupPrompt(localHttp, 'codex', 'en', undefined, { waitForBrief: false }), /Wait for my creative brief/);

  const cloudHttps = buildCloudIntegrationInfo({
    publicOrigin: 'https://app.open-design.ai',
    version: '1.0.0',
    workspaceId: 'ws-prod',
    authMode: 'oidc',
    oauth2Enabled: true,
    patEnabled: true,
    tools: cloudPhase1Tools('https://app.open-design.ai'),
  });
  assert.equal(isIntegrationInfo(cloudHttps), true);
  assert.equal(supportsChatgptCloud(cloudHttps), true);
  const chatgptCfg = integrationConfig(cloudHttps, 'chatgpt');
  assert.equal(chatgptCfg.filename, 'openmotion-chatgpt.json');
  assert.match(chatgptCfg.text, /"authentication": "oauth2"/);
  assert.match(chatgptCfg.text, /https:\/\/app\.open-design\.ai\/mcp/);
  assert.match(manualConnection(cloudHttps, 'chatgpt', 'en'), /OAuth 2\.1/);
  assert.match(claudeDesktopManualConnection(cloudHttps, 'en'), /Settings -> Connectors -> Add custom connector/);
  assert.match(claudeDesktopManualConnection(cloudHttps, 'en'), /https:\/\/app\.open-design\.ai\/mcp/);
});

test('every capability and benefit has a real shared icon', () => {
  const sprite = readFileSync(new URL('../packages/design-system/icons.svg', import.meta.url), 'utf8');
  for (const { icon } of [...mcpCapabilities, ...mcpScenarios, ...mcpBenefits]) assert.ok(sprite.includes(`id="ri-${icon}"`), icon);
});

test('review comments and their handbook scenario are localized across all interface languages', () => {
  const translations = JSON.parse(readFileSync(new URL('../studio/src/i18n/review-ui.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(translations).length, 10);
  const keys = Object.keys(translations['zh-CN']).sort();
  const scenario = mcpScenarios.find(item => item.id === 'review-comments')!;
  for (const [language, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    assert.deepEqual(Object.keys(values).sort(), keys, language);
    for (const key of [scenario.title, scenario.description, 'Review data and Agent actions', ...mcpReviewGuide.flat(), ...keys]) assert.ok(values[key]?.trim(), `${language}: ${key}`);
    assert.equal(values.Open, undefined, 'Review status must not override the general Open action');
  }
});

test('handbook scenarios compose public tools and keep their copyable instructions aligned', () => {
  const names = new Set(phase1Tools.map(tool => tool.name));
  for (const scenario of mcpScenarios) {
    assert.ok(scenario.title && scenario.description);
    if (scenario.id === 'review-comments') assert.equal(scenario.prompt, reviewCommentsPrompt());
    if (scenario.id === 'asset-naming') assert.equal(scenario.prompt, assetNamingInstruction);
    for (const tool of scenario.tools) {
      assert.ok(names.has(tool), tool);
      assert.ok((scenario.id === 'platform-export' ? platformExportExample('en') : scenario.prompt).includes(tool), tool);
    }
  }
});

test('guide-draft handoff is discoverable and translated with its actual recovery boundaries', () => {
  const scenario = mcpScenarios.find(item => item.id === 'template-guide')!;
  assert.match(scenario.prompt, /guideDraft.*stable requestId/);
  assert.match(scenario.prompt, /applied=false.*new requestId.*unknown outcomes/);
  assert.match(scenario.prompt, /not a reconstruction of the reference film/);
  const translations = loadMcpUiTranslations();
  for (const [locale, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const text of [scenario.title, scenario.description, scenario.prompt]) assert.ok(values[text]?.trim(), locale + ': ' + text);
  }
  const shared = readFileSync(new URL('../shared/integration.ts', import.meta.url), 'utf8');
  assert.match(shared, /\$\{templateGuideContinuationInstruction\}/);
  const templateSkill = readFileSync(new URL('../skills/openmotion-video/workflows/template-to-video.md', import.meta.url), 'utf8');
  const reference = readFileSync(new URL('../skills/openmotion-video/references/shared/templates.md', import.meta.url), 'utf8');
  assert.match(templateSkill, /guideDraft.*narrow exception/);
  assert.match(reference, /guideDraft.*projectType|projectType.*guideDraft/s);
  assert.match(reference, /applied=false.*unknown outcomes/s);
});

test('reference-image and audio guidance is translated in every interface language', () => {
  const translations = loadMcpUiTranslations();
  for (const locale of Object.values(translations) as Record<string, string>[]) {
    for (const [question, answer] of mcpFaq.slice(0, 2)) { assert.ok(locale[question]); assert.ok(locale[answer]); }
  }
  const refAnswer = mcpFaq.find(([question]) => question === 'Can I generate from a reference image?')![1];
  assert.match(refAnswer, /OpenDesign Cloud and account video models with first-frame support can animate one image/);
  assert.match(refAnswer, /30 MiB/);
  const mediaTool = phase1Tools.find(tool => tool.name === 'openmotion_media_use')!;
  assert.match(mediaTool.description, /30 MiB for OpenDesign account\/Cloud.*20 MB/);
  assert.match((mediaTool.inputSchema.properties as Record<string, { description: string }>).referenceAsset.description, /30 MiB for OpenDesign account\/Cloud.*20 MB/);
});

test('connection guidance exposes the maintained media workflow without asking for credentials', () => {
  const info: IntegrationInfo = { name: 'OpenMotion', version: '1.0.0', dataDirectory: '/fixture/data', previewUrl: 'http://127.0.0.1:4567', tools: phase1Tools,
    transport: { type: 'stdio', command: 'node', args: ['/fixture/mcp.ts'], cwd: '/fixture', env: { APP_DATA_DIR: '/fixture/data' } } };
  const guide = agentGuide(info, 'codex');
  assert.ok(guide.includes(settledAudioInstruction));
  const v2Info: IntegrationInfo = { ...info, kernelMode: 'v2', mcpProfile: 'opendesign', tools: [{ name: 'opendesign_discover', description: 'Discover the workspace' }] };
  for (const text of [agentGuide(v2Info, 'codex'), setupPrompt(v2Info, 'codex', 'en')]) {
    assert.match(text, /opendesign_discover\(target="workspace"\)/);
    assert.doesNotMatch(text, /openmotion_get_project|openmotion_game_create/);
  }
  assert.ok(guide.includes(reviewCommentsPrompt({ dataDirectory: info.dataDirectory, previewUrl: info.previewUrl })));
  for (const operation of ['openmotion_capability_discover', 'openmotion_capability_run', 'openmotion_job_manage', 'openmotion_asset_manage', 'openmotion_media_use', 'inspect', 'reference', 'models', 'schema', 'generate', 'status', 'cancel', 'requestId', 'jobId']) assert.ok(guide.includes(operation), operation);
  const profiles = JSON.parse(readFileSync(new URL('../shared/mcp-profiles.json', import.meta.url), 'utf8'));
  for (const profile of ['phase1', 'phase1-cloud']) {
    assert.ok(profiles[profile].instructions.includes(settledAudioInstruction), profile);
  }
  for (const metaTool of ['openmotion_capability_discover', 'openmotion_capability_run', 'openmotion_job_manage', 'openmotion_asset_manage']) {
    assert.ok(profiles.phase1.instructions.includes(metaTool), `phase1.instructions: ${metaTool}`);
  }
  assert.doesNotMatch(guide, /不公开生成/);
  assert.match(guide, /Keep credentials in Settings/);
  assert.match(guide, /openmotion_assets_use generate/);
  for (const scenarioToken of ['action=scenario', 'add_pool', 'recordIteration=true', 'link_design', 'link_motion']) {
    assert.ok(guide.includes(scenarioToken), scenarioToken);
  }
});

test('media example preserves setup and task continuation across supported languages', async () => {
  const media = mcpCapabilities.find(capability => capability.id === 'media')!;
  const translations = loadMcpUiTranslations();
  const cloud = cloudMcpCapabilities.find(capability => capability.id === 'media')!;
  assert.match(media.prompt, /not-included.*entitledModelIds or capabilities.*live model for the requested modality.*no upgrade entry.*continue/);
  assert.match(media.prompt, /Only if .*no matching live entitlement.*upgrade.url/);
  assert.doesNotMatch(cloud.prompt, /entitledModelIds or capabilities|no upgrade entry|upgrade.url|settingsHandoff/);
  for (const { prompt } of [media, cloud]) {
    assert.match(prompt, /may incur charges.*required paid generation consent before submitting/);
    assert.doesNotMatch(prompt, /Free and Go do not include/);
    for (const [locale, messages] of Object.entries(translations)) {
      const required = prompt === cloud.prompt
        ? ['action=models', 'source=live', 'capabilities.available', 'entry=agent_media_upgrade_go', 'entry=agent_media_upgrade_free']
        : ['upgrade.url', 'settingsHandoff'];
      for (const token of ['not-included', 'entitledModelIds', 'capabilities', 'inspect', ...required]) {
        assert.ok(messages[prompt]?.includes(token), `${locale}: ${token}`);
      }
    }
  }
  assert.match(media.prompt, /Plus or above/);
  assert.match(media.prompt, /settingsHandoff from inspect.*page handoff/);
  assert.match(media.prompt, /not-included.*openmotion_open_preview with target=providers and entry=agent_media_upgrade_go for Go or entry=agent_media_upgrade_free for Free/);
  assert.match(media.prompt, /Continue model discovery.*included or signed-in unknown.*another usable provider/);
  assert.match(media.prompt, /entry=agent_media_signed_out.*Sign in with OpenDesign directly/);
  assert.match(media.prompt, /Upgrade to Plus directly on the opened OpenDesign page/);
  assert.match(media.prompt, /entry=agent_media_key_rejected.*entry=agent_media_handbook only if no specific reason applies/);
  assert.doesNotMatch(media.prompt, /Settings > Account|Subscription & usage/);
  assert.match(media.prompt, /mediaEntitlement/);
  assert.match(media.prompt, /OpenDesign Cloud/);
  assert.match(media.prompt, /target=providers/);
  assert.match(media.prompt, /confirm after setup/);
  assert.match(media.prompt, /inspect again/);
  assert.match(media.prompt, /original request/);
  const chinesePrompt = translations['zh-CN'][media.prompt];
  assert.match(chinesePrompt, /agent_media_upgrade_go.*agent_media_upgrade_free.*升级到 Plus.*agent_media_signed_out.*使用 OpenDesign 登录.*agent_media_key_rejected.*agent_media_handbook/);
  for (const [locale, messages] of Object.entries(translations) as [string, Record<string, string>][]) {
    const prompt = messages[media.prompt];
    for (const token of ['entry=agent_media_upgrade_go', 'entry=agent_media_upgrade_free']) {
      assert.ok(prompt?.includes(token), `${locale}: ${token}`);
    }
  }
  const skill = readFileSync(new URL('../skills/openmotion-media/SKILL.md', import.meta.url), 'utf8');
  const setupLink = skill.match(/\[Discovery and setup\]\(([^)]+)\)/);
  assert.ok(setupLink, 'Media entry must expose provider setup');
  const setup = readFileSync(new URL(setupLink[1], new URL('../skills/openmotion-media/SKILL.md', import.meta.url)), 'utf8');
  assert.match(setup, /target: "providers"/);
  assert.match(setup, /## Media handbook handoff/);
  assert.match(setup, /settingsHandoff.*openmotion_open_preview.*target: "providers".*page handoff/);
  assert.match(setup, /signed-in account.*available: true.*unknown/);
  assert.match(setup, /not-included.*entitledModelIds.*requested modality.*without asking to upgrade/);
  assert.match(setup, /not-included.*agent_media_upgrade_go.*agent_media_upgrade_free.*Upgrade to Plus.*directly/);
  assert.match(setup, /first present it as a clickable.*Upgrade to Plus \/ 升级到 Plus/);
  assert.match(setup, /confirms payment.*inspect again.*original request/);
  assert.match(setup, /MCP handbook media-generation example/);
  assert.match(setup, /read-only `inspect`/);
  assert.match(skill, /MCP handbook example \| \[Discovery and setup\]/);
});

test('asset naming scenario is localized in all eleven interface languages', () => {
  const translations = loadMcpUiTranslations();
  const scenario = mcpScenarios.find(item => item.id === 'asset-naming')!;
  for (const locale of Object.values(translations) as Record<string, string>[]) {
    for (const message of [scenario.title, scenario.description, scenario.prompt]) assert.ok(locale[message], message);
  }
});

test('final-video selection and recovery are localized throughout the handbook', () => {
  const answer = mcpFaq.find(([question]) => question === 'What if the final video cannot load?')![1];
  const matrix = mcpClientComparison.find(([capability]) => capability === 'Inline template cards and final video')!;
  const translations = loadMcpUiTranslations();
  assert.match(answer, /Codex normally shows it in the final reply/);
  assert.match(answer, /never both for the same video/);
  assert.match(answer, /without rendering again/);
  for (const [language, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [answer, matrix[1], matrix[2]]) {
      assert.ok(values[key]?.trim(), `${language}: missing final-video guidance`);
      assert.notEqual(values[key], key, `${language}: English fallback`);
    }
  }
});


test('canvas and caption controls expose atomic operations and an actionable handbook example', () => {
  const capability = mcpCapabilities.find(item => item.id === 'canvas-captions')!;
  assert.match(capability.prompt, /openmotion_edit_project.*canvas=/);
  assert.match(capability.prompt, /caption_toggle/);
  assert.match(capability.prompt, /stable requestId/);
  assert.match(capability.description, /Locked tracks.*Conflicts.*without automatic subject detection/);
  const schema = phase1Tools.find(tool => tool.name === 'openmotion_edit_project')!.inputSchema;
  assert.ok(schema.properties.canvas); assert.ok(!schema.required.includes('files'));
  const translations = JSON.parse(readFileSync(new URL('../studio/src/i18n/canvas-ui.json', import.meta.url), 'utf8'));
  for (const [language, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [capability.title, capability.description, capability.prompt]) assert.ok(values[key]?.trim() && values[key] !== key, `${language}: missing canvas guidance`);
  }
});

test('fullscreen guidance distinguishes browser presentation from an Agent project operation', () => {
  const capability = mcpCapabilities.find(item => item.id === 'fullscreen')!;
  assert.deepEqual(capability.tools, ['openmotion_open_preview']);
  assert.match(capability.description, /Embedded hosts may block/); assert.match(capability.prompt, /do not render or edit/);
  const translations = JSON.parse(readFileSync(new URL('../studio/src/i18n/fullscreen-ui.json', import.meta.url), 'utf8'));
  for (const [language, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [capability.title, capability.description, capability.prompt]) assert.ok(values[key]?.trim() && values[key] !== key, `${language}: missing fullscreen guidance`);
  }
});


test('timeline hover inspection remains a localized, non-mutating preview scenario', () => {
  const capability = mcpCapabilities.find(item => item.id === 'timeline-hover')!;
  assert.deepEqual(capability.tools, ['openmotion_open_preview']);
  assert.match(capability.description, /Pause playback.*Click the ruler.*if loading fails/);
  assert.match(capability.prompt, /Preserve the source and selection; do not export or generate media/);
  const translations = JSON.parse(readFileSync(new URL('../studio/src/i18n/timeline-hover-ui.json', import.meta.url), 'utf8'));
  for (const [language, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [capability.title, capability.description, capability.prompt]) assert.ok(values[key]?.trim() && values[key] !== key, `${language}: missing hover guidance`);
  }
});

test('image feature handbook scenarios cover background removal, relight and image blend with limits and recovery', () => {
  const translations = loadMcpUiTranslations();
  const removeBg = mcpScenarios.find(item => item.id === 'image-remove-background')!;
  const relight = mcpScenarios.find(item => item.id === 'image-relight')!;
  const blend = mcpScenarios.find(item => item.id === 'image-blend')!;
  assert.ok(removeBg.prompt.includes(imageFeaturePrompt('remove-background', '')));
  assert.match(removeBg.prompt, /"background":"transparent"/);
  assert.match(removeBg.prompt, /gpt-image-2\.6-sunburst/);
  assert.ok(relight.prompt.includes(imageFeaturePrompt('relight', 'Keep the logo sharp.', { direction: 'left', temperature: 'warm', mood: 'golden-hour' })));
  assert.match(relight.prompt, /seedream-5\.5/);
  assert.ok(blend.prompt.includes(imageFeaturePrompt('image-blend', 'Place the speaker from Image 1 onto the wooden table in Image 2, matching the warm daylight and natural shadows.')));
  assert.match(blend.prompt, /exclude 1-reference-only models/);
  for (const scenario of [removeBg, relight, blend]) {
    assert.match(scenario.prompt, /target=providers/);
    assert.match(scenario.prompt, /action=resume/);
    assert.match(scenario.prompt, /30 MiB/);
    for (const locale of Object.values(translations) as Record<string, string>[]) {
      assert.ok(locale[scenario.title]?.trim());
      assert.ok(locale[scenario.description]?.trim());
    }
  }
});

test('video feature handbook scenarios cover camera control and multi-shot with limits and recovery', () => {
  const translations = loadMcpUiTranslations();
  const camera = mcpScenarios.find(item => item.id === 'video-camera-control')!;
  const multiShot = mcpScenarios.find(item => item.id === 'video-multi-shot')!;
  assert.ok(camera.prompt.includes(videoFeaturePrompt('camera-control', 'A vintage camera on dark stone with warm rim lighting.', { movement: 'orbit', pace: 'slow' })));
  assert.ok(multiShot.prompt.includes(videoFeaturePrompt('multi-shot', 'An astronaut crossing a silver lunar ridge.', { shots: '3', style: 'narrative' })));
  assert.ok(multiShot.prompt.includes(JSON.stringify(videoFeatureParameters('multi-shot', { provider: 'opendesign', modelId: 'doubao-seedance-2-5-260628' }))));
  for (const scenario of [camera, multiShot]) {
    assert.match(scenario.prompt, /target=providers/);
    assert.match(scenario.prompt, /30 MiB/);
    assert.match(scenario.prompt, /omit fixed ratio/i);
    for (const locale of Object.values(translations) as Record<string, string>[]) {
      assert.ok(locale[scenario.title]?.trim());
      assert.ok(locale[scenario.description]?.trim());
    }
  }
});

test('Workflows capability, Black Friday recipe and design asset embedding stay aligned and localized', () => {
  const translations = loadMcpUiTranslations();
  const capability = mcpCapabilities.find(item => item.id === 'scenario-workflows')!;
  const blackFriday = mcpScenarios.find(item => item.id === 'scenario-black-friday')!;
  const writeback = mcpScenarios.find(item => item.id === 'scenario-agent-writeback')!;
  const embedAssets = mcpScenarios.find(item => item.id === 'design-embed-assets')!;
  const writebackFaq = mcpFaq.find(([question]) => question === 'How does my Agent run a workflow and save results to Assets?')!;

  assert.ok(capability);
  assert.equal(capability.title, 'Run a workflow end to end');
  assert.deepEqual([...capability.tools], ['openmotion_assets_use', 'openmotion_design_edit', 'openmotion_design_project']);
  assert.match(capability.prompt, /openmotion_get_skill/);
  assert.match(capability.prompt, /openmotion:\/\/workflow\/\*/);
  for (const tool of capability.tools) assert.ok(capability.prompt.includes(tool), tool);
  assert.equal(blackFriday.title, 'Run the promo campaign workflow');
  assert.equal(blackFriday.prompt, scenarioAgentPrompt(findScenario('black-friday')!));
  assert.deepEqual([...blackFriday.tools], [...scenarioRecipeTools]);
  for (const tool of scenarioRecipeTools) assert.ok(blackFriday.prompt.includes(tool), tool);
  assert.ok(writeback);
  assert.equal(writeback.title, 'Run a workflow and save back to Assets');
  assert.deepEqual([...writeback.tools], [...scenarioRecipeTools]);
  assert.match(writeback.prompt, /recordIteration=true/);
  assert.match(writeback.prompt, /openmotion_get_skill/);
  for (const tool of scenarioRecipeTools) assert.ok(writeback.prompt.includes(tool), tool);
  assert.ok(writebackFaq);
  assert.match(writebackFaq[1], /Copy for Agent/);
  assert.match(writebackFaq[1], /Copy MCP prompt/);
  assert.match(writebackFaq[1], /openmotion_get_skill/);
  assert.match(writebackFaq[1], /action=scenario/);
  assert.match(writebackFaq[1], /recordIteration=true/);
  assert.match(writebackFaq[1], /Sync/);
  assert.deepEqual([...embedAssets.tools], ['openmotion_assets_use', 'openmotion_design_edit']);
  assert.ok(embedAssets.prompt.includes('openmotion_assets_use'));
  assert.ok(embedAssets.prompt.includes('openmotion_design_edit'));
  assert.ok(embedAssets.prompt.includes('import_asset'));

  for (const [locale, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [
      capability.title, capability.description, capability.prompt,
      blackFriday.title, blackFriday.description,
      writeback.title, writeback.description, writeback.prompt,
      writebackFaq[0], writebackFaq[1],
      embedAssets.title, embedAssets.description, embedAssets.prompt,
    ]) {
      assert.ok(values[key]?.trim(), `${locale}: missing ${key}`);
      assert.notEqual(values[key], key, `${locale}: untranslated ${key}`);
    }
  }
});

test('library handbook capability documents single maxEdge and batch contact-sheet read modes', () => {
  const library = mcpCapabilities.find(item => item.id === 'library')!;
  assert.match(library.prompt, /action=read.*maxEdge 128–1024/);
  assert.match(library.prompt, /contact sheet.*action=read items=/);
});

test('MCP recovery instructions distinguish settled Cloud audio from interrupted tasks and pending saves', () => {
  assert.match(settledAudioInstruction, /failed or cancelled Cloud audio task with audio_outcome_unknown and no pending save is terminal/);
  assert.match(settledAudioInstruction, /remoteTerminal=true.*retryable=false/);
  assert.match(settledAudioInstruction, /do not resume or poll it again/i);
  assert.match(settledAudioInstruction, /resume.*409.*Studio no longer offers .*Check original task/);
  assert.match(settledAudioInstruction, /MCP.*HTTP 200.*isError=true.*structuredContent\.error\.status=409/);
  assert.match(settledAudioInstruction, /direct API.*HTTP 409/);
  const reference = readFileSync(new URL('../docs/mcp-phase1-tools.md', import.meta.url), 'utf8');
  assert.ok(reference.replaceAll('`', '').includes(settledAudioInstruction));
  for (const tools of [phase1Tools, cloudPhase1Tools()]) {
    for (const name of ['openmotion_assets', 'openmotion_assets_use', 'openmotion_media_use']) {
      const { description } = tools.find(tool => tool.name === name)!;
      assert.match(description, /resume.*original jobId.*stable requestId.*eligible.*remoteId/);
      assert.match(description, /retry_save.*savePending|savePending.*retry_save/);
      assert.ok(description.includes(settledAudioInstruction), name);
    }
  }
});

test('both library examples and FAQs explain settled Cloud audio in every MCP locale', () => {
  const translations = loadMcpUiTranslations();
  for (const [capabilities, faq] of [[cloudMcpCapabilities, cloudMcpFaq], [mcpCapabilities, mcpFaq]] as const) {
    const library = capabilities.find(item => item.id === 'library')!;
    const [question, answer] = faq.find(([q]) => q === 'Can I resume a Cloud audio task with an unknown result?')!;
    assert.match(library.prompt, /action=resume.*original jobId.*stable requestId/);
    assert.match(answer, /savePending.*retry_save/);
    const messages = [library.description, library.prompt, answer];
    for (const key of messages) assert.ok(key.includes(settledAudioInstruction));
    for (const [locale, values] of Object.entries(translations)) {
      assert.ok(values[question]?.trim(), locale);
      for (const key of messages) {
        for (const token of ['audio_outcome_unknown', 'remoteTerminal=true', 'retryable=false', 'HTTP 200', 'isError=true', 'structuredContent.error.status=409', 'HTTP 409']) {
          assert.ok(values[key]?.includes(token), locale + ' missing ' + token);
        }
      }
    }
  }
});

test('capability-center handbook documents live sound-effects, 3d-asset (.glb), and 3d-world capabilities with spend approval and requestId resumption', () => {
  const center = mcpCapabilities.find(item => item.id === 'capability-center')!;
  assert.match(center.description, /sound effects/i);
  assert.match(center.description, /\.glb/);
  assert.match(center.description, /3D worlds/i);
  assert.match(center.prompt, /sound-effects.*3d-asset.*3d-world/);
  assert.match(center.prompt, /requiresExplicitApproval/);
  assert.match(center.prompt, /reuse the identical requestId/);
  assert.match(center.prompt, /return \{asset, version, mediaUrl, result\} directly/);

  const spatial = mcpScenarios.find(item => item.id === 'spatial-scene')!;
  assert.match(spatial.description, /3d-asset and 3d-world/);
  assert.doesNotMatch(spatial.description, /does not support direct generation/i);

  const sfx = mcpScenarios.find(item => item.id === 'sound-effects-generate')!;
  assert.ok(sfx);
  assert.match(sfx.description, /provider balance/i);
  assert.doesNotMatch(sfx.description, /spend confirmation/i);
  assert.match(sfx.prompt, /action=models modality=audio/);
  assert.match(sfx.prompt, /capabilityId="sound-effects"/);
  assert.match(sfx.prompt, /parameters\.duration_seconds/);
  assert.match(sfx.prompt, /prompt_influence/);
  assert.match(sfx.prompt, /stable requestId/);

  const asset3d = mcpScenarios.find(item => item.id === 'asset-3d-generate')!;
  assert.ok(asset3d);
  assert.match(asset3d.description, /\.glb/);
  assert.match(asset3d.description, /1 reference image for 3d-asset image_to_model\/rig.*2–4.*multiview_to_model/);
  assert.ok(!(asset3d.tools as readonly string[]).includes('openmotion_job_manage'));
  assert.doesNotMatch(asset3d.prompt, /openmotion_job_manage/);
  assert.match(asset3d.prompt, /capabilityId="3d-asset"/);
  assert.match(asset3d.prompt, /mediaUrl, result\.boneNames and result\.rigTaskId/);
  assert.match(asset3d.prompt, /reuse the identical requestId only if the client call itself timed out/);

  const faq = mcpFaq.find(([question]) => question === 'Can I generate 3D meshes (.glb), 3D worlds and sound effects via MCP?');
  assert.ok(faq);
  assert.match(faq![1], /tripo-3\.0/);
  assert.match(faq![1], /worldlabs-atlas/);
  assert.match(faq![1], /elevenlabs-sound-v3/);
  assert.match(faq![1], /requestId/);
});

test('export handbook localizes the guarded recovery example', () => {
  const entry = mcpCapabilities.find(item => item.id === 'export')!;
  assert.match(entry.prompt, /compare exportJob\.error with any lintFindings and the source/);
  assert.match(entry.prompt, /diagnostics are unavailable, use the original error/);
  assert.match(entry.prompt, /expectedRevision and expectedVersionId/);
  assert.match(entry.prompt, /Retry once .*new requestId/);
  const translations = loadMcpUiTranslations();
  for (const locale of Object.values(translations) as Record<string, string>[]) {
    assert.ok(locale[entry.description]);
    assert.match(locale[entry.prompt], /openmotion_edit_project .*expectedRevision, expectedVersionId/);
  }
});

test('cloud Streamable HTTP guidance describes cloud media import and deferred operations', () => {
  const cloudInfo = buildCloudIntegrationInfo({
    publicOrigin: 'https://app.open-design.ai',
    version: '1.0.0',
    workspaceId: 'ws-1',
    authMode: 'oidc',
    tools: [{ name: 'openmotion_get_project', description: 'Read a workspace project.' }],
  });
  const cloudGuide = agentGuide(cloudInfo, 'codex');
  assert.ok(cloudGuide.includes(settledAudioInstruction));
  const grantPolicy = cloudGuide.split('\n').find(line => line.includes('requireSignupGrant=true'))!;
  assert.doesNotMatch(cloudGuide, /yellow flower/i);
  for (const token of ['action=inspect', 'eligible model', 'user', 'once', 'unique requestId', 'same jobId', 'signupImageCredit', 'pricing', 'signup_grant_restricted', 'retryable=false', 'allowed', 'defaultValue', 'new requestId']) {
    assert.ok(grantPolicy.includes(token), token);
  }
  assert.ok(cloudGuide.includes(reviewCommentsPrompt({ dataDirectory: cloudInfo.dataDirectory, previewUrl: cloudInfo.previewUrl })));
  for (const token of [
    'https://app.open-design.ai/mcp',
    'prepare_upload',
    'upload_ticket',
    'library_asset',
    'OpenDesign Cloud models',
    'openmotion_media_use',
    'openmotion_assets_use generate',
    'FEATURE_DEFERRED_P2',
    'action=scenario',
    'Game project authoring and playtesting',
  ]) {
    assert.ok(cloudGuide.includes(token), token);
  }
  assert.doesNotMatch(cloudGuide, /openmotion_game_create|action=batch|action=trigger/);
});

test('MCP handbook documents Codex bounded pause, cross-host opt-in, and recovery guidance', () => {
  const faq = mcpFaq.find(([question]) => question === 'When is local Codex image generation paused or skipped across hosts, and how do I recover?');
  assert.ok(faq, 'Codex pause and cross-host opt-in FAQ should be present');
  const answer = faq![1];
  assert.match(answer, /providers\.codex\.enabled=true/);
  assert.match(answer, /model="codex:image-generation"/);
  assert.match(answer, /CODEX_IMAGE_CIRCUIT_OPEN/);
  assert.match(answer, /codex_proxy_auth_required, codex_auth_required, codex_forbidden or codex_tool_unsupported/);
  assert.match(answer, /codex_network_error or codex_sandbox_error/);
  assert.match(answer, /codexRecovery/);
  assert.match(answer, /openmotion_media_use action=inspect/);
  assert.match(answer, /openmotion_job_manage \/ openmotion_assets_use action=status/);
  assert.match(answer, /openmotion_capability_run/);
  assert.match(answer, /retry_save/);
  assert.match(answer, /recheck or save providers in Model providers/i);
});

test('Design Studio handbook documents applying a catalog design system with expectedRevision and returned revision', () => {
  const translations = loadMcpUiTranslations();
  const scenario = mcpScenarios.find(item => item.id === 'design-apply-system')!;
  assert.ok(scenario, 'design-apply-system handbook scenario should exist');
  assert.deepEqual([...scenario.tools], ['openmotion_design_catalog', 'openmotion_design_project', 'openmotion_design_edit']);
  assert.match(scenario.prompt, /apply_design_system/);
  assert.match(scenario.prompt, /design-system:<id>/);
  assert.match(scenario.prompt, /expectedRevision/);
  assert.match(scenario.prompt, /returned revision/);
  for (const [locale, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [scenario.title, scenario.description]) {
      assert.ok(values[key]?.trim(), `${locale}: missing ${key}`);
      assert.notEqual(values[key], key, `${locale}: untranslated ${key}`);
    }
  }
});

test('signup credit instructions use the hosted grant-only option and cover recovery in every locale', () => {
  const scenario = mcpScenarios.find(item => item.id === 'signup-credit')!;
  assert.match(scenario.prompt, /Generate one yellow flower/);
  assert.match(scenario.description, /requireSignupGrant is omitted/);
  assert.match(scenario.prompt, /signup_grant_restricted before enqueue, no job exists. Do not poll/);
  assert.match(scenario.prompt, /retryable=false.*quality or size.*new requestId/);
  const assets = cloudPhase1Tools('https://example.test').find(tool => tool.name === 'openmotion_assets_use')!;
  assert.ok(JSON.stringify(assets.inputSchema).includes('requireSignupGrant'));
  for (const values of Object.values(loadMcpUiTranslations())) {
    assert.ok(values[scenario.title] && values[scenario.description]);
    for (const token of ['action=inspect', 'requireSignupGrant=true', 'requestId', 'jobId', 'signupImageCredit', 'signup_grant_restricted', 'retryable=false', 'allowed', 'defaultValue', 'quality', 'size']) {
      assert.ok(values[scenario.prompt]?.includes(token), token);
    }
  }
});

test('hosted MCP pricing is discoverable and the localized example only requests a quote', async () => {
  const { hostedMediaQuote } = await import('../studio/src/motion/mcpCapabilities.ts');
  const { renderCloudInstallGuide } = await import('../src/services/cloud-onboarding.ts');
  const options = { product: 'opengame', publicOrigin: 'https://game.example.test' } as const;
  const info = buildCloudIntegrationInfo({ ...options, authMode: 'oidc', version: '1', tools: [] });
  const install = await renderCloudInstallGuide({ ...options, runtimeRoot: '.' });
  assert.match(install, /action=estimate/);
  assert.ok(agentGuide(info, 'codex').includes(hostedMediaQuote.prompt));
  assert.match(info.tools.find(tool => tool.name === 'openmotion_media_use')!.description, /quote_unavailable/);
  const locales = JSON.parse(readFileSync(new URL('../studio/src/i18n/mcp-migration-ui.json', import.meta.url), 'utf8'));
  for (const locale of NON_ENGLISH_LOCALES) {
    const strings = locales[locale];
    assert.ok(strings[hostedMediaQuote.title]);
    assert.match(strings[hostedMediaQuote.prompt], /action=models.*action=estimate/);
    assert.doesNotMatch(strings[hostedMediaQuote.prompt], /action=generate/);
    assert.match(strings[hostedMediaQuote.help], /media:generate/);
  }
});

test('hosted media instructions require a fresh price and consent before paid generation', async () => {
  const { renderCloudInstallGuide } = await import('../src/services/cloud-onboarding.ts');
  const options = { product: 'opengame', publicOrigin: 'https://game.example.test' } as const;
  const info = buildCloudIntegrationInfo({ ...options, authMode: 'oidc', version: '1', tools: [] });
  const install = await renderCloudInstallGuide({ ...options, runtimeRoot: '.' });
  const guide = agentGuide(info, 'codex').split('## Cloud Asset Import')[1];
  for (const instructions of [
    ...info.tools.filter(tool => ['openmotion_media_use', 'openmotion_assets_use'].includes(tool.name)).map(tool => tool.description),
    install, guide,
  ]) {
    assert.match(instructions, /action=estimate.*show the price.*wait for.*approval/i);
    assert.match(instructions, /requote.*expir.*settings change/i);
    assert.match(instructions, /quote_unavailable.*tell the user.*free.*stop/i);
  }
  assert.match(install, /action=models.*action=estimate.*approval.*action=generate/s);
  assert.match(guide, /models.*action=estimate.*approval.*openmotion_assets_use generate/s);
});

test('hosted MCP documents its own one-output limit', () => {
  const text = readFileSync(new URL('../docs/mcp-phase1-tools.md', import.meta.url), 'utf8');
  assert.match(text, /hosted MCP.*one output.*quote_unavailable/i);
  assert.doesNotMatch(text, /pricing service supports one output/);
});

test('hosted setup instructions wait for the brief and price approval', () => {
  const info = buildCloudIntegrationInfo({ product: 'opengame', publicOrigin: 'https://game.example.test', authMode: 'oidc', version: '1', tools: [] });
  for (const locale of ['en', 'zh-CN'] as const) {
    assert.match(setupPrompt(info, 'codex', locale), /action=models.*action=estimate.*quote_unavailable/s);
  }
});

test('hosted MCP describes image upload actions, recovery and a localized starter', async () => {
  const { hostedImageUpload } = await import('../studio/src/motion/mcpCapabilities.ts');
  const { hostedOpenGameTools } = await import('../shared/integration.ts');
  const { imageUploadActions } = await import('../shared/mcp-image-upload.ts');
  const tool = hostedOpenGameTools.find(tool => tool.name === hostedImageUpload.tools[0]);
  assert.ok(tool && 'actions' in tool);
  for (const action of imageUploadActions) assert.ok(tool.actions.includes(action));
  assert.match(tool.description, /sandbox.*assets:write/);
  const copy = JSON.parse(readFileSync(new URL('../studio/src/i18n/mcp-image-upload.json', import.meta.url), 'utf8'));
  for (const locale of NON_ENGLISH_LOCALES) {
    const messages = copy[locale];
    assert.ok(messages[hostedImageUpload.title], locale);
    assert.match(messages[hostedImageUpload.prompt], /cover\.png.*assetId.*versionId/);
    assert.match(messages[hostedImageUpload.description], /16 MiB.*assets:write.*Codex/);
  }
});
