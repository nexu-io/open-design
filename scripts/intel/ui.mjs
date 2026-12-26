import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { join } from 'node:path';
import assert from 'node:assert/strict';

export const app = '/Applications/OpenDesign.app';
export const temp = process.argv[3];
export const out = join(temp, 'intel-results');
export const setting = 'Automatically check for updates';
export function ui(...args) {
  return execFileSync(join(temp, 'intel-ui'), args, { encoding: 'utf8', timeout: 8000, killSignal: 'SIGKILL', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
export class UiTimeout extends Error {}
export async function wait(probe, seconds = 30) {
  const end = Date.now() + seconds * 1000;
  do {
    try {
      const result = probe();
      if (result) return result;
    } catch (error) { if (error.status !== 2) throw error; }
    await sleep(500);
  } while (Date.now() < end);
  throw new UiTimeout('UI deadline exceeded');
}
export function shot(name) {
  const file = name + '.png';
  execFileSync('screencapture', ['-x', '-o', '-l', ui('capture'), join(out, file)], { timeout: 5000, killSignal: 'SIGKILL' });
  return file;
}
export const has = (text, seconds) => wait(() => { ui('has', text); return true; }, seconds);
export const menu = item => ui('menu', 'OpenDesign', item);
export const check = () => ui('menu', 'Help', 'Check for updates…');
export async function about(version, name) {
  menu('About OpenDesign');
  await has(version, 10);
  const file = shot(name);
  ui('close');
  await sleep(700);
  return file;
}
export async function toggle(label = setting) {
  assert.equal(ui('setting', 'OpenDesign', label), 'on');
  menu(label);
  await sleep(500);
  assert.equal(ui('setting', 'OpenDesign', label), 'off');
}
