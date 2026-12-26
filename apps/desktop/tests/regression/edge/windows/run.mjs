import { emitResult } from "../../ci/receipts.mjs";
import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { blocked, journey, minimize, plan, shard, split, estimated } from './plan.mjs';
import { Blocked, Finding } from './oracle.mjs';
import { fixtures, hosted } from './fixtures.mjs';
import { exercise } from './exercise.mjs';

const text = { type:'string' };
const { values } = parseArgs({options:{'after-entry':{type:'boolean'},'samples-only':{type:'boolean'},profiles:{type:"boolean"},timings:text,minutes:text,lane:text,leftover:{type:"boolean"},out:text,shard:text,commit:text,seed:text,cases:text,
  releases:{type:'boolean',default:false},history:text}});
const out = resolve(values.out ?? 'edge-windows-results');
const quick = process.env.GITHUB_EVENT_NAME === 'pull_request';
const seed = values.seed ?? (quick ? '20261226' : values.commit?.slice(0,12) ?? '20261226');
const count = Number(values.cases ?? (quick ? 5 : 1000));
const release = '4044cb239262a4f4537b43b46c7cd9bc20534c19';
const commit = values.commit ?? (values.releases ? release : execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
if (!/^[a-f0-9]{40}$/.test(commit) || (values.releases && commit !== release)) throw Error('Unexpected commit');
if (!Number.isSafeInteger(count) || count < 0 || count > 10000 || !/^[\w.-]{1,80}$/.test(seed)) throw Error('Invalid sample options');
const histories = new Set([join(import.meta.dirname,'failures'),join(out,'failures')]);
if (values.history) histories.add(resolve(values.history));
const history = [...histories].filter(existsSync).flatMap(dir => readdirSync(dir).sort()
  .filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dir,f),'utf8')).axes));
const permanent = JSON.parse(readFileSync(join(import.meta.dirname,'regressions.json'),'utf8'));
const complete = plan(seed,count,values.releases,[...permanent,...history]);
if (values['samples-only'] && (values.releases || !count)) throw Error('Expected internal samples');
const all = values['samples-only'] ? complete.slice(-count) : complete;
const times = values.timings ? JSON.parse(readFileSync(resolve(values.timings),'utf8')) : {};
if (values.lane && !['script','exe'].includes(values.lane)) throw Error('Unknown Windows lane');
// Incremental comparison only. Keep prior pre-entry results under their
// original SHA. Never use this selection for a full release run.
const eligible = values['after-entry'] ? all.filter(({axes:a}) =>
  a.mode !== 'script' || ![a.source,a.tmp].some(key => ['long','max'].includes(key))) : all;
const selectedRows = eligible.filter(({axes:a}) => values.profiles ? ['short','account'].includes(a.condition) :
  !values.lane || (values.lane === 'script' ? a.mode === 'script' : a.mode !== 'script'));
