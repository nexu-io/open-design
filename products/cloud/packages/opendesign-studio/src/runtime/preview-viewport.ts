// This function also runs inside the opaque frame via its source text. Keep
// it self-contained: no imports, captured variables or runtime helpers.
export function preserveViewport(doc: Document, root: HTMLElement) {
  const win = doc.defaultView;
  if (!win) return;
  const live = doc.querySelectorAll<HTMLElement>('*');
  const copies = [root, ...root.querySelectorAll<HTMLElement>('*')];
  for (let i = 0; i < live.length; i++) {
    const el = live[i]!;
    const copy = copies[i]!;
    if (!copy.style) continue;
    const style = win.getComputedStyle(el);
    if (style.display === 'none') continue;
    // SVG foreignObject has no scroll state. Its origin handles document
    // scroll; translate children of nested scrollers inside their own clip.
    const parent = el.parentElement;
    const nested = parent && parent !== doc.scrollingElement;
    let dx = nested ? -parent.scrollLeft : 0;
    let dy = nested ? -parent.scrollTop : 0;
    if (el.scrollTop || el.scrollLeft) copy.style.setProperty('scrollbar-width', 'none');
    if (style.position === 'fixed') {
      dx = win.scrollX;
      dy = win.scrollY;
    } else if (style.position === 'sticky' && (win.scrollY || win.scrollX || dx || dy)) {
      // Keep the original flow space, but paint the header at its live location.
      const r = el.getBoundingClientRect();
      const spacer = copy.cloneNode(false) as HTMLElement;
      spacer.style.cssText += ';visibility:hidden!important;width:' + r.width + 'px;height:' + r.height + 'px;box-sizing:border-box';
      copy.after(spacer);
      copy.style.cssText += ';position:fixed!important;inset:auto!important;margin:0!important;box-sizing:border-box!important;' +
        'left:' + r.left + 'px!important;top:' + r.top + 'px!important;width:' + r.width + 'px!important;height:' + r.height + 'px!important';
      dx = win.scrollX;
      dy = win.scrollY;
    }
    if (dx || dy) copy.style.setProperty('translate', dx + 'px ' + dy + 'px', 'important');
  }
}
