import type { CapabilityDefinition } from './capability-registry.ts';
import { findLandingScene, findMediaStudio, findTechniqueStudio } from './studio-catalog.ts';
import { workspacePageName } from './workspace-page-name.ts';
import { appendLocalAgentUtm, type LocalAgentUtmOptions } from '../tracking/v2/contract.ts';

export { workspacePageName };

export const providerSetupEntries = [
  'agent_providers', 'agent_media_signed_out', 'agent_media_upgrade_free', 'agent_media_upgrade_go',
  'agent_media_balance_low', 'agent_media_key_rejected', 'agent_media_handbook',
  'agent_game_publish_signed_out', 'agent_design_deploy_signed_out',
] as const;
export type ProviderSetupEntry = typeof providerSetupEntries[number];

export type WorkspacePresentation = { embedded: boolean; sidebar: boolean; conversation: boolean };
/** Independent workspace pages remain usable even when the retained project cannot start. */
export function isWorkspaceSettingsPage(search: string, hash = '', capabilities?: readonly CapabilityDefinition[]) {
  const query = new URLSearchParams(search), page = workspacePageName(query, hash);
  if (page === 'model') return Boolean(query.get('model'));
  // Every model hub URL resolves to a hub or to Explore (see readWorkspacePage), never to a project.
  if (page === 'model-hub') return true;
  if (page === 'create') return Boolean(findLandingScene(query.get('scene'), capabilities));
  return page === '404' || page === 'asset-access' || page === 'settings' || page === 'mcp' || page === 'short-drama' || page === 'plugins' || page === 'assets' || page === 'skills' || page === 'brand-kit' || page === 'explore' || page === 'html' || page === 'profile' || page === 'motion' || page === 'audio' || page === 'agent' || page === 'odi' || page === 'apps' || page === 'scenario' || page === 'scenarios' || Boolean(findMediaStudio(page) || findTechniqueStudio(page));
}
export function workspacePresentation(search: string): WorkspacePresentation {
  const query = new URLSearchParams(search), embedded = query.get('embed') === '1';
  return { embedded, sidebar: !embedded && query.get('sidebar') !== '0', conversation: !embedded && query.get('conversation') !== '0' };
}
export function sessionPath(sessionId: string, projectId?: string, options: { openArtifact?: boolean; embedded?: boolean } = {}) {
  const query = new URLSearchParams({ session: sessionId });
  if (options.openArtifact) query.set('openArtifact', '1');
  if (options.embedded) query.set('embed', '1');
  if (projectId) {
    const encoded = encodeURIComponent(projectId);
    return `/editor/${encoded}?${query}#project/${encoded}`;
  }
  return `/editor?${query}`;
}
export function copyPresentationParams(target: URLSearchParams, current: URLSearchParams) {
  for (const key of ['embed', 'sidebar', 'conversation']) {
    const value = current.get(key);
    if (value !== null) target.set(key, value);
  }
  const tracking = current.get('tracking_context');
  if (tracking && /^[0-9a-f-]{36}$/i.test(tracking) && !target.has('tracking_context')) target.set('tracking_context', tracking);
}
export function preservePresentation(target: string, search: string) {
  const url = new URL(target, 'http://workspace.local'), current = new URLSearchParams(search);
  copyPresentationParams(url.searchParams, current);
  return url.pathname + url.search + url.hash;
}

/** Explore opens independently without creating or selecting a project. */
export function explorePreview(
  origin: string,
  options: { embedded?: boolean; presentation?: string; localAgentUtm?: LocalAgentUtmOptions } = {},
) {
  return workspacePagePreview(origin, 'explore', options);
}

/** Browsing the library has no project, session or content-version identity. */
export function templateLibraryPreview(
  origin: string,
  options: { embedded?: boolean; presentation?: string; localAgentUtm?: LocalAgentUtmOptions } = {},
) {
  return workspacePagePreview(origin, 'templates', options);
}

