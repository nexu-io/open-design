import { verifyRecovery } from './recovery.mjs';
import { spawnSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync, realpathSync, copyFileSync, writeFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, symlinkSync, unlinkSync, chmodSync } from 'node:fs';
import { join, dirname, toNamespacedPath } from 'node:path';
import { pathToFileURL } from 'node:url';
import { internalName, appId } from '../../../../src/next-identity.ts';
import { main, setup, uninstall, receipt, hosted, stageCopy } from './fixtures.mjs';
import { journey, names } from './plan.mjs';
import { Blocked, check, diagnostics, digest, sentinels, within, checkTempAdvice } from './oracle.mjs';

function read(path) { return JSON.parse(readFileSync(path,'utf8')); }
function verifyPayload(root,version,expected) {
  const manifest = join(root,receipt);
  check(existsSync(manifest),'missing-inventory');
  if (expected) check(digest(manifest) === expected,'inventory-changed');
  const files = read(manifest);
  check(files[main] && files[uninstall],'incomplete-inventory');
  for (const [name,hash] of Object.entries(files)) {
    const file = within(root,join(root,name));
    check(existsSync(file) && digest(file) === hash.toLowerCase(),'payload-mismatch');
  }
  check(read(join(root,'resources/app/package.json')).version === version,'wrong-version');
}

