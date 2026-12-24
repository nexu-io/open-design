import { app } from "electron";
import { writeFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const title = process.platform === 'darwin'
  ? 'Open Design · Beta · 测试版、未签名（仅 ad-hoc 签名，没有开发者证书、没有公证）'
  : 'Open Design · 测试版、未签名 · Beta / unsigned';
const smoke = process.argv.includes('--internal-install-smoke');
if (app.name !== 'Open Design Beta') throw Error('Unexpected packaged identity');
const profile = smoke ? join(process.cwd(), 'smoke-profile') : join(app.getPath('appData'), 'Open Design Beta');
app.setPath('userData', profile);
if (smoke) {
  if (app.isReady()) throw Error('GPU switch ran after ready');
  app.disableHardwareAcceleration();
  app.on('session-created', session => {
    session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
      (_details, respond) => respond({ cancel: true }));
  });
}

async function capture(win) {
  // Virtual displays may not have submitted a compositor frame at did-finish-load.
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(250);
    const frame = await win.webContents.capturePage().catch(() => null);
    if (!frame || frame.isEmpty()) continue;
    // A valid PNG can still be the blank surface preceding the first paint.
    const pixels = frame.toBitmap();
    let contrast = 0;
    for (let offset = 4; offset < pixels.length && contrast < 100; offset += 4) {
      if (Math.abs(pixels[offset] - pixels[0]) > 32) contrast++;
    }
    if (contrast < 100) continue;
    if (win.getTitle() !== title) throw Error('Missing internal window label');
    writeFileSync(process.argv.includes('--smoke-restart') ? 'restart.png' : 'installed.png', frame.toPNG(), { flag: 'wx' });
    app.quit();
    return;
  }
  throw Error('No installed window frame');
}

app.on('browser-window-created', (_event, win) => {
  win.setTitle(title);
  win.on('page-title-updated', event => event.preventDefault());
  const label = win.webContents.insertCSS.bind(win.webContents);
  win.webContents.on('did-finish-load', () => win.setTitle(title));
  win.webContents.on('did-finish-load', () => {
    const banner = 'body::before { content: ' + JSON.stringify(title) +
      ' !important; position:fixed; inset:0 0 auto; z-index:2147483647; text-align:center;' +
      ' font:600 14px/34px system-ui; background:#ffdf93; color:#241900; pointer-events:none }';
    label(banner, { cssOrigin: 'user' }).then(() => {
      if (smoke) {
        const expected = join(profile, 'unified-v1', 'profile', 'Partitions', 'studio-v1');
        if (realpathSync.native(win.webContents.session.storagePath) !== realpathSync.native(expected)) throw Error('Wrong Studio partition');
      }
      if (smoke && win.webContents.getURL().startsWith('data:text/html')) return capture(win);
    }).catch(error => { console.error(error); app.exit(1); });
  });
});
await import('./dist/electron.js').catch(error => { console.error(error); app.exit(1); });