/** Provider/model settings handoff is independent of project initialization and editing. */
export function providerSettingsPreview(
  origin: string,
  options: {
    embedded?: boolean;
    presentation?: string;
    entry?: string;
    attributeEntry?: boolean;
    modelProvidersEnabled?: boolean;
    localAgentUtm?: LocalAgentUtmOptions;
  } = {},
) {
  return workspacePagePreview(origin, 'providers', options);
}

export function resolveProviderSetupEntry(entry?: string): ProviderSetupEntry {
  return (providerSetupEntries as readonly string[]).includes(entry ?? '') ? entry as ProviderSetupEntry : 'agent_providers';
}

function buildProviderPreviewInstructions(entry: ProviderSetupEntry, modelProvidersGated: boolean): string {
  const isUpgradeEntry = entry === 'agent_media_upgrade_free' || entry === 'agent_media_upgrade_go';
  const isBalanceEntry = entry === 'agent_media_balance_low';
  const isSignInEntry =
    entry === 'agent_media_signed_out'
    || entry === 'agent_game_publish_signed_out'
    || entry === 'agent_design_deploy_signed_out';
  const isKeyRejectedEntry = entry === 'agent_media_key_rejected';

  if (modelProvidersGated) {
    const actionGuidance = isUpgradeEntry
      ? 'Guide the user to sign in under Settings > Account if needed, or click Check account & plan / open Settings > Subscription & usage > Manage subscription to upgrade to OpenDesign Plus or above (Plus and above include image, video, speech and music generation; Free and Go do not), then choose workspace defaults in Default models if needed.'
      : isBalanceEntry
        ? 'Guide the user to open Settings > Subscription & usage to inspect credit balance and top up credits (do not claim Free/Go lacks multimodal access when credits are simply low).'
        : isSignInEntry
          ? 'Guide the user to sign in under Settings > Account, then check Settings > Subscription & usage if multimodal access needs a Plus or higher plan.'
          : 'Guide the user to check Settings > Account, Settings > Subscription & usage, and Default models as needed. Only recommend upgrading to Plus if the user\'s verified plan is Free or Go without multimodal access—never attribute approval timeouts or temporary tool failures to a Free/Go plan restriction.';
    return `Open previewUrl in the host built-in browser in the calling chat and follow the same focus policy. Verify that Default models is visible before reporting it opened. If the host has no browser, provide the actual link and state the limitation. In Cloud Phase 1, the Model providers settings entry is hidden and all media generation uses OpenDesign Cloud models (no third-party BYOK API keys are required). ${actionGuidance} Ask them to tell you once done. Re-inspect media availability after confirmation and resume the original request. This page does not create or select a project and needs no project record_display receipt.`;
  }

  const localGuidance = isUpgradeEntry
    ? 'Guide the user to click Upgrade to Plus directly on the opened OpenDesign page in Model providers; select OpenDesign in the provider list first if needed. OpenDesign Plus or above includes image, video, speech and music generation; Free and Go do not.'
    : isBalanceEntry
      ? 'Guide the user to check their OpenDesign balance and top up credits on the opened OpenDesign page in Model providers (do not claim Free/Go lacks multimodal access when credits are simply low).'
      : isKeyRejectedEntry
        ? 'Guide the user to save or replace their OpenDesign Cloud or other supported provider API key here in Model providers.'
        : isSignInEntry
          ? 'Guide the user to click Sign in with OpenDesign directly on the opened OpenDesign page in Model providers; select OpenDesign in the provider list first if needed.'
          : 'Guide the user to click Sign in with OpenDesign or Upgrade to Plus directly on the opened OpenDesign page in Model providers when sign-in or an OpenDesign Plus or above plan upgrade is actually needed (select OpenDesign in the provider list first if needed; never attribute approval timeouts or temporary failures to a Free/Go plan restriction).';
  return `Open previewUrl in the host built-in browser in the calling chat and follow the same focus policy. Verify that Model providers is visible before reporting it opened. If the host has no browser, provide the actual link and state the limitation. ${localGuidance} For API key setup, guide the user to save or replace their OpenDesign Cloud or other supported provider key here in Model providers. Ask them to tell you once done. Keep credentials in settings. Re-inspect providers after confirmation and resume the original request. This page does not create or select a project and needs no project record_display receipt.`;
}

