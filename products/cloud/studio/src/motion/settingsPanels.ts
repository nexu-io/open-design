import { preloadableLazyWithChunkReload as panel } from '../utils/chunkReload';
import type { SettingsSection } from './workspacePageRouting';

export const AccountSettings = panel(() => import('./AccountSettingsPanel').then(m => ({ default: m.AccountSettings })));
export const AgentSettings = panel(() => import('./AgentSettings').then(m => ({ default: m.AgentSettings })));
export const AppearanceSettings = panel(() => import('./AppearanceSettings').then(m => ({ default: m.AppearanceSettings })));
export const ChannelSettings = panel(() => import('./ChannelSettings').then(m => ({ default: m.ChannelSettings })));
export const ModelSettings = panel(() => import('./ModelSettings').then(m => ({ default: m.ModelSettings })));
export const PrivacySettings = panel(() => import('./PrivacySettings').then(m => ({ default: m.PrivacySettings })));
export const SettingsModels = panel(() => import('./SettingsModels').then(m => ({ default: m.SettingsModels })));

// Start the deep-linked section alongside SettingsCenter.
const sections: Partial<Record<SettingsSection, { preload(): Promise<unknown> }>> = {
  account: AccountSettings,
  subscription: AccountSettings,
  local: AgentSettings,
  channels: ChannelSettings,
  providers: ModelSettings,
  models: SettingsModels,
  appearance: AppearanceSettings,
  privacy: PrivacySettings,
};

export function preloadSettingsPanel(section: SettingsSection) {
  void sections[section]?.preload().catch(() => {
    // The rendered panel owns error reporting and retry through SettingsSurfaceBoundary.
  });
}
