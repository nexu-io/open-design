// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { GalleryTemplate } from '../../../shared/catalog';
import { buildBrowserTrackingRuntimeConfig } from '../../../shared/tracking-runtime-config.ts';
import * as explore from './exploreTracking';
import * as pages from './pageTracking';
import { defaultSkillParameters, motionSkills } from './skillCatalog';
import * as templates from './templateLibraryTracking';
import { configureTrackingV2, flushTrackingV2, resetTrackingV2ForTests } from './trackingV2';

const events: { event_name: string; studio: string; work_type: string; properties: Record<string, unknown> }[] = [];
const template = { id: 'title-reveal', title: 'PRIVATE_DISPLAY_TEXT' } as GalleryTemplate;
const skill = motionSkills.find(item => item.id === 'anime-js')!;
const context = { sort: 'recommended', filterCount: 0 } as const;
const view = { id: 'view-1', placement: 'catalog' } as const;
const properties = (name: string) => events.filter(event => event.event_name === name).map(event => event.properties);

beforeEach(() => {
  events.length = 0;
  Object.defineProperty(navigator, 'doNotTrack', { configurable: true, value: '0' });
  vi.stubGlobal('fetch', vi.fn(async (_path: string, init?: RequestInit) => {
    events.push(...(JSON.parse(String(init?.body ?? '{}')).events ?? []));
    return Response.json({ ok: true });
  }));
  configureTrackingV2(buildBrowserTrackingRuntimeConfig({
    protocol: 'v2', env: 'test', surface: 'cloud_web', appVersion: '2.0.0', appCommit: '1234567',
    posthogEnabled: true, allowlistEnabled: true,
  }));
});

