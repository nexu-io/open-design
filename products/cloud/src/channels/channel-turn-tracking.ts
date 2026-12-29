import { AsyncLocalStorage } from 'node:async_hooks';

export type ChannelTurnTrackingOwner = 'channel_job' | 'channel_router' | 'odi_runtime';

const channelTurnTrackingStorage = new AsyncLocalStorage<ChannelTurnTrackingOwner>();

/**
 * Marks an async scope where an outer Odi/Channels owner emits `turn_finished` for
 * the user turn. Nested Super Agent turns started under this scope are suppressed so
 * each turn has exactly one terminal event attributed to `studio: 'odi'`.
 */
export function runWithChannelTurnTracking<T>(
  owner: ChannelTurnTrackingOwner,
  fn: () => Promise<T>,
): Promise<T> {
  return channelTurnTrackingStorage.run(owner, fn);
}

export function getChannelTurnTrackingOwner(): ChannelTurnTrackingOwner | undefined {
  return channelTurnTrackingStorage.getStore();
}
