import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";

export function observeQuota(runtime, editors) {
  const native = process.platform === "darwin" ? createRequire(import.meta.url)(process.env.CHAOS_SHEETS) : null;
  const start = performance.now();
  const cleanup = [];
  function record(event, extra = {}) {
    const windows = editors.map(w => w.isDestroyed() ? { destroyed: true } : {
      enabled: w.isEnabled(), visible: w.isVisible(), focused: w.isFocused(),
      sheets: native?.sheets(w.getNativeWindowHandle()) ?? null,
    });
    appendFileSync(process.env.CHAOS_QUOTA, JSON.stringify({
      ms: Math.round(performance.now() - start), event, phase: runtime.getState().quit.phase, windows, ...extra,
    }) + "\n");
    return windows;
  }
  editors.forEach((w, i) => {
    for (const event of ["sheet-begin", "sheet-end", "show", "hide", "focus", "blur"]) {
      const listener = () => record(i + "-" + event);
      w.on(event, listener);
      cleanup.push(() => w.off(event, listener));
    }
    const enable = w.setEnabled;
    w.setEnabled = value => { enable.call(w, value); record(i + "-enable-" + value); };
    cleanup.push(() => { w.setEnabled = enable; });
  });
  const dispatch = runtime.dispatch;
  runtime.dispatch = input => {
    const effects = dispatch.call(runtime, input);
    record(input.type);
    return effects;
  };
  cleanup.push(() => { runtime.dispatch = dispatch; });
  return {
    record,
    async verify(drafts = ["", ""]) {
      const resumed = performance.now();
      record("immediate");
      const usable = s => s.enabled && s.visible && (!native || s.sheets === 0);
      await delay(250);
      const ready = record("before-typing");
      let typed = true;
      for (const [i, w] of editors.entries()) {
        const view = w.webContents;
        w.focus();
        view.focus();
        await delay(250);
        await view.executeJavaScript("document.querySelector('textarea').focus()");
        const key = i ? "b" : "a";
        for (const type of ["mouseDown", "mouseUp"])
          view.sendInputEvent({ type, x: 20, y: 18, button: "left", clickCount: 1 });
        await view.executeJavaScript("document.querySelector('textarea').setSelectionRange(99,99)");
        view.sendInputEvent({ type: "char", keyCode: key });
        await delay(300);
        const matches = await view.executeJavaScript("document.querySelector('textarea').value") === drafts[i] + key;
        const after = record("typed-" + i, { matches, elapsed: Math.round(performance.now() - resumed) });
        // Direct renderer injection can succeed under a native sheet.
        typed &&= matches && usable(after[i]) && w.isFocused() && performance.now() - resumed <= 7000;
      }
      await delay(Math.max(0, 7000 - (performance.now() - resumed)));
      const states = record("7s");
      for (const restore of cleanup) restore();
      assert.equal(states.length, 2);
      assert.ok(states.every(usable), "editor blocked after 7s");
      assert.ok(ready.every(usable) && typed, "edit did not reach an enabled focused editor");
      for (const w of editors) await w.webContents.executeJavaScript("document.querySelector('textarea').value = ''");
    },
  };
}
