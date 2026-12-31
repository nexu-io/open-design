import { useEffect, useState } from 'react';

export function usePreviewMotion(active: boolean) {
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (!active) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const update = () => setAllowed(!document.hidden && !reduced?.matches);
    update();
    reduced?.addEventListener?.('change', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      reduced?.removeEventListener?.('change', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, [active]);
  return active && allowed;
}
