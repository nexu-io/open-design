import assert from "node:assert/strict";

export function localized(text, zh) {
  assert.ok(text.trim() && !/undefined|null|\{\{|�/.test(text));
  const words = text.replaceAll(/OpenDesign|Studio/g, "");
  assert.ok(zh ? /\p{Script=Han}/u.test(words) && !/[a-z]{2}/i.test(words)
    : /[a-z]/i.test(words) && !/\p{Script=Han}/u.test(words));
}

// Runs inside the renderer. Check real glyph bounds and computed sRGB contrast.
function inspect() {
  const luminance = rgb => rgb.match(/\d+/g).slice(0,3).reduce((sum, value, i) => {
    const v = Number(value) / 255;
    return sum + [0.2126,0.7152,0.0722][i] * (v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  }, 0);
  return [...document.querySelectorAll("h1,p,a,button,textarea,output")].map(el => {
    const style = getComputedStyle(el);
    let parent = el;
    while (parent && getComputedStyle(parent).backgroundColor === "rgba(0, 0, 0, 0)") parent = parent.parentElement;
    const bg = luminance(getComputedStyle(parent).backgroundColor);
    const fg = luminance(style.color);
    const r = el.getBoundingClientRect();
    return { text: el.innerText || el.value, ratio:(Math.max(bg,fg)+.05)/(Math.min(bg,fg)+.05),
      fits:r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.top >= 0 &&
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1 };
  });
}

export async function audit(view, zh) {
  const elements = await view.executeJavaScript("(" + inspect + ")()");
  assert.ok(elements.length >= 3);
  for (const element of elements) {
    localized(element.text, zh);
    assert.ok(element.fits, "clipped");
    assert.ok(element.ratio >= 4.5, "contrast");
  }
}
