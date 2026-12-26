import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const packaging = resolve(import.meta.dirname, '../../../../../../packaging/rehearsal');
export const journey = resolve(import.meta.dirname, '../../journey/windows');
export const platform = 'win32-x64';
export const names = {
  plain: 'plain', zh: '中文', ja: '日本語', ko: '한글', ar: 'عربي', emoji: '📁',
  nfc: 'é', nfd: 'e\u0301', leading: ' space', trailing: 'space ', spaces: 'a   b',
  quote: "a'b", symbols: '& % ! ^ ( ) [ ] $ ` ; #', dot: '.hidden', endDot: 'end.',
  case: 'OpenDESIGN', max: 'a'.repeat(255), long: 'deep/folder/'.repeat(24) + 'end',
  double: 'a"b', con: 'CON', nul: 'NUL', com: 'COM1', illegal: 'a<>?|*b',
};
export const limitations = {
  unc: 'No disposable SMB server', mapped: 'No isolated mapped share',
  full: 'No quota-limited test volume', eject: 'No detachable volume',
  cloud: 'No disposable cloud sync provider', denied: 'No isolated restricted token',
  double: 'Win32 rejects double quotes', illegal: 'Win32 rejects this component',
  con: 'Reserved DOS device', nul: 'Reserved DOS device', com: 'Reserved DOS device',
  trailing: 'Win32 normalizes trailing spaces', endDot: 'Win32 normalizes trailing dots',
};
export const defaults = { action: 'install', folder: 'plain', temp: 'plain', tmp: 'plain',
  profile: 'plain', source: 'plain', condition: 'normal', phase: '', mode: 'script', acp: 'host' };
