import type { Model } from '../../../shared/gateway';
import { isStandaloneSpaPath } from '../../../shared/spa-routes';
import { isWorkspaceSettingsPage } from '../../../shared/workspace-url';
import { creativeStudios, studioScenes, sceneDestination, modelDestination, mediaEditorDestination } from './creativeStudios';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import { expect, it, vi } from 'vitest';
import {
  isLegacyWorkspaceHref,
  motionStudioEntry,
  readWorkspacePage,
  resolveAgentModeRoutePatch,
  resolveStudioEntryPatch,
  settingsSections,
  shouldDeferSuperAgentHandoffAnnounce,
  workspacePageHref,
  type StudioRouteFlags,
} from './workspacePageRouting';

it('only keeps a media thread fragment when staying in the same creation session', () => {
  const source = 'http://localhost/agent#media-example';
  expect(workspacePageHref(source, {})).toBe('/agent#media-example');
  expect(workspacePageHref(source, { superAgent: true, superAgentChat: 'chat-1' })).toBe('/agent/chat-1');
  expect(workspacePageHref(source, { superAgent: true, superAgentChat: null })).toBe('/agent');
  expect(workspacePageHref(source, { explore: true, workspaceRail: true })).toBe('/explore?entry=workspace');
  expect(workspacePageHref(source, { superAgentMode: 'motion' })).toBe('/studios/motion');
  expect(workspacePageHref('http://localhost/explore#media-example', {})).toBe('/explore');
  expect(workspacePageHref('http://localhost/agent#project/film', { explore: true })).toBe('/explore#project/film');
});

it.each(settingsSections)('round-trips the %s destination without changing editor or host context', settings => {
  const source = 'http://localhost/editor/project?session=project&embed=1&tracking_context=11111111-1111-1111-1111-111111111111#project/project?v=1&t=12&tab=design&rc=0';
  const next = new URL(workspacePageHref(source, { settings }), source);
  expect(readWorkspacePage(next.search, next.hash, next.pathname).settings).toBe(settings);
  expect(next.hash).toBe(new URL(source).hash);
  for (const key of ['session', 'embed', 'tracking_context']) expect(next.searchParams.get(key)).toBe(new URL(source).searchParams.get(key));
  const editor = new URL(workspacePageHref(next.href, { settings: null }), source);
  expect(editor.href).toBe(source);
});

it('retains the library return page and selected detail, and clears page-specific options on exit', () => {
  const source = 'http://localhost/?page=mcp&host=claude&setup=manual';
  const library = new URL(workspacePageHref(source, { templates: true, template: 'film/a & b' }), source);
  expect(library.pathname).toBe('/mcp-setup');
  expect(readWorkspacePage(library.search, library.hash, library.pathname)).toMatchObject({ settings: 'mcp', templates: true, template: 'film/a & b', client: 'claude', setup: 'manual' });
  expect(workspacePageHref(library.href, { templates: false })).toBe('/mcp-setup?host=claude&setup=manual');
  const providers = new URL(workspacePageHref(library.href, { settings: 'providers', templates: false, provider: 'custom-a' }), source);
  expect(providers.pathname + providers.search).toBe('/settings/providers?provider=custom-a');
  expect(workspacePageHref(providers.href, { settings: 'general' })).toBe('/settings/general');
});

it('keeps MCP setup inside settings until a standalone destination is explicitly selected', () => {
  const source = 'http://localhost/?page=settings&section=local&entry_from=agent_media_signed_out';
  const mcp = new URL(workspacePageHref(source, { settings: 'mcp', mcpInSettings: true }), source);
  const setup = new URL(workspacePageHref(mcp.href, { client: 'claude', setup: 'manual' }), source);
  expect(setup.pathname).toBe('/settings/mcp');
  expect(setup.searchParams.has('page')).toBe(false);
  expect(setup.searchParams.has('section')).toBe(false);
  expect(setup.searchParams.get('entry_from')).toBe('agent_media_signed_out');
  expect(readWorkspacePage(setup.search, setup.hash, setup.pathname)).toMatchObject({ settings: 'mcp', mcpInSettings: true, client: 'claude', setup: 'manual' });
  const standalone = new URL(workspacePageHref(setup.href, { settings: 'mcp' }), source);
  expect(standalone.pathname + standalone.search).toBe('/mcp-setup?host=claude&setup=manual');
  expect(readWorkspacePage(standalone.search, standalone.hash, standalone.pathname).mcpInSettings).toBe(false);
});

it('falls back retired Black Friday collection links cleanly to the regular template library', () => {
  const origin = 'http://localhost/explore';
  const collection = new URL(workspacePageHref(origin, { templates: true, templateCollection: 'black-friday', skill: 'openmotion-sale-promo' }), origin);
  expect(readWorkspacePage(collection.search, collection.hash, collection.pathname)).toMatchObject({ explore: true, templates: true, templateCollection: null, skill: null });
  expect(readWorkspacePage('?templates=1&collection=black-friday&skill=unknown').skill).toBeNull();
  expect(readWorkspacePage('?templates=1&view=creators&collection=black-friday').templateCollection).toBeNull();
  expect(workspacePageHref(collection.href, { templates: false })).toBe('/explore');
  expect(workspacePageHref(collection.href, { templateCollection: null, skill: null })).toBe('/explore?templates=1');
});

it('opens retired API links in the usual workspace and drops their tool on navigation', () => {
  const link = 'http://localhost/?page=api&tool=openmotion_media_use';
  expect(readWorkspacePage(new URL(link).search)).toMatchObject({ superAgent: true, superAgentMode: 'game' });
  const project = new URL(link + '&project=film#project/film');
  expect(readWorkspacePage(project.search, project.hash)).toEqual(readWorkspacePage('?project=film', project.hash));
  expect(workspacePageHref(project.href, { motion: true })).toBe('/motion?project=film#project/film');
});

it('keeps legacy editor and template URLs and safely defaults unknown options', () => {
  expect(readWorkspacePage('?templates=1').templates).toBe(true);
  expect(readWorkspacePage('?project=project').settings).toBeNull();
  expect(readWorkspacePage('?page=unknown').settings).toBeNull();
  expect(readWorkspacePage('?page=settings&section=unknown').settings).toBe('general');
  expect(readWorkspacePage('?page=mcp&host=unknown&setup=unknown')).toMatchObject({ settings: 'mcp', client: 'codex', setup: 'agent' });
  // Leaving /editor/:id without a project hash preserves ?project=:id so returning restores the editor path.
  const withoutHash = new URL(workspacePageHref('http://localhost/editor/film?session=s1', { settings: 'general' }), 'http://localhost');
  expect(withoutHash.pathname + withoutHash.search).toBe('/settings/general?session=s1&project=film');
  expect(workspacePageHref(withoutHash.href, { settings: null })).toBe('/editor/film?session=s1#project/film');
});


it('round-trips Assets with editor context and preserves it underneath the template library', () => {
  const source = 'http://localhost/editor/project?embed=1#project/project?t=12';
  const assets = new URL(workspacePageHref(source, { assets: true }), source);
  expect(assets.pathname).toBe('/assets');
  expect(readWorkspacePage(assets.search, assets.hash, assets.pathname)).toMatchObject({ assets: true, settings: null });
  expect(assets.hash).toBe(new URL(source).hash);
  const library = new URL(workspacePageHref(assets.href, { templates: true }), source);
  expect(workspacePageHref(library.href, { templates: false })).toBe(assets.pathname + assets.search + assets.hash);
  const settings = new URL(workspacePageHref(assets.href, { settings: 'providers' }), source);
  expect(readWorkspacePage(settings.search, settings.hash, settings.pathname)).toMatchObject({ assets: false, settings: 'providers' });
  expect(workspacePageHref(assets.href, { assets: false })).toBe(new URL(source).pathname + new URL(source).search + new URL(source).hash);
});

