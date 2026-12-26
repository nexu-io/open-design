import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function smoke(out) {
  const start = Date.now();
  const result = spawnSync(process.execPath, ['packaging/rehearsal/nsis-smoke.mjs'],
    { encoding: 'utf8', timeout: 900000 });
  const log = join(tmpdir(), 'od-nsis-fixture.log');
  const diagnostic = {
    ms: Date.now() - start, exit: result.status, error: result.error?.code,
    retryFailed: result.stderr?.includes('Retry failed'),
    frames: result.stderr?.match(/nsis-smoke\.mjs:\d+:\d+/g),
    lastFixtureEvent: existsSync(log) ? readFileSync(log, 'utf16le')
      .match(/^\d+|Setup stage [a-z-]+ failed at line \d+/g) : [],
  };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'nsis.json'), JSON.stringify(diagnostic));
  console.log(diagnostic);
  if (result.status !== 0) throw Error('NSIS rehearsal failed, see nsis.json');
}

if (import.meta.main) smoke('evidence');
