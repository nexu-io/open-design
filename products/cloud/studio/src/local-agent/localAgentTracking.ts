import type { V2Page, V2PageScene, V2Studio } from '../../../tracking/v2/enums.ts';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import type {
  ByokMediaModality,
  ByokMediaProviderId,
  ByokTextProtocol,
  LocalAgentMessage,
  LocalAgentProviderId,
  MediaRoutingMode,
} from './desktopLocalAgentClient';

export type LocalAgentProviderOption = 'claude' | 'codex' | 'pi_byok';
export type LocalAgentSettingsTabOption = 'agents' | 'text' | 'media' | 'legacy';
export type LocalAgentTextProtocolOption = 'openai' | 'anthropic' | 'google' | 'azure' | 'ollama' | 'other';
export type LocalAgentMediaProviderOption =
  | 'minimax'
  | 'volcengine'
  | 'openai'
  | 'openrouter'
  | 'nanobanana'
  | 'custom_image'
  | 'other';

const KNOWN_TEXT_PROTOCOLS = new Set<LocalAgentTextProtocolOption>([
  'openai',
  'anthropic',
  'google',
  'azure',
  'ollama',
]);

const KNOWN_MEDIA_PROVIDERS: Readonly<Record<string, LocalAgentMediaProviderOption>> = {
  minimax: 'minimax',
  volcengine: 'volcengine',
  openai: 'openai',
  openrouter: 'openrouter',
  nanobanana: 'nanobanana',
  'custom-image': 'custom_image',
};

const emittedTerminalTurnKeys = new Set<string>();
const MAX_EMITTED_TURN_KEYS = 512;

export function toLocalProviderOption(providerId: LocalAgentProviderId | string): LocalAgentProviderOption {
  if (providerId === 'claude') return 'claude';
  if (providerId === 'codex') return 'codex';
  return 'pi_byok';
}

export function toTextProtocolOption(protocol: ByokTextProtocol | string): LocalAgentTextProtocolOption {
  return KNOWN_TEXT_PROTOCOLS.has(protocol as LocalAgentTextProtocolOption)
    ? (protocol as LocalAgentTextProtocolOption)
    : 'other';
}

export function toMediaProviderOption(providerId: ByokMediaProviderId | string): LocalAgentMediaProviderOption {
  return KNOWN_MEDIA_PROVIDERS[providerId] ?? 'other';
}

export function resetLocalAgentTrackingForTests(): void {
  emittedTerminalTurnKeys.clear();
}

// --- Stage (a): Entry & Exposure ---

export function trackLocalAgentSettingsNavClick(): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'sidebar',
      element: 'nav_local_agents',
      nav_target: 'settings',
      option_value: 'local',
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalAgentPanelViewed(): void {
  trackV2ElementViewed(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_agent_panel',
    },
    { studio: 'none', workType: 'none', viewKey: 'local_agent_settings_panel' },
  );
}

export function trackLocalAgentSettingsTabClick(tab: LocalAgentSettingsTabOption): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_agent_tab',
      option_value: tab,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalAgentRuntimeSelect(
  providerId: LocalAgentProviderId | string,
  context: { readonly page: V2Page; readonly scene?: V2PageScene; readonly studio?: V2Studio | string },
): void {
  trackV2ElementClicked(
    {
      page: context.page,
      ...(context.scene ? { scene: context.scene } : {}),
      area: 'composer',
      element: 'local_agent_select',
      option_value: toLocalProviderOption(providerId),
    },
    { studio: context.studio ?? 'super_agent' },
  );
}

// --- Stage (b): Setup & Configuration (strictly zero BYOK keys/URLs/custom text) ---