function workspacePagePreview(
  origin: string,
  target: 'templates' | 'providers' | 'explore',
  options: {
    embedded?: boolean;
    presentation?: string;
    entry?: string;
    attributeEntry?: boolean;
    modelProvidersEnabled?: boolean;
    localAgentUtm?: LocalAgentUtmOptions;
  },
) {
  const modelProvidersGated = target === 'providers' && options.modelProvidersEnabled === false;
  const resolvedProviderEntry = target === 'providers' ? resolveProviderSetupEntry(options.entry) : undefined;
  const query = new URLSearchParams(target === 'templates' ? { templates: '1' } : undefined);
  if (target === 'providers' && resolvedProviderEntry) {
    const entry = resolvedProviderEntry;
    if (!modelProvidersGated && (
      entry === 'agent_media_signed_out'
      || entry === 'agent_media_upgrade_free'
      || entry === 'agent_media_upgrade_go'
      || entry === 'agent_media_balance_low'
      || entry === 'agent_game_publish_signed_out'
      || entry === 'agent_design_deploy_signed_out'
    )) {
      query.set('provider', 'account');
    }
    if (options.attributeEntry !== false) query.set('entry_from', entry);
  }
  if (options.embedded !== false) query.set('embed', '1');
  const serialized = query.toString();
  const basePreviewUrl = target === 'providers'
    ? `${origin}${modelProvidersGated ? '/settings/models' : '/settings/providers'}${serialized ? `?${serialized}` : ''}`
    : target === 'explore'
      ? `${origin}/explore${serialized ? `?${serialized}` : ''}`
      : `${origin}/?${serialized}`;
  const previewUrl = options.localAgentUtm
    ? appendLocalAgentUtm(basePreviewUrl, options.localAgentUtm)
    : basePreviewUrl;
  const presentation = options.presentation ?? 'foreground';
  const background = presentation === 'background';
  const instructions = target === 'explore'
    ? 'Open previewUrl in the host built-in browser in the calling chat, following the handoff focus policy. Reuse the matching tab and preserve all URL parameters. Confirm Explore is visible before reporting it opened; a prepared URL or queued acknowledgment is not visible delivery. If opening fails or the host has no browser, report the actual result and provide the link. Do not create or select a project. No project record_display receipt is needed for this page.'
    : target === 'templates'
    ? 'Open previewUrl in the host built-in browser in the calling chat. Reuse a matching native host tab in this chat after checking its identity and URL; preserve all URL parameters. Present it immediately when this chat is active. Queue without switching only when the host confirms this chat is inactive; a queued acknowledgment alone does not prove inactivity. Only presentation=now permits switching. Observe settled native panel visibility and template library content before reporting it opened. If presentation fails or the native tab is gone, retry presentation once, then report the display failure without repeatedly creating tabs. A prepared URL, hidden automation tab or queued acknowledgment is not visible delivery. On return from a deferred chat, recheck the live library. If the host has no browser, provide the actual link and state the limitation. Browsing and previewing templates must not create a project. Create only after the user selects Open and edit or explicitly asks the Agent to use an exact template. No project record_display receipt is needed for this page.'
    : buildProviderPreviewInstructions(resolvedProviderEntry ?? 'agent_providers', modelProvidersGated);
  return { target, previewUrl, projectCreated: false, openedByHost: false,
    previewHandoff: { target, previewUrl, placement: 'right', reuseExistingTab: true, presentation,
      focusPolicy: background ? 'background' : presentation === 'now' ? 'switch_to_calling_chat' : 'preserve_current_chat',
      state: background ? 'background' : 'pending', openedByHost: false, hostActionRequired: !background,
      nextAction: background ? null : { kind: 'host', operation: 'present_preview', previewUrl, placement: 'right', reuseExistingTab: true,
        codex: { tool: 'open_in_codex', arguments: { placement: 'right', target: { type: 'browser', url: previewUrl } } } },
      instructions } };
}