it('preserves a Brand Kit selection behind template browsing and clears it when leaving', () => {
  const source = 'http://localhost/?page=brand-kit&kit=one&embed=1#project/retained';
  expect(readWorkspacePage(new URL(source).search)).toMatchObject({ settings: 'brand-kit', brandKit: 'one' });
  const next = new URL(workspacePageHref(source, { templates: true }), source);
  expect(next.pathname).toBe('/brand-kit/one');
  expect(readWorkspacePage(next.search, next.hash, next.pathname)).toMatchObject({ settings: 'brand-kit', brandKit: 'one', templates: true });
  expect(workspacePageHref(next.href, { settings: null, templates: false })).toBe('/editor/retained?embed=1#project/retained');
});

it('keeps entry_from while switching settings sections and clears it when leaving settings', () => {
  const source = 'http://localhost/?page=settings&section=providers&provider=account&entry_from=agent_media_upgrade_go&embed=1';
  expect(readWorkspacePage(new URL(source).search)).toMatchObject({ settings: 'providers', provider: 'account' });
  const account = new URL(workspacePageHref(source, { settings: 'account' }), source);
  expect(account.pathname).toBe('/settings/account');
  expect(account.searchParams.has('provider')).toBe(false);
  expect(account.searchParams.has('section')).toBe(false);
  expect(account.searchParams.get('entry_from')).toBe('agent_media_upgrade_go');
  const subscription = new URL(workspacePageHref(account.href, { settings: 'subscription' }), source);
  expect(subscription.pathname).toBe('/settings/subscription');
  expect(subscription.searchParams.get('entry_from')).toBe('agent_media_upgrade_go');
  // Legacy /settings/billing deep links resolve to Settings -> Subscription (OPEND-9125).
  expect(readWorkspacePage('', '', '/settings/billing')).toMatchObject({ notFound: false, settings: 'subscription' });
  expect(workspacePageHref('http://localhost/settings/billing', {})).toBe('/settings/subscription');
  const brandKit = new URL(workspacePageHref(subscription.href, { settings: 'brand-kit' }), source);
  expect(brandKit.searchParams.has('entry_from')).toBe(false);
  expect(new URL(workspacePageHref(brandKit.href, { settings: 'account' }), source).searchParams.has('entry_from')).toBe(false);
  const mcp = new URL(workspacePageHref(subscription.href, { settings: 'mcp' }), source);
  expect(mcp.searchParams.has('entry_from')).toBe(false);
  expect(new URL(workspacePageHref(mcp.href, { settings: 'account' }), source).searchParams.has('entry_from')).toBe(false);
  const assets = new URL(workspacePageHref(subscription.href, { assets: true }), source);
  expect(assets.searchParams.has('entry_from')).toBe(false);
  const skills = new URL(workspacePageHref(subscription.href, { skills: true }), source);
  expect(skills.searchParams.has('entry_from')).toBe(false);
  const closed = new URL(workspacePageHref(subscription.href, { settings: null }), source);
  expect(closed.searchParams.has('entry_from')).toBe(false);
});

it('round-trips studio scenes and provider-qualified models while preserving the project and template overlay', () => {
  const base = 'http://localhost/?page=cinema&scene=image-to-video&model=cloud%3Afilm%2Fv2&embed=1#project/film?t=8';
  const current = readWorkspacePage(new URL(base).search);
  expect(current.studio).toMatchObject({ scene: { id: 'image-to-video', modality: 'video' }, model: 'cloud:film/v2' });
  const overlay = new URL(workspacePageHref(base, { templates: true }), base);
  expect(overlay.pathname).toBe('/cinema/image-to-video');
  expect(readWorkspacePage(overlay.search, overlay.hash, overlay.pathname)).toMatchObject({ studio: current.studio, templates: true });
  expect(workspacePageHref(overlay.href, { templates: false })).toContain('model=cloud%3Afilm%2Fv2');
  expect(workspacePageHref(base, { studio: null })).toBe('/editor/film?embed=1#project/film?t=8');
  expect(workspacePageHref(base, { assets: true })).toBe('/assets?embed=1#project/film?t=8');
  expect(readWorkspacePage('?page=sound&scene=image-edit').studio?.scene.id).toBe('music');
  for (const [tab, backing] of [['sfx', 'music'], ['voice-clone', 'speech'], ['voice-changer', 'speech'], ['dubbing', 'speech'], ['stems', 'music']] as const) {
    const parsed = readWorkspacePage(`?page=sound&scene=${tab}`);
    expect(parsed.soundTab).toBe(tab);
    expect(parsed.studio?.scene.id).toBe(backing);
    expect(parsed.studio?.mediaTab).toBeUndefined();
    const roundTrip = workspacePageHref('http://localhost/?page=explore', { studio: parsed.studio, soundTab: tab });
    expect(roundTrip).toBe(`/audio/${tab}`);
    const soundUrl = new URL(roundTrip, 'http://localhost');
    expect(readWorkspacePage(soundUrl.search, soundUrl.hash, soundUrl.pathname)).toMatchObject({ soundTab: tab, studio: { studio: { id: 'sound' }, scene: { id: backing }, mediaTab: true } });

    const audioParsed = readWorkspacePage(`?page=audio&scene=${tab}`);
    expect(isWorkspaceSettingsPage(`?page=audio&scene=${tab}`)).toBe(true);
    expect(audioParsed.soundTab).toBe(tab);
    expect(audioParsed.studio?.scene.id).toBe(backing);
    expect(audioParsed.studio?.mediaTab).toBe(true);
    const audioRoundTrip = workspacePageHref('http://localhost/?page=explore', { studio: audioParsed.studio, soundTab: tab });
    expect(audioRoundTrip).toBe(`/audio/${tab}`);
    const audioUrl = new URL(audioRoundTrip, 'http://localhost');
    expect(isStandaloneSpaPath(audioUrl.pathname, audioUrl.search, audioUrl.hash)).toBe(true);
    expect(readWorkspacePage(audioUrl.search, audioUrl.hash, audioUrl.pathname)).toMatchObject({ soundTab: tab, studio: { studio: { id: 'sound' }, scene: { id: backing }, mediaTab: true } });
  }
  const audioMusic = readWorkspacePage('?page=audio&scene=music');
  expect(audioMusic.studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'music' }, mediaTab: true });
  expect(workspacePageHref('http://localhost/?page=explore', { studio: audioMusic.studio })).toBe('/audio/music');
  const soundHome = readWorkspacePage('?page=sound&home=1');
  expect(soundHome.studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'music' }, home: true });
  expect(workspacePageHref('http://localhost/?page=explore', { studio: soundHome.studio })).toBe('/audio?home=1');
  expect(readWorkspacePage('?home=1', '', '/audio').studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'music' }, home: true });
  expect(readWorkspacePage('', '', '/sound').studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'music' }, home: true });
});

it('round-trips every registered studio scene and resolves models in the current studio', () => {
  const registered = new Set<string>();
  for (const studio of creativeStudios) {
    for (const scene of studio.scenes) {
      const target = readWorkspacePage('?page=' + studio.id + '&scene=' + scene).studio!;
      expect([target.studio.id, target.scene.id]).toEqual([studio.id, scene]);
      const url = new URL(workspacePageHref('http://localhost/?page=explore', { studio: target }), 'http://localhost');
      const expected = studio.id === 'sound' ? { ...target, mediaTab: true } : target;
      expect(readWorkspacePage(url.search, url.hash, url.pathname).studio).toEqual(expected);
      registered.add(scene);
    }
  }
  expect(registered).toEqual(new Set(studioScenes.map(scene => scene.id)));
  const model: Model = { id: 'image:still', provider: 'image', modelId: 'still', label: 'Still', modality: 'image', mode: 'text-to-image', source: 'custom' };
  expect(modelDestination(model, readWorkspacePage('?page=cinema&scene=text-to-video').studio)).toMatchObject({ studio: { id: 'design' }, scene: { id: 'text-to-image' } });
  expect(modelDestination(model)).toMatchObject({ studio: { id: 'design' }, scene: { id: 'text-to-image' } });
});

