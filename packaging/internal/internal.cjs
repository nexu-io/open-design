const { app, BrowserWindow } = require('electron');
const { writeFileSync } = require('node:fs');
const { join } = require('node:path');
const title = 'Open Design · 内部测试、未签名';
app.setPath('userData', join(app.getPath('appData'), 'Open Design Internal'));
app.on('window-all-closed', () => app.quit());
app.whenReady().then(async () => {
  const win = new BrowserWindow({
    title, width: 640, height: 400,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const html = `<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
    <title>${title}</title>
    <body style="background:#162139;color:white;font:16px system-ui;margin:64px">
      <strong style="color:#ffce80">内部测试、未签名</strong>
      <h1>Open Design</h1><p>安装验证窗口 · ${process.platform} / ${process.arch}</p>
      <p>此版本仅用于验证安装与启动，未连接工作室。</p></body>`;
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  if (process.argv.includes('--internal-install-smoke')) {
    const frame = await win.webContents.capturePage();
    if (frame.isEmpty() || win.getTitle() !== title) throw Error('Missing install window');
    writeFileSync('installed.png', frame.toPNG(), { flag: 'wx' });
    app.quit();
  }
}).catch(error => { console.error(error); app.exit(1); });
