import test from 'node:test';
import assert from 'node:assert/strict';
import { explorePreview, providerSettingsPreview, templateLibraryPreview } from '../shared/workspace-url.ts';
import { translations, languages, installationFallbackWelcome } from '../mcp-ui/template-recommendations/i18n.ts';

const origin = 'http://127.0.0.1:4173';
test('Explore handoff preserves workspace presentation without creating a project', () => {
  for (const embedded of [undefined, true, false]) {
    for (const presentation of [undefined, 'foreground', 'background', 'now']) {
      const result = explorePreview(origin, { embedded, presentation });
      const handoff = result.previewHandoff;
      assert.equal(result.target, 'explore');
      assert.equal(result.previewUrl, origin + '/explore' + (embedded === false ? '' : '?embed=1'));
      assert.equal(result.projectCreated, false);
      assert.equal(result.openedByHost, false);
      assert.equal(handoff.target, 'explore');
      assert.equal(handoff.previewUrl, result.previewUrl);
      assert.equal(handoff.placement, 'right');
      assert.equal(handoff.reuseExistingTab, true);
      assert.equal(handoff.presentation, presentation ?? 'foreground');
      assert.equal(handoff.focusPolicy, presentation === 'background' ? 'background' : presentation === 'now' ? 'switch_to_calling_chat' : 'preserve_current_chat');
      assert.equal(handoff.hostActionRequired, presentation !== 'background');
      assert.equal(handoff.state, presentation === 'background' ? 'background' : 'pending');
      assert.equal(handoff.openedByHost, false);
      if (presentation === 'background') assert.equal(handoff.nextAction, null);
      else {
        assert.equal(handoff.nextAction?.previewUrl, result.previewUrl);
        assert.equal(handoff.nextAction?.codex.arguments.target.url, result.previewUrl);
      }
      assert.match(handoff.instructions, /Confirm Explore is visible/);
      assert.match(handoff.instructions, /Do not create or select a project/);
    }
  }
  assert.equal(templateLibraryPreview(origin).previewUrl, origin + '/?templates=1&embed=1');
  assert.equal(templateLibraryPreview(origin, { embedded: false }).previewUrl, origin + '/?templates=1');

  const taggedExplore = explorePreview(origin, {
    localAgentUtm: { clientName: 'WorkBuddy/2.0', medium: 'mcp', content: 'explore' },
  });
  const taggedExploreUrl = new URL(taggedExplore.previewUrl);
  assert.equal(taggedExploreUrl.pathname, '/explore');
  assert.equal(taggedExploreUrl.searchParams.get('embed'), '1');
  assert.equal(taggedExploreUrl.searchParams.get('utm_source'), 'local_agent');
  assert.equal(taggedExploreUrl.searchParams.get('utm_medium'), 'mcp');
  assert.equal(taggedExploreUrl.searchParams.get('utm_campaign'), 'workbuddy');
  assert.equal(taggedExploreUrl.searchParams.get('utm_content'), 'explore');
  assert.equal(taggedExplore.previewHandoff.previewUrl, taggedExplore.previewUrl);
  assert.equal(taggedExplore.previewHandoff.nextAction?.previewUrl, taggedExplore.previewUrl);
  assert.equal(taggedExplore.previewHandoff.nextAction?.codex.arguments.target.url, taggedExplore.previewUrl);

  const taggedTemplates = templateLibraryPreview(origin, {
    localAgentUtm: { clientName: 'codex', medium: 'mcp', content: 'templates' },
  });
  const taggedTemplatesUrl = new URL(taggedTemplates.previewUrl);
  assert.equal(taggedTemplatesUrl.searchParams.get('templates'), '1');
  assert.equal(taggedTemplatesUrl.searchParams.get('utm_source'), 'local_agent');
  assert.equal(taggedTemplatesUrl.searchParams.get('utm_campaign'), 'codex');
  assert.equal(taggedTemplatesUrl.searchParams.get('utm_content'), 'templates');

  const taggedProviders = providerSettingsPreview(origin, {
    entry: 'agent_providers',
    localAgentUtm: { clientName: 'CodeBuddy-CLI', medium: 'mcp', content: 'providers' },
  });
  const taggedProvidersUrl = new URL(taggedProviders.previewUrl);
  assert.equal(taggedProvidersUrl.searchParams.get('utm_source'), 'local_agent');
  assert.equal(taggedProvidersUrl.searchParams.get('utm_campaign'), 'codebuddy-cli');
  assert.equal(taggedProvidersUrl.searchParams.get('utm_content'), 'providers');
});

