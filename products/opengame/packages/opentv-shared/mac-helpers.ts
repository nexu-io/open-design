import { BRAND, CURRENT_MAC_HELPER, LEGACY_MAC_HELPERS } from './brand.ts';

// ShipIt needs the 0.1.0 executable name, but Electron looks up Helpers by
// CFBundleName. Prefer the current Helper even when its legacy copy exists.
export function macHelperNames(executable: string): string[] {
  if (executable === BRAND.internal.macExecutableName) return [CURRENT_MAC_HELPER, ...LEGACY_MAC_HELPERS, 'Electron Helper'];
  if (executable === 'Electron') return ['Electron Helper'];
  return [`${executable} Helper`, 'Electron Helper'];
}

export function isLegacyMacHelper(command: string): boolean {
  return LEGACY_MAC_HELPERS.some(name => command.endsWith(`/${name}.app/Contents/MacOS/${name}`));
}
