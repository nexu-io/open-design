import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Read only the build artifact, never scripts from a localized or request-specific document.
export function studioScriptHashes(runtimeRoot: string): string[] {
  const file = path.join(runtimeRoot, 'studio/build/script-hashes.txt');
  return existsSync(file) ? readFileSync(file, 'utf8').trim().split('\n') : [];
}
