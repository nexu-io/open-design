// Reports for the Skills page and the Brand Kit page. Event, area, element and field names follow the
// same page_name + area + element convention as the template library, so the funnels read alike.
// The pages call these and own no tracking code of their own; nothing here may throw into them.
import { slug } from '../../../tracking/core.ts';
import { normalizeHookId, sanitizeSnakeEnum, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { providerSetupEntries, type ProviderSetupEntry } from '../../../shared/workspace-url';
import type { EntitlementHookId } from '../../../tracking/events.ts';
import type { YearEndFields } from './yearEndTracking';
import type { BrandKit } from '../../../shared/brand-kit';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { CopyMethod } from '../utils/clipboard';
import type { MotionSkill, SkillParameters } from './skillCatalog';
import type { SearchItemKind, SearchScope } from './workspaceSearchTypes';
import { embeddedView, newTrackingId, optionId, searchKeyword, send, slugField, type Fields, modelFields } from './reporting';
import { getV2ActivePageContext, trackV2ElementClicked, trackV2ElementViewed, trackV2SearchFinished } from './trackingV2';
import type { V2HookId, V2Area, V2Page, V2SearchScope } from '../../../tracking/v2/enums.ts';

function mapCommandPaletteScopeToV2(scope: SearchScope): V2SearchScope {
  switch (scope) {
    case 'templates':
      return 'template';
    case 'files':
      return 'asset';
    case 'tools':
      return 'skill';
    default:
      return 'work';
  }
}

export { newTrackingId };

/** Call only from an explicit click that has no existing impression or click attribution. */
export function reportSignInClick(hookId: V2HookId | EntitlementHookId, area: V2Area) {
  const entryId = newTrackingId();
  const page = getV2ActivePageContext()?.page;
  if (page) trackV2ElementClicked({
    page, area, element: 'sign_in', hook_id: normalizeHookId(hookId), entry_id: entryId,
  });
  return { hookId, entryId };
}

type Click = Fields<'ui_click'>;
/** The page view carries the same shell context as the studio page view, so the funnels segment alike. */
const shell = (hasProject: boolean) => ({ view_id: newTrackingId(), embedded: embeddedView(), has_project: hasProject });

// ---------- Skills ----------
const skills = { page_name: 'skills' } as const;
const skillsV2Context = { studio: 'none', workType: 'none' } as const;
const CATEGORY = { 'Talking-head & editing': 'talking_head', 'Product promos': 'product_promos', Explainers: 'explainers', 'Product ads': 'product_ads', 'Brand & covers': 'brand_covers', 'Motion techniques': 'motion_techniques' } as const;
export const skillCategoryId = (category: MotionSkill['category']) => CATEGORY[category];
/** A catalogue id is sent only when it is a bounded slug; anything else is left out, never rewritten. */
const skillFields = (skill: MotionSkill) => ({ ...slugField('skill_id', skill.id), skill_category: skillCategoryId(skill.category) });

export function reportSkillsPageView(hasProject: boolean) {
  send('page_view', { ...skills, ...shell(hasProject) });
}
/** `category` null is the「All」button. */
export function reportSkillCategory(category: MotionSkill['category'] | null, resultCount: number) {
  trackV2ElementClicked({ page: 'explore', scene: 'skills', area: 'skills_library', element: 'category_select', option_value: category ? skillCategoryId(category) : 'all' }, skillsV2Context);
  send('ui_click', { ...skills, area: 'skill_discovery', element: 'category_select', selected: category !== null,
    ...(category ? { skill_category: skillCategoryId(category) } : {}), result_count: resultCount });
}
export function reportSkillFiltersCleared() {
  send('ui_click', { ...skills, area: 'skill_discovery', element: 'filter_clear' });
}
export function reportSkillSearch(searchId: string, query: string, resultCount: number, category: MotionSkill['category'] | null) {
  const keyword = searchKeyword(query);
  if (!keyword) return;
  send('skill_search_result', { ...skills, area: 'skill_discovery', search_id: searchId, search_keyword: keyword, query_length: query.trim().length,
    result_count: resultCount, outcome: 'success', ...(category ? { skill_category: skillCategoryId(category) } : {}) });
  trackV2SearchFinished({
    search_id: searchId,
    search_scope: 'skill',
    query_text: query,
    result_count: resultCount,
    ...(category ? { filter_category: 'other' } : {}),
    duration_ms: 0,
  }, skillsV2Context);
}
export function reportSkillCardOpened(skill: MotionSkill, position: number, searchId: string | undefined, placement?: 'black_friday') {
  trackV2ElementClicked({ page: 'explore', scene: 'skills', area: 'skills_library', element: 'open_detail', option_value: sanitizeSnakeEnum(skill.id), position }, skillsV2Context);
  send('ui_click', { ...skills, area: 'skill_card', element: 'open_detail', ...skillFields(skill), position, ...(placement ? { placement } : {}), ...(searchId ? { search_id: searchId } : {}) });
}
export function reportSkillDetailShown(skill: MotionSkill, detailViewId: string) {
  trackV2ElementViewed({ page: 'explore', scene: 'skills', area: 'template_detail', element: 'detail' }, { ...skillsV2Context, viewKey: sanitizeSnakeEnum(skill.id) });
  send('surface_view', { ...skills, area: 'skill_detail', element: 'detail', ...skillFields(skill), detail_view_id: detailViewId });
}
export function reportSkillDetailClick(skill: MotionSkill, element: Extract<Click['element'], 'copy_instruction' | 'open_command' | 'view_source' | 'close_detail' | 'toggle_options' | 'toggle_instruction' | 'run_super_agent'>,
  detailViewId: string | undefined, copyAttemptId?: string, expanded?: boolean) {
  send('ui_click', { ...skills, area: 'skill_detail', element, ...skillFields(skill), ...(detailViewId ? { detail_view_id: detailViewId } : {}),
    ...(copyAttemptId ? { copy_attempt_id: copyAttemptId } : {}), ...(expanded === undefined ? {} : { expanded }) });
  if (element !== 'copy_instruction' || !copyAttemptId) {
    trackV2ElementClicked({ page: 'explore', scene: 'skills', area: 'skills_library', element, option_value: sanitizeSnakeEnum(skill.id) }, skillsV2Context);
  }
}
type CopyOutcome = 'clipboard_written' | 'manual_fallback_shown';
export function reportSkillCommandCopyClicked(skill: MotionSkill, detailViewId: string | undefined, copyAttemptId: string, outcome?: CopyOutcome) {
  if (outcome) {
    trackV2ElementClicked({ page: 'explore', scene: 'skills', area: 'skills_library', element: 'copy_command', option_value: outcome }, skillsV2Context);
    return;
  }
  send('ui_click', { ...skills, area: 'skill_command', element: 'copy_command', ...skillFields(skill), copy_attempt_id: copyAttemptId,
    ...(detailViewId ? { detail_view_id: detailViewId } : {}) });
}
/** Only `clipboard_written` is a successful copy; showing the text for a manual copy is not. The brief is reduced to its choices. */
export function reportSkillCopyResult(skill: MotionSkill, surface: 'instruction' | 'command', status: CopyOutcome,
  copyAttemptId: string, parameters: SkillParameters, detailViewId: string | undefined, copyMethod?: CopyMethod) {
  if (surface === 'command') reportSkillCommandCopyClicked(skill, detailViewId, copyAttemptId, status);
  else trackV2ElementClicked({ page: 'explore', scene: 'skills', area: 'skills_library', element: 'copy_instruction', option_value: status }, skillsV2Context);
  if (!slug.test(skill.id)) return;
  send('skill_instruction_copy_result', { ...skills, skill_id: skill.id, skill_category: skillCategoryId(skill.category), copy_surface: surface, copy_status: status,
    ...(copyMethod ? { copy_method: copyMethod } : {}), copy_attempt_id: copyAttemptId, duration_seconds: parameters.duration, aspect_ratio: parameters.aspect,
    has_subject: parameters.subject.trim().length > 0, has_style: parameters.style.trim().length > 0, media_required: Boolean(skill.media),
    ...(detailViewId ? { detail_view_id: detailViewId } : {}) });
}
export function reportSkillSubmitClicked() {
  send('ui_click', { ...skills, area: 'skill_intro', element: 'submit_skill' });
}

// ---------- Brand Kit ----------
const brandPage = { page_name: 'brand_kit' } as const;
export type BrandCollection = 'official' | 'mine';
/** An official kit is named by its catalogue id; the user's own kit is reported only as「mine」. */
export const brandFields = (kit: Pick<BrandKit, 'catalogId'>) => kit.catalogId && slug.test(kit.catalogId)
  ? { brand_source: 'official' as const, catalog_id: kit.catalogId } : { brand_source: kit.catalogId ? 'official' as const : 'mine' as const };

export function reportBrandKitPageView(collection: BrandCollection, hasProject: boolean) {
  send('page_view', { ...brandPage, ...shell(hasProject), brand_collection: collection });
}
export function reportBrandCollectionTab(collection: BrandCollection) {
  send('ui_click', { ...brandPage, area: 'brand_collection', element: 'collection_tab', brand_collection: collection });
}
export function reportNewBrandKitClicked(collection: BrandCollection) {
  send('ui_click', { ...brandPage, area: 'brand_library', element: 'new_brand_kit', brand_collection: collection });
}
export function reportBrandSurprise(collection: BrandCollection, resultCount: number) {
  send('ui_click', { ...brandPage, area: 'brand_library', element: 'surprise_me', brand_collection: collection, result_count: resultCount });
}
/** `success` means the extraction was accepted and started; whether the kit later becomes ready is a server-side result. */
export function reportBrandKitCreateResult(outcome: 'success' | 'failure', createAttemptId: string) {
  send('brand_kit_create_result', { ...brandPage, outcome, create_attempt_id: createAttemptId });
}
/** A card in「My brand kits」was opened. Official cards report through the import result. */
export function reportBrandCardOpened(kit: Pick<BrandKit, 'catalogId'>, position: number | undefined) {
  send('ui_click', { ...brandPage, area: 'brand_card', element: 'open_detail', ...brandFields(kit), ...(position ? { position } : {}) });
}
export function reportBrandKitImportResult(catalogId: string, outcome: 'success' | 'failure', alreadyInLibrary: boolean, position: number | undefined) {
  if (!slug.test(catalogId)) return;
  send('brand_kit_import_result', { ...brandPage, catalog_id: catalogId, outcome, already_in_library: alreadyInLibrary, ...(position ? { position } : {}) });
}
export function reportBrandDetailShown(kit: Pick<BrandKit, 'catalogId' | 'state'>, detailViewId: string) {
  send('surface_view', { ...brandPage, area: 'brand_detail', element: 'detail', ...brandFields(kit), brand_state: kit.state, detail_view_id: detailViewId });
}
export function reportBrandDetailClick(kit: Pick<BrandKit, 'catalogId'>, element: Extract<Click['element'], 'copy_instruction' | 'download_package' | 'detail_previous' | 'detail_next'>,
  detailViewId: string | undefined, attempt: { copy_attempt_id?: string; download_attempt_id?: string } = {}) {
  send('ui_click', { ...brandPage, area: 'brand_detail', element, ...brandFields(kit), ...attempt, ...(detailViewId ? { detail_view_id: detailViewId } : {}) });
  if (element === 'copy_instruction' || element === 'download_package') {
    trackV2ElementClicked({
      page: 'settings',
      area: 'card',
      element: element === 'download_package' ? 'download_resource' : 'copy_instruction',
    });
  }
}
export function reportBrandCopyResult(kit: Pick<BrandKit, 'catalogId'>, status: 'clipboard_written' | 'failed', copyAttemptId: string, detailViewId: string | undefined, copyMethod?: CopyMethod) {
  send('brand_kit_instruction_copy_result', { ...brandPage, ...brandFields(kit), copy_status: status, ...(copyMethod ? { copy_method: copyMethod } : {}), copy_attempt_id: copyAttemptId,
    ...(detailViewId ? { detail_view_id: detailViewId } : {}) });
}
/** `browser_save_requested` means the ZIP was handed to the browser; nothing confirms the file reached disk. */
export function reportBrandDownloadResult(kit: Pick<BrandKit, 'catalogId'>, status: 'browser_save_requested' | 'fetch_failed', downloadAttemptId: string, detailViewId: string | undefined) {
  send('resource_download_result', { ...brandPage, resource_kind: 'brand_kit_package', download_attempt_id: downloadAttemptId, delivery_status: status, ...brandFields(kit),
    ...(detailViewId ? { detail_view_id: detailViewId, detail_mode: 'modal' as const } : {}) });
}
export function reportBrandActionResult(kit: Pick<BrandKit, 'catalogId'>, action: Fields<'brand_kit_action_result'>['action'], outcome: 'success' | 'failure', detailViewId: string | undefined) {
  send('brand_kit_action_result', { ...brandPage, ...brandFields(kit), action, outcome, ...(detailViewId ? { detail_view_id: detailViewId } : {}) });
}

// ---------- MCP connection page ----------
const mcpPage = { page_name: 'mcp' } as const;
export type McpEntry = NonNullable<Fields<'page_view'>['entry_from']>;
export type McpClient = Fields<'mcp_copy_result'>['mcp_client'];
export type McpSetup = 'agent' | 'manual';
type McpCopyKind = Fields<'mcp_copy_result'>['copy_kind'];
type McpClickArea = Extract<Click['area'], `mcp_${string}`>;

/** One view per opening of the page, with the entry that opened it and the client tab it opened on. */
export function reportMcpPageView(entry: McpEntry, client: McpClient, hasProject: boolean) {
  send('page_view', { ...mcpPage, ...shell(hasProject), entry_from: entry, mcp_client: client });
}
export function reportMcpClick(area: McpClickArea, element: Click['element'], fields: Pick<Click, 'mcp_client' | 'setup_method' | 'doc_id' | 'section_id' | 'faq_index' | 'expanded' | 'position'>
  & { capability?: string; template?: string; option?: string } = {}) {
  const { capability, template, option, ...rest } = fields;
  send('ui_click', { ...mcpPage, area, element, ...rest, ...slugField('capability_id', capability), ...slugField('template_id', template), ...(option === undefined ? {} : optionId(option)) });
  trackV2ElementClicked({ page: 'settings', area: 'mcp_connect', element, position: rest.position, option_value: sanitizeSnakeEnum(rest.mcp_client) });
}
/** Only `clipboard_written` is a successful copy. Instruction text itself is never reported. */
export function reportMcpCopyResult(kind: McpCopyKind, status: 'clipboard_written' | 'failed', client: McpClient,
  extra: { setup?: McpSetup; capability?: string; template?: string; includesSetup?: boolean } = {}) {
  trackV2ElementClicked({
    page: 'settings', area: 'mcp_connect', element: kind === 'manual_config' ? 'copy_config' : 'copy_instruction',
    option_value: status === 'clipboard_written' ? status : 'manual_fallback_shown',
    template_id: sanitizeV2EntityId(extra.template),
  });
  send('mcp_copy_result', { ...mcpPage, copy_kind: kind, copy_status: status, mcp_client: client,
    ...(extra.setup ? { setup_method: extra.setup } : {}), ...slugField('capability_id', extra.capability), ...slugField('template_id', extra.template),
    ...(extra.includesSetup === undefined ? {} : { includes_setup: extra.includesSetup }) });
}

// ---------- Workspace assets ----------
const assetsPage = { page_name: 'assets' } as const;
type AssetClickArea = Extract<Click['area'], `asset${string}`>;
export type AssetKindField = NonNullable<Click['asset_kind']>;
export type Modality = Fields<'asset_generation_submit_result'>['modality'];
export type AttributionModality = NonNullable<Click['modality']>;
const MODALITIES: readonly string[] = ['image', 'video', 'audio'];
/** A media type from the library; anything unexpected is left out. */
export const modalityField = (value: unknown) => typeof value === 'string' && MODALITIES.includes(value) ? { modality: value as Modality } : {};

export function reportAssetsPageView(hasProject: boolean) {
  send('page_view', { ...assetsPage, ...shell(hasProject) });
}
function mapAssetsClickElementToV2(element: Click['element']): string {
  switch (element) {
    case 'cancel_task':
      return 'cancel_task';
    case 'retry_save':
    case 'resume_task':
      return 'retry_task';
    case 'create_asset':
      return 'create';
    case 'use_as_reference':
      return 'use_as_reference';
    case 'add_reference':
      return 'add_reference';
    case 'open_asset':
    case 'edit_version':
      return 'open_detail';
    case 'close_detail':
      return 'close_detail';
    case 'kind_filter':
    case 'trash_view':
    case 'mode_switch':
      return 'filter';
    case 'switch_version':
      return 'switch_version';
    case 'upload':
      return 'upload_asset';
    case 'download_asset':
      return 'download_export';
    case 'select_task':
      return 'select_task';
    default:
      return 'open';
  }
}

export function reportAssetsClick(area: AssetClickArea, element: Click['element'],
  fields: Pick<Click, 'asset_kind' | 'task_mode' | 'position' | 'expanded'> & { modality?: unknown } = {}) {
  const { modality, ...rest } = fields;
  const safeModality = modalityField(modality).modality;
  trackV2ElementClicked({
    page: 'home',
    scene: 'my_works',
    area: area === 'asset_create' ? 'asset_create' : 'assets_library',
    element: mapAssetsClickElementToV2(element),
    position: rest.position,
    option_value: sanitizeSnakeEnum(rest.asset_kind ?? rest.task_mode ?? safeModality),
  });
  send('ui_click', { ...assetsPage, area, element, ...rest, ...modalityField(modality) });
}
/** `studio` is the Design, Cinema or Sound Studio form the generation was submitted from, as catalogue ids. */
export function reportAssetGenerationSubmit(modality: unknown, outcome: 'success' | 'failure', referenceCount: number, newVersion: boolean,
  studio?: { studio: string; scene: string; model?: string; capabilityId?: string },
  source?: { hubId?: string; templateId?: string; promptEdited?: boolean; remixSource?: Fields<'asset_generation_submit_result'>['remix_source'] }) {
  const field = modalityField(modality);
  if (!field.modality) return;
  const rawCap = typeof studio?.capabilityId === 'string' ? studio.capabilityId.trim() : '';
  const capabilityField = rawCap ? { capability_id: /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*$/.test(rawCap) && rawCap.length <= 64 ? rawCap : 'other' } : {};
  send('asset_generation_submit_result', { ...(studio ? { page_name: 'creative_studio' as const, ...slugField('studio_id', studio.studio), ...slugField('scene_id', studio.scene),
    ...modelFields(studio.model), ...capabilityField } : assetsPage), modality: field.modality, outcome, reference_count: referenceCount, new_version: newVersion,
    ...slugField('hub_id', source?.hubId), ...slugField('template_id', source?.templateId),
    ...(source?.remixSource ? { remix_source: source.remixSource } : {}),
    ...(typeof source?.promptEdited === 'boolean' ? { prompt_edited: source.promptEdited } : {}) });
}
/** Which change an asset write made: only the kind of change, never the new name. */
export function assetUpdateAction(changes: Record<string, unknown>): Fields<'asset_update_result'>['action'] {
  if (changes.trashed === true) return 'trash';
  if (changes.trashed === false) return 'restore';
  if (typeof changes.name === 'string') return 'rename';
  if (typeof changes.currentVersionId === 'string') return 'switch_version';
  return 'other';
}
export function reportAssetUpdate(changes: Record<string, unknown>, outcome: 'success' | 'failure', modality: unknown) {
  const action = assetUpdateAction(changes);
  if (action !== 'switch_version') {
    trackV2ElementClicked({
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: 'open',
      option_value: sanitizeSnakeEnum(action),
    });
  }
  send('asset_update_result', { ...assetsPage, action, outcome, ...modalityField(modality) });
}

// ---------- Settings ----------
const settingsPage = { page_name: 'settings' } as const;
export type SettingsSectionField = NonNullable<Click['settings_section']>;
type SettingsClickArea = Extract<Click['area'], 'settings_nav' | 'provider_list' | 'provider_detail' | 'default_agent' | 'local_agents' | 'account' | 'diagnostics' | 'help_resources'>;
type ProviderAction = Fields<'provider_setting_result'>['action'];
type ProviderKind = Fields<'provider_setting_result'>['provider_kind'];
/** A provider as it may be reported: built-in ids by name, custom providers only as「custom」. */
export const providerFields = (provider: { id: string; custom?: boolean; protocol?: string }): { provider_kind: ProviderKind; provider_id?: string } => {
  const kind: ProviderKind = provider.custom ? 'custom' : provider.protocol === 'account' ? 'account' : provider.protocol === 'agent' ? 'agent' : 'builtin';
  return { provider_kind: kind, ...(kind === 'custom' ? {} : slugField('provider_id', provider.id)) };
};
// The confirmation each provider change already shows names the change; reporting reads the same key.
const PROVIDER_ACTIONS: Record<string, ProviderAction> = {
  'Provider settings saved': 'save_provider', 'Saved key removed': 'remove_key', 'Provider updated': 'toggle_provider', 'Models synced': 'sync_models',
  'Agent status refreshed': 'refresh_agent', 'Provider deleted': 'delete_provider', 'Model added': 'add_model', 'Model updated': 'update_model',
  'Model removed': 'remove_model', 'Default model updated': 'set_default_model',
};
export const providerAction = (message: string): ProviderAction | undefined => PROVIDER_ACTIONS[message];

export function settingsEntryFrom(): ProviderSetupEntry | undefined {
  if (typeof window === 'undefined') return undefined;
  const value = new URLSearchParams(window.location.search).get('entry_from');
  return (providerSetupEntries as readonly string[]).includes(value ?? '') ? value as ProviderSetupEntry : undefined;
}

export function reportSettingsPageView(section: SettingsSectionField, hasProject: boolean) {
  const entry = settingsEntryFrom();
  send('page_view', { ...settingsPage, ...shell(hasProject), settings_section: section, ...(entry ? { entry_from: entry } : {}) });
}
export function reportSettingsClick(area: SettingsClickArea, element: Click['element'],
  fields: Pick<Click, 'settings_section' | 'expanded' | 'position' | 'hook_id' | 'entry_id' | 'studio_id' | 'modality' | 'game_id' | 'template_id'> & { provider?: { id: string; custom?: boolean; protocol?: string }; agent?: string } = {},
  options?: { v2Only?: boolean; v2Page?: V2Page; v2Area?: V2Area },
) {
  const { provider, agent, ...rest } = fields;
  const v2Page: V2Page = options?.v2Page ?? (area === 'account' ? 'account' : 'settings');
  const v2Area: V2Area = options?.v2Area ?? area;
  trackV2ElementClicked({
    page: v2Page, area: v2Area, element, position: rest.position,
    option_value: sanitizeSnakeEnum(rest.settings_section ?? (provider?.custom ? 'custom' : provider?.id) ?? agent),
    hook_id: normalizeHookId(rest.hook_id), entry_id: sanitizeV2EntityId(rest.entry_id),
    work_id: sanitizeV2EntityId(rest.game_id), template_id: sanitizeV2EntityId(rest.template_id),
  });
  if (options?.v2Only) return;
  const entry = settingsEntryFrom();
  send('ui_click', { ...settingsPage, area, element, ...rest, ...(entry ? { entry_from: entry } : {}), ...(provider ? providerFields(provider) : {}), ...slugField('agent_id', agent) });
}
export function reportEntitlementGateView(page: NonNullable<Fields<'surface_view'>['page_name']>, hookId: EntitlementHookId,
  extra: Pick<Fields<'surface_view'>, 'publish_target' | 'studio_id' | 'modality' | 'entry_id' | 'campaign_id' | 'game_id' | 'template_id' | 'hub_id'> & Partial<YearEndFields> = {}) {
  send('surface_view', { page_name: page, area: 'entitlement_gate', element: 'gate_card', hook_id: hookId, ...extra });
}
export function reportEntitlementModalView(page: NonNullable<Fields<'surface_view'>['page_name']>, hookId: EntitlementHookId,
  extra: Pick<Fields<'surface_view'>, 'studio_id' | 'modality' | 'entry_id' | 'campaign_id' | 'game_id' | 'template_id' | 'hub_id'> & Partial<YearEndFields> = {}) {
  send('surface_view', { page_name: page, area: 'entitlement_modal', element: 'modal', hook_id: hookId, ...extra });
}
export function reportEntitlementModalClick(page: NonNullable<Fields<'ui_click'>['page_name']>,
  element: Extract<Click['element'], 'open_pricing' | 'close_modal' | 'check_balance' | 'start_sign_in' | 'cancel_sign_in' | 'open_browser_signin'>,
  hookId: EntitlementHookId,
  extra: Pick<Click, 'entry_id' | 'studio_id' | 'modality' | 'campaign_id' | 'game_id' | 'template_id' | 'hub_id' | 'publish_target' | 'destination'> & Partial<YearEndFields> = {}) {
  send('ui_click', { page_name: page, area: 'entitlement_modal', element, hook_id: hookId, ...extra });
}
export function reportEntitlementGateClick(page: NonNullable<Fields<'ui_click'>['page_name']>,
  element: Extract<Click['element'], 'open_pricing' | 'start_sign_in' | 'view_running_tasks' | 'view_billing' | 'open_studio'>,
  hookId: EntitlementHookId,
  extra: Pick<Click, 'entry_id' | 'studio_id' | 'modality' | 'campaign_id' | 'game_id' | 'template_id' | 'hub_id' | 'publish_target' | 'destination'> & Partial<YearEndFields> = {}) {
  send('ui_click', { page_name: page, area: 'entitlement_gate', element, hook_id: hookId, ...extra });
}
/** v2 element for each v1 gate-card click; top-ups report `recharge` instead of `upgrade`. */
/**
 * Dictionary elements for Agent gate card actions. "View running tasks" is the concurrency card's secondary action;
 * the dictionary has no element of its own for it, so it reports `cta_secondary` with an `option_value`.
 */
const V2_GATE_CLICK_ELEMENTS = {
  start_sign_in: { element: 'sign_in' },
  open_pricing: { element: 'upgrade' },
  view_running_tasks: { element: 'cta_secondary', option_value: 'view_running_tasks' },
  view_billing: { element: 'manage_subscription' },
} as const;
/**
 * v2 exposure of an Agent conversation gate card (sign-in / upgrade / top-up / concurrency / billing). Once per entry.
 * Same page / area as the Execution timeline cards (`chat` / `entitlement_gate`); page `chat` keeps the cards apart
 * from the entitlement gate modal (page `studio`) they open with the same entry.
 */
export function reportAgentGateViewV2(
  hookId: EntitlementHookId,
  entryId: string | undefined,
  options: {
    work_id?: string;
    template_id?: string;
    studio?: NonNullable<Parameters<typeof trackV2ElementViewed>[1]>['studio'];
  } = {},
) {
  trackV2ElementViewed({
    page: 'chat', area: 'entitlement_gate', element: 'gate',
    hook_id: normalizeHookId(hookId), entry_id: sanitizeV2EntityId(entryId),
    ...(options.work_id ? { work_id: sanitizeV2EntityId(options.work_id) } : {}),
    ...(options.template_id ? { template_id: sanitizeV2EntityId(options.template_id) } : {}),
  }, { studio: options.studio ?? 'game', viewKey: entryId });
}
/** v2 click on an Agent conversation gate card; pairs with reportEntitlementGateClick (v1) in the same handler. */
export function reportAgentGateClickV2(element: keyof typeof V2_GATE_CLICK_ELEMENTS, hookId: EntitlementHookId,
  entryId: string | undefined, options: {
    recharge?: boolean;
    work_id?: string;
    template_id?: string;
    studio?: NonNullable<Parameters<typeof trackV2ElementClicked>[1]>['studio'];
  } = {}) {
  const v2Element = element === 'open_pricing' && options.recharge ? { element: 'recharge' as const } : V2_GATE_CLICK_ELEMENTS[element];
  trackV2ElementClicked({
    page: 'chat', area: 'entitlement_gate', ...v2Element,
    // Only an upgrade opens Pricing; a top-up (recharge) does not navigate there, as in the gate modal.
    ...(v2Element.element === 'upgrade' ? { nav_target: 'pricing' } : {}),
    hook_id: normalizeHookId(hookId), entry_id: sanitizeV2EntityId(entryId),
    ...(options.work_id ? { work_id: sanitizeV2EntityId(options.work_id) } : {}),
    ...(options.template_id ? { template_id: sanitizeV2EntityId(options.template_id) } : {}),
  }, { studio: options.studio ?? 'game' });
}
export function reportEntitlementRefresh(page: NonNullable<Fields<'entitlement_refresh_result'>['page_name']>,
  hookId: EntitlementHookId, entryId: string | undefined, outcome: 'success' | 'failure', planChanged: boolean,
  extra: Pick<Fields<'entitlement_refresh_result'>, 'studio_id' | 'modality' | 'entry_from'> = {}) {
  send('entitlement_refresh_result', { page_name: page, hook_id: hookId, ...(entryId ? { entry_id: entryId } : {}), ...extra, outcome, plan_changed: planChanged });
}
/** The plans dialog opened for a saved upgrade intent after a plain sign-in (see upgradeIntent.ts). */
export function reportUpgradeResumeOpen(attribution: { hookId: EntitlementHookId; entryId: string; studioId?: string; modality?: string },
  reason: Fields<'upgrade_resume_open'>['resume_reason']) {
  const modality = attribution.modality === 'image' || attribution.modality === 'video' || attribution.modality === 'audio' || attribution.modality === 'all' ? attribution.modality : undefined;
  send('upgrade_resume_open', { ...(settingsEntryFrom() ? settingsPage : {}), hook_id: attribution.hookId, entry_id: attribution.entryId, destination: 'plans_dialog', resume_reason: reason,
    ...(attribution.studioId ? { studio_id: attribution.studioId } : {}), ...(modality ? { modality } : {}) });
}
export function reportProviderSetting(provider: { id: string; custom?: boolean; protocol?: string }, action: ProviderAction, outcome: 'success' | 'failure') {
  send('provider_setting_result', { ...settingsPage, ...providerFields(provider), action, outcome });
}
export function reportAgentSetting(agent: string | undefined, action: Fields<'agent_setting_result'>['action'], outcome: 'success' | 'failure') {
  send('agent_setting_result', { ...settingsPage, ...slugField('agent_id', agent), action, outcome });
}
export function reportDiagnosticExport(outcome: Fields<'diagnostic_export_result'>['outcome'], durationMs: number) {
  send('diagnostic_export_result', { ...settingsPage, outcome, duration_ms: Math.max(0, Math.round(durationMs)) });
}

// ---------- Project manager ----------
const projectsPage = { page_name: 'projects' } as const;
export function reportProjectsPageView(hasProject: boolean) {
  send('page_view', { ...projectsPage, ...shell(hasProject) });
}
export function reportProjectsClick(element: Click['element'], fields: Pick<Click, 'manager_tab' | 'selection_count'> = {}) {
  send('ui_click', { ...projectsPage, area: 'project_manager', element, ...fields });
}
export function reportProjectManage(action: Fields<'project_manage_result'>['action'], outcome: 'success' | 'partial' | 'failure', projectCount: number, failedCount = 0) {
  send('project_manage_result', { ...projectsPage, action, outcome, project_count: projectCount, ...(failedCount ? { failed_count: failedCount } : {}) });
}
/** Library uploads reuse the studio import result with library entry points; file names never leave the browser. */
export function reportLibraryImport(entry: 'library_button' | 'library_drop' | 'library_new_version' | 'other', requested: number, added: number) {
  const failed = Math.max(0, requested - added);
  if (entry !== 'library_button') {
    trackV2ElementClicked({
      page: 'home',
      scene: 'my_works',
      area: 'assets_library',
      element: 'upload_asset',
      option_value: sanitizeSnakeEnum(entry),
    });
  }
  send('studio_asset_import_result', { entry_point: entry, outcome: added === 0 ? 'failure' : failed ? 'partial' : 'success',
    requested_count: requested, added_count: added, failed_count: failed });
}

// ---------- Global Command Palette (Cmd+K) ----------
const palettePage = { page_name: 'studio', area: 'command_palette' } as const;
type PaletteItemKindField = NonNullable<Click['palette_item_kind']>;
type PaletteActionField = NonNullable<Click['palette_action']>;
const PALETTE_KIND_MAP: Record<SearchItemKind, PaletteItemKindField> = {
  action: 'action',
  chat: 'chat',
  'motion-template': 'motion_template',
  'design-template': 'design_template',
  'motion-project': 'motion_project',
  'design-project': 'design_project',
  'game-project': 'game_project',
  asset: 'asset',
  'brand-kit': 'brand_kit',
  workflow: 'workflow',
  studio: 'studio',
  scene: 'scene',
  skill: 'skill',
  'design-skill': 'design_skill',
  model: 'model',
  community: 'community',
};

function activePaletteV2Context() {
  const active = getV2ActivePageContext();
  return {
    page: active?.page ?? ('studio' as const),
    ...(active?.scene ? { scene: active.scene } : {}),
    ctx: active ? { studio: active.studio, workType: active.workType } : undefined,
  };
}

export function reportCommandPaletteOpened(method: 'pointer' | 'keyboard') {
  const { page, scene, ctx } = activePaletteV2Context();
  trackV2ElementViewed({ page, ...(scene ? { scene } : {}), area: 'command_palette', element: 'palette' }, ctx);
  trackV2ElementClicked({ page, ...(scene ? { scene } : {}), area: 'command_palette', element: 'open_palette', option_value: method }, ctx);
  send('ui_click', { ...palettePage, element: 'open_palette', interaction_method: method });
  send('surface_view', { ...palettePage, element: 'palette' });
}
export function reportCommandPaletteSearch(searchId: string, query: string, resultCount: number, scope: SearchScope) {
  const keyword = searchKeyword(query);
  if (!keyword) return;
  const { ctx } = activePaletteV2Context();
  send('command_palette_search_result', { ...palettePage, search_id: searchId, search_keyword: keyword, query_length: query.trim().length, result_count: resultCount, search_scope: scope, outcome: 'success' });
  trackV2SearchFinished({
    search_id: searchId,
    search_scope: mapCommandPaletteScopeToV2(scope),
    query_text: query,
    result_count: resultCount,
    duration_ms: 0,
  }, ctx);
}
export function reportCommandPaletteScope(scope: SearchScope, resultCount: number) {
  const { page, scene, ctx } = activePaletteV2Context();
  trackV2ElementClicked({
    page,
    ...(scene ? { scene } : {}),
    area: 'command_palette',
    element: 'filter',
    option_value: sanitizeSnakeEnum(scope),
  }, ctx);
  send('ui_click', { ...palettePage, element: 'scope_tab', search_scope: scope, result_count: resultCount });
}
export function reportCommandPaletteSelect(
  item: { kind: SearchItemKind; id: string },
  position: number,
  scope: SearchScope,
  searchId: string | undefined,
  action: PaletteActionField = 'open',
  method?: 'pointer' | 'keyboard',
) {
  const { page, scene, ctx } = activePaletteV2Context();
  const normalizedId = item.id.startsWith('catalog:') ? item.id.slice('catalog:'.length) : item.id;
  const linkedEntity = item.kind === 'motion-template'
    ? slugField('template_id', normalizedId)
    : item.kind === 'skill'
      ? slugField('skill_id', normalizedId)
      : item.kind === 'brand-kit' && item.id.startsWith('catalog:')
        ? slugField('catalog_id', normalizedId)
        : {};
  trackV2ElementClicked({
    page, ...(scene ? { scene } : {}), area: 'command_palette', element: 'select_result', position,
    option_value: `${PALETTE_KIND_MAP[item.kind]}_${action}`,
    ...(item.kind === 'motion-template' || item.kind === 'design-template' ? { template_id: sanitizeV2EntityId(normalizedId) } : {}),
    ...(item.kind.endsWith('-project') ? { work_id: sanitizeV2EntityId(normalizedId) } : {}),
  }, ctx);
  send('ui_click', {
    ...palettePage,
    element: 'select_result',
    palette_item_kind: PALETTE_KIND_MAP[item.kind],
    palette_action: action,
    search_scope: scope,
    position,
    ...slugField('resource_id', normalizedId),
    ...linkedEntity,
    ...(searchId ? { search_id: searchId } : {}),
    ...(method ? { interaction_method: method } : {}),
  });
}
export function reportCommandPaletteTopic(searchId: string | undefined) {
  const { page, scene, ctx } = activePaletteV2Context();
  trackV2ElementClicked({
    page,
    ...(scene ? { scene } : {}),
    area: 'command_palette',
    element: 'starter_prompt',
    option_value: 'popular_topic',
  }, ctx);
  send('ui_click', { ...palettePage, element: 'popular_topic', ...(searchId ? { search_id: searchId } : {}) });
}
export function reportCommandPaletteAskAgent(searchId: string | undefined) {
  const { page, scene, ctx } = activePaletteV2Context();
  trackV2ElementClicked({
    page,
    ...(scene ? { scene } : {}),
    area: 'command_palette',
    element: 'use_in_chat',
    option_value: 'ask_super_agent',
  }, ctx);
  send('ui_click', { ...palettePage, element: 'ask_super_agent', ...(searchId ? { search_id: searchId } : {}) });
}

// ---------- Web publish ----------
export type PublishAccountState = NonNullable<Fields<'web_publish_result'>['account_state']>;

/** Maps gateway AccountSummary['state'] to normalized web_publish_result attribution fields. */
export function publishAccountAttribution(
  rawState?: AccountSummary['state'],
): { account_state: PublishAccountState; is_guest?: boolean } {
  const account_state: PublishAccountState = rawState === 'signed-in' ? 'signed_in'
    : rawState === 'signed-out' ? 'signed_out'
      : rawState === 'authorizing' ? 'authorizing'
        : rawState === 'reauth-required' ? 'reauth_required'
          : 'unknown';
  return account_state === 'unknown'
    ? { account_state }
    : { account_state, is_guest: account_state === 'signed_out' || account_state === 'reauth_required' };
}
