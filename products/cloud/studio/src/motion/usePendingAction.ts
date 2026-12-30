import { useRef, useState } from 'react';

/** Lock synchronously, including reentrant clicks and form submits before React commits disabled. */
export function usePendingAction() {
  const locked = useRef(false);
  const [pending, setPending] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setPending(key);
    try {
      await action();
    } finally {
      locked.current = false;
      setPending(null);
    }
  }

  return { pending, run };
}
