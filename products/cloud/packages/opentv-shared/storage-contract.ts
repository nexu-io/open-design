// Keep the eager host adapter independent of the lazy Settings dictionaries.
export const storageGroups = ['projects', 'models', 'templates', 'vision', 'logs', 'crashes', 'updates'] as const;
export type StorageGroup = typeof storageGroups[number];
export interface StorageRow {
  group: StorageGroup;
  bytes: number;
  reclaimable: number;
  available: boolean;
  partial: boolean;
}
export type StorageCommand = 'scan' | 'reveal' | 'clean';
export type StorageAction = (command: StorageCommand, group?: StorageGroup) => Promise<StorageRow[]>;
