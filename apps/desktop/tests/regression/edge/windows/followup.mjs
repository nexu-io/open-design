import { emitResult } from "../../ci/receipts.mjs";
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaults, packaging, phases, platform } from './plan.mjs';
import { hosted } from './fixtures.mjs';
import { exercise } from './exercise.mjs';
import { check, Finding } from './oracle.mjs';

if (!hosted()) throw Error('Requires disposable GitHub Windows x64');
const [out,part,selection] = process.argv.slice(2);
const commit = process.env.OD_TEST_COMMIT ?? execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const cases = [];
function add(name,axes) {
  cases.push({id:'edge.windows.followup.'+name+'.'+platform,platform,suite:'journey',flow:'install',axes});
}
const policies = ['RemoteSigned','AllSigned','Restricted','Unrestricted'];
for (let i=0;i<5;i++) {
  for (const first of policies) {
    const values = Array(5).fill('Undefined');
    values[i] = first;
    const reject = ['AllSigned','Restricted'].includes(first);
    for (let j=i+1;j<5;j++) values[j] = reject ? 'RemoteSigned' : 'Restricted';
    add('policy-'+i+'-'+first.toLowerCase(),{check:'policy',values:values.join(' '),code:reject?'1260':'0'});
  }
}
add('policy-default',{check:'policy',values:Array(5).fill('Undefined').join(' '),code:'0'});
add('helper',{...defaults,check:'helper'});
const base = {...defaults,action:'reinstall',condition:'document',check:'receipt',rounds:'1',loss:'no'};
for (const {phase,action} of phases()) {
  if (action === 'install' || phase === 'preserved') add('recover-'+phase,{...base,phase});
}
for (const phase of ['prepared','preserved']) add('lost-'+phase,{...base,phase,loss:'yes'});
add('three-installs',{...base,rounds:'3'});
if (selection === 'recovery') {
  for (let k=cases.length-1;k>=0;k--) if (cases[k].axes.check==='policy') cases.splice(k,1);
} else if (selection === 'moves') {
  cases.length = 0;
  for (const {phase,action} of phases()) {
    if (action !== 'install' && phase !== 'preserved') continue;
    // Before the new folder exists, move a saved folder from the preceding
    // successful install. Later stops move the current transaction's folder.
    const early = ['target-path','source-open','preflight','extract','extracting','prepared'].includes(phase);
    if (!early) for (const resume of ['install','uninstall']) {
      add('replace-'+phase+'-'+resume,{...base,phase,move:'move',replacement:'yes',resume});
    }
    for (const move of ['move','rename']) {
      for (const resume of early ? ['install'] : ['install','upgrade','uninstall','interrupt']) {
        add([move,phase,resume].join('-'),{...base,phase,move,resume,
          ...(early ? {historical:'yes',rounds:'2'} : {})});
      }
    }
  }
} else if (selection) throw Error('Unknown follow-up selection');
const [i,n]=part.split('/').map(Number);
if (!(i>=1 && i<=n && Number.isInteger(i) && Number.isInteger(n))) throw Error('Invalid shard');
const rows=cases.filter((_,k)=>k%n===i-1);
mkdirSync(out,{recursive:true});
writeFileSync(join(out,'expected.json'),JSON.stringify(rows,null,2),{flag:'wx'});
function policy(axes) {
  const nsis=readFileSync(join(packaging,'beta.nsi'),'utf8');
  const probe=nsis.match(/foreach \(\$\$p in .*?exit 0/)[0].replaceAll('$$','$');
  const result=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
    "function Get-ExecutionPolicy { '"+axes.values+"'.Split(' ') | ForEach-Object { [pscustomobject]@{ ExecutionPolicy = $_ } } }; "+probe],
    {timeout:15000,encoding:'utf8'});
  check(!result.error && !result.signal && result.status===Number(axes.code),'unexpected-policy-decision');
}
for (const item of rows) {
  for (const attempt of [1,2]) {
    const start=Date.now();
    const row={v:1,...item,attempt,commit,evidence:'simulated',steps:[]};
    try {
      if (row.axes.check==='policy') {
        policy(row.axes);
        row.steps.push({name:'policy',status:'pass',shot:null,assertion:'Installer probe follows the highest configured policy in the supplied list'});
      } else await exercise(row.axes,{current:'out/rehearsal/installer',previous:'out/rehearsal/previous'},row);
      row.status='pass';
    } catch (e) {
      row.status='fail';
      row.reason=e instanceof Finding ? e.message : 'Fixture '+(e.code ?? e.name);
      row.steps.push({name:item.axes.check,status:'fail',shot:null});
      process.exitCode=1;
    }
    row.ms=Date.now()-start;
    emitResult(join(out,'results.jsonl'), row);
    if (row.status==='pass') break;
  }
}