it('carries the originating community through a standalone studio, direct reload and return', () => {
  const source = 'http://localhost/explore?community=3d-motion&medium=video#project/film?t=8';
  const specialty = readWorkspacePage('?page=3d').specialty!;
  const next = new URL(workspacePageHref(source, { specialty, skill: 'three-js' }), source);
  expect(next.pathname).toBe('/studios/3d');
  expect(readWorkspacePage(next.search, next.hash, next.pathname)).toMatchObject({ specialty, skill: 'three-js', community: '3d-motion', medium: 'video' });
  expect(new URL(workspacePageHref(next.href, { explore: true }), source).href).toBe(source);
  expect(readWorkspacePage('?page=3d&skill=unregistered&community=unknown&medium=text')).toMatchObject({ specialty, skill: null, community: null, medium: null });
});

it('opens a pinned asset without carrying its version or a studio scene into unrelated destinations', () => {
  const source = 'http://localhost/?embed=1&page=cinema&scene=image-to-video&model=registered#project/film';
  const next = new URL(workspacePageHref(source, { assets: true, assetId: 'my-asset', assetVersion: 'older-version' }), source);
  expect(next.pathname).toBe('/assets/my-asset');
  expect(readWorkspacePage(next.search, next.hash, next.pathname)).toMatchObject({ assets: true, assetId: 'my-asset', assetVersion: 'older-version', studio: null });
  expect(next.searchParams.has('scene')).toBe(false);
  const settings = new URL(workspacePageHref(next.href, { settings: 'account' }), source);
  expect(settings.pathname).toBe('/settings/account');
  expect(settings.searchParams.has('version')).toBe(false);
  expect(settings.searchParams.has('asset')).toBe(false);
  expect(settings.hash).toBe('#project/film');
  expect(readWorkspacePage('?page=assets&version=orphan').assetVersion).toBeNull();
});

it('opens every scene on its registered surface and round-trips the selected model and Explore collection', () => {
  const base = 'http://localhost/explore?community=product-films&medium=image&embed=1#project/film?t=8';
  for (const scene of studioScenes) {
    const destination = sceneDestination(scene, null, 'provider:model/name');
    const url = new URL(workspacePageHref(base, { studio: destination }), base);
    expect(url.pathname).toBe(scene.entry === 'landing' ? `/create/${scene.id}` : `/${destination.studio.id}/${scene.id}`);
    expect(isStandaloneSpaPath(url.pathname, url.search, url.hash)).toBe(true);
    expect(readWorkspacePage(url.search, url.hash, url.pathname).studio).toEqual(destination);
    expect(workspacePageHref(url.href, { explore: true })).toBe('/explore?embed=1&community=product-films&medium=image#project/film?t=8');
  }
  expect(isWorkspaceSettingsPage('?page=create&scene=missing')).toBe(false);
  expect(isStandaloneSpaPath('/create/missing')).toBe(false);
  expect(readWorkspacePage('?page=create&scene=missing').studio).toBeNull();
  expect(readWorkspacePage('?page=create&scene=shot-image').studio).toMatchObject({ studio: { id: 'design' }, scene: { id: 'text-to-image' }, landing: true });
  expect(readWorkspacePage('?page=create&scene=video-native-audio').studio).toMatchObject({ studio: { id: 'cinema' }, scene: { id: 'text-to-video' }, landing: true });
  expect(workspacePageHref('http://localhost/?page=create&scene=bad&model=bad', { assets: true })).toBe('/assets');
  expect(workspacePageHref('http://localhost/create/bad?model=bad', { assets: true })).toBe('/assets');
});

it('restores each specialty brief, model overview and nested creator preview from their URLs', () => {
  const origin = 'http://localhost/explore?community=short-form#project/film';
  const open = (url: string, patch: Parameters<typeof workspacePageHref>[1]) => new URL(workspacePageHref(url, patch), origin);
  for (const entry of creativeStudios) {
    if (entry.surface !== 'techniques') continue;
    const href = open(origin, { specialty: entry, skill: entry.techniques[0] });
    expect(href.pathname).toBe(`/studios/${entry.id}`);
    expect(isStandaloneSpaPath(href.pathname, href.search, href.hash)).toBe(true);
    expect(readWorkspacePage(href.search, href.hash, href.pathname)).toMatchObject({ specialty: entry, skill: entry.techniques[0], community: 'short-form' });
  }
  // Leaving Game Studio drops its ?game=<id> selection while preserving it inside Game Studio.
  expect(workspacePageHref('http://localhost/studios/game?game=done', {})).toBe('/studios/game?game=done');
  expect(workspacePageHref('http://localhost/studios/game?game=done', { assets: true })).toBe('/assets');
  const model = open(origin, { modelOverview: 'custom:provider/model' });
  expect(model.pathname).toBe('/models/custom%3Aprovider%2Fmodel');
  expect(isStandaloneSpaPath(model.pathname, model.search, model.hash)).toBe(true);
  expect(readWorkspacePage(model.search, model.hash, model.pathname).modelOverview).toBe('custom:provider/model');
  expect(open(model.href, { explore: true }).href).toBe(origin);
  // A model hub is a standalone page, so a session's first artifact must not pull the viewer away from it.
  const hub = open(origin, { modelHub: 'gemini-4' });
  expect(hub.pathname).toBe('/model-hub/gemini-4');
  expect(isStandaloneSpaPath(hub.pathname, hub.search, hub.hash)).toBe(true);
  expect(readWorkspacePage(hub.search, hub.hash, hub.pathname).modelHub).toBe('gemini-4');
  // A bare hub URL resolves to Explore, so it never boots a project either.
  expect(isWorkspaceSettingsPage('?page=model-hub')).toBe(true);
  expect(isStandaloneSpaPath('/model-hub')).toBe(true);
  expect(open(hub.href, { explore: true }).href).toBe(origin);
  const directory = open(origin, { templates: true, creators: true });
  const profile = open(directory.href, { creator: 'credit/Jane & Co' });
  const detail = open(profile.href, { template: 'work-1' });
  expect(readWorkspacePage(detail.search, detail.hash, detail.pathname)).toMatchObject({ explore: true, creators: true, creator: 'credit/Jane & Co', template: 'work-1' });
  expect(open(detail.href, { template: null }).href).toBe(profile.href);
  expect(open(profile.href, { templates: false }).href).toBe(origin);
});

