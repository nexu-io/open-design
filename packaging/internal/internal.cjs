const { app } = require('electron');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const title = process.platform === 'darwin'
  ? 'Open Design · internal test · 内部测试 · ad-hoc 签名，没有开发者证书、没有公证'
  : 'Open Design · 内部测试、未签名 · internal test / unsigned';
const smoke = process.argv.includes('--internal-install-smoke');
app.setPath('userData', join(app.getPath('appData'), 'Open Design Internal'));
if (smoke) {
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
    writeFileSync('installed.png', frame.toPNG(), { flag: 'wx' });
    app.quit();
    return;
  }
  throw Error('No installed window frame');
}

app.on('browser-window-created', (_event, win) => {
  win.setTitle(title);
  win.on('page-title-updated', event => event.preventDefault());
  win.webContents.on('did-finish-load', () => win.setTitle(title));
  if (smoke) win.webContents.once('did-finish-load', () => {
    capture(win).catch(error => { console.error(error); app.exit(1); });
  });
});
import('./dist/electron.js').catch(error => { console.error(error); app.exit(1); });
