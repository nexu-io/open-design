import * as fs from 'node:fs';
import {join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {execFileSync} from 'node:child_process';
import {sandbox,race,collision,orphan,check} from './probes.mjs';
const {values}=parseArgs({options:Object.fromEntries(['out','shard','commit','seed','cases'].map(k=>[k,{type:'string'}]))});
const out=resolve(values.out??'edge-results');
const commit=values.commit??execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
const [shard,count]=(values.shard??'1/1').split('/').map(Number);
check(/^[a-f0-9]{40}$/.test(commit)&&Number.isInteger(count)&&Number.isInteger(shard)&&shard>0&&shard<=count,'invalid commit or shard');
const platform=process.platform+'-'+process.arch;
fs.mkdirSync(join(out,'failures'),{recursive:true});
const rows=join(out,'results.jsonl');
fs.writeFileSync(rows,'');
let serial=0;
const totals={pass:0,fail:0,blocked:0,'not-run':0,invalid:0};
async function test(key,flow,assertion,fn,axes={},evidence='simulated'){
  if(serial++%count!==shard-1)return;
  const id='edge.files.'+key+'.'+platform;
  const start=performance.now();
  let status='pass',reason,timer;
  try{
    const result=await Promise.race([fn(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('timeout')),60000);})]);
    if(result?.blocked){status='blocked';reason=result.blocked;}
  }catch(e){
    status='fail';
    reason=e.code??(e.message.includes(process.cwd())||isAbsoluteError(e.message)?'unexpected filesystem error':e.message);
    fs.writeFileSync(join(out,'failures',id+'.json'),JSON.stringify({key,axes,reason}));
    process.exitCode=1;
  }finally{clearTimeout(timer);}
  totals[status]++;
  fs.appendFileSync(rows,JSON.stringify({v:1,id,flow,suite:'risk',axes,commit,platform,evidence,status,reason,
    ms:Math.round(performance.now()-start),attempt:1,steps:[{name:key,status,shot:null,assertion}]})+'\n');
}
function isAbsoluteError(s){return /(?:[A-Za-z]:\\|\/(?:home|Users|private|tmp)\/)/.test(s);}
for(const kind of ['swap-parent','swap-file','saved'])
  await test(kind,'download','清理保留替换文件、链接目标和用户刚保存的文件',()=>sandbox(s=>race(kind,s)));
for(const [key,a,b] of [['case','a.txt','A.txt'],['unicode','é.txt','é.txt'],['same','a.txt','a.txt']])
  await test(key,'download','并发发布保留两份下载和原件',()=>sandbox(s=>collision(s,a,b)));
await test('links','recover','清理不穿过目录链接',()=>sandbox(s=>orphan(s,'links')));
const advice=[];
for(const kind of ['probe','stage'])advice.push({kind,synthetic:await sandbox(s=>orphan(s,kind))});
fs.writeFileSync(join(out,'advisory.json'),JSON.stringify(advice));
console.log(totals);