it('round-trips scenario hub, scenario workspace, run/step overlay patches and safe fallbacks', () => {
  const origin = 'http://localhost/explore?community=product-films#project/film';
  const runId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const hub = new URL(workspacePageHref(origin, { scenarioHub: true, scenarioCategory: 'campaign' }), origin);
  expect(hub.pathname + hub.search).toBe('/scenarios?category=campaign&community=product-films');
  expect(hub.hash).toBe('#project/film');
  expect(isStandaloneSpaPath(hub.pathname, hub.search, hub.hash)).toBe(true);
  expect(readWorkspacePage(hub.search, hub.hash, hub.pathname)).toMatchObject({ scenarioHub: true, scenarioCategory: 'campaign', scenario: null, scenarioRun: null, scenarioStep: null, community: 'product-films' });

  // Overlay category update retains scenarioHub.
  const roleHub = new URL(workspacePageHref(hub.href, { scenarioCategory: 'role' }), origin);
  expect(roleHub.pathname + roleHub.search).toBe('/scenarios?category=role&community=product-films');
  expect(readWorkspacePage(roleHub.search, roleHub.hash, roleHub.pathname)).toMatchObject({ scenarioHub: true, scenarioCategory: 'role' });

  // Scenario destination with run and step.
  const workspace = new URL(workspacePageHref(hub.href, { scenario: 'black-friday', scenarioRun: runId, scenarioStep: 'sales-film' }), origin);
  expect(workspace.pathname + workspace.search).toBe(`/scenarios/black-friday?run=${runId}&step=sales-film&community=product-films`);
  expect(isStandaloneSpaPath(workspace.pathname, workspace.search, workspace.hash)).toBe(true);
  expect(readWorkspacePage(workspace.search, workspace.hash, workspace.pathname)).toMatchObject({
    scenarioHub: false,
    scenarioCategory: null,
    scenario: 'black-friday',
    scenarioRun: runId,
    scenarioStep: 'sales-film',
  });

  // Overlay step/run patch retains parent scenario.
  const nextStep = new URL(workspacePageHref(workspace.href, { scenarioStep: 'social' }), origin);
  expect(readWorkspacePage(nextStep.search, nextStep.hash, nextStep.pathname)).toMatchObject({ scenario: 'black-friday', scenarioRun: runId, scenarioStep: 'social', scenarioMode: null });

  // Mode round-trips for 'agent' and 'manual'; the default visual studio omits 'mode'.
  const agentMode = new URL(workspacePageHref(nextStep.href, { scenarioMode: 'agent' }), origin);
  expect(agentMode.pathname + agentMode.search).toBe(`/scenarios/black-friday?run=${runId}&step=social&mode=agent&community=product-films`);
  expect(readWorkspacePage(agentMode.search, agentMode.hash, agentMode.pathname)).toMatchObject({
    scenario: 'black-friday',
    scenarioRun: runId,
    scenarioStep: 'social',
    scenarioMode: 'agent',
  });
  const directAgent = new URL(workspacePageHref(origin, { scenario: 'black-friday', scenarioMode: 'agent' }), origin);
  expect(directAgent.pathname + directAgent.search).toBe('/scenarios/black-friday?mode=agent&community=product-films');
  expect(readWorkspacePage(directAgent.search, directAgent.hash, directAgent.pathname).scenarioMode).toBe('agent');

  const manualOverlay = new URL(workspacePageHref(agentMode.href, { scenarioMode: 'manual' }), origin);
  expect(manualOverlay.searchParams.get('mode')).toBe('manual');
  expect(readWorkspacePage(manualOverlay.search, manualOverlay.hash, manualOverlay.pathname)).toMatchObject({
    scenario: 'black-friday',
    scenarioRun: runId,
    scenarioStep: 'social',
    scenarioMode: 'manual',
  });
  expect(readWorkspacePage('?page=scenario&scenario=black-friday&mode=manual').scenarioMode).toBe('manual');
  expect(readWorkspacePage('?page=scenario&scenario=black-friday&mode=unknown').scenarioMode).toBeNull();
  // The visual studio is the default view, so it needs no mode in the URL.
  const studioMode = new URL(workspacePageHref(origin, { scenario: 'black-friday', scenarioMode: 'studio' }), origin);
  expect(studioMode.pathname + studioMode.search).toBe('/scenarios/black-friday?community=product-films');
  expect(readWorkspacePage('?page=scenario&scenario=black-friday&mode=studio').scenarioMode).toBe('studio');
  expect(readWorkspacePage('?page=explore&mode=agent').scenarioMode).toBeNull();

  // Switching scenarios clears mode unless explicitly set.
  const switched = new URL(workspacePageHref(agentMode.href, { scenario: 'ai-influencer' }), origin);
  expect(switched.pathname).toBe('/scenarios/ai-influencer');
  expect(switched.searchParams.has('mode')).toBe(false);
  expect(readWorkspacePage(switched.search, switched.hash, switched.pathname)).toMatchObject({ scenario: 'ai-influencer', scenarioMode: null });

  // Leaving scenario clears scenario, run, step, mode and category.
  const returned = new URL(workspacePageHref(agentMode.href, { explore: true }), origin);
  expect(returned.href).toBe(origin);
  expect(returned.searchParams.has('scenario')).toBe(false);
  expect(returned.searchParams.has('run')).toBe(false);
  expect(returned.searchParams.has('step')).toBe(false);
  expect(returned.searchParams.has('mode')).toBe(false);
  expect(returned.searchParams.has('category')).toBe(false);

  // Unknown scenario falls back to scenarioHub; invalid run UUID and unknown step are ignored.
  expect(readWorkspacePage('?page=scenario&scenario=does-not-exist&mode=agent')).toMatchObject({
    scenarioHub: true,
    scenario: null,
    scenarioRun: null,
    scenarioStep: null,
    scenarioMode: null,
  });
  expect(readWorkspacePage('?page=scenario&scenario=black-friday&run=not-a-uuid&step=unknown-step')).toMatchObject({
    scenarioHub: false,
    scenario: 'black-friday',
    scenarioRun: null,
    scenarioStep: null,
  });
  expect(isWorkspaceSettingsPage('?page=scenario&scenario=black-friday')).toBe(true);
  expect(isWorkspaceSettingsPage('?page=scenarios')).toBe(true);
});

it.each([
  ['text-to-image', '/create/text-to-image'],
  ['image-edit', '/create/image-edit'],
  ['text-to-video', '/create/text-to-video'],
  ['image-to-video', '/create/image-to-video'],
  ['music', '/audio/music'],
  ['speech', '/audio/speech'],
] as const)('routes the %s media editor destination to the unified top-tab editor', (scene, href) => {
  const destination = mediaEditorDestination(scene);
  expect(workspacePageHref('http://localhost/?page=explore', { studio: destination })).toBe(href);
  const parsed = new URL(href, 'http://localhost');
  expect(readWorkspacePage(parsed.search, parsed.hash, parsed.pathname).studio).toMatchObject({ scene: { id: scene } });
  expect(mediaEditorDestination(studioScenes.find(item => item.id === scene)!, 'p:m')).toMatchObject({ scene: { id: scene }, model: 'p:m' });
});

it('keeps a Cinema template on the unified video editor and on legacy Cinema links', () => {
  const create = workspacePageHref('http://localhost/?page=cinema', { studio: mediaEditorDestination('text-to-video'), cinemaTemplate: 'sd-4k-interstellar-planetary-rings-horizon' });
  expect(create).toBe('/create/text-to-video?cinemaTemplate=sd-4k-interstellar-planetary-rings-horizon');
  const parsedCreate = new URL(create, 'http://localhost');
  expect(readWorkspacePage(parsedCreate.search, parsedCreate.hash, parsedCreate.pathname)).toMatchObject({ cinemaTemplate: 'sd-4k-interstellar-planetary-rings-horizon', studio: { landing: true, scene: { id: 'text-to-video' } } });
  expect(readWorkspacePage('?page=cinema&scene=text-to-video&cinemaTemplate=sd-4k-interstellar-planetary-rings-horizon'))
    .toMatchObject({ cinemaTemplate: 'sd-4k-interstellar-planetary-rings-horizon', studio: { studio: { id: 'cinema' }, scene: { id: 'text-to-video' } } });
  expect(readWorkspacePage('?page=create&scene=image-to-video&cinemaTemplate=sd-4k-interstellar-planetary-rings-horizon').cinemaTemplate).toBeUndefined();
  expect(workspacePageHref('http://localhost/', { studio: mediaEditorDestination('image-to-video'), cinemaTemplate: 'sd-4k-interstellar-planetary-rings-horizon' })).toBe('/create/image-to-video');
  // Legacy Cinema bookmarks remain resolvable even after those templates leave the gallery grid.
  expect(readWorkspacePage('?cinemaTemplate=lunar-tracking-shot', '', '/create/text-to-video'))
    .toMatchObject({ cinemaTemplate: 'lunar-tracking-shot', studio: { landing: true, scene: { id: 'text-to-video' } } });
  expect(readWorkspacePage('?cinemaTemplate=interior-first-frame', '', '/create/image-to-video'))
    .toMatchObject({ cinemaTemplate: 'interior-first-frame', studio: { landing: true, scene: { id: 'image-to-video' } } });
});

