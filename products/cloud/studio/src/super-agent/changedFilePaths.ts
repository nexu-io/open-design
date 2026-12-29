export function compactDirLabel(dir: string): string {
  const parts = dir.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return parts.join('/') || dir;
  return `${parts[parts.length - 2]}/${parts[parts.length - 1]}`;
}

export function isInternalManagedStorageDir(rawDir?: string): boolean {
  if (!rawDir) return false;
  return /(?:Application Support[\\/]Open(?:Design|Motion)|AppData[\\/](?:Roaming|Local)[\\/]Open(?:Design|Motion)|\.config[\\/]open(?:design|motion)|[\\/]super-agent[\\/]work[\\/])/i.test(rawDir);
}
