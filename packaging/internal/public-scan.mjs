import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const rules = {
  domain: /powerformer\.net/i,
  address: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b|\b(?:fc|fd)[a-f0-9]{2}:[a-f0-9:]{2,}:/i,
  key: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{20,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  credential: /\b(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["'][^"'\s]{6,}["']|\bBearer [\w.-]{18,}/i,
  account: /\b(?:test|qa|demo|smoke|sandbox)[\w.+-]{0,60}@[\w.-]+\.[a-z]{2,}|\btest[_-]?(?:user|account|login)\b["']?\s*[:=]\s*["'][^"']+/i,
};

export function scan(text) {
  for (const [kind, pattern] of Object.entries(rules)) {
    if (pattern.test(text)) throw Error('Public output blocked: ' + kind);
  }
}

export function scanTree(root, path = root) {
  const stat = lstatSync(path);
  scan(relative(root, path));
  if (stat.isSymbolicLink()) {
    const target = relative(realpathSync(root), realpathSync(path));
    if (isAbsolute(target) || target.startsWith('..')) throw Error('External link');
    return; // Framework symlinks point at files visited in the same tree.
  }
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) scanTree(root, join(path, name));
    return;
  }
  if (!stat.isFile()) throw Error('Unexpected file type');
  const bytes = readFileSync(path);
  for (let i = 0; i < bytes.length; i += 1024 * 1024) {
    const part = bytes.subarray(i, i + 1024 * 1024 + 1024);
    scan(part.toString('latin1'));
    if (part.includes(0)) {
      scan(part.toString('utf16le'));
      scan(part.toString('utf16le', 1));
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 3) throw Error('Missing scan input');
  for (const path of process.argv.slice(2)) scanTree(resolve(path));
  console.log('Public output scan passed');
}