it.each(['text-to-image', 'image-edit', 'remove-background', 'image-blend', 'relight'] as const)('opens a bookmarked Design Studio %s link in the unified Image editor', scene => {
  const page = readWorkspacePage(`?page=design&scene=${scene}&model=p%3Am`);
  expect(page).toMatchObject({ studio: { landing: true, scene: { id: scene }, model: 'p:m' } });
  expect(page.designScene).toBeUndefined();
  expect(isLegacyWorkspaceHref(`?page=design&scene=${scene}`, page)).toBe(true);
  expect(isLegacyWorkspaceHref('', page, `/design/${scene}`)).toBe(true);
  expect(workspacePageHref(`http://localhost/?page=design&scene=${scene}&model=p%3Am`, { studio: page.studio })).toBe(`/create/${scene}?model=p%3Am`);
});

it('keeps legacy character scene bookmarks and /create/character links resolving to image-blend', () => {
  const legacy = readWorkspacePage('?page=design&scene=character&model=p%3Am');
  expect(legacy).toMatchObject({ studio: { landing: true, scene: { id: 'image-blend' }, model: 'p:m' } });
  expect(legacy.designScene).toBeUndefined();
  expect(readWorkspacePage('', '', '/design/character')).toMatchObject({ studio: { landing: true, scene: { id: 'image-blend' } } });
  expect(readWorkspacePage('', '', '/create/character')).toMatchObject({ studio: { landing: true, scene: { id: 'image-blend' } } });
});

it.each(['prototype', 'deck', 'document', 'web-clone', 'projects'])('keeps the Design Studio %s page for HTML design work', scene => {
  const page = readWorkspacePage(`?page=design&scene=${scene}`);
  expect(page).toMatchObject({ designScene: scene, studio: null });
  expect(isLegacyWorkspaceHref(`?page=design&scene=${scene}`, page)).toBe(false);
  expect(isLegacyWorkspaceHref('', page, `/design/${scene}`)).toBe(false);
});

it('restores a Skill brief in the unified editor and ignores unknown Skills there', () => {
  const href = workspacePageHref('http://localhost/?page=marketing&skill=openmotion-ad-script', { studio: mediaEditorDestination('text-to-video') });
  expect(href).toBe('/create/text-to-video?skill=openmotion-ad-script');
  const parsed = new URL(href, 'http://localhost');
  expect(readWorkspacePage(parsed.search, parsed.hash, parsed.pathname)).toMatchObject({ skill: 'openmotion-ad-script', studio: { landing: true } });
  expect(readWorkspacePage('?page=create&scene=text-to-video&skill=unknown').skill).toBeNull();
});

it('still parses bookmarked legacy Studio scene links', () => {
  expect(readWorkspacePage('?page=cinema&scene=text-to-video').studio).toMatchObject({ studio: { id: 'cinema' }, scene: { id: 'text-to-video' } });
  expect(readWorkspacePage('?page=sound&scene=music').studio).toMatchObject({ studio: { id: 'sound' }, scene: { id: 'music' } });
});

it('round-trips ?game=<id> on /studios/game and clears it when navigating away', () => {
  const parsed = readWorkspacePage('?game=game-123', '', '/studios/game');
  expect(parsed.specialty?.id).toBe('game');
  expect(parsed.gameId).toBe('game-123');

  const opened = workspacePageHref('http://localhost/agent/chat-1', {
    specialty: parsed.specialty,
    gameId: 'game-123',
    skill: null,
    templates: false,
  });
  expect(opened).toBe('/studios/game?game=game-123');

  const withOverlay = workspacePageHref('http://localhost/studios/game?game=game-123', { templates: true });
  expect(withOverlay).toBe('/studios/game?game=game-123&templates=1');

  const cleared = workspacePageHref('http://localhost/studios/game?game=game-123', { specialty: parsed.specialty, gameId: null });
  expect(cleared).toBe('/studios/game');

  const leftGame = workspacePageHref('http://localhost/studios/game?game=game-123', { superAgent: true, superAgentChat: null });
  expect(leftGame).toBe('/agent');

  // Legacy /game?id=<id> and /studios/game?id=<id> links still resolve and canonicalize cleanly.
  const legacyShort = readWorkspacePage('?id=game-123', '', '/game');
  expect(legacyShort.specialty?.id).toBe('game');
  expect(legacyShort.gameId).toBe('game-123');
  expect(workspacePageHref('http://localhost/game?id=game-123', {})).toBe('/studios/game?game=game-123');
  expect(workspacePageHref('http://localhost/studios/game?id=game-123', {})).toBe('/studios/game?game=game-123');
  expect(workspacePageHref('http://localhost/?page=game&id=game-123', {})).toBe('/studios/game?game=game-123');
});

it('resolves Game aliases on cold loads and preserves the exact trial selection through refresh', () => {
  const pin = '0bd9f6cf-b697-4abc-b984-cc38cccbaf25';
  const search = '?mobile=1&lang=de&src=a%20b&src=c&templatePublicationId=' + pin;
  expect(readWorkspacePage('', '', '/studios/game/shorts').notFound).toBe(true);
  expect(readWorkspacePage('', '', '/studios/game/text-to-video').studio?.scene.id).toBe('text-to-video');
  for (const prefix of ['/game', '/studios/game']) {
    const url = prefix + '/play/lantern';
    const initial = readWorkspacePage(search, '#preview', url);
    expect(initial).toMatchObject({ gameId: 'lantern', gamePublicationId: pin, specialty: { id: 'game' } });
    const href = workspacePageHref('http://localhost' + url + search + '#preview', {});
    expect(href).toBe('/studios/game' + search + '&game=lantern#preview');
    const canonical = new URL(href, 'http://localhost');
    expect(readWorkspacePage(canonical.search, canonical.hash, canonical.pathname)).toEqual(initial);
    expect(workspacePageHref(canonical.href, { gameId: 'next' })).not.toContain('templatePublicationId');
    expect(readWorkspacePage('?game=first&game=second&id=old', '', prefix + '/app').gameId).toBe('first');
    expect(readWorkspacePage('?game=&id=old', '', prefix + '/app').gameId).toBe('old');
    expect(readWorkspacePage('?game=', '', prefix + '/app').gameId).toBeUndefined();
    expect(readWorkspacePage('', '', prefix + '/app/explore')).toMatchObject({ explore: true, specialty: null });
  }
});

it('round-trips the Game Studio template browse destination separately from game details', () => {
  const browseUrl = 'http://localhost/studios/game?view=templates';
  const parsed = readWorkspacePage('?view=templates', '', '/studios/game');
  expect(parsed.gameTemplates).toBe(true);
  expect(parsed.gameId).toBeUndefined();
  expect(workspacePageHref('http://localhost/explore', {
    specialty: parsed.specialty,
    gameTemplates: true,
  })).toBe('/studios/game?view=templates');
  expect(workspacePageHref(browseUrl, { templates: true })).toBe('/studios/game?view=templates&templates=1');
  expect(workspacePageHref(browseUrl, { gameId: 'game-123' })).toBe('/studios/game?game=game-123');
  expect(workspacePageHref(browseUrl, { specialty: parsed.specialty })).toBe('/studios/game');
  expect(workspacePageHref(browseUrl, { explore: true })).toBe('/explore');
  expect(readWorkspacePage('?game=game-123&view=templates', '', '/studios/game').gameTemplates).toBeUndefined();
});

