import { createHash } from 'node:crypto';
import { renameSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export class Finding extends Error {}
export class Blocked extends Error {}
export function check(ok, code) {
  if (!ok) throw new Finding(code);
}
export function within(root, target) {
  const rel = relative(root,resolve(target));
  check(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..'+sep),'unsafe-root');
  let current = root;
  for (const part of rel.split(sep)) {
    current = join(current,part);
    if (existsSync(current)) check(!lstatSync(current).isSymbolicLink() &&
      relative(realpathSync(root),realpathSync(current)) === relative(root,current),'redirected-parent');
  }
  return target;
}
export function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}
function stamp(path) {
  const s = lstatSync(path,{bigint:true});
  check(s.isFile(),'sentinel-replaced');
  return [s.dev,s.ino,s.mode,s.birthtimeNs,s.mtimeNs,digest(path)].join('/');
}
export function sentinels(root) {
  const files = new Map();
  function remember(path, label) {
    files.set(path,{ label, before:stamp(path) });
  }
  function put(dir, label, leaf='unowned.txt') {
    const path = within(root,join(dir,leaf));
    if (!files.has(path)) {
      mkdirSync(dirname(path),{recursive:true});
      writeFileSync(path,'private:'+label,{flag:'wx'});
      remember(path,label);
    }
    return path;
  }
  // The 'preserved' transaction moves a whole unregistered directory to
  // a unique sibling. A copy, replacement, symlink, or merge does not qualify.
  let relocation;
  function expectPreservation(dir) {
    const parent = dirname(dir);
    const identity = lstatSync(dir,{bigint:true});
    relocation = {dir,parent,identity,prior:new Set(readdirSync(parent))};
  }
  function verify() {
    if (relocation) {
      const {dir,parent,identity,prior} = relocation;
      const candidates = readdirSync(parent).filter(n => !prior.has(n) &&
        /^OpenDesign Next Test - Saved files (?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/i.test(n));
      if (candidates.length) {
        check(candidates.length === 1,'ambiguous-preservation');
        const saved = within(parent,join(parent,candidates[0]));
        const stat = lstatSync(saved,{bigint:true});
        check(stat.isDirectory() && identity.ino === stat.ino && identity.dev === stat.dev,'saved-directory-replaced');
        for (const [file,value] of [...files]) {
          if (dirname(file) !== dir) continue;
          const target = within(saved,join(saved,relative(dir,file)));
          check(!existsSync(file),'document-name-reused');
          files.delete(file);
          files.set(target,value);
        }
        relocation = null;
      }
    }
    for (const [path,{label,before}] of files) {
      let same = false;
      try { same = before === stamp(path); } catch {}
      check(same,'sentinel-'+label);
    }
  }
  function moveSaved(from,to) {
    verify();
    within(root,from);
    within(root,to);
    const identity = lstatSync(from,{bigint:true});
    check(identity.isDirectory() && !existsSync(to),'invalid-user-move');
    renameSync(from,to);
    const moved = lstatSync(to,{bigint:true});
    check(moved.dev === identity.dev && moved.ino === identity.ino,'changed-user-directory');
    for (const [file,value] of [...files]) {
      if (dirname(file) !== from) continue;
      files.delete(file);
      files.set(within(root,join(to,relative(from,file))),value);
    }
    verify();
  }
  return { put, remember, expectPreservation, moveSaved, verify, forget: path => files.delete(path) };
}
export function diagnostics(result) {
  const output = (result.stdout ?? '') + (result.stderr ?? '');
  check(!/[a-z]:[\\/]|\\\\[^\\\s]+\\/i.test(output),'absolute-path-in-log');
  if (result.status === 17) check(/restored/i.test(output),'missing-restoration-confirmation');
  if ([1,17].includes(result.status)) check(/retry|try again|quit|重试|退出/i.test(output),'missing-recovery-advice');
}

export function checkTempAdvice(detail) {
  check(/Setup stage temporary-directory failed Win32=206\b/.test(detail) &&
    /TMP.*TEMP.*(retry|重试)/i.test(detail),'missing-temporary-directory-advice');
  diagnostics({stderr:detail});
}
