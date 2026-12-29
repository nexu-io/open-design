import { teamModule } from './cloud-build.mjs';
import { checkText, rejectArchive } from './contents.mjs';
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const rules = {
  domain: new RegExp(['power', 'former'].join('') + '\\.(?:net|com)', 'i'),
  address: /\b(?:10\.\d{1,3}|192\.168|172\.(?:1[6-9]|2\d|3[01]))\.\d{1,3}\.\d{1,3}\b|\b(?:fc|fd)[a-f0-9]{2}:[a-f0-9:]{2,}:/i,
  key: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|xox[baprs]-)[\w-]{20,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
  unquoted: /\b(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\s*=\s*[a-z0-9_+.-]{6,}/i,
  jwt: /\beyJ[\w-]{8,}\.[\w-]+\.[\w-]+/i,
  credential: /\b(?:password|api[_-]?key|access[_-]?token|client[_-]?secret)\b["']?\s*[:=]\s*["'][^"'\s]{6,}["']|\bBearer [\w.-]{18,}/i,
  account: /\b(?:test|qa|demo|smoke|sandbox)[\w.+-]{0,60}@[\w.-]+\.[a-z]{2,}|\btest[_-]?(?:user|account|login)\b["']?\s*[:=]\s*["'][^"']+/i,
};

// A local-only team installer has one additional required build input.
// Pin both the file and its full bytes, including all URLs. Logs, other
// files and every public artifact always use the ordinary public scanner.
export function teamScan(bytes) {
  if (!bytes.equals(Buffer.from(teamModule))) throw Error('Unexpected private cloud module');
  return (text, addresses) => inspect(text, addresses, text === teamModule);
}

export function scan(text, addresses) {
  inspect(text, addresses, false);
}

function inspect(text, addresses, team) {
  for (const [kind, pattern] of Object.entries(rules)) {
    if ((kind === 'address' || kind === 'unquoted') && addresses) {
      for (const match of text.matchAll(new RegExp(pattern.source, 'gi'))) addresses.update(kind + ':' + match[0] + '\n');
      continue;
    }
    if (kind === 'domain' && team) {
      const matches = [...text.matchAll(new RegExp(pattern.source, 'ig'))];
      if (matches.length !== 1 || !text.includes('"https://open-design.powerformer.net/studio/"')) {
        throw Error('Unexpected private host');
      }
    } else if (pattern.test(text)) throw Error('Public output blocked: ' + kind);
  }
}

// Chromium embeds RFC ranges and JS password assignments. Compare their ordered
// matches only in the same digest-pinned upstream executable, never app files.
export function scanTree(root, baseline = {}, path = root, teamFile) {
  const stat = lstatSync(path);
  scan(relative(root, path));
  if (stat.isSymbolicLink()) {
    const target = relative(realpathSync(root), realpathSync(path));
    if (isAbsolute(target) || target.startsWith('..')) throw Error('External link');
    return; // Framework symlinks point at files visited in the same tree.
  }
  if (stat.isDirectory()) {
    for (const name of readdirSync(path)) scanTree(root, baseline, join(path, name), teamFile);
    return;
  }
  if (!stat.isFile()) throw Error('Unexpected file type');
  const name = relative(root, path);
  const addresses = Object.hasOwn(baseline, name) ? createHash('sha256') : undefined;
  const bytes = readFileSync(path);
  const check = path === teamFile ? teamScan(bytes) : scan;
  rejectArchive(bytes, path);
  if (!addresses && /\.(?:[cm]?js|json|txt|log|cmd|ps1|command|html|css)$/i.test(path) && !bytes.includes(0)) {
    checkText(bytes, check);
  }
  for (let i = 0; i < bytes.length; i += 1024 * 1024) {
    const part = bytes.subarray(i, i + 1024 * 1024 + 1024);
    check(part.toString('latin1'), addresses);
    if (part.includes(0)) {
      check(part.toString('utf16le'), addresses);
      check(part.toString('utf16le', 1), addresses);
    }
  }
  if (addresses) {
    const digest = addresses.digest('hex');
    if (baseline[name] === null) baseline[name] = digest;
    else if (baseline[name] !== digest) throw Error('Changed runtime address list');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length < 3) throw Error('Missing scan input');
  for (const path of process.argv.slice(2)) scanTree(resolve(path));
  console.log('Public output scan passed');
}