it('round-trips ?mode=game on /agent and clears it when opening a chat or leaving Super Agent', () => {
  const parsed = readWorkspacePage('?mode=game', '', '/agent');
  expect(parsed.superAgent).toBe(true);
  expect(parsed.superAgentMode).toBe('game');

  const invalid = readWorkspacePage('?mode=unknown', '', '/agent');
  expect(invalid.superAgentMode).toBeUndefined();

  const href = workspacePageHref('http://localhost/explore', {
    superAgent: true,
    superAgentChat: null,
    superAgentMode: 'game',
  });
  expect(href).toBe('/agent?mode=game');

  const cleared = workspacePageHref('http://localhost/agent?mode=game', { superAgentMode: null });
  expect(cleared).toBe('/agent');

  const left = workspacePageHref('http://localhost/agent?mode=game', { explore: true });
  expect(left).toBe('/explore');
});

it('round-trips ?mode=design and ?scene=<module> on /agent, preserves legacy modes and /design/*, and clears scene on exit', () => {
  const baseDesign = readWorkspacePage('?mode=design', '', '/agent');
  expect(baseDesign).toMatchObject({ superAgent: true, superAgentMode: 'design' });
  expect(baseDesign.superAgentDesignModule).toBeUndefined();

  for (const mod of ['prototype', 'mobile-app', 'deck', 'document', 'web-clone', 'live-artifact', 'webgl', 'image'] as const) {
    const parsed = readWorkspacePage(`?mode=design&scene=${mod}`, '', '/agent');
    expect(parsed).toMatchObject({ superAgent: true, superAgentMode: 'design', superAgentDesignModule: mod });
    const href = workspacePageHref('http://localhost/explore', {
      superAgent: true,
      superAgentChat: null,
      superAgentMode: 'design',
      superAgentDesignModule: mod,
    });
    expect(href).toBe(`/agent?mode=design&scene=${mod}`);
  }

  const invalidScene = readWorkspacePage('?mode=design&scene=bogus', '', '/agent');
  expect(invalidScene).toMatchObject({ superAgent: true, superAgentMode: 'design' });
  expect(invalidScene.superAgentDesignModule).toBeUndefined();

  const roundTripMobile = workspacePageHref('http://localhost/explore', {
    superAgent: true,
    superAgentChat: null,
    superAgentMode: 'design',
    superAgentDesignModule: 'mobile-app',
  });
  expect(roundTripMobile).toBe('/agent?mode=design&scene=mobile-app');

  expect(workspacePageHref('http://localhost/agent?mode=design&scene=mobile-app', { superAgentMode: null })).toBe('/agent');
  expect(workspacePageHref('http://localhost/agent?mode=design&scene=mobile-app', { explore: true })).toBe('/explore');
  expect(workspacePageHref('http://localhost/agent?mode=design&scene=mobile-app', { superAgentMode: 'game' })).toBe('/agent?mode=game');

  for (const legacy of ['website', 'deck', 'document', 'image', 'research', 'visualization'] as const) {
    expect(readWorkspacePage(`?mode=${legacy}`, '', '/agent')).toMatchObject({
      superAgent: true,
      superAgentMode: legacy,
    });
    expect(
      workspacePageHref('http://localhost/explore', {
        superAgent: true,
        superAgentChat: null,
        superAgentMode: legacy,
        superAgentDesignModule: null,
      }),
    ).toBe(`/agent?mode=${legacy}`);
  }
  expect(readWorkspacePage('', '', '/design/prototype')).toMatchObject({
    designScene: 'prototype',
    superAgent: false,
  });
  expect(readWorkspacePage('', '', '/studios/design')).toMatchObject({
    designScene: 'prototype',
    superAgent: false,
  });
  expect(readWorkspacePage('?scene=deck', '', '/studios/design')).toMatchObject({
    designScene: 'deck',
    superAgent: false,
  });
  expect(readWorkspacePage('?scene=website', '', '/studios/design')).toMatchObject({
    designScene: 'prototype',
    superAgent: false,
  });
  expect(readWorkspacePage('', '', '/design/projects/proj-42')).toMatchObject({
    designScene: 'projects',
    designProject: 'proj-42',
    superAgent: false,
  });
  expect(readWorkspacePage('', '', '/studios/design/projects/proj-42')).toMatchObject({
    designScene: 'projects',
    designProject: 'proj-42',
    superAgent: false,
  });
  expect(workspacePageHref('http://localhost/explore', { designScene: 'prototype' })).toBe('/studios/design');
  expect(workspacePageHref('http://localhost/explore', { designScene: 'deck' })).toBe('/studios/design?scene=deck');
  expect(workspacePageHref('http://localhost/explore', { designScene: 'projects', designProject: 'proj-42' })).toBe('/design/projects/proj-42');
  expect(workspacePageHref('http://localhost/explore', { designScene: 'projects', designProject: null })).toBe('/design/projects');
  expect(readWorkspacePage('', '', '/studios/motion')).toMatchObject({
    superAgent: true,
    superAgentChat: null,
    superAgentMode: 'motion',
    motion: false,
  });
  expect(readWorkspacePage('?template=product-promo', '', '/studios/motion')).toMatchObject({
    superAgent: true,
    superAgentMode: 'motion',
    template: 'product-promo',
  });
  expect(workspacePageHref('http://localhost/studios/motion?template=product-promo', { template: null })).toBe('/studios/motion');
});

it.each(['/studios/game', '/agent?mode=game'])('round-trips News with overlays and clears the view when leaving %s', base => {
  const url = new URL(base, 'http://localhost');
  url.searchParams.set('view', 'news');
  const parsed = readWorkspacePage(url.search, '', url.pathname);
  expect(parsed.gameNews).toBe(true);
  expect(parsed.gameTemplates).toBeUndefined();
  expect(workspacePageHref(url.href, { templates: true })).toBe(`${url.pathname}${url.search}&templates=1`);
  expect(workspacePageHref(url.href, { explore: true })).toBe('/explore');
  expect(workspacePageHref(url.href, { gameId: 'game-123' })).not.toContain('view=news');
  url.searchParams.set('game', 'game-123');
  expect(readWorkspacePage(url.search, '', url.pathname).gameNews).toBeUndefined();
});

it.each(['/agent', '/explore?entry=workspace'])('keeps the sidebar for image and video links from %s', source => {
  for (const scene of ['text-to-image', 'image-to-video'] as const) {
    const target = new URL(workspacePageHref(`http://localhost${source}`, {
      studio: mediaEditorDestination(scene, 'selected-model'),
    }), 'http://localhost');
    expect(target.pathname).toBe(`/create/${scene}`);
    expect(readWorkspacePage(target.search, '', target.pathname).studio).toMatchObject({
      workspaceRail: true, model: 'selected-model', scene: { id: scene },
    });
  }
});

