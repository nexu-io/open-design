import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isChineseLocale } from '../../../../shared/studio-locale';

type Prompts = Readonly<Record<string, string>>;
const empty: Prompts = {};

let catalog: Promise<Prompts> | undefined;

function loadPrompts(): Promise<Prompts> {
  return catalog ??= import('./nano-banana-3/prompts.zh-CN.json').then(module => module.default, () => {
    catalog = undefined;
    return empty;
  });
}

// Community prompts are editable catalog content, keyed by template ID, not UI messages.
export function useNanoPrompts(locale: string, scope: string | null, preload = false) {
  const enabled = scope !== null && isChineseLocale(locale);
  const [loaded, setLoaded] = useState<Prompts>();
  const prompts = enabled ? loaded : empty;
  const selection = useRef(0);

  useLayoutEffect(() => () => { selection.current++; }, [scope, locale]);

  useEffect(() => {
    if (!preload || prompts) return;
    void loadPrompts().then(setLoaded);
  }, [preload, prompts]);

  // A keyboard step or a locale switch can reach an already-open detail without a card click.
  const waitingForPrompt = (id: string) => !prompts && id.startsWith('nb3-');

  // Capture the clicked ID. A newer selection, view change or unmount supersedes it.
  function withPrompt(id: string, fallback: string, apply: (prompt: string) => void) {
    const ticket = ++selection.current;
    if (!waitingForPrompt(id)) {
      apply(prompts?.[id] || fallback);
      return;
    }
    void loadPrompts().then(data => {
      if (ticket !== selection.current) return;
      setLoaded(data);
      apply(data[id] || fallback);
    });
  }

  return { prompts, withPrompt, waitingForPrompt };
}
