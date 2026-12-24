import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// Supplemental packaging gate until the repository guard covers this tree.
export function inspect(text) {
  if (/\b(?:ipc[M]ain|safe[S]torage|AUTHORIZED_[B]RAND|Database[S]ync)\b|['"](?:node:)?sqlite['"]/.test(text)) {
    throw Error('F2 privileged binding in packaging');
  }
  if (/['"](?:node:)?(?:vm|wasi)['"]|\.\.\.\s*process\s*\.\s*env\b|protocol\s*\.\s*handle\s*\(\s*['"]https['"]|\bfetch\s*\(/.test(text)) {
    throw Error('F3 forbidden packaging operation');
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const file of readdirSync(import.meta.dirname, { recursive: true })) {
    if (/\.[cm]?js$/.test(file) && !/\.test\.[cm]?js$/.test(file)) {
      inspect(readFileSync(join(import.meta.dirname, file), 'utf8'));
    }
  }
  console.log('Packaging F2/F3 passed');
}
