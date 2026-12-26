import { build, current, draft, users, seed, recent, activate, read, journal, save, guest } from './fixture.mjs';
import { notices } from './host.mjs';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { join, dirname, basename } from 'node:path';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { updateSeed, updateCheckpoint } from '../../../../../packages/desktop-adapters/dist/storage/update-state.js';
import { readUpdateAttempt } from '../../../../../packages/desktop-adapters/dist/updater/recovery.js';

const [base, source, actions] = process.argv.slice(2);
const api = await build();
const old = source === '4' ? api : await build(source);
const folder = join(base,'作品 Downloads');
mkdirSync(folder);
let root = join(base,'unified-v1');
const steps = [];
function check(assertion, condition) {
  steps.push({name:phase,status:condition?'pass':'fail',assertion,shot:null});
}
let phase = 'seed';
const json = path => join(root,path);
const main = () => json('shell-state.sqlite');
const account = id => api.resolveAccountDbPath(root,id);
const targets = {
  shell:main, account:()=>account(users[0]), recent:()=>json('recent-'+api.deriveAccountKey(users[0])+'.json'),
  cohort:()=>json('update-cohort'), checkpoint:()=>json('opendesign-next-test-beta-update.json'),
  receipt:()=>json('profile/update-notice.json')
};
function setup() {
  seed(old,root,folder);
  writeFileSync(json('profile/marker'),'profile');
  api.armStartup(root,old.version).clear();
  save(api,root,'window-state.json',{bounds:{x:10,y:10,width:900,height:600},maximized:false,fullscreen:false});
  save(api,root,'update-recovery.json',{previous:'1.0.0-beta.3',next:'1.0.0-beta.4',pending:true});
  save(api,root,'profile/update-notice.json','previous');
  updateSeed(root);
  updateCheckpoint(root,'beta').write({product:'opendesign-next-test',channel:'beta',sequence:2,digest:'1'.repeat(64)});
  mkdirSync(json('agent-backups'));
  writeFileSync(json('agent-backups/claude-'+guest+'.bak'),'synthetic');
  writeFileSync(json('agent-backups-seen.json'),JSON.stringify(['claude-'+guest+'.bak']));
}
function sql(path, statement) {
  const db = new DatabaseSync(path);
  try { db.exec(statement); } finally { db.close(); }
}
function damage(name,mode) {
  const path = targets[name]?.() ?? json(name+'.json');
  const sqlite = name==='shell'||name==='account';
  const bytes = readFileSync(path);
  if (mode==='readonly') chmodSync(path,0o444);
  if (mode==='future') {
    if (sqlite) sql(path,"UPDATE schema_meta SET value='9'");
    else writeFileSync(path,JSON.stringify({...read(path),writerVersion:9,minReaderVersion:9}));
  }
  if (mode==='truncate') writeFileSync(path,bytes.subarray(0,Math.floor(bytes.length/2)));
  if (mode==='empty') writeFileSync(path,'');
  if (mode==='garbage') writeFileSync(path,Buffer.from([255,254,0,1,2]));
  return {path,raw:readFileSync(path),mode,name};
}
function retained({path,raw}) {
  const dir = dirname(path);
  return readdirSync(dir,{recursive:true,withFileTypes:true}).some(entry=>
    entry.isFile() && entry.name.startsWith(basename(path)) && readFileSync(join(entry.parentPath,entry.name)).equals(raw));
}
async function open(reader, verify = true) {
  globalThis.profileRoot=root;
  const runtime=reader.bootstrapDesktopShell(root);
  try {
    const stop = new Error('window factory');
    let partition;
    try { await reader.openAccountWindows(root,runtime,profile=>{partition=profile.partition;throw stop;}); }
    catch(error) { if(error!==stop) throw error; }
    check('Last login selects only the second account partition',partition==='persist:studio-v2-'+reader.deriveAccountKey(users[1]));
    const load=runtime.getState().session;
    if(load.phase!=='Active') await runtime.runAccountEffect({type:'HYDRATE_ACCOUNT',accountId:users[1],hydrationId:load.hydrationId});
    check('Session restored to the last active account',runtime.getState().session.activeAccountId===users[1]);
    check('Shell draft text survived',runtime.shellStore.getDraft('unsent')?.payloadJson===draft('shell').payloadJson);
    check('Hardware and download notification preferences survived',!reader.hardwareAccelerationEnabled()&&!reader.downloadNotificationsEnabled());
    if (reader.desktopOptions && verify) {
      const options=reader.desktopOptions(root).read();
      check('Download directory, language, quit and update choices survived',options.directory===folder&&options.language==='zh'&&options.confirmQuit&&!options.automaticUpdates);
    }
    for (const id of users) {
      const store=reader.HardenedSqliteStore.open(reader.resolveAccountDbPath(root,id));
      try { check('Separate unsent text for account '+(users.indexOf(id)+1),store.getDraft('unsent')?.payloadJson===draft(id).payloadJson); }
      finally { store.close(); }
    }
    check('Chromium profile preserved',readFileSync(json('profile/marker'),'utf8')==='profile');
  } finally { runtime.shutdown(); }
}
async function otherReaders(name) {
  if (name==='window-state') {
    const {createWindowState}=await import('../../../dist/window-state.js');
    const win=new EventEmitter();
    let bounds;
    win.setBounds=b=>{bounds=b;};
    win.getBounds=()=>bounds;
    win.isDestroyed=win.isMinimized=win.isMaximized=win.isFullScreen=()=>false;
    createWindowState(root)(win);
    check('Window is visible',bounds.width>=480&&bounds.height>=480);
    win.emit('close'); win.emit('closed');
  }
  if(name==='cohort') updateSeed(root);
  if(name==='checkpoint') {try {updateCheckpoint(root,'beta').read();} catch { /* update disabled */ }}
  if(name==='agent-backups-seen') api.checkBackups(root,{claude:json('missing'),codex:json('missing')});
  if(name==='receipt'||name==='update-recovery'||name==='power') {
    const attempt=readUpdateAttempt(root);
    check('Interrupted update retained for startup warning',attempt?.next==='1.0.0-beta.4');
  }
  if(name.startsWith('health-')) {
    let status;
    try {status=journal(api,root)('open',Date.now());} catch {status='failed';}
    check('Unreadable grants cannot authorize sending',status!=='on'||phase.endsWith('readonly'));
  }
}
function interrupt(kind) {
  const child=spawnSync(process.execPath,[join(import.meta.dirname,'interrupt.mjs'),main(),kind],{timeout:10000});
  if(child.status!==73) throw Error('injection missed');
  if(kind==='wal-loss') rmSync(main()+'-wal');
}
async function run() {
  setup();
  check('Writer used requested release',old.version==='1.0.0-beta.'+process.env.UPGRADE_VERSION);
  phase='upgrade';
  if (!old.desktopOptions) {
    check('No invented download setting on first upgrade',api.desktopOptions(root).read().directory===null);
    api.desktopOptions(root).save({language:'zh',directory:folder,confirmQuit:true,automaticUpdates:false});
  }
  if(old!==api) {
    check('A legacy or absent consent cannot enable beta reporting',journal(api,root)('open',Date.now())==='off');
  }
  await open(api);
  await recent(api,root,true);
  for (const action of JSON.parse(actions)) {
    phase=action;
    const [name,mode]=action.split(':');
    if (name==='copy'||name==='restore'||name==='migrate') {
      const next=join(base,'恢复 '+Math.random().toString(36).slice(2));
      cpSync(root,next,{recursive:true});
      if(name==='restore') {rmSync(root,{recursive:true});cpSync(next,root,{recursive:true});}
      else root=next;
    }
    if(name==='downgrade') await open(old);
    if(name==='legacy') {
      const path=join(base,'Open Design','namespaces','release-stable-win');
      mkdirSync(path,{recursive:true});
      writeFileSync(join(path,'app.sqlite'),'0.27');
      await open(api);
      check('Legacy namespace intact',readFileSync(join(path,'app.sqlite'),'utf8')==='0.27');
    }
    if(name==='parallel') {
      const held=old.bootstrapDesktopShell(root);
      try { await open(api); } finally {held.shutdown();}
    }
    if(['kill','full','wal-loss','power'].includes(name)) interrupt(name);
    let lock;
    if(name==='lock') {lock=new DatabaseSync(main());lock.exec('BEGIN IMMEDIATE');}
    const file=mode&&damage(name,mode);
    try {
      api.armStartup(root,api.version).clear();
      await otherReaders(name);
      await open(api);
      await recent(api,root,false);
      if(name==='wal-loss'||name==='power') {
        const db=api.HardenedSqliteStore.open(main());
        check('Last acknowledged draft survived abrupt exit',db.getDraft('pending')?.revision===2);
        db.close();
      }
    } finally {
      lock?.close();
      if(file) {
        if(mode==='readonly') chmodSync(file.path,0o600);
        else {
          check('Original bytes preserved in place or in backup',retained(file));
          check(mode==='future'?'User prompted to update':'User informed of corruption',notices.length>0);
          if(mode==='future') check('Newer file never replaced',readFileSync(file.path).equals(file.raw));
          else if(['data-layout','studio-profiles'].includes(name)) check('Known layout or profile rebuilt',!readFileSync(file.path).equals(file.raw));
        }
      }
    }
  }
}
try {await run();}
catch(error) {
  check('Open and read user data: '+error.name+' '+(error.errcode??error.code??''),false);
  if(process.env.UPGRADE_DEBUG) console.error(error.stack);
}
console.log(JSON.stringify(steps));