it('round-trips ?tab=community and ?hub= on image/video generators, keeps them across model changes, and drops mismatched modalities', () => {
  const imageHref = workspacePageHref('http://localhost/explore', {
    studio: mediaEditorDestination('text-to-image'),
    studioTab: 'community',
    communityHub: 'nano-banana-3',
  });
  expect(imageHref).toBe('/create/text-to-image?tab=community&hub=nano-banana-3');
  expect(readWorkspacePage('?tab=community&hub=nano-banana-3', '', '/create/text-to-image')).toMatchObject({
    studioTab: 'community',
    communityHub: 'nano-banana-3',
    studio: { scene: { id: 'text-to-image' } },
  });

  // Selecting a model inside the same scene preserves Community tab and hub selection.
  const withPinnedModel = workspacePageHref('http://localhost/create/text-to-image?tab=community&hub=nano-banana-3', {
    studio: mediaEditorDestination('text-to-image', 'atlascloud:google/nano-banana-2/text-to-image'),
  });
  expect(withPinnedModel).toBe('/create/text-to-image?model=atlascloud%3Agoogle%2Fnano-banana-2%2Ftext-to-image&tab=community&hub=nano-banana-3');

  // Switching Community model hub updates ?hub= in place while keeping the pinned tab.
  expect(
    workspacePageHref('http://localhost/create/text-to-image?tab=community&hub=nano-banana-3', {
      studioTab: 'community',
      communityHub: 'gpt-image-2-6',
    }),
  ).toBe('/create/text-to-image?tab=community&hub=gpt-image-2-6');

  // Video generator ignores an image-only hub parameter cleanly.
  expect(readWorkspacePage('?tab=community&hub=nano-banana-3', '', '/create/text-to-video')).toMatchObject({
    studioTab: 'community',
  });
  expect(readWorkspacePage('?tab=community&hub=nano-banana-3', '', '/create/text-to-video').communityHub).toBeUndefined();

  // Video hub round-trips cleanly and clears on leaving to Explore.
  const videoHref = workspacePageHref('http://localhost/explore', {
    studio: mediaEditorDestination('text-to-video'),
    studioTab: 'community',
    communityHub: 'happywan',
  });
  expect(videoHref).toBe('/create/text-to-video?tab=community&hub=happywan');
  const geminiVideoHref = workspacePageHref('http://localhost/explore', {
    studio: mediaEditorDestination('text-to-video'),
    studioTab: 'community',
    communityHub: 'gemini-4',
  });
  expect(geminiVideoHref).toBe('/create/text-to-video?tab=community&hub=gemini-4');
  expect(readWorkspacePage('?tab=community&hub=gemini-4', '', '/create/text-to-image').communityHub).toBeUndefined();
  expect(workspacePageHref(`http://localhost${videoHref}`, { explore: true })).toBe('/explore');
  expect(
    workspacePageHref(`http://localhost${videoHref}`, {
      studio: mediaEditorDestination('image-edit'),
    }),
  ).toBe('/create/image-edit');
});

it.each(['/cinema/text-to-video', '/create/text-to-video'])('opens Seedance 2.6 from %s', pathname => {
  expect(readWorkspacePage('?tab=community&hub=seedance-2-6', '', pathname)).toMatchObject({
    studioTab: 'community',
    communityHub: 'seedance-2-6',
    studio: { scene: { id: 'text-to-video' } },
  });
});

it.each([
  ['/design/slides', 'deck'],
  ['/design/ppt', 'deck'],
  ['/design/doc', 'document'],
])('normalizes Design Studio scenario alias %s to %s without falling back to text-to-image (OPEND-8287)', (pathname, expectedScene) => {
  const parsed = readWorkspacePage('', '', pathname);
  expect(parsed.designScene).toBe(expectedScene);
  expect(parsed.studio).toBeNull();
});

it('round-trips /odi and /channels without disturbing existing workspace routes', () => {
  expect(readWorkspacePage('', '', '/odi')).toMatchObject({ odi: true, settings: null, notFound: false });
  expect(readWorkspacePage('?page=odi', '', '/')).toMatchObject({ odi: true, settings: null, notFound: false });
  expect(readWorkspacePage('', '', '/channels')).toMatchObject({ settings: 'channels', notFound: false });
  expect(Boolean(readWorkspacePage('', '', '/channels').odi)).toBe(false);
  expect(readWorkspacePage('?page=channels', '', '/')).toMatchObject({ settings: 'channels', notFound: false });
  expect(Boolean(readWorkspacePage('?page=channels', '', '/').odi)).toBe(false);
  expect(readWorkspacePage('', '', '/settings/channels')).toMatchObject({ settings: 'channels', notFound: false });
  const odiHref = workspacePageHref('http://localhost/explore', { odi: true });
  expect(odiHref).toBe('/odi');
  const channelsHref = workspacePageHref('http://localhost/odi', { settings: 'channels' });
  expect(channelsHref).toBe('/settings/channels');
  expect(workspacePageHref('http://localhost/odi', { explore: true })).toBe('/explore');
});

it('opens the short drama preview from Create and clears it on studio navigation', () => {
  const source = 'http://localhost/agent?mode=motion';
  const preview = new URL(workspacePageHref(source, { shortDrama: true, templates: false }), source);
  expect(preview.pathname).toBe('/short-drama');
  expect(readWorkspacePage(preview.search, '', preview.pathname)).toMatchObject({
    shortDrama: true, superAgent: false, templates: false, notFound: false,
  });
  expect(workspacePageHref(preview.href, { motion: true })).toBe('/motion');
});

it('redirects legacy cloud model links to English for an unsupported browser locale', () => {
  setCachedCloudDisklessMode(true);
  vi.stubGlobal('navigator', { languages: ['nl-NL'] });
  try {
    expect(workspacePageHref('https://studio.test/model-hub/nano-banana-3?q=1#demo', {}))
      .toBe('/en/models/nano-banana-3?q=1#demo');
  } finally {
    vi.unstubAllGlobals();
    setCachedCloudDisklessMode(null);
  }
});

it('round-trips saved TV adaptations without carrying the session into a new destination', () => {
  const old = 'http://localhost/studios/tv/remake?session=source-123&run=run-1';
  expect(readWorkspacePage('?session=source-123&run=run-1', '', '/studios/tv/remake').tvPath)
    .toBe('/remake?session=source-123&run=run-1');
  const next = new URL(workspacePageHref(old, { tvPath: '/remake?adapt=adapt-abcd' }), old);
  expect(next.pathname + next.search).toBe('/studios/tv/remake?adapt=adapt-abcd');
  expect(workspacePageHref(old, { tvPath: null })).toBe('/studios/tv');
  expect(workspacePageHref(old, { superAgent: true })).not.toMatch(/source-123|run-1/);
});

it('round-trips TV history entries and drops the previous workspace route on reset', () => {
  const source = 'https://example.test/studios/tv';
  const paths = ['/featured?template=%E4%B8%AD%26%2B%3F', '/remake?session=a%2Fb&run=1%2B2', '/projects/p/canvas/c'];
  let href = source;
  for (const tvPath of [...paths, ...paths.slice().reverse(), ...paths]) {
    const next = new URL(workspacePageHref(href, { tvPath }), source);
    expect(next.pathname + next.search).toBe('/studios/tv' + tvPath);
    const restored = readWorkspacePage(next.search, '', next.pathname);
    expect(restored.tvPath).toBe(tvPath);
    expect(restored.template).toBeNull();
    expect(workspacePageHref(next.href, { tvPath: null })).toBe('/studios/tv');
    href = next.href;
  }
});

it('ignores host controls reported by TV and refuses paths outside its mount', () => {
  const source = 'https://example.test/studios/tv';
  expect(workspacePageHref(source, { tvPath: '/featured?template=t&workspaceId=w&effectiveWriteAccess=writable&embed=1&returnTo=evil' }))
    .toBe('/studios/tv/featured?template=t');
  for (const tvPath of ['//evil.test', '/%2e%2e/admin', '/\\evil.test', 'https://evil.test']) {
    expect(workspacePageHref(source, { tvPath })).toBe('/studios/tv');
  }
});

it.each([
  '/projects/p%2Fq/canvas/c%3Fx',
  '/projects/p/interactive/c?story=story_01&mode=play',
  '/projects/p/storyboard/c?from=remake&session=s&run=r',
  '/remake?adapt=legacy',
])('keeps TV deep link %s scoped to its destination', tvPath => {
  const source = new URL('https://example.test/studios/tv' + tvPath);
  expect(readWorkspacePage(source.search, '', source.pathname).tvPath).toBe(tvPath);
  expect(workspacePageHref(source.href, { tvPath: null })).toBe('/studios/tv');
});

it.each(['/featured?template=t', '/remake?session=s&run=r', '/projects/p/storyboard/c?from=remake&session=s&run=r'])(
  'retains allowlisted parameters in legacy tvPath %s', path => {
    const search = new URLSearchParams({ tvPath: path + '&workspaceId=forged', template: 'outer' });
    expect(readWorkspacePage('?' + search, '', '/studios/tv').tvPath).toBe(path);
  },
);

