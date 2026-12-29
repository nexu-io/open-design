import { onGameApiDispose } from '../../gameHostBoundary/api';

export interface GamePublishLifecycleBridge {
  close(artifactId: string): void;
  unbindChat(chatId: string): void;
  bindChatIfUnbound(artifactId: string, chatId: string): void;
}

let bridge: GamePublishLifecycleBridge | null = null;

/** Registered by `gamePublishStore.ts` once the lazy publish subsystem actually loads. */
export function registerGamePublishLifecycle(next: GamePublishLifecycleBridge): void {
  bridge = next;
}

/** No-ops while `gamePublishStore` has never been loaded (no active publish session can exist yet). */
export function closeGamePublishIfActive(artifactId: string): void {
  bridge?.close(artifactId);
}

export function unbindGamePublishChatIfActive(chatId: string): void {
  bridge?.unbindChat(chatId);
}

export function bindGamePublishChatIfUnbound(artifactId: string, chatId: string): void {
  bridge?.bindChatIfUnbound(artifactId, chatId);
}

/** Detach local observers without requesting cancellation of remote work. */
export function createPublishLifetime(sessions: Pick<Map<string, unknown>, 'clear'>, runs: Map<string, number>, emit: () => void) {
  const autoFixCleanups = new Map<string, (detachOnly?: boolean) => void>();
  const wechatPolls = new Map<string, ReturnType<typeof setInterval>>();
  let generation = 0;
  let registered = false;

  function stopWechatPoll(artifactId: string) {
    const timer = wechatPolls.get(artifactId);
    if (timer) clearInterval(timer);
    wechatPolls.delete(artifactId);
  }

  function activate() {
    if (registered) return;
    registered = true;
    onGameApiDispose(() => {
      registered = false;
      generation++;
      runs.clear();
      for (const detach of autoFixCleanups.values()) detach(true);
      autoFixCleanups.clear();
      for (const key of wechatPolls.keys()) stopWechatPoll(key);
      sessions.clear();
      emit();
    });
  }

  return { activate, autoFixCleanups, wechatPolls, stopWechatPoll, get generation() { return generation; } };
}
