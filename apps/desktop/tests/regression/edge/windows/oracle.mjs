import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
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
  function verify() {
    for (const [path,{label,before}] of files) {
      let same = false;
      try { same = before === stamp(path); } catch {}
      check(same,'sentinel-'+label);
    }
  }
  return { put, remember, verify, forget: path => files.delete(path) };
}
export function diagnostics(result) {
  const output = (result.stdout ?? '') + (result.stderr ?? '');
  check(!/[a-z]:[\\/]|\\\\[^\\\s]+\\/i.test(output),'absolute-path-in-log');
  if (result.status === 1) check(/retry|try again|quit|重试|退出/i.test(output),'missing-recovery-advice');
}
