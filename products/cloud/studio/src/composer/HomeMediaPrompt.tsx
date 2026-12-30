import { useEffect, useState, type ComponentPropsWithRef } from 'react';
import { useI18n } from '../i18n/I18n';

export function HomeMediaPrompt({ examples, active, onFill, ...field }: ComponentPropsWithRef<'textarea'> & {
  examples: readonly string[];
  active: boolean;
  onFill: (prompt: string) => void;
}) {
  const { t } = useI18n();
  const [index, setIndex] = useState(0);
  const [focused, setFocused] = useState(false);
  const example = !field.value && examples.length ? examples[index % examples.length] : undefined;
  const hint = t('Press Tab to fill in');
  useEffect(() => {
    if (!active || focused || field.value || examples.length < 2 || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setIndex(i => (i + 1) % examples.length), 5500);
    return () => window.clearInterval(timer);
  }, [active, focused, field.value, examples.length]);
  return (
    <div className="om-home-media-field">
      <textarea {...field} placeholder={example ? undefined : field.placeholder}
        aria-keyshortcuts={example ? 'Tab' : undefined} aria-description={example && example + ' ' + hint}
        onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
        onKeyDown={event => {
          field.onKeyDown?.(event);
          if (!example || event.defaultPrevented || event.key !== 'Tab' || event.shiftKey || event.ctrlKey ||
            event.metaKey || event.altKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          onFill(example);
        }} />
      {example && <div className="om-sa-composer-placeholder" aria-hidden="true">
        <span className="om-sa-example-text">{example}</span>
        <span className="om-sa-example-hint">{hint.split(/(\bTab\b)/).map((part, i) =>
          part === 'Tab' ? <kbd className="ui-kbd" key={i}>{part}</kbd> : part)}</span>
      </div>}
    </div>
  );
}
