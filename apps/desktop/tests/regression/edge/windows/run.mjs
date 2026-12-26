import { parseArgs } from 'node:util';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join,resolve } from 'node:path';
import { blocked, journey, minimize, plan, shard } from './plan.mjs';
import { Blocked, Finding } from './oracle.mjs';
import { fixtures, hosted } from './fixtures.mjs';
import { exercise } from './exercise.mjs';

const text = { type:'string' };
const { values } = parseArgs({options:{lane:text,leftover:{type:"boolean"},out:text,shard:text,commit:text,seed:text,cases:text,
  releases:{type:'boolean',default:false},history:text}});
const out = resolve(values.out ?? 'edge-windows-results');
const seed = values.seed ?? '20261226';
const count = Number(values.cases ?? 8);
const release = '4044cb239262a4f4537b43b46c7cd9bc20534c19';
const commit = values.commit ?? (values.releases ? release : execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim());
if (!/^[a-f0-9]{40}$/.test(commit) || (values.releases && commit !== release)) throw Error('Unexpected commit');
if (!Number.isSafeInteger(count) || count < 0 || count > 10000 || !/^[\w.-]{1,80}$/.test(seed)) throw Error('Invalid sample options');
const histories = new Set([join(import.meta.dirname,'failures'),join(out,'failures')]);
if (values.history) histories.add(resolve(values.history));
const history = [...histories].filter(existsSync).flatMap(dir => readdirSync(dir).sort()
  .filter(f => f.endsWith('.json')).map(f => JSON.parse(readFileSync(join(dir,f),'utf8')).axes));
const all = plan(seed,count,values.releases,history);
const rows = shard(all.filter(r => !values.lane || (values.lane === 'script' ? r.axes.mode === 'script' :
  ['ui','silent'].includes(r.axes.mode))),values.shard ?? '1/1');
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
function log(row) { appendFileSync(results,JSON.stringify(row)+'\n'); }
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
        const trial = await attempt({...item,axes},1);
        return trial.status === 'fail' && trial.reason === first.reason;
      });
    }
    save();
  }
} finally {
  if (work) rmSync(work,{recursive:true,force:true});
}
console.log(JSON.stringify({seed,total:rows.length,...counts}));