export function phases() {
  const result = [];
  for (const file of readdirSync(packaging).filter(x => x.endsWith('.ps1'))) {
    const source = readFileSync(join(packaging, file), 'utf8');
    let fn = '';
    for (const line of source.split(/\r?\n/)) {
      // Top-level setup follows Uninstall-Beta. Do not attribute the install
      // preflight below its closing brace to that function.
      if (/^}/.test(line)) fn = '';
      fn = line.match(/^function\s+([\w-]+)/i)?.[1] ?? fn;
      const phase = line.match(/^\s*Set-Phase\s+['"]([\w-]+)['"]/i)?.[1];
      if (!phase) continue;
      const action = /Upgrade-Beta|Restore-Interrupted/.test(fn) ? 'upgrade'
        : /^(Remove-|Complete-Removal|Uninstall-|Unregister-)/.test(fn) ? 'uninstall' : 'install';
      result.push(phase === 'preserved' ? {phase,action:'reinstall',condition:'document'} : { phase, action });
    }
  }
  return result;
}
const phasePlan = phases();
const conditions = ['normal','document','collision','redirect','junction','symlink','hardlink','readonly',
  'running','locked','stale','file','absent','coexist'];
const actions = ['install','upgrade','downgrade','uninstall','reinstall'];
const dimensions = ['folder','temp','tmp','profile','source'];
const hash = x => createHash('sha256').update(x).digest('hex');
function canonical(input) {
  const axes = { ...defaults, ...input };
  const allowed = { action: actions, phase: ['', ...phasePlan.map(p => p.phase)],
    condition: [...conditions,'short','account','empty','bits','interrupted', ...Object.keys(limitations)], mode: ['script','silent','ui','public'],
    acp: ['host','1252','936','65001'] };
  for (const [k,v] of Object.entries(axes)) {
    if (!(dimensions.includes(k) ? Object.hasOwn(names,v) : Object.hasOwn(allowed,k) && allowed[k].includes(v)))
      throw Error('Invalid replay axis');
  }
  return axes;
}
export function plan(seed, count, releases, history = []) {
  const rows = new Map();
  function add(input) {
    const axes = canonical(input);
    const id = 'edge.windows.' + axes.action + '.' + (axes.phase || axes.mode) + '.' +
      hash(JSON.stringify(axes)).slice(0,16) + '.' + platform;
    rows.set(id, { id, axes, platform, suite: 'journey', flow: axes.action === 'uninstall' ? 'uninstall' : 'install' });
  }
  for (const input of history) if ((input.mode === 'public') === releases) add(input);
  const mode = releases ? 'public' : 'silent';
  add({ mode });
  add({ mode, source: 'zh', action: 'reinstall' });
  add({ mode, temp: 'zh', tmp: 'zh' });
  if (releases) return [...rows.values()];
  add({ mode, condition:'short',source:'spaces' });
  add({ mode, condition:'account', profile:'zh' });
  add({ mode, condition:'document', action:'reinstall' });
  add({ mode: 'ui', source: 'spaces' });
  for (const condition of ['empty','document','bits','interrupted'])
    for (const action of ['reinstall','upgrade']) add({condition,action});
  for (const p of phasePlan) add(p);
  for (const action of actions) add({ action });
  for (const condition of [...conditions,...Object.keys(limitations)])
    add({ condition, action: condition === 'running' ? 'upgrade' : 'uninstall' });
  for (const acp of ['1252','936','65001']) add({ acp, temp: 'zh', tmp: 'zh' });
  for (const [i,value] of Object.keys(names).entries()) add({ [dimensions[i % dimensions.length]]: value });
  for (const profile of ['zh','spaces']) add({ profile, condition: 'redirect' });
  for (const [s,size] of new Map([['20261226', Math.min(count,8)], [seed,count]])) {
    let n = 0;
    const pick = xs => xs[parseInt(hash(s + '/' + n++).slice(0,8),16) % xs.length];
    const paths = Object.keys(names).filter(x => !Object.hasOwn(limitations,x));
    const target = rows.size + size;
    while (rows.size < target) {
      const action = pick(actions);
      const condition = pick(['normal','redirect','collision','coexist']);
      add({ action, condition, ...Object.fromEntries(dimensions.map(k => [k,pick(paths)])) });
    }
  }
  return [...rows.values()];
}
export function blocked(a) {
  for (const k of ['condition', ...dimensions]) if (Object.hasOwn(limitations,a[k])) return limitations[a[k]];
}
export function estimated(row, times = {}) {
  const { mode, action, phase } = row.axes;
  if (blocked(row.axes)) return 1;
  const measured = times[row.id] ?? times[mode + '.' + action];
  if (Number.isFinite(measured) && measured > 0) return measured;
  return (mode === 'script' ? 6000 : 20000) * (action === 'install' ? 1 : 2) + (phase ? 4000 : 0);
}
export function split(rows, n, times = {}) {
  if (!Number.isSafeInteger(n) || n < 1 || n > 256) throw Error('Invalid shard count');
  const groups = Array.from({length:n},() => ({ ms:0, rows:[] }));
  const work = rows.map(row => ({row,ms:estimated(row,times)})).sort((a,b) => b.ms-a.ms);
  for (const {row,ms} of work) {
    const next = groups.reduce((a,b) => a.ms <= b.ms ? a : b);
    next.rows.push(row);
    next.ms += ms;
  }
  // Cases which can leave a real installation behind run last on each runner.
  for (const group of groups) group.rows.sort((a,b) => priority(a.axes)-priority(b.axes));
  return groups;
}
function priority(a) {
  if (a.mode === 'script') return 0;
  return a.condition === 'document' ? 3 : a.temp === 'zh' ? 2 : 1;
}
export function shard(rows, spec, times) {
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(spec)) throw Error('Expected --shard i/n');
  const [i,n] = spec.split('/').map(Number);
  if (i > n) throw Error('Shard out of bounds');
  return split(rows,n,times)[i-1].rows;
}

// Enumerate subsets in increasing cardinality. Preserve execution mode so a
// release failure can never be "reproduced" using simulated certificates.
export async function minimize(axes, reproduces) {
  const keys = Object.keys(defaults).filter(k => k !== 'mode' && axes[k] !== defaults[k]);
  const candidates = Array.from({length:2 ** keys.length},(_,i) => keys.filter((_,j) => i & (1 << j)));
  candidates.sort((a,b) => a.length-b.length);
  for (const keep of candidates) {
    if (keep.length === keys.length) break;
    const trial = { ...defaults, mode:axes.mode };
    for (const k of keep) trial[k] = axes[k];
    if (trial.phase && !phasePlan.some(p => p.phase === trial.phase && p.action === trial.action)) continue;
    if (await reproduces(trial)) return trial;
  }
  return axes;
}