test('all seven welcomes distinguish Explore from the DSH library view', () => {
  for (const language of languages) {
    const { heading, discovery, libraryHeading, libraryDiscovery } = translations[language].welcome;
    assert.notEqual(heading, libraryHeading, language);
    assert.notEqual(discovery, libraryDiscovery, language);
    assert(libraryHeading && libraryDiscovery);
    assert.equal(installationFallbackWelcome(language, 'templates'), [libraryHeading, translations[language].welcome.introduction, libraryDiscovery].join('\n\n'));
    assert.equal(installationFallbackWelcome(language), [heading, translations[language].welcome.introduction, discovery].join('\n\n'));
  }
  assert.equal(translations.zh.welcome.heading, '🎉 OpenMotion 安装好啦，右侧就是探索页！');
  assert.equal(translations.zh.welcome.discovery, '点右上角「模板」进入模板库，支持搜索，找到喜欢的点击「复刻模板」就能开始你的创作！');
  assert.equal(translations.en.welcome.heading, '🎉 OpenMotion is installed. Explore is open on the right!');
  assert.equal(translations.en.welcome.discovery, 'Open Templates at the top right to search the library. When you find one you like, choose Recreate template to start creating!');
  assert.equal(translations.zh.welcome.libraryHeading, '🎉 OpenMotion 安装好啦，右侧就是模板库！');
});

test('opening a workspace page is not reported as opening a project', async () => {
  const { trackPhase1Result } = await import('../shared/tracking.ts');
  const events: string[] = [];
  const tracking = { track: (event: string) => { events.push(event); } } as unknown as Parameters<typeof trackPhase1Result>[0];
  for (const target of ['explore', 'templates', 'providers']) trackPhase1Result(tracking, 'motion_open_preview', { target, action: 'open' }, { target });
  assert.deepEqual(events, []);
  trackPhase1Result(tracking, 'motion_open_preview', { projectId: '11111111-1111-4111-8111-111111111111' }, { projectId: '11111111-1111-4111-8111-111111111111' });
  assert.deepEqual(events, ['project_open_result']);
});

test('OPEND-8434: providerSettingsPreview restricts Free/Go plan-upgrade wording to explicit upgrade entries', () => {
  const balanceGated = providerSettingsPreview(origin, {
    entry: 'agent_media_balance_low',
    modelProvidersEnabled: false,
  });
  assert.match(balanceGated.previewHandoff.instructions, /Verify that Default models is visible/);
  assert.doesNotMatch(balanceGated.previewHandoff.instructions, /Free and Go do not/i);

  const genericGated = providerSettingsPreview(origin, {
    entry: 'agent_providers',
    modelProvidersEnabled: false,
  });
  assert.match(genericGated.previewHandoff.instructions, /Verify that Default models is visible/);
  assert.match(genericGated.previewHandoff.instructions, /never attribute approval timeouts/i);
  assert.doesNotMatch(genericGated.previewHandoff.instructions, /Free and Go do not/i);

  const upgradeFreeGated = providerSettingsPreview(origin, {
    entry: 'agent_media_upgrade_free',
    modelProvidersEnabled: false,
  });
  assert.match(upgradeFreeGated.previewHandoff.instructions, /Free and Go do not/i);
});
