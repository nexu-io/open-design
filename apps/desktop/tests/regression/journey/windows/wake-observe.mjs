// Loaded only in the offline, unsigned Windows comparison fixture.
import { app } from 'electron';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const base = join(process.env.LOCALAPPDATA, 'od-wake-@RUN@');
const log = data => appendFileSync(base + '.jsonl', JSON.stringify({ at: Date.now(), ...data }) + '\n');
const received = argv => argv.some(value => /^opendesign-next:\/\/open\/?$/.test(value));
log({ event: 'startup', received: received(process.argv) });
app.on('second-instance', (_, argv, cwd, data) => log({ event: 'second-instance', received: received(argv) || data?.activation === 'open' }));
app.on('open-url', (_, url) => log({ event: 'open-url', received: received([url]) }));
const safe = text => text.replace(/(?:\w+:\/\/|[A-Za-z]:\\|\S+@)\S+/g, '[redacted]').slice(0, 1200);
app.on('browser-window-created', (_, win) => {
  const view = win.webContents;
  async function sample(event) {
    try {
      const recovery = await import('./dist/studio-recovery.js');
      if (view.isDestroyed()) return;
      const url = view.getURL();
      const registered = recovery.isStudioRecovery?.(view, url) ?? (recovery.retryTarget(view) ? true : null);
      log({ event, title: safe(win.getTitle()), address: /^[a-z-]+:/i.exec(url)?.[0] ?? 'empty',
        registered, locale: app.getLocale(), loading: view.isLoadingMainFrame() });
      if (!url.startsWith('data:text/html') || view.isLoadingMainFrame()) return;
      const [text, lang, browser] = await view.executeJavaScript(
        '[document.body.innerText,document.documentElement.lang,navigator.language]');
      log({ event, text: safe(text), lang, browser });
      if (registered && view.getURL() === url) {
        const image = await view.capturePage();
        if (!image.isEmpty()) writeFileSync(base + '.png', image.toPNG());
      }
    } catch { log({ event, observationFailed: true }); }
  }
  view.on('did-finish-load', () => sample('loaded'));
  const timer = setInterval(() => sample('sample'), 3000);
  win.once('closed', () => clearInterval(timer));
});