if (values.shard === 'auto') {
  const budget = Number(values.minutes ?? 25)*60000;
  if (!(budget >= 60000)) throw Error('Expected positive minutes');
  const sum = selectedRows.reduce((n,r) => n+estimated(r,times),0);
  let n = Math.min(256,Math.max(1,Math.ceil(sum/budget)));
  while (n < Math.min(256,selectedRows.length) && split(selectedRows,n,times).some(g => g.ms > budget)) n++;
  console.log(JSON.stringify(Array.from({length:n},(_,i) => (i+1)+'/'+n)));
  process.exit(0);
}
const rows = shard(selectedRows,values.shard ?? '1/1',times);
if (values.leftover) {
  const selected = rows.filter(r => r.axes.condition === 'document' && r.axes.mode === 'silent');
  if (!selected.length) throw Error('No document case');
  rows.splice(0,rows.length,...selected);
}
mkdirSync(join(out,'failures'),{recursive:true});
const results = join(out,'results.jsonl');
writeFileSync(results,'',{flag:'wx'});
writeFileSync(join(out,'expected.json'),JSON.stringify(rows,null,2));
const counts = {pass:0,fail:0,blocked:0,'not-run':0,invalid:0};
let work, packages, unavailable;
if (!hosted()) unavailable = 'Requires a disposable GitHub-hosted Windows x64 runner';
else if (!existsSync(join(journey,'transaction.ps1'))) unavailable = 'Merge journey/windows fixtures first';
else if (!values.releases && !existsSync('out/rehearsal/installer/OpenDesign-Setup.exe')) unavailable = 'Missing internal NSIS package';
else if (rows.length) {
  work = mkdtempSync(join(process.env.RUNNER_TEMP,'edge-fixtures-'));
  try { packages = values.leftover ? { current:resolve('out/rehearsal/installer') } : await fixtures(work,values.releases); }
  catch { unavailable = 'Fixture preparation or release verification failed'; process.exitCode = 1; }
}
async function attempt(item,attempt) {
  const start = Date.now();
  const row = { v:1,...item,commit,attempt,steps:[],evidence:'simulated' };
  try {
    const reason = blocked(item.axes) ?? unavailable;
    if (reason) throw new Blocked(reason);
    if (item.axes.mode === 'script' && !existsSync(join(packages.previous,'identity.json'))) throw new Blocked('Missing previous fixture');
    if (['silent','ui'].includes(item.axes.mode)) row.evidence = 'packaged';
    await exercise(item.axes,packages,row);
    row.status = 'pass';
  } catch (e) {
    row.status = e instanceof Blocked || ['EPERM','ENAMETOOLONG'].includes(e.code) ? 'blocked' : 'fail';
    row.reason = e instanceof Finding || e instanceof Blocked ? e.message :
      'Fixture or observed state error '+(String(e.code ?? e.name).match(/^[\w-]+$/)?.[0] ?? 'unknown');
    row.steps.push({name:item.axes.phase || item.axes.action,status:row.status,shot:null});
  }
  row.ms = Date.now()-start;
  return row;
}
// Distinct cases and their retries always run. Only share deterministic
// subset probes within this shard, keyed by every axis of the input.
const probes = new Map();
function log(row) {
  emitResult(results, row);
  if (row.attempt === 1) probes.set(JSON.stringify(row.axes),row.status === 'fail' ? row.reason : null);
}
try {
  for (const item of rows) {
    const first = await attempt(item,1);
    log(first);
    counts[first.status]++;
    if (first.status !== 'fail') continue;
    process.exitCode = 1;
    const failure = join(out,'failures',item.id+'.json');
    const trace = { seed,commit,axes:item.axes,original:item.axes,reason:first.reason };
    const save = () => writeFileSync(failure,JSON.stringify(trace,null,2));
    save();
    const retry = await attempt(item,2);
    log(retry);
    trace.flaky = retry.status === 'pass';
    trace.reproduced = retry.reason === first.reason && retry.status === 'fail';
    if (trace.reproduced && item.axes.mode === 'script') {
      trace.axes = await minimize(item.axes,async axes => {
        const key = JSON.stringify(axes);
        if (!probes.has(key)) {
          const trial = await attempt({...item,axes},1);
          probes.set(key,trial.status === 'fail' ? trial.reason : null);
        }
        return probes.get(key) === first.reason;
      });
    }
    save();
  }
} finally {
  if (work) rmSync(work,{recursive:true,force:true});
}
const samples = {};
for (const line of readFileSync(results,'utf8').split('\n').filter(Boolean)) {
  const r = JSON.parse(line);
  if (r.status !== 'pass') continue;
  const group = r.axes.mode + '.' + r.axes.action;
  (samples[group] ??= []).push(r.ms);
  times[r.id] = r.ms;
}
for (const [key,ms] of Object.entries(samples)) times[key] = Math.round(ms.reduce((a,b)=>a+b,0)/ms.length);
writeFileSync(join(out,'timings.json'),JSON.stringify(times));
console.log(JSON.stringify({seed,total:rows.length,...counts}));
