/** Show the newly inserted example without moving the surrounding composer. */
export function focusComposerExample(input: HTMLTextAreaElement | null, changed = true) {
  input?.focus();
  if (!input || !changed || !window.matchMedia('(prefers-reduced-motion: no-preference)').matches) return;
  input.animate(
    [{ opacity: 0.35, transform: 'translateY(5px)' }, { opacity: 1, transform: 'none' }],
    { duration: 220, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' },
  );
}
