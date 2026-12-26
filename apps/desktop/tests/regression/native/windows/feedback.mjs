// Supplemental only. The installed modules run in a separate Electron driver.
// Never replace the installed entry point or claim an end-to-end Studio job.
import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFileSync, mkdirSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const { OD_ID, OD_SCRATCH, OD_NAME, OD_CASE } = process.env;
if (process.env.RUNNER_ENVIRONMENT !== 'github-hosted' || !OD_SCRATCH) throw Error('Hosted only');
const moduleAt = name => import(pathToFileURL(join(process.env.LOCALAPPDATA, 'Programs', OD_NAME,
  'resources', 'app', 'dist', name + '.js')).href);
const profile = join(OD_SCRATCH, OD_CASE);
mkdirSync(profile);
app.setPath('userData', profile);
app.setAppUserModelId(OD_ID);
app.on('session-created', s => s.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
  (_, done) => done({ cancel: true })));
const observe = async phase => {
  await delay(1400);
  const { stdout } = await promisify(execFile)('powershell.exe', ['-NoProfile','-STA','-File',
    join(import.meta.dirname, 'shell.ps1'), phase], { timeout: 12000 });
  return stdout.trim();
};
app.whenReady().then(async () => {
  const { nativeProgress } = await moduleAt('job-feedback');
  const { attachDownloadFeedback } = await moduleAt('download-feedback');
  const win = new BrowserWindow({ width: 480, height: 360, webPreferences: { sandbox: true } });
  await win.loadURL('data:text/html,<title>OpenDesign Probe</title>OpenDesign Probe');
  const progress = nativeProgress(win);
  const feedback = attachDownloadFeedback(win, progress);
  if (OD_CASE === 'toastProbe') {
    win.minimize();
    await delay(800);
    const file = join(profile, 'native-probe.png');
    writeFileSync(file, (await win.webContents.capturePage()).toPNG());
    feedback.start(feedback.generation).finish({ state: 'completed', path: file });
    const result = await observe('toast');
    if (result !== 'visible') throw Error('toast');
  } else {
    const before = JSON.parse(await observe('before'));
    const transfer = OD_CASE === 'downloadProbe' ? feedback.start(feedback.generation) : null;
    if (transfer) transfer.progress(25, 100);
    else progress.jobs([0.25]);
    const quarter = JSON.parse(await observe('quarter'));
    if (transfer) transfer.progress(75, 100);
    else progress.jobs([0.75]);
    const active = JSON.parse(await observe('active'));
    if (transfer) transfer.finish({ state: 'cancelled' });
    else progress.jobs([]);
    const after = JSON.parse(await observe('after'));
    writeFileSync(process.env.OD_SHOT + '.json', JSON.stringify({ before, quarter, active, after }));
    const ratio = sample => sample.fill / (sample.fill + sample.track);
    if (!(quarter.track > active.track && quarter.fill < active.fill && active.track > 0 &&
          Math.abs(ratio(quarter) - 0.25) < 0.1 && Math.abs(ratio(active) - 0.75) < 0.1 &&
          before.track === 0 && after.track === 0 && before.fill === after.fill)) throw Error('progress');
  }
  feedback.reset();
  feedback.retireNotices();
  app.exit(0);
}).catch(e => app.exit(e.code === 7 ? 7 : 2));
