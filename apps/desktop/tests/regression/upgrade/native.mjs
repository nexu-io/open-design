import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, cpSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
export function native(work, source, action) {
  const electron = createRequire(import.meta.url)('electron');
  const steps = [];
  let dir = mkdtempSync(join(work, 'electron-'));
  function launch(version, mode) {
    const receipt = join(dir, 'result');
    rmSync(receipt, { force: true });
    const child = spawnSync(electron, [join(import.meta.dirname, 'electron.mjs'), dir, version, mode], {
      timeout: 45000,
      killSignal: 'SIGKILL',
      stdio: 'ignore',
    });
    const result = existsSync(receipt)
      ? readFileSync(receipt, 'utf8')
      : 'exit ' + (child.error?.code ?? child.status);
    const pass = result === 'PASS' && !child.error && !child.signal && child.status === 0;
    steps.push({
      name: mode,
      status: pass ? 'pass' : 'fail',
      shot: null,
      assertion: pass
        ? mode === 'missing'
          ? 'Missing cookies lead to reauthentication and retain the draft'
          : 'Visible local window, restored session, isolated cookies and unsent content'
        : result,
    });
    return pass;
  }
  if (launch(action === 'roundtrip' ? '4' : source, 'seed')) {
    if (action === 'missing') {
      const next = mkdtempSync(join(work, 'transfer-'));
      cpSync(join(dir, 'unified-v1'), join(next, 'unified-v1'), {
        recursive: true,
        filter: (path) => !path.endsWith('profile'),
      });
      dir = next;
    }
    if (action !== 'roundtrip' || launch(source, 'downgrade')) launch('4', action);
  }
  const failed = steps.find((s) => s.status === 'fail');
  return { steps, status: failed ? 'fail' : 'pass', reason: failed?.assertion };
}
