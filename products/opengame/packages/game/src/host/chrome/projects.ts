import type { GameHost } from '../types.ts';

// Serialize updates so a slow activation cannot overwrite a later clear.
export function activeGameProject({ projects, account, signal }: Pick<GameHost, 'projects' | 'account' | 'signal'>) {
  let pending = Promise.resolve();
  let active: string | null = null;
  let revision = 0;
  function select(id: string | null) {
    if (!projects || id === active || signal.aborted) return;
    active = id;
    const current = ++revision;
    pending = pending.then(async () => {
      if (signal.aborted || current !== revision) return;
      const result = await projects.setActive({ project: id ? { id } : null });
      // The SDK reports failures as results. Remove any previous frame label
      // when an activation fails, without affecting the user's Game session.
      if (!result.ok && id && current === revision && !signal.aborted) {
        active = null;
        await projects.setActive({ project: null });
      }
    });
  }
  const clear = () => select(null);
  const off = account.subscribe(clear);
  signal.addEventListener('abort', off, { once: true });
  return { select, async dispose() { clear(); await pending; } };
}
