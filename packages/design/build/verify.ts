import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describeHosted } from './inventory.ts';

const [, , root, source] = process.argv;
if (!root || !source) throw Error('Expected the hosted directory and reviewed source SHA');
const actual = await describeHosted(root, source);
if (await readFile(join(root, 'inventory.json'), 'utf8') !== JSON.stringify(actual, null, 2) + '\n') {
  throw Error('Hosted inventory mismatch');
}
console.log('Verified hosted Design', source, actual.frame.revision);
