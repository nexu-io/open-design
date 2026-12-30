import type { SettingsSection } from './workspacePageRouting';

export type SettingsSectionMeta = {
  id: SettingsSection;
  label: string;
  icon: string;
  group: string;
};

export const settingsCenterSections: readonly SettingsSectionMeta[] = [
  { id: 'account', label: 'Account', icon: 'user-3-line', group: 'Personal' },
  { id: 'subscription', label: 'Subscription & usage', icon: 'bank-card-line', group: 'Personal' },
  { id: 'providers', label: 'Model providers', icon: 'brain-line', group: 'Models & connections' },
  { id: 'models', label: 'Default Agent & models', icon: 'box-3-line', group: 'Models & connections' },
  { id: 'local', label: 'Local Agents', icon: 'computer-line', group: 'Models & connections' },
  { id: 'mcp', label: 'MCP · Connect Agent', icon: 'plug-line', group: 'Models & connections' },
  { id: 'channels', label: 'Channels', icon: 'link', group: 'Models & connections' },
  { id: 'general', label: 'General', icon: 'equalizer-line', group: 'Preferences' },
  { id: 'appearance', label: 'Appearance', icon: 'palette-line', group: 'Preferences' },
  { id: 'privacy', label: 'Privacy & data', icon: 'shield-check-line', group: 'Preferences' },
  { id: 'help', label: 'Help', icon: 'question-line', group: 'Resources' },
  { id: 'about', label: 'About OpenMotion', icon: 'information-line', group: 'Resources' },
];

export function visibleSettingsCenterSections(
  localAgentsEnabled: boolean,
  modelProvidersEnabled = true,
  cloudDiskless = false,
  preferOpenDesignBrand = false,
): SettingsSectionMeta[] {
  return settingsCenterSections
    .filter(item => (localAgentsEnabled || item.id !== 'local') && (modelProvidersEnabled || item.id !== 'providers') && (!cloudDiskless || item.id !== 'privacy'))
    .map(item => {
      if ((cloudDiskless || preferOpenDesignBrand) && item.id === 'about') return { ...item, label: 'About OpenDesign' };
      if (!localAgentsEnabled && item.id === 'models') return { ...item, label: 'Default models' };
      return item;
    });
}

export function settingsSectionLabel(
  section: SettingsSection,
  localAgentsEnabled = true,
  modelProvidersEnabled = true,
  cloudDiskless = false,
  preferOpenDesignBrand = false,
): string {
  if (cloudDiskless && section === 'privacy') return 'General';
  return visibleSettingsCenterSections(localAgentsEnabled, modelProvidersEnabled, cloudDiskless, preferOpenDesignBrand).find(item => item.id === section)?.label
    ?? settingsCenterSections.find(item => item.id === section)?.label
    ?? 'Settings';
}
