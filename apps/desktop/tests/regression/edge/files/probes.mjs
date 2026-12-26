import * as fs from 'node:fs';
import { link, rm, rmdir } from 'node:fs/promises';
import { join, dirname, parse, relative, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { cleanUpdateStaging } from '../../../../../../packages/desktop-adapters/dist/updater/feed.js';
import { HardenedSqliteStore } from '../../../../../../packages/desktop-adapters/dist/storage/sqlite-store.js';

const source = fs.readFileSync(new URL('../../../../dist/downloads.js',import.meta.url),'utf8');
// Exercise private production code without exporting test-only APIs from the shell.
const extract = (re, env={}) => runInNewContext('('+source.match(re)[0]+')',env);
export const suggest = extract(/function suggestion\([^]*?\n}/,{Buffer});
const removePart = extract(/async function removePart\([^]*?\n}/,{rm,rmdir,dirname});
const publish = runInNewContext('(async (path,result,original)=>{'+
  source.match(/const \{ dir, name, ext \} = parse\(result.filePath\);[^]*?return showCopy[^]*?\n\s*}/)[0]+'})',
  {link,parse,join,stale:()=>false,win:{isFocused:()=>true},transfer:{finish(){}}});
export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
export function check(ok,reason){ if(!ok) throw Error(reason); }
function snapshot(file){
  const s=fs.lstatSync(file,{bigint:true});
  return [s.dev,s.ino,s.mode,s.size,s.mtimeNs,s.birthtimeNs,s.isFile() && hash(fs.readFileSync(file))].join('/');
}
export async function sandbox(fn){
  const base=fs.realpathSync(tmpdir());
  const root=fs.mkdtempSync(join(base,'od-edge-'));
  const inside=p=>{
    const rel=relative(root,p);
    check(rel && !rel.startsWith('..') && !isAbsolute(rel),'outside sandbox');
    return p;
  };
  const marks=new Map();
  function protect(file,bytes='user'){
    inside(file);
    fs.mkdirSync(dirname(file),{recursive:true});
    fs.writeFileSync(file,bytes,{flag:'wx'});
    marks.set(file,snapshot(file));
  }
  try{
    check(dirname(root)===base && fs.realpathSync(root)===root,'unsafe root');
    for(const dir of ['','apps','apps/OpenDesign','apps/Open Design','data','data/drafts','downloads','temp','outside'])
      protect(join(root,dir,'keep.txt'));
    try {return await fn({root,protect,inside});}
    finally {
      for(const [file,before] of marks)
        check(fs.existsSync(file) && snapshot(file)===before,'sentinel changed: '+relative(root,file));
    }
  }finally{
    check(dirname(root)===base && fs.lstatSync(root).isDirectory(),'lost root');
    fs.rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}
export const junction=(target,p)=>fs.symlinkSync(target,p,process.platform==='win32'?'junction':'dir');
export async function race(kind,{root,protect}){
  const dir=fs.mkdtempSync(join(root,'downloads','.od-download-'));
  const part=join(dir,'part');
  fs.writeFileSync(part,'owned');
  if(kind==='swap-parent'){
    protect(join(root,'outside','part'));
    fs.renameSync(dir,dir+'.moved');
    junction(join(root,'outside'),dir);
  }else if(kind==='swap-file'){
    fs.renameSync(part,part+'.moved');
    protect(part);
  }else protect(join(dir,'saved.txt'));
  await removePart(part).catch(()=>{});
  if(kind==='saved') check(!fs.existsSync(part),'owned part left behind');
}
export async function collision({root,protect,inside},name,alias){
  const target=inside(join(root,'downloads',name));
  protect(inside(join(root,'downloads',alias)),'old');
  const before=fs.readdirSync(dirname(target));
  await Promise.all(['one','two'].map(async data=>{
    const part=join(root,'temp',data);
    fs.writeFileSync(part,data);
    await publish(part,{filePath:target},fs.existsSync(target));
  }));
  const copies=fs.readdirSync(dirname(target)).filter(n=>!before.includes(n));
  check(copies.map(n=>fs.readFileSync(join(dirname(target),n),'utf8')).sort().join() === 'one,two','copy collision');
}
export async function orphan({root,protect},kind){
  const db=join(root,'data','shell.sqlite');
  const probe=join(dirname(db),'.od-sqlite-probe-'+hash(db).slice(0,12)+'-99999999-a');
  const stage=join(dirname(db),'od-update-ABC123');
  const other=join(root,'outside');
  const zip='a'.repeat(64)+'.zip';
  if(kind==='links'){
    junction(other,probe);
    junction(other,stage);
    protect(join(other,zip));
  }else{
    const p=kind==='probe'?join(probe,'draft.txt'):join(stage,zip);
    fs.mkdirSync(dirname(p)); fs.writeFileSync(p,'synthetic');
    await cleanUpdateStaging(dirname(db));
    HardenedSqliteStore.open(db).close();
    return fs.existsSync(p)?'retained':'removed';
  }
  await cleanUpdateStaging(dirname(db));
  HardenedSqliteStore.open(db).close();
}
