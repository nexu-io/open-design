'use client';

import { useEffect } from 'react';
import { instanceDocumentTitle, useInstanceName } from '../state/instance-name';

/**
 * Puts the configured instance name in the browser tab.
 *
 * The build ships with the default title, so this only acts when the daemon
 * reports a name. Next.js writes the metadata title back on client-side route
 * changes (the first-run redirect to onboarding does exactly that), so setting
 * it once is not enough: the component watches `<head>` and puts the instance
 * name back whenever something else overwrites it. `document.title` takes
 * plain text, so accents and punctuation reach the tab exactly as configured.
 */
export function InstanceDocumentTitle(): null {
  const name = useInstanceName();
  useEffect(() => {
    if (!name) return;
    const title = instanceDocumentTitle(name);
    const apply = () => {
      if (document.title !== title) document.title = title;
    };
    apply();
    if (typeof MutationObserver !== 'function') return;
    const observer = new MutationObserver(apply);
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [name]);
  return null;
}
