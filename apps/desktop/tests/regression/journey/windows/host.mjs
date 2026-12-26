import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const names = {
  'browser-login': ['login'], project: ['project'], draft: ['type'], generate: ['generate'],
  download: ['download'], 'save-as': ['save'], 'second-window': ['windows'], reconnect: ['online'],
  reauth: ['expired', 'relogin'], resume: ['continue'],
};
export function editorPhase(phase, { electron, root, work, out, plan, record, enabled, env }) {
  const journal = join(work, phase + '.jsonl');
  const host = enabled && spawnSync(resolve(electron), [
    join(import.meta.dirname, 'editor.mjs'), '--user-data-dir=' + join(work, 'profile'),
  ], {
    cwd: work, stdio: 'ignore', timeout: 260000,
    env: { ...env, OD_PHASE: phase, OD_SHOTS: out, OD_DIST: join(root, 'resources/app/dist') },
  });
  const entries = existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n').map(JSON.parse) : [];
  const current = entries.findLast(row => row.start)?.name ?? (phase === 'continue' ? 'continue' : 'login');
  const last = entries.at(-1);
  for (const [id, group] of Object.entries(names)) {
    if ((phase === 'continue') !== (id === 'resume')) continue;
    const steps = group.map(name => {
      const matches = entries.filter(row => row.name === name && row.status);
      const done = matches[0];
      const failed = enabled && (matches.length !== 1 || ((host.error || host.signal || host.status !== 0) && name === current));
      const status = failed ? 'fail' : done?.status ?? 'not-run';
      const shot = existsSync(join(out, name + '.png')) ? name + '.png' : null;
      return { name, status, shot };
    });
    const status = steps.some(s => s.status === 'fail') ? 'fail'
      : steps.every(s => s.status === 'pass') ? 'pass' : 'not-run';
    const ms = entries.filter(r => group.includes(r.name)).reduce((n, r) => n + (r.ms ?? 0), 0);
    const reason = status === 'not-run' ? 'Editor prerequisite unavailable'
      : status === 'fail' ? entries.find(r => group.includes(r.name) && r.reason)?.reason ??
        ['Editor failure', last?.kind, last?.point, last?.line, host.error?.code ?? host.status].join(' ') : undefined;
    record({ ...plan.find(row => row.id === 'windows.' + id), steps, status, reason,
      evidence: 'electron', ms: ms || (status === 'fail' ? Date.now() - (entries.findLast(r => r.start)?.start ?? Date.now()) : 0) });
  }
  return enabled && !host.error && !host.signal && host.status === 0 && entries.filter(r => r.status).length === Object.entries(names).filter(([id]) => (phase === "continue") === (id === "resume")).flatMap(([,group]) => group).length;
}
