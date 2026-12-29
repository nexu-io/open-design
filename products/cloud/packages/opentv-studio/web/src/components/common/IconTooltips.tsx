import { useEffect, useRef } from 'react';

function iconControl(target: EventTarget | null, keyboard = false) {
  if (!(target instanceof Element)) return null;
  const control = target.closest<HTMLElement>('button, a[href], [role="button"], [data-icon-tooltip]');
  if (!control || control.matches('[aria-expanded="true"], [role="switch"]')) return null;
  // A clipped label can share its parent button's keyboard focus without another tab stop.
  const clipped = keyboard
    ? control.querySelector<HTMLElement>('[data-overflow-tooltip]')
    : target.closest<HTMLElement>('[data-overflow-tooltip]');
  if (clipped && clipped.scrollWidth > clipped.clientWidth) return clipped;
  // A labeled button can provide supplementary help for both keyboard and pointer users.
  if (control.matches('button[aria-description]')) return control;
  if (control.matches('[data-odui-component="button"][data-icon-only="true"], [data-odui-component="avatar"], .otv-github-stars')) return control;
  if (!control.hasAttribute('data-icon-tooltip') && !control.querySelector('svg')) return null;
  // Responsive labels can stay in the DOM while hidden. A visible count alone isn't a label.
  const text = control.innerText?.trim();
  if (text && text !== control.querySelector<HTMLElement>('[data-odui-component="badge"]')?.innerText.trim()) return null;
  return control;
}

// One delegated tooltip also covers portals, disabled controls and dynamically created nodes.
export function IconTooltips() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const tip = ref.current!;
    let active: HTMLElement | null = null;
    let focusRect: DOMRect | undefined;
    let nativeTitle: string | null = null;
    let timer: number | undefined;
    const observer = new ResizeObserver(() => {
      if (!active?.isConnected || !active.getClientRects().length) hide();
    });

    function hide() {
      window.clearTimeout(timer);
      observer.disconnect();
      if (tip.matches(':popover-open')) tip.hidePopover();
      if (active?.getAttribute('title') === '') {
        if (nativeTitle === null) active.removeAttribute('title');
        else active.title = nativeTitle;
      }
      active = null;
      focusRect = undefined;
    }

    function show(control: HTMLElement, delay: number) {
      if (control === active) return;
      hide();
      const label = control.dataset.overflowTooltip || control.dataset.iconTooltip || control.getAttribute('aria-description') || control.title || control.getAttribute('aria-label');
      if (!label) return;
      active = control;
      if (delay === 0) focusRect = control.getBoundingClientRect();
      nativeTitle = control.getAttribute('title');
      // An empty title suppresses both native and inherited browser tooltips.
      control.title = '';
      timer = window.setTimeout(() => {
        if (!control.isConnected || control.matches('[aria-expanded="true"]')) return hide();
        tip.textContent = label;
        tip.style.left = '';
        tip.style.top = '';
        tip.showPopover();
        const anchor = control.getBoundingClientRect();
        const { width, height } = tip.getBoundingClientRect();
        const x = anchor.left + (anchor.width - width) / 2;
        const preferBelow = control.dataset.iconTooltipSide === 'bottom' && anchor.bottom + height + 12 <= window.innerHeight;
        const y = !preferBelow && anchor.top > height + 12 ? anchor.top - height - 6 : anchor.bottom + 6;
        tip.style.left = Math.max(6, Math.min(x, window.innerWidth - width - 6)) + 'px';
        tip.style.top = Math.max(6, Math.min(y, window.innerHeight - height - 6)) + 'px';
        observer.observe(control);
      }, delay);
    }

    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    document.addEventListener('pointerover', (event) => {
      if (event.pointerType === 'touch' || event.buttons) return;
      const control = iconControl(event.target);
      if (control) show(control, 350);
    }, options);
    document.addEventListener('focusin', (event) => {
      if (!(event.target instanceof Element) || !event.target.matches(':focus-visible')) return;
      const control = iconControl(event.target, true);
      if (control) show(control, 0);
    }, options);
    document.addEventListener('pointerout', (event) => {
      if (active && !(event.relatedTarget instanceof Node && active.contains(event.relatedTarget))) hide();
    }, options);
    document.addEventListener('focusout', (event) => {
      if (active && event.target instanceof Element && event.target.contains(active)) hide();
    }, options);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide();
    }, options);
    document.addEventListener('pointerdown', hide, options);
    document.addEventListener('click', hide, options);
    document.addEventListener('scroll', () => {
      // A route's scroll reset can arrive after Tab has focused the next
      // control. Keep its keyboard hint if the anchor hasn't moved.
      if (active && focusRect) {
        const rect = active.getBoundingClientRect();
        if (rect.x === focusRect.x && rect.y === focusRect.y) return;
      }
      hide();
    }, options);
    window.addEventListener('resize', hide, options);
    window.addEventListener('blur', hide, options);
    return () => { events.abort(); hide(); };
  }, []);

  return <div ref={ref} role="tooltip" popover="manual" className="otv-icon-tooltip" />;
}
