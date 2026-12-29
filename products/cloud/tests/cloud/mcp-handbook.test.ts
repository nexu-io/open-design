import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { projectFileExample, projectFileInstruction } from '../../shared/project-file-guide.ts';
import { clipMoveExample, projectEditExample } from '../../shared/clip-move-guide.ts';
import { validateInput } from '../../shared/phase1-tools.ts';
import { cloudPhase1Tools } from '../../shared/cloud-phase1-tools.ts';
import { agentGuide, buildCloudIntegrationInfo } from '../../shared/integration.ts';
import { providerSettingsPreview } from '../../shared/workspace-url.ts';
import { assetLibraryTool } from '../../shared/cloud-asset-tools.ts';
import { externalGameTools, hostedDesignImport } from '../../shared/external-game-mcp.ts';
import { externalCatalogTools } from '../../shared/external-social-catalog-mcp.ts';
import { renderCloudInstallGuide } from '../../src/services/cloud-onboarding.ts';
import { externalBillingTools, externalMediaTools } from '../../shared/external-media-mcp.ts';
import { cloudMcpCapabilities, cloudMcpClientComparison, cloudMcpFaq } from '../../studio/src/motion/mcpCloudGuide.ts';
import { NON_ENGLISH_LOCALES } from '../../studio/src/i18n/manifest.ts';

function loadMcpUiTranslations(): Record<string, Record<string, string>> {
  return Object.fromEntries(
    NON_ENGLISH_LOCALES.map(locale => [
      locale,
      JSON.parse(readFileSync(new URL(`../../studio/src/i18n/mcp-ui/${locale}.json`, import.meta.url), 'utf8')),
    ]),
  );
}

const cloudTools = cloudPhase1Tools('https://motion.example.com');

