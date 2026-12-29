export type SettingsSection =
  | 'account'
  | 'usage'
  | 'providers'
  | 'local-h3'
  | 'openskydive'
  | 'defaults'
  | 'local'
  | 'mcp'
  | 'general'
  | 'appearance'
  | 'privacy'
  | 'help'
  | 'about';

export function normalizeSettingsSection(section?: string): SettingsSection {
  switch (section) {
    case 'account':
      return 'account';
    case 'usage':
    case 'subscription':
      return 'usage';
    case 'providers':
    case 'models':
      return 'providers';
    case 'local-h3':
    case 'h3':
      return 'local-h3';
    case 'openskydive':
    case 'opendive':
    case 'voice':
      return 'openskydive';
    case 'defaults':
    case 'default-models':
      return 'defaults';
    case 'local':
    case 'agents':
      return 'local';
    case 'mcp':
    case 'plugins':
      return 'mcp';
    case 'general':
    case 'canvas':
    case 'notifications':
      return 'general';
    case 'appearance':
      return 'appearance';
    case 'privacy':
    case 'computer':
      return 'privacy';
    case 'help':
    case 'feedback':
      return 'help';
    case 'about':
      return 'about';
    default:
      return 'general';
  }
}
