import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describeHosted } from './inventory.ts';

const [, , root, source] = process.argv;
if (!root || !source) throw Error('Expected the hosted directory and reviewed source SHA');
if (!(await lstat(root)).isDirectory()) throw Error('Expected a real hosted directory');
for (const entry of await readdir(root)) {
  if (!['dist', 'frames', 'inventory.json'].includes(entry)) throw Error('Unexpected hosted entry: ' + entry);
}
const inventory = join(root, 'inventory.json');
if (!(await lstat(inventory)).isFile()) throw Error('Expected a regular inventory file');
const actual = await describeHosted(root, source);
if (await readFile(inventory, 'utf8') !== JSON.stringify(actual, null, 2) + '\n') {
  throw Error('Hosted inventory mismatch');
}
console.log('Verified hosted Design', source, actual.frame.revision);