test('hosted OpenGame handbook matches discovery and demonstrates a guarded save and explicit public sharing', () => {
  const reference = readFileSync(new URL('../../docs/mcp-phase1-tools.md', import.meta.url), 'utf8');
  const hosted = reference.split('### Hosted OpenGame\n')[1].split('\n## ')[0];
  const documentedNames = [...hosted.matchAll(/^\| `([\w]+)` \|/gm)].map(match => match[1]);
  assert.deepEqual(documentedNames.sort(), [...externalGameTools, ...externalMediaTools, ...externalBillingTools, ...externalCatalogTools].map(tool => tool.name).sort());
  const calls = [...hosted.matchAll(/^(opendesign_\w+)\((.+)\)$/gm)].map(([, name, json]) => {
    const args = JSON.parse(json);
    const tool = externalGameTools.find(tool => tool.name === name)!;
    validateInput(tool.inputSchema, args);
    return { name, args };
  });
  assert.deepEqual(calls.slice(0, 3).map(call => call.name), ['opendesign_project_write', 'opendesign_project_read', 'opendesign_file_write']);
  assert.equal(calls[2].args.expectedVersionId, '<currentVersionId>');
  assert.deepEqual(calls.slice(3), ['publish', 'status', 'stop', 'resume'].map(action => ({
    name: 'opendesign_present',
    args: { studio: 'game', target: 'share', action, projectId: '<projectId>', ...(action === 'publish' ? { versionId: '<savedVersionId>' } : {}) },
  })));
  assert.match(hosted, /authorize again to grant the project scopes/);
  assert.match(hosted, /merge the requested changes.*fresh `requestId`/);
  assert.match(hosted, /open the returned `studioUrl` in the user's browser/);
  assert.match(hosted, /`\/studios\/game\?game=<id>` route selects the owned project and shows the current saved game in the private preview on the right/);
  assert.match(hosted, /cannot open a browser, give the user a clickable `studioUrl`/);
  assert.match(hosted, /Saving alone does not publish a game/);
  assert.match(hosted, /Anyone with the public link can play that version without signing in/);
  assert.match(hosted, /Return the `url`, sharing `status`, and `versionId`/);
  assert.match(hosted, /`stop` disables the public link/);
  assert.match(hosted, /`resume` restores the same link and version/);
  assert.match(hosted, /private embedded preview stays available/);

  const locales = JSON.parse(readFileSync(new URL('../../studio/src/i18n/mcp-migration-ui.json', import.meta.url), 'utf8'));
  for (const locale of NON_ENGLISH_LOCALES) {
    for (const tool of [...externalGameTools, ...externalBillingTools, ...externalCatalogTools]) assert.ok(locales[locale][tool.description]?.trim(), `${locale}: ${tool.name}`);
  }
});

test('hosted Design import guidance matches tool discovery and all handbook locales', async () => {
  const publicOrigin = 'https://design.example.test';
  const install = await renderCloudInstallGuide({ product: 'opengame', publicOrigin, runtimeRoot: '.' });
  const info = buildCloudIntegrationInfo({ product: 'opengame', publicOrigin, version: '1', authMode: 'oidc', tools: [] });
  for (const guide of [install, agentGuide(info, 'codex')]) {
    assert.ok(guide.includes(hostedDesignImport.prompt));
    assert.ok(guide.includes(hostedDesignImport.help));
    assert.match(guide, /import_asset/);
  }
  const locales = JSON.parse(readFileSync(new URL('../../studio/src/i18n/mcp-migration-ui.json', import.meta.url), 'utf8'));
  for (const locale of NON_ENGLISH_LOCALES) {
    for (const key of [hostedDesignImport.title, hostedDesignImport.prompt, hostedDesignImport.help]) {
      assert.ok(locales[locale][key]?.trim(), locale);
    }
  }
  const docs = readFileSync(new URL('../../docs/mcp-phase1-tools.md', import.meta.url), 'utf8');
  const example = JSON.parse(docs.split('#### Use a saved image in a design')[1].split('```json')[1].split('```')[0]);
  const tool = externalGameTools.find(t => t.name === 'opendesign_file_write')!;
  for (const copy of [docs, hostedDesignImport.help, tool.description]) assert.match(copy, /16 MiB/);
  validateInput(tool.inputSchema, { ...example, assetId: 'aaaaaaaa-1111-4222-8333-123456789abc', versionId: 'bbbbbbbb-1111-4222-8333-123456789abc' });
  assert.equal(example.action, 'import_asset');
  assert.equal(example.path, 'assets/hero.png');
});

test('hosted media clients see the same batch stop rules during installation and discovery', async () => {
  const publicOrigin = 'https://game.example.test';
  const install = await renderCloudInstallGuide({ product: 'opengame', publicOrigin, runtimeRoot: '.' });
  const discovery = buildCloudIntegrationInfo({ product: 'opengame', publicOrigin, version: '1', authMode: 'oidc', tools: [] });
  const assets = discovery.tools.find(tool => tool.name === 'openmotion_assets_use')!;
  for (const guide of [install, assets.description, agentGuide(discovery, 'claude')]) {
    assert.match(guide, /audio_outcome_unknown.*remoteTerminal=true.*retryable=false/);
    assert.match(guide, /(?:never|do not) resume or poll it/i);
    assert.match(guide, /savePending.*retry_save/);
    assert.match(guide, /stable requestId/);
    assert.match(guide, /(?:action=)?status (?:with|using) the original jobId/);
    assert.match(guide, /job\.state and job\.errorCode/);
    assert.match(guide, /error\.stopBatch=true or insufficient_balance/);
    assert.match(guide, /Do not retry automatically/);
    assert.match(guide, /check available credits/);
    assert.match(guide, /Only after the user confirms.*new requestId/);
    assert.match(guide, /Reusing the original requestId returns the failed job/);
    assert.doesNotMatch(guide, /Do not retry with a new requestId/);
  }
});

test('cloud clip move example uses the public edit contract in the handbook and guide', () => {
  const card = cloudMcpCapabilities.find(item => item.id === 'clip-move')!;
  const locales = loadMcpUiTranslations();
  for (const strings of Object.values(locales) as Record<string, string>[]) {
    for (const key of [card.title, card.description, card.prompt]) assert.ok(strings[key]);
  }
  const guide = agentGuide(buildCloudIntegrationInfo({
    publicOrigin: 'https://motion.example.com', version: '1', workspaceId: 'w', authMode: 'dev', tools: cloudTools,
  }), 'codex');
  for (const text of [card.prompt, card.description, clipMoveExample]) assert.ok(guide.includes(text));
  const args = JSON.parse(clipMoveExample.slice('openmotion_edit_project('.length, -1));
  assert.deepEqual(Object.keys(args).sort(), ['edit', 'expectedRevision', 'expectedVersionId', 'projectId', 'requestId']);
  assert.deepEqual(args.edit, { kind: 'moveClip', compositionPath: 'index.html', hfId: '<data-hf-id>', start: 5 });
  const reference = readFileSync(new URL('../../docs/mcp-phase1-tools.md', import.meta.url), 'utf8');
  assert.ok(reference.includes(clipMoveExample));
});

test('the single-file handbook example covers pinned pages, syncing and download renewal', () => {
  const card = cloudMcpCapabilities.find(item => item.id === 'project-file')!;
  assert.deepEqual(card.tools, ['openmotion_get_project']);
  assert.equal(card.prompt, projectFileInstruction);
  const info = buildCloudIntegrationInfo({ publicOrigin: 'https://motion.example.com', version: '1', workspaceId: 'w', authMode: 'dev', tools: cloudTools });
  const guide = agentGuide(info, 'codex');
  const reference = readFileSync(new URL('../../docs/mcp-phase1-tools.md', import.meta.url), 'utf8');
  assert.ok(guide.includes(card.prompt) && guide.includes(projectFileExample()) && reference.includes(projectFileExample()));
  const schema = cloudTools.find(tool => tool.name === 'openmotion_get_project')!.inputSchema;
  const files = projectFileExample('project').split('\n').map(call => {
    const args = JSON.parse(call.slice('openmotion_get_project('.length, -1));
    validateInput(schema, args);
    assert.equal(args.projectId, 'project');
    return args.file;
  });
  assert.deepEqual(files.map(file => file.mode), ['read', 'read', 'sync', 'download']);
  assert.equal(files[1].offset, files[0].length);
  assert.equal(files[1].atFileVersion, '<first page fileVersion>');
  assert.equal(files[2].fromFileVersion, '<local fileVersion>');
  assert.equal(files[3].atFileVersion, '<target fileVersion>');
  assert.match(card.prompt, /baseline.*before applying the patches in order/);
  assert.match(card.prompt, /link expires.*same atFileVersion/);
  const translations = loadMcpUiTranslations();
  for (const values of Object.values(translations) as Record<string, string>[]) {
    for (const key of [card.title, card.description, card.prompt]) assert.ok(values[key]?.trim() && values[key] !== key);
  }
});

test('the documented element edit works alone or inside one atomic batch', () => {
  const guide = agentGuide(buildCloudIntegrationInfo({
    publicOrigin: 'https://motion.example.com', version: '1', workspaceId: 'w', authMode: 'dev', tools: cloudTools,
  }), 'codex');
  assert.ok(guide.includes(projectEditExample));
  const args = { ...JSON.parse(projectEditExample.slice('openmotion_edit_project('.length, -1)),
    projectId: 'project', expectedRevision: 'a'.repeat(64) };
  const tool = cloudTools.find(tool => tool.name === 'openmotion_edit_project')!;
  assert.ok(tool.description.includes(projectEditExample), 'Remote agents must be able to see the validated example in tools/list');
  const schema = tool.inputSchema;
  validateInput(schema, args);
  const batch = (commands: unknown[]) => ({ ...args, edit: { kind: 'batch', commands } });
  validateInput(schema, batch([args.edit, { ...args.edit, compositionPath: 'compositions/title.html' }]));
  assert.throws(() => validateInput(schema, batch([{ ...args.edit, patches: [] }])));
  assert.throws(() => validateInput(schema, batch([batch([args.edit]).edit])));
});

test('Streamable HTTP client comparison and final-video recovery are localized across all interface languages', () => {
  const answer = cloudMcpFaq.find(([question]) => question === 'What if the final video cannot load?')![1];
  const matrix = cloudMcpClientComparison.find(([capability]) => capability === 'Inline template cards and final video')!;
  const connectionRow = cloudMcpClientComparison.find(([capability]) => capability === 'Connection')!;
  const translations = loadMcpUiTranslations();
  assert.match(connectionRow[1], /Streamable HTTP \(\/mcp\)/);
  assert.match(connectionRow[3], /HTTPS \+ OAuth 2\.1/);
  assert.match(answer, /Codex normally shows it in the final reply/);
  assert.match(answer, /never both for the same video/);
  assert.match(answer, /without rendering again/);
  for (const [language, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of [answer, matrix[1], matrix[2], connectionRow[3]]) {
      assert.ok(values[key]?.trim(), `${language}: missing localized guidance for "${key}"`);
      assert.notEqual(values[key], key, `${language}: English fallback for "${key}"`);
    }
  }
});

test('media example uses OpenDesign Cloud models and preserves setup continuation across languages', () => {
  const media = cloudMcpCapabilities.find(capability => capability.id === 'media')!;
  const assets = cloudMcpCapabilities.find(capability => capability.id === 'assets')!;
  const translations = loadMcpUiTranslations();
  assert.match(media.prompt, /inspect/);
  assert.match(media.prompt, /Plus or above/);
  assert.match(media.prompt, /mediaEntitlement/);
  assert.match(media.prompt, /OpenDesign Cloud/);
  assert.match(media.prompt, /Model settings/);
  assert.doesNotMatch(media.prompt, /Model Gateway|Model gateway/i);
  assert.doesNotMatch(media.prompt, /BYOK API key/);
  assert.match(media.prompt, /target=providers/);
  assert.match(media.prompt, /inspect again/);
  assert.match(media.prompt, /original request/);
  assert.match(assets.description, /prepare_upload \+ upload_ticket.*HTTPS URL.*library_asset/);
  for (const [locale, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    assert.ok(values[media.prompt]?.trim(), locale);
    assert.ok(values[assets.description]?.trim(), locale);
    assert.ok(values[media.title]?.trim(), `${locale}: missing title "${media.title}"`);
  }
  const staleGatewayPhrasing = /model\s*gateway|模型网关|モデルゲートウェイ|모델\s*게이트웨이|modell-gateway|passerelle de modèles|passerelle opendesign|шлюз(?:у)? моделей|pasarela (?:de modelos|opendesign|unificada)|gateway (?:de modelos|modelli|opendesign|unificado)|model ağ geçidi/i;
  const cloudCopyKeys = [
    ...cloudMcpCapabilities.flatMap(cap => [cap.title, cap.description, cap.prompt]),
    ...cloudMcpFaq.flatMap(([q, a]) => [q, a]),
    'Choose a task and copy its example into your connected Agent. Projects and assets stay in your cloud workspace; media generation uses OpenDesign Cloud models.',
    'Media generation uses OpenDesign Cloud models and depends on workspace plan entitlement and available balance. Local development supports MODEL_GATEWAY_MODE=mock without external billing.',
    'Cloud media generation sends only the requested prompt and pinned reference assets to OpenDesign Cloud. Revoke any Personal Access Token anytime under Account settings.',
  ];
  for (const [locale, values] of Object.entries(translations) as [string, Record<string, string>][]) {
    for (const key of cloudCopyKeys) {
      const translated = values[key];
      if (!translated) continue;
      const withoutEnvFlag = translated.replace(/MODEL_GATEWAY_MODE=mock/g, '');
      assert.doesNotMatch(withoutEnvFlag, staleGatewayPhrasing, `${locale}: stale gateway phrasing in "${key.slice(0, 60)}"`);
    }
  }
  const cloudGuide = agentGuide(buildCloudIntegrationInfo({
    publicOrigin: 'https://motion.example.com',
    version: '1.0.0',
    workspaceId: 'ws-1',
    authMode: 'oidc',
    tools: [{ name: 'openmotion_get_project', description: 'Read a workspace project.' }],
  }), 'codex');
  assert.doesNotMatch(cloudGuide, staleGatewayPhrasing);
  const gatedPreview = providerSettingsPreview('https://motion.example.com', {
    entry: 'agent_media_handbook',
    modelProvidersEnabled: false,
  });
  assert.doesNotMatch(gatedPreview.previewHandoff.instructions, staleGatewayPhrasing);
  assert.doesNotMatch(assetLibraryTool.description, staleGatewayPhrasing);
});