afterEach(() => {
  resetTrackingV2ForTests();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

it('reports distinct template and Skill detail exposures and deduplicates each within a visit', async () => {
  templates.reportDetailShown(template, view, 2);
  templates.reportDetailShown(template, view, 2);
  pages.reportSkillDetailShown(skill, 'skill-view-1');
  pages.reportSkillDetailShown(skill, 'skill-view-2');
  pages.reportSkillDetailShown(motionSkills[0]!, 'skill-view-3');
  expect(await flushTrackingV2()).toBe('accepted');
  expect(properties('element_viewed')).toEqual([
    { page: 'template_detail', scene: 'templates', area: 'template_detail', element: 'detail', template_id: 'title-reveal', position: 2 },
    { page: 'explore', scene: 'skills', area: 'template_detail', element: 'detail' },
    { page: 'explore', scene: 'skills', area: 'template_detail', element: 'detail' },
  ]);
  expect(events[0]).toMatchObject({ studio: 'motion', work_type: 'motion' });
  expect(events.slice(1).every(event => event.studio === 'none' && event.work_type === 'none')).toBe(true);
  expect(events.some(event => event.properties.page === 'library' || event.properties.nav_target === 'library')).toBe(false);
});

it('records one outcome per copy and omits failures that never show a template fallback', async () => {
  templates.reportCopyResult(template, 'clipboard_written', crypto.randomUUID(), false, view);
  templates.reportCopyResult(template, 'manual_fallback_shown', crypto.randomUUID(), false, view);
  templates.reportCopyResult(template, 'failed', crypto.randomUUID(), false, view);
  const instructionAttempt = crypto.randomUUID();
  pages.reportSkillDetailClick(skill, 'copy_instruction', view.id, instructionAttempt);
  pages.reportSkillCopyResult(skill, 'instruction', 'clipboard_written', instructionAttempt, { ...defaultSkillParameters, subject: 'PRIVATE_BRIEF_TEXT' }, view.id);
  const commandAttempt = crypto.randomUUID();
  pages.reportSkillCommandCopyClicked(skill, view.id, commandAttempt);
  pages.reportSkillCopyResult(skill, 'command', 'manual_fallback_shown', commandAttempt, defaultSkillParameters, view.id);
  pages.reportSkillDetailClick(skill, 'open_command', view.id);
  pages.reportMcpClick('mcp_client', 'client_tab', { mcp_client: 'claude' });
  pages.reportMcpCopyResult('manual_config', 'failed', 'claude');
  pages.reportMcpCopyResult('connection_instruction', 'clipboard_written', 'claude');
  expect(await flushTrackingV2()).toBe('accepted');
  expect(properties('element_clicked').map(({ page, scene, area, element, option_value }) => [page, scene, area, element, option_value])).toEqual([
    ['template_detail', 'templates', 'template_detail', 'copy_instruction', 'clipboard_written'],
    ['template_detail', 'templates', 'template_detail', 'copy_instruction', 'manual_fallback_shown'],
    ['explore', 'skills', 'skills_library', 'copy_instruction', 'clipboard_written'],
    ['explore', 'skills', 'skills_library', 'copy_command', 'manual_fallback_shown'],
    ['explore', 'skills', 'skills_library', 'open_command', 'anime_js'],
    ['settings', undefined, 'mcp_connect', 'client_tab', 'claude'],
    ['settings', undefined, 'mcp_connect', 'copy_config', 'manual_fallback_shown'],
    ['settings', undefined, 'mcp_connect', 'copy_instruction', 'clipboard_written'],
  ]);
  expect(events.filter(event => event.properties.area === 'skills_library').every(event => event.studio === 'none' && event.work_type === 'none')).toBe(true);
  expect(events.some(event => event.properties.page === 'library' || event.properties.nav_target === 'library')).toBe(false);
  expect(JSON.stringify(events)).not.toMatch(/PRIVATE_/);
});

it('connects search recovery exposure and choices with safe, distinct option values', async () => {
  templates.reportRecoveryShown('no_results', context);
  templates.reportZeroResultSkillsShown(2, context);
  templates.reportZeroResultSkillClicked(skill, 2, context);
  templates.reportRecoveryAction('reference_source_select', context, 'library_home', 'local');
  templates.reportRecoveryAction('copy_brief', context, 'library_home', 'local');
  templates.reportSearchHandoff('local', crypto.randomUUID(), 'manual_fallback', context);
  templates.reportGuideShown(template, view);
  templates.reportSurprise(context, 5);
  templates.reportDiscoveryClick('filter_option', context, { option: 'Film Noir' });
  templates.reportDiscoveryClick('filter_option', context, { option: 'https://private.example/join' });
  templates.reportUseClicked(template, 'open_edit', view);
  templates.reportUseClicked(template, 'recreate', view);
  expect(await flushTrackingV2()).toBe('accepted');
  expect(properties('element_viewed').map(({ page, scene, element }) => [page, scene, element])).toEqual([
    ['explore', 'templates', 'search_recovery'],
    ['explore', 'templates', 'skill_fallback'],
    ['template_detail', 'templates', 'guide'],
  ]);
  expect(properties('element_clicked').map(({ page, scene, element, option_value }) => [page, scene, element, option_value])).toEqual([
    ['explore', 'templates', 'open_skill_fallback', 'anime_js'],
    ['explore', 'templates', 'reference_source_select', 'local'],
    ['explore', 'templates', 'copy_brief', 'manual_fallback_shown'],
    ['explore', 'templates', 'surprise_me', undefined],
    ['explore', undefined, 'filter', 'film_noir'],
    ['explore', undefined, 'filter', undefined],
    ['template_detail', undefined, 'use_template', 'open_edit'],
    ['template_detail', undefined, 'use_template', 'recreate'],
  ]);
  expect(events.some(event => event.properties.page === 'library' || event.properties.nav_target === 'library')).toBe(false);
  expect(JSON.stringify(events)).not.toContain('private.example');
});

it('reports Explore, hub, palette, Skill and Settings actions without another page arrival', async () => {
  explore.reportCreativeClick('explore', 'explore_collection', 'open_collection', { collection: 'Fable-5.2', navTarget: 'Model-Hub' });
  explore.reportExploreCollectionBannerView('Fable-5.2');
  explore.reportExploreCollectionBannerView('Fable-5.2');
  explore.reportHubClick('Fable-5.2', 'hub_videos', 'open_detail', { template: template.id, position: 2 });
  explore.reportHubCardImpression('Fable-5.2', template.id, 2, false);
  explore.reportHubCardImpression('Fable-5.2', template.id, 2, false);
  pages.reportCommandPaletteOpened('keyboard');
  pages.reportCommandPaletteSelect({ kind: 'motion-template', id: template.id }, 1, 'templates', undefined, 'edit_template');
  pages.reportSkillCategory('Motion techniques', 3);
  pages.reportSkillCardOpened(skill, 1, undefined);
  pages.reportSettingsClick('account', 'manage_subscription', { hook_id: 'settings_subscription', entry_id: 'billing-entry', game_id: 'test-game', template_id: template.id });
  pages.reportSettingsClick('provider_list', 'select_provider', { provider: { id: 'PRIVATE_CUSTOM_PROVIDER', custom: true } });
  pages.reportEntitlementGateView('studio', 'studio_free_gate_inline');
  pages.reportEntitlementGateClick('studio', 'open_pricing', 'studio_free_gate_inline');
  expect(await flushTrackingV2()).toBe('accepted');
  expect(properties('page_viewed')).toEqual([]);
  expect(properties('element_viewed').map(event => event.element)).toEqual(['banner', 'card', 'palette']);
  const clicks = properties('element_clicked');
  expect(clicks).toHaveLength(8);
  expect(clicks).toEqual(expect.arrayContaining([
    expect.objectContaining({ page: 'explore', element: 'open_collection', option_value: 'fable_5_2', nav_target: 'model_hub' }),
    expect.objectContaining({ page: 'explore', area: 'hub_videos', template_id: template.id, position: 2 }),
    expect.objectContaining({ page: 'studio', element: 'select_result', option_value: 'motion_template_edit_template', template_id: template.id, position: 1 }),
    expect.objectContaining({ page: 'explore', scene: 'skills', element: 'category_select', option_value: 'motion_techniques' }),
    expect.objectContaining({ page: 'explore', scene: 'skills', element: 'open_detail', area: 'skills_library', option_value: 'anime_js' }),
    expect.objectContaining({ page: 'account', area: 'account', element: 'manage_subscription', hook_id: 'workspace_upgrade', entry_id: 'billing-entry', work_id: 'test-game', template_id: template.id }),
    expect.objectContaining({ page: 'settings', area: 'provider_list', element: 'select_provider', option_value: 'custom' }),
  ]));
  expect(events.some(event => event.properties.page === 'library' || event.properties.nav_target === 'library')).toBe(false);
  expect(JSON.stringify(events)).not.toContain('PRIVATE_CUSTOM_PROVIDER');
});

it('maps skills and assets creative clicks away from deprecated page=library and supports settings v2 overrides', async () => {
  explore.reportCreativeClick('skills', 'creative_nav', 'nav_item', { navTarget: 'explore' });
  explore.reportCreativeClick('assets', 'creative_nav', 'nav_item', { navTarget: 'home' });
  pages.reportSettingsClick('account', 'refresh_billing');
  pages.reportSettingsClick('provider_detail', 'view_plans', { hook_id: 'settings_subscription', entry_id: 'ent-1' }, { v2Page: 'settings', v2Area: 'entitlement_gate' });
  expect(await flushTrackingV2()).toBe('accepted');
  expect(properties('element_clicked')).toEqual([
    expect.objectContaining({ page: 'explore', area: 'creative_nav', element: 'nav_item', nav_target: 'explore' }),
    expect.objectContaining({ page: 'home', area: 'creative_nav', element: 'nav_item', nav_target: 'home' }),
    expect.objectContaining({ page: 'account', area: 'account', element: 'refresh_billing' }),
    expect.objectContaining({ page: 'settings', area: 'entitlement_gate', element: 'view_plans', hook_id: 'workspace_upgrade', entry_id: 'ent-1' }),
  ]);
  expect(events.some(event => event.properties.page === 'library' || event.properties.nav_target === 'library')).toBe(false);
});
