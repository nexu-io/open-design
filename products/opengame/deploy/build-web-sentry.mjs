import { existsSync, readFileSync, writeFileSync } from 'node:fs';

// The image builder checks out a detached HEAD and passes the revision as an OCI
// label, which isn't accessible to a Dockerfile RUN step. Never copy Git config.
const [dsn, environment, revision, managedDsn] = process.argv.slice(2);
const head = new URL('../.git/HEAD', import.meta.url);
const commit = revision?.trim() || (existsSync(head) ? readFileSync(head, 'utf8').trim() : '');
const config = {
  managed: dsn === 'managed' || dsn?.trim() === managedDsn?.trim(),
  dsn: (dsn === 'managed' ? managedDsn : dsn)?.trim(),
  environment: environment?.trim(),
  commit: /^[a-f0-9]{12,40}$/i.test(commit) ? commit.toLowerCase().slice(0, 12) : undefined,
};
writeFileSync('shared/web-sentry.json', JSON.stringify(config));
