import { useEffect, useState } from 'react';

import styles from './HighlightedSource.module.css';

export function HighlightedSource({ text, lang }: { text: string; lang: string | null }) {
  const [highlighted, setHighlighted] = useState<{ text: string; lang: string; html: string } | null>(null);

  useEffect(() => {
    if (!lang) return;
    let cancelled = false;
    import('../runtime/shiki')
      .then(({ highlightCode }) => highlightCode(text, lang))
      .then((html) => {
        if (!cancelled) setHighlighted(html ? { text, lang, html } : null);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [text, lang]);

  if (highlighted && highlighted.text === text && highlighted.lang === lang) {
    return <div className={styles.highlighted} dangerouslySetInnerHTML={{ __html: highlighted.html }} />;
  }

  const gutter = text.split('\n').map((_, i) => `${i + 1}`).join('\n');
  return (
    <pre className="code-viewer">
      <code className="gutter" aria-hidden>{gutter}</code>
      <code className="lines">{text}</code>
    </pre>
  );
}