it('resolves canonical Studio entry patches across cloud and feature-flag combinations', () => {
  const fullCloud: StudioRouteFlags = {
    cloudDiskless: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    gameStudioEnabled: true,
    opentvCloudEnabled: true,
    openAdsEnabled: true,
    gameShellEnabled: false,
  };

  expect(workspacePageHref('http://localhost/explore', motionStudioEntry)).toBe('/studios/motion');
  expect(motionStudioEntry.selectedAgentMode).toBe('motion');

  const designCloud = resolveStudioEntryPatch('design', fullCloud)!;
  expect(designCloud.selectedAgentMode).toBe('design');
  expect(workspacePageHref('http://localhost/explore?utm_source=nav#hero', designCloud)).toBe('/studios/design?utm_source=nav#hero');

  const designDeck = resolveStudioEntryPatch('design', fullCloud, { designScene: 'deck' })!;
  expect(designDeck.selectedAgentMode).toBe('design');
  expect(workspacePageHref('http://localhost/explore', designDeck)).toBe('/studios/design?scene=deck');

  const designImageModule = resolveStudioEntryPatch('design', fullCloud, { designModule: 'image' })!;
  expect(workspacePageHref('http://localhost/explore', designImageModule)).toBe('/agent?mode=design&scene=image');

  const designNoCloudFlag = resolveStudioEntryPatch('design', { ...fullCloud, opendesignCloudEnabled: false })!;
  expect(designNoCloudFlag.selectedAgentMode).toBe('design');
  expect(workspacePageHref('http://localhost/explore', designNoCloudFlag)).toBe('/agent?mode=design&scene=prototype');

  const designLocalMode = resolveStudioEntryPatch('design', { ...fullCloud, cloudDiskless: false })!;
  expect(workspacePageHref('http://localhost/explore', designLocalMode)).toBe('/agent?mode=design&scene=prototype');

  const designDisabled = resolveStudioEntryPatch('design', { ...fullCloud, designStudioEnabled: false })!;
  expect(designDisabled.selectedAgentMode).toBeUndefined();
  expect(workspacePageHref('http://localhost/explore', designDisabled)).toBe('/design/text-to-image');

  const gameSameDoc = resolveStudioEntryPatch('game', fullCloud, { preserveDocumentState: true })!;
  expect(gameSameDoc.selectedAgentMode).toBe('game');
  expect(workspacePageHref('http://localhost/explore', gameSameDoc)).toBe('/studios/game');

  const gameStandalonePlain = resolveStudioEntryPatch('game', { ...fullCloud, gameShellEnabled: true })!;
  expect(workspacePageHref('http://localhost/explore', gameStandalonePlain)).toBe('/studios/game');

  const gameStandaloneSeed = resolveStudioEntryPatch('game', { ...fullCloud, gameShellEnabled: true }, { preserveDocumentState: true })!;
  expect(gameStandaloneSeed.selectedAgentMode).toBe('game');
  expect(workspacePageHref('http://localhost/explore', gameStandaloneSeed)).toBe('/agent?mode=game');

  expect(resolveStudioEntryPatch('game', { ...fullCloud, gameStudioEnabled: false })).toBeNull();
  expect(workspacePageHref('http://localhost/explore', resolveStudioEntryPatch('tv', fullCloud)!)).toBe('/studios/tv');
  expect(resolveStudioEntryPatch('tv', { ...fullCloud, opentvCloudEnabled: false })).toBeNull();
  expect(workspacePageHref('http://localhost/explore', resolveStudioEntryPatch('ads', fullCloud)!)).toBe('/studios/ads');
  expect(resolveStudioEntryPatch('ads', { ...fullCloud, openAdsEnabled: false })).toBeNull();
  expect(resolveStudioEntryPatch('motion', fullCloud, { explicit: false })?.selectedAgentMode).toBeUndefined();
});

it('resolves Super Agent mode entries to canonical Studio routes while preserving non-studio modes', () => {
  const fullCloud: StudioRouteFlags = {
    cloudDiskless: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    gameStudioEnabled: true,
    opentvCloudEnabled: true,
    openAdsEnabled: true,
    gameShellEnabled: false,
  };

  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('game', fullCloud))).toBe('/studios/game');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('game', { ...fullCloud, gameShellEnabled: true }, { preserveDocumentState: true }))).toBe('/agent?mode=game');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('motion', fullCloud))).toBe('/studios/motion');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('design', fullCloud))).toBe('/studios/design');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('design', fullCloud, { designModule: 'deck' }))).toBe('/studios/design?scene=deck');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('design', fullCloud, { designModule: 'image' }))).toBe('/agent?mode=design&scene=image');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('website', fullCloud))).toBe('/studios/design');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('deck', fullCloud))).toBe('/studios/design?scene=deck');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('document', fullCloud))).toBe('/studios/design?scene=document');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('tv', fullCloud))).toBe('/studios/tv');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('audio', fullCloud))).toBe('/agent?mode=audio');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch(null, fullCloud))).toBe('/agent');
  expect(workspacePageHref('http://localhost/agent/chat-1', resolveAgentModeRoutePatch('design', fullCloud, { chatId: 'chat-1' }))).toBe('/agent/chat-1?mode=design');

  const localFlags: StudioRouteFlags = { ...fullCloud, cloudDiskless: false };
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('design', localFlags, { designModule: null }))).toBe('/agent?mode=design');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('website', localFlags))).toBe('/agent?mode=website');
  expect(workspacePageHref('http://localhost/agent', resolveAgentModeRoutePatch('deck', localFlags))).toBe('/agent?mode=deck');

  // When Design Studio is feature-disabled, Agent design/prototype mode falls back to image studio without selectedAgentMode.
  const designDisabledFlags: StudioRouteFlags = { ...fullCloud, designStudioEnabled: false };
  const disabledDesignPatch = resolveAgentModeRoutePatch('design', designDisabledFlags, { designModule: 'prototype' });
  expect(disabledDesignPatch.selectedAgentMode).toBeUndefined();
  expect(workspacePageHref('http://localhost/agent', disabledDesignPatch)).toBe('/design/text-to-image?entry=workspace');
});

it('defers Super Agent handoff announce on active canonical Motion, Design Cloud, and TV canvas companion routes', () => {
  const motionCanonical = readWorkspacePage('', '', '/studios/motion');
  const designHome = readWorkspacePage('', '', '/studios/design');
  const designDeck = readWorkspacePage('?scene=deck', '', '/studios/design');
  const designProject = readWorkspacePage('', '', '/design/projects/proj-1');
  const tvCanvas = readWorkspacePage('', '', '/studios/tv/projects/p-1/canvas/c-1');
  const tvHome = readWorkspacePage('', '', '/studios/tv');

  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: motionCanonical,
    templatesPage: false,
    gameStudioEnabled: true,
    targetChatId: null,
  })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: designHome,
    templatesPage: false,
    gameStudioEnabled: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    targetChatId: null,
  })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: designDeck,
    templatesPage: false,
    gameStudioEnabled: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    targetChatId: null,
  })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: designProject,
    templatesPage: false,
    gameStudioEnabled: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: true,
    targetChatId: null,
  })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: designHome,
    templatesPage: false,
    gameStudioEnabled: true,
    designStudioEnabled: true,
    opendesignCloudEnabled: false,
    targetChatId: null,
  })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: designHome,
    templatesPage: false,
    gameStudioEnabled: true,
    designStudioEnabled: false,
    opendesignCloudEnabled: true,
    targetChatId: null,
  })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: tvCanvas,
    templatesPage: false,
    gameStudioEnabled: true,
    opentvCloudEnabled: true,
    targetChatId: null,
  })).toBe(true);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: tvHome,
    templatesPage: false,
    gameStudioEnabled: true,
    opentvCloudEnabled: true,
    targetChatId: null,
  })).toBe(false);
  expect(shouldDeferSuperAgentHandoffAnnounce({
    page: tvCanvas,
    templatesPage: false,
    gameStudioEnabled: true,
    opentvCloudEnabled: false,
    targetChatId: null,
  })).toBe(false);
});