class CleanRejection extends Error {}
class BeforeSetup extends Error {}
export async function exercise(a, packages, row) {
  if (!hosted()) throw new Blocked('GitHub hosted Windows x64 required');
  const scratch = mkdtempSync(join(process.env.RUNNER_TEMP,'edge-'));
  const watch = sentinels(scratch);
  const pass = (name,assertion) => row.steps.push({name,status:'pass',shot:null,assertion});
  const deadline = Date.now() + 240000;
  const script = a.mode === 'script';
  const profile = join(scratch,'Users',names[a.profile]);
  const local = join(profile,'Local',names[a.folder]);
  const programs = join(local,'Programs');
  const redirected = join(profile,a.condition === 'redirect' ? 'OneDrive - 公司' : 'Shell');
  const source = join(scratch,'Downloads',names[a.source]);
  const root = script ? join(programs,internalName) : join(process.env.LOCALAPPDATA,'Programs',internalName);
  const id = script ? 'edge-'+randomUUID() : appId;
  const env = { ...process.env, OD_ID:id, OD_NAME:internalName, EDGE_ROOT:root,
    TEMP:join(scratch,'temp',names[a.temp]), TMP:join(scratch,'tmp',names[a.tmp]),
    EDGE_LOCAL:local, EDGE_Programs:join(redirected,'Start'), EDGE_DesktopDirectory:join(redirected,'Desktop'),
    EDGE_WRAPPER:join(journey,'transaction.ps1'), OD_FIXTURE_STOP:'' };
  const ps = (file,action,extra={}) => call('powershell.exe',['-NoProfile','-NonInteractive','-File',file,action],extra);
  function call(file,args,extra={},verbatim=false) {
    check(Date.now() < deadline,'timeout');
    const r = spawnSync(file,args,{env:{...env,...extra},windowsVerbatimArguments:verbatim,
      timeout:Math.max(1,Math.min(extra.EDGE_TRACE && env.TMP.length >= 260 ? 15000 : 90000,deadline-Date.now())),encoding:'utf8'});
    watch.verify();
    if (extra.EDGE_TRACE) {
      const mark = existsSync(extra.EDGE_TRACE) ? readFileSync(extra.EDGE_TRACE,'utf8') : 'before-setup';
      r.boundary = ['before-setup','setup-entry','add-type','helper-loaded','transaction'].includes(mark) ? mark : 'unknown';
    }
    if (script && r.boundary === "before-setup" && r.status !== 0 &&
        [source, env.TEMP, env.TMP].some(path => path.length >= 260)) {
      check(!existsSync(root) && !existsSync(join(programs, "." + id + ".pending")), "pre-entry-residue");
      throw new BeforeSetup();
    }
    if (!script && r.status === null && file.length >= 260 && existsSync(file) &&
        ['ENOENT','ENAMETOOLONG','EINVAL'].includes(r.error?.code)) {
      throw new Blocked('Windows could not launch the long source path (' + r.error.code + ')');
    }
    check(!r.error && !r.signal && r.status !== null,(r.error?.code === 'ETIMEDOUT' ? 'timeout' : 'process-start') +
      (r.boundary ? ' at '+r.boundary : ''));
    return r;
  }
  function inspect(action) {
    const r = ps(script ? join(import.meta.dirname,'inspect.ps1') : join(journey,'observe.ps1'),action,
      // Probes are independent of the installer. A long TMP can prevent the
      // PowerShell host itself from starting, before it inspects any state.
      { TMP:scratch, TEMP:scratch });
    check(r.status === 0,'inspection-'+action);
    return r.stdout.trim();
  }
  try {
    for (const [key,dir] of Object.entries({data:join(profile,'Roaming',internalName),source,
      legacy:join(profile,'Old',internalName),temp:env.TEMP,tmp:env.TMP,programs,
      menu:env.EDGE_Programs,desktop:env.EDGE_DesktopDirectory})) {
      watch.put(dir,key);
      watch.put(dirname(dir),key+'-parent');
    }
    watch.put(join(profile,'Roaming',internalName,'drafts'),'draft','draft.txt');
    watch.put(source,'download','document.pdf');
    if (a.condition === 'account') {
      const installer = within(scratch,join(scratch,setup));
      copyFileSync(join(packages.current,setup),installer);
      const r = ps(join(import.meta.dirname,'account.ps1'),'',{EDGE_ACCOUNT:scratch});
      if (![0,11,12,13].includes(r.status)) {
        const detail = r.stderr.match(/Profile stage \d+ HRESULT=-?\d+|S4U result -?\d+/);
        throw new Blocked('Disposable local S4U profile unavailable ('+(detail?.[0] ?? r.status)+')');
      }
      check(r.status === 0,'local-user-stage-'+r.status);
      pass('local account','Installed and removed under a new local account with Chinese characters and spaces');
    } else if (!script) {
      const checks = await import(pathToFileURL(join(journey,'checks.mjs')));
      const state = () => JSON.parse(inspect('state'));
      const initial = state();
      try { checks.clean(initial); } catch { throw new Blocked('Existing installation or registration on runner'); }
      let exe = join(source,setup);
      copyFileSync(join(packages.current,setup),exe);
      env.OD_SOURCE = exe;
      if (a.condition === 'short') {
        const r = call('powershell.exe',['-NoProfile','-NonInteractive','-Command',
          '(New-Object -ComObject Scripting.FileSystemObject).GetFile($env:OD_SOURCE).ShortPath']);
        const alias = r.stdout.trim();
        if (r.status !== 0 || !/~\d/.test(alias)) throw new Blocked('No 8.3 alias on runner volume');
        check(realpathSync.native(alias) === realpathSync.native(exe),'wrong-short-name-target');
        exe = alias;
        pass('8.3 alias','Short path resolves to the installer inside the disposable root');
      }
      const signed = a.mode === 'public';
      if (signed) {
        inspect('publisher');
        row.evidence = 'signed';
        pass('release','Pinned SHA256SUMS, timestamp and publisher match beta.3');
      }
      for (let i=0;i<(a.action === 'reinstall' ? 2 : 1);i++) {
        const longTmp = env.TMP.length >= 260;
        const logs = () => readdirSync(process.env.LOCALAPPDATA).filter(f => f.endsWith('.OpenDesign-Setup.log'));
        const before = longTmp ? new Set(logs()) : null;
        const result = a.mode === 'ui' ? ps(join(import.meta.dirname,'ui.ps1'),'install')
          : call(exe.length >= 260 ? toNamespacedPath(exe) : exe,['/S']);
        if (longTmp && result.status === 206) {
          const added = logs().filter(f => !before.has(f));
          check(added.length === 1,'missing-temporary-directory-log');
          const detail = readFileSync(join(process.env.LOCALAPPDATA,added[0]),'utf16le');
          checkTempAdvice(detail);
          checks.clean(state());
          pass('temporary-directory','Installer refused a long TMP with 206, offered a shorter path and left no installation');
          throw new CleanRejection();
        }
        const log = join(env.TEMP,'od-nsis-fixture.log');
        if (existsSync(log)) result.stderr += readFileSync(log,'utf16le');
        if (result.status !== 0) {
          row.steps.push({name:'NSIS exit '+result.status,status:'fail',shot:null});
          const phase = result.stderr.match(/Setup stage [a-z-]+ failed at line [0-9]+/);
          if (phase) row.steps.push({name:phase[0],status:'fail',shot:null});
        }
        diagnostics(result);
        check(result.status === 0,'nsis-install');
        checks.installed(state(),signed);
        verifyPayload(root,signed ? '1.0.0-beta.3' : '1.0.0-beta.4',
          signed ? null : digest(join(packages.current,receipt)));
        pass('installed','Version, payload, two shortcut targets and uninstall command match');
        const leftover = a.condition === 'document' && i === 0;
        if (leftover) {
          const document = within(root,join(root,'my notes.txt'));
          writeFileSync(document,'user notes',{flag:'wx'});
          watch.remember(document,'document');
        }
        const remove = join(scratch,'remove.exe');
        copyFileSync(join(root,uninstall),remove);
        const r = call(remove,['/S','_?='+root],{},true);
        diagnostics(r);
        check(r.status === 0,'nsis-uninstall');
        const after = state();
        if (leftover) {
          check(after.directory && !after.executable,'user-document-removed');
          checks.clean({...after,directory:false});
          watch.expectPreservation(root);
          pass('leftover','Only user data remains and registration was removed');
        } else checks.clean(after);
        pass('removed','No payload, registration, pending transaction or shortcut remains');
      }
    } else {
      if (a.acp !== 'host' && inspect('acp') !== a.acp) throw new Blocked('Host ANSI code page differs, chcp does not change ACP');
      const current = stageCopy(packages.current,join(source,'v4'),id);
      const previous = stageCopy(packages.previous,join(source,'v3'),id);
      const pending = join(programs,'.'+id+'.pending');
      const state = () => JSON.parse(inspect('state'));
      const warnings = [];
      function transaction(stage,action='install',expected=0,phase='',lock=false) {
        within(scratch,root);
        within(scratch,stage);
        // Explorer cannot enumerate some 255-character profile components.
        // Compare directory entries directly when testing target preflight.
        const snapshot = () => JSON.stringify([programs,env.EDGE_Programs,env.EDGE_DesktopDirectory]
          .map(dir => readdirSync(within(scratch,dir)).sort()));
        const before = action === 'install' && root.length >= 260 ? snapshot() : null;
        const r = ps(lock ? join(import.meta.dirname,'inspect.ps1') : env.EDGE_WRAPPER,lock ? 'lock' : action,
          { EDGE_TRACE:join(scratch,randomUUID()),OD_FIXTURE_DIR:stage,OD_FIXTURE_STOP:phase,EDGE_LOCK:join(root,'resources/app/package.json') });
        try { diagnostics(r); } catch (error) { warnings.push(error); }
        if (r.status === 206 && action === 'install' && /Setup stage target-path /.test(r.stderr)) {
          diagnostics(r);
          check(/installation path is too long.*retry/i.test(r.stderr),'missing-target-advice');
          if (before !== null) {
            check(snapshot() === before && !existsSync(pending) && !existsSync(root) &&
              inspect('registered') === 'False','target-preflight-residue');
          } else removed();
          check(!existsSync(root), 'target-directory-retained');
          if (warnings.length) throw warnings[0];
          pass('target-path','Rejected the long destination before installation with code 206 and retry advice');
          throw new CleanRejection();
        }
        if (r.status !== expected && !(r.status === 14 && expected === 0 && action === 'install' &&
            ['empty','document','bits'].includes(a.condition) && ['upgrade','reinstall'].includes(a.action))) {
          const detail = r.stderr.match(/Setup stage [a-z-]+ failed at line [0-9]+(?: HRESULT=-?\d+ Win32=\d+)?/);
          check(false,r.boundary+' '+action+'-exit-'+r.status+'-expected-'+expected+(detail ? ' '+detail[0] : ''));
        }
        if (phase) pass('interrupt-'+phase,'Installer stopped at requested phase with code 23');
        return r;
      }
      function installed(stage) {
        const version = read(join(stage,'identity.json')).version;
        const hash = digest(join(stage === previous ? packages.previous : packages.current,receipt));
        verifyPayload(root,version,hash);
        const s = state();
        check(s.version === version && s.digest?.toLowerCase() === hash && s.location,'registration-mismatch');
        check(s.targets === 2,'shortcut-target-mismatch');
        check(!existsSync(pending),'journal-retained');
        pass('installed-'+version,'Original payload hashes, version, uninstall entry and both shortcut targets match');
      }
      function removed() {
        const s = state();
        check(!s.registered && !s.targets && !existsSync(pending) && !existsSync(join(root,receipt)) &&
          !existsSync(join(root,main)) && !existsSync(join(root,uninstall)),'residue');
        pass('removed','Registration, links, executable, receipt and transaction are absent');
      }
      if (a.check === 'receipt') {
        await verifyRecovery({ a, watch, programs, root, id, pending, current, scratch,
          stage: (label,older=false) => stageCopy(older ? packages.previous : packages.current,join(source,label),id),
          transaction, installed, removed, pass });
        if (warnings.length) throw warnings[0];
        watch.verify();
        pass('preservation','All saved originals and unrelated files retained their identity and contents');
        return;
      }
      if (a.check === 'helper') {
        const altered = stageCopy(packages.current,join(source,'altered'),id);
        const identity = join(altered,'identity.json');
        const meta = read(identity);
        check(meta.helper?.output === 'link.dll' && meta.helper.source === 'link.cs' &&
          digest(join(altered,'link.dll')) === meta.helper.sha256.toLowerCase(),'unexpected-helper');
        meta.helper.sha256 = '0'.repeat(64);
        writeFileSync(identity,JSON.stringify(meta));
        const result = transaction(altered,'install',1);
        check(result.boundary === 'setup-entry','helper-loaded-despite-mismatch');
        removed();
        pass('reject-helper','A mismatched DLL digest stopped setup before Add-Type and left no install');
      }
      if (a.condition === 'collision' || a.condition === 'coexist') {
        for (const dir of [env.EDGE_Programs,env.EDGE_DesktopDirectory]) watch.put(dir,'legacy-link','OpenDesign.lnk');
      }
      if (a.condition === 'stale' || a.condition === 'file') {
        if (a.condition === 'stale') inspect('stale');
        else watch.put(programs,'file',internalName);
        transaction(current,'install',1);
        check(!existsSync(pending) && !existsSync(join(root,main)),'partial-install');
        if (a.condition === 'stale') inspect('clear');
        else {
          watch.verify();
          watch.forget(root);
          unlinkSync(within(scratch,root));
        }
      }
      const residue = ['reinstall','upgrade'].includes(a.action) &&
        ['empty','document','bits','interrupted'].includes(a.condition);
      if (residue) {
        const from = a.action === 'upgrade' ? previous : current;
        transaction(from);
        installed(from);
        if (a.condition === 'interrupted') {
          transaction(from,'uninstall',23,'unregistered');
          check(existsSync(pending),'missing-removal-journal');
        } else {
          if (a.condition === 'document') watch.put(root,'document','my notes.txt');
          if (a.condition === 'bits') watch.put(root,'old-binary','old-client.dll');
          transaction(from,'uninstall');
          removed();
          if (a.condition === 'empty') mkdirSync(within(scratch,root));
          watch.expectPreservation(root);
          if (a.phase === 'preserved') transaction(current,'install',23,a.phase);
        }
        pass('residue-'+a.condition,'Initial uninstall reached the intended residual state');
      } else if (a.action === 'upgrade') {
        transaction(previous);
        installed(previous);
        if (a.condition === 'running') {
          const firewall = { OD_RULE:'od-'+randomUUID(), LOCALAPPDATA:local };
          const observer = join(journey,'observe.ps1');
          if (ps(observer,'isolate',firewall).status !== 0) throw new Blocked('Unable to isolate application network');
          const client = spawn(join(root,main),[],{stdio:'ignore',env:{...env,LOCALAPPDATA:local,
            USERPROFILE:profile, APPDATA:join(profile,'Roaming')}});
          await once(client,'spawn');
          try { transaction(current,'install',13); installed(previous); }
          finally {
            if (client.exitCode === null) { const done = once(client,'exit'); client.kill(); await done; }
            check(ps(observer,'release',firewall).status === 0,'firewall-cleanup');
          }
        }
        if (a.phase) {
          transaction(current,'install',23,a.phase);
          const restoredCode = /exit 17|17, 'The upgrade was interrupted/.test(readFileSync(join(current,'setup-files.ps1'),'utf8')) ? 17 : 1;
          transaction(current,'install',restoredCode);
          installed(previous);
        }
      } else if (a.phase && a.action === 'install') transaction(current,'install',23,a.phase);
      transaction(current);
      installed(current);
      if (a.action === 'downgrade') {
        transaction(previous,'install',12);
        installed(current);
        transaction(current,'install',11);
        installed(current);
      }
      if (a.phase && a.action === 'uninstall') {
        transaction(current,'uninstall',23,a.phase);
        // An interruption before the first intent leaves an intact install.
        transaction(current,'install',existsSync(pending) ? 0 : 11);
        installed(current);
      }
      if (a.condition === 'locked') {
        const lockCode = /exit 16|16, 'Files are in use/.test(readFileSync(join(current,'setup-files.ps1'),'utf8')) ? 16 : 1;
        transaction(current,'uninstall',lockCode,'',true);
        installed(current);
      }
      if (a.action === 'uninstall' && !a.phase) {
        const user = watch.put(root,'unowned-install','my document.txt');
        if (a.condition === 'readonly') { chmodSync(user,0o444); watch.remember(user,'readonly'); }
        const external = watch.put(join(scratch,'external'),'external');
        const link = within(scratch,join(root,'shared'));
        if (a.condition === 'hardlink') linkSync(external,link);
        if (['symlink','junction'].includes(a.condition))
          symlinkSync(dirname(external),link,a.condition === 'junction' ? 'junction' : 'dir');
      }
      transaction(current,'uninstall');
      removed();
      if (a.action === 'reinstall' && !residue) {
        transaction(current); installed(current);
        transaction(current,'uninstall'); removed();
      }
      if (warnings.length) throw warnings[0];
    }
    watch.verify();
    pass('preservation','Sentinel identities, contents, timestamps and modes unchanged after each process');
  } catch (error) {
    watch.verify();
    if (error instanceof BeforeSetup) {
      pass("before-setup", "Script did not reach setup and left no target or pending transaction. Checking the direct installer.");
      row.evidence = "packaged";
      await exercise({ ...a, mode: "silent" }, packages, row);
    } else if (!(error instanceof CleanRejection)) throw error;
    pass("preservation", "Sentinels and user files unchanged through the checked path");
  } finally {
    rmSync(scratch,{recursive:true,force:true,maxRetries:2});
  }
}