export function trackLocalAgentRescanClick(target: 'all' | 'claude' | 'codex'): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_agent_rescan',
      option_value: target,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalMcpConnectClick(mode: 'in_client' | 'browser'): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_mcp_connect',
      option_value: mode,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalMcpConnectResult(outcome: 'success' | 'failure'): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_mcp_connect_result',
      option_value: outcome,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalMcpDisconnectClick(): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_mcp_disconnect',
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokTextTestResult(outcome: 'success' | 'failure'): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_text_test',
      option_value: outcome,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokTextSave(protocol: ByokTextProtocol | string): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_text_save',
      option_value: toTextProtocolOption(protocol),
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokTextDelete(protocol: ByokTextProtocol | string): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_text_delete',
      option_value: toTextProtocolOption(protocol),
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokMediaTestResult(outcome: 'success' | 'failure'): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_media_test',
      option_value: outcome,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokMediaSave(providerId: ByokMediaProviderId | string): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_media_save',
      option_value: toMediaProviderOption(providerId),
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokMediaDelete(providerId: ByokMediaProviderId | string): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_media_delete',
      option_value: toMediaProviderOption(providerId),
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalByokMediaRoutingChange(target: MediaRoutingMode | ByokMediaModality): void {
  const optionValue =
    target === 'byok-first'
      ? 'byok_first'
      : target === 'cloud-only'
        ? 'cloud_only'
        : target === 'image' || target === 'video' || target === 'audio'
          ? target
          : 'other';
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_byok_media_routing',
      option_value: optionValue,
    },
    { studio: 'none', workType: 'none' },
  );
}

export function trackLocalLegacyImport(
  outcome: 'scan_success' | 'scan_failure' | 'paste_success' | 'paste_failure' | 'dismiss',
): void {
  trackV2ElementClicked(
    {
      page: 'settings',
      area: 'local_agents',
      element: 'local_legacy_import',
      option_value: outcome,
    },
    { studio: 'none', workType: 'none' },
  );
}

// --- Stage (c): Execution, Inline MCP Approval & Terminal Result ---

export function trackLocalMcpApprovalViewed(approvalId: string): void {
  trackV2ElementViewed(
    {
      page: 'chat',
      area: 'agent_approval',
      element: 'local_mcp_approval_card',
    },
    { studio: 'super_agent', viewKey: `local_mcp_approval_${approvalId}` },
  );
}

export function trackLocalMcpApprovalDecide(decision: 'approve' | 'decline'): void {
  trackV2ElementClicked(
    {
      page: 'chat',
      area: 'agent_approval',
      element: 'local_mcp_approval_decide',
      option_value: decision,
    },
    { studio: 'super_agent' },
  );
}

export function trackLocalMcpApprovalResult(outcome: 'success' | 'failure'): void {
  trackV2ElementClicked(
    {
      page: 'chat',
      area: 'agent_approval',
      element: 'local_mcp_approval_result',
      option_value: outcome,
    },
    { studio: 'super_agent' },
  );
}

export function trackLocalAgentTurnSend(providerId: LocalAgentProviderId | string): void {
  trackV2ElementClicked(
    {
      page: 'chat',
      area: 'composer',
      element: 'local_agent_turn_send',
      option_value: toLocalProviderOption(providerId),
    },
    { studio: 'super_agent' },
  );
}

export function trackLocalAgentTurnTerminal(
  sessionId: string,
  messageId: string,
  status: LocalAgentMessage['status'],
): void {
  if (status === 'streaming') return;
  const key = `${sessionId}:${messageId}`;
  if (emittedTerminalTurnKeys.has(key)) return;
  emittedTerminalTurnKeys.add(key);
  if (emittedTerminalTurnKeys.size > MAX_EMITTED_TURN_KEYS) {
    const oldest = emittedTerminalTurnKeys.values().next().value;
    if (oldest) emittedTerminalTurnKeys.delete(oldest);
  }

  const element =
    status === 'completed'
      ? 'local_agent_turn_completed'
      : status === 'aborted'
        ? 'local_agent_turn_cancelled'
        : 'local_agent_turn_failed';

  trackV2ElementViewed(
    {
      page: 'chat',
      area: 'composer',
      element,
    },
    { studio: 'super_agent', viewKey: `local_turn_${sessionId}_${messageId}` },
  );
}

// --- Stage (d): Running Local Task Switch-to-Cloud Guard ---

export function trackLocalSwitchCloudModalViewed(sessionId: string): void {
  trackV2ElementViewed(
    {
      page: 'chat',
      area: 'modal',
      element: 'local_switch_cloud_modal',
    },
    { studio: 'super_agent', viewKey: `local_switch_modal_${sessionId}` },
  );
}

export function trackLocalSwitchCloudDecision(decision: 'confirm' | 'cancel'): void {
  trackV2ElementClicked(
    {
      page: 'chat',
      area: 'modal',
      element: 'local_switch_cloud_confirm',
      option_value: decision,
    },
    { studio: 'super_agent' },
  );
}
