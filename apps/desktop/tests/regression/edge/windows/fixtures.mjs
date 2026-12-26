import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { internalName } from '../../../../src/next-identity.ts';
export const main = internalName + '.exe';
export const uninstall = 'Uninstall ' + main;
export const receipt = 'next-beta-files.json';
export const setup = 'OpenDesign-Setup.exe';
import { journey } from './plan.mjs';

export function hosted() {
  return process.platform === 'win32' && process.arch === 'x64' && process.env.GITHUB_ACTIONS === 'true' &&
    process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.RUNNER_OS === 'Windows' &&
    !!process.env.RUNNER_TEMP;
}

export async function fixtures(dir, releases) {
  if (!hosted()) throw Error('Hosted Windows required');
  if (releases) {
    const { preparePublic } = await import(pathToFileURL(join(journey,'releases.mjs')));
    preparePublic(dir,join(dir,setup));
    return { current: dir };
  }
  return { current: resolve('out/rehearsal/installer'), previous: resolve('out/rehearsal/previous') };
}

function replace(text, from, to) {
  if (!text.includes(from)) throw Error('Fixture seam changed');
  return text.replace(from,to);
}

// Redirect only known folders and registry locations in a disposable script
// copy. Leave the original EXE, its publisher checks and its payload intact.
export function stageCopy(from, to, id) {
  mkdirSync(to,{recursive:true});
  for (const file of [setup,uninstall,receipt,existsSync(join(from,'link.dll')) ? 'link.dll' : 'link.cs','transaction.ps1']) copyFileSync(join(from,file),join(to,file));
  const read = file => readFileSync(join(from,file),'utf8');
  const identity = JSON.parse(read('identity.json'));
  if (identity.fixture !== true || identity.internalName !== internalName) throw Error('Unexpected fixture');
  writeFileSync(join(to,'identity.json'),JSON.stringify({
    ...identity, appId:id, fixture:false, publisher:'Unsigned CI fixture',
  }));
  let registration = replace(read('registration.ps1'),"([Environment]::GetFolderPath('LocalApplicationData'))",'$env:EDGE_LOCAL');
  registration = replace(registration,'([Environment]::GetFolderPath($folder))','([Environment]::GetEnvironmentVariable("EDGE_$folder"))');
  registration = replace(registration,"$runKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'",
    '$runKey = "HKCU:\\Software\\$id\\Run"');
  // Mark entry and helper loading in the disposable copy only. Keep line
  // numbers unchanged so the observed failure maps to the product source.
  const mark = name => "[IO.File]::WriteAllText($env:EDGE_TRACE,'" + name + "')";
  registration = registration.replace(/^[ \t]*Add-Type .*$/m, line =>
    mark('add-type') + '; ' + line + '; ' + mark('helper-loaded'));
  writeFileSync(join(to,'registration.ps1'),registration);
  // The fixture flag also disables upgrades. Enable just the existing phase
  // stop in this simulated copy, including the four switch phases.
  const script = read('setup-files.ps1')
    .replace('$stage = $PSScriptRoot', '$stage = $PSScriptRoot; ' + mark('setup-entry'))
    .replace('Invoke-Setup $Action', mark('transaction') + '; Invoke-Setup $Action');
  writeFileSync(join(to,'setup-files.ps1'),replace(script,
    'if ($identity.fixture -and $env:OD_FIXTURE_STOP','if ($env:OD_FIXTURE_STOP'));
  return to;
}
