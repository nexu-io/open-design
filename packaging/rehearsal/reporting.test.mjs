import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { installCli, upload } from '../internal/private-maps.mjs';
import { checkReporting } from './reporting-workflow.mjs';

const workflows = new URL('../../.github/workflows/', import.meta.url);
const read = file => readFileSync(new URL(file, workflows), 'utf8').replaceAll('\r\n', '\n');
const forbidden = /SENTRY|OD_TEST_DESKTOP_REPORTING|private-maps|desktop-symbols/i;

test('reporting inputs cannot escape the four protected signer jobs', () => {
  for (const file of readdirSync(workflows).filter(name => /\.ya?ml$/.test(name))) {
    const beta = file === 'next-beta-publish.yml';
    const jobs = read(file).split(/\n  (?=[\w-]+:\n)/);
    for (const job of jobs) {
      const name = job.split(':')[0];
      if (!(beta || file === 'next-signing.yml') || !['apple', 'windows'].includes(name.replace(/^sign-/, ''))) {
        assert.doesNotMatch(job, forbidden);
        continue;
      }
      const apple = name.endsWith('apple');
      const environment = beta ? 'next-beta-publish-signing' : apple ? 'next-beta-apple' : 'next-beta-certum';
      assert.deepEqual(job.match(/^    environment: .*$/gm), ['    environment: ' + environment]);
      checkReporting(job, beta, apple);
      for (const [before, after] of [
        ['secrets.OD_', 'vars.OD_'], ['secrets.OD_', beta ? 'secrets.OD_TEST_' : 'secrets.OD_BETA_'],
        ['secrets.SENTRY_AUTH_TOKEN', 'vars.SENTRY_AUTH_TOKEN'],
        ['vars.SENTRY_PROJECT', 'vars.SENTRY_ORG'], ['vars.SENTRY_ORG', 'vars.SENTRY_PROJECT'],
        ['        shell: bash', '        env:\n          EXTRA: ${{ secrets.SENTRY_AUTH_TOKEN }}'],
        ['private-maps.mjs export', 'private-maps.mjs upload'],
        ['continue-on-error: true', 'continue-on-error: false'],
        ['steps.maps.outputs.ready', 'always()'],
        [beta ? 'secrets.OD_BETA_DESKTOP_SENTRY_DSN' : "vars.OD_TEST_DESKTOP_REPORTING == 'true'", 'true'],
      ]) assert.throws(() => checkReporting(job.replace(before, after), beta, apple), assert.AssertionError);
    }
  }
});

test('only the upload process gets credentials and failed uploads discard private files', () => {
  using dir = mkdtempDisposableSync(join(tmpdir(), 'od-maps-'));
  const maps = join(dir.path, 'desktop-symbols');
  const credentials = { SENTRY_AUTH_TOKEN: 'fixture', SENTRY_ORG: 'org', SENTRY_PROJECT: 'project' };
  const install = (cwd, platform, options) => {
    assert.ok(cwd.startsWith(join(dir.path, 'od-cli-')));
    assert.deepEqual(Object.keys(options.env), ['PATH', 'SystemRoot']);
    return 'fixture-cli';
  };
  mkdirSync(maps);
  assert.match(upload(dir.path, {}, assert.fail), /skipped/);
  assert.ok(!existsSync(maps));
  for (const key of ['SENTRY_PROJECT', 'SENTRY_ORG'])
    assert.throws(() => upload(dir.path, { ...credentials, [key]: '' }, assert.fail), /destination/);
  mkdirSync(maps);
  assert.throws(() => upload(dir.path, credentials, install, () => { throw Error('offline'); }), /offline/);
  assert.ok(!existsSync(maps));
  mkdirSync(maps);
  assert.match(upload(dir.path, { ...credentials, EXTRA: 'excluded' }, install, (cmd, args, options) => {
    assert.equal(cmd, 'fixture-cli');
    assert.deepEqual(args, ['sourcemaps', 'upload', '--validate', maps]);
    assert.equal(options.stdio, 'ignore');
    assert.equal(options.env.EXTRA, undefined);
    assert.equal(options.env.SENTRY_AUTH_TOKEN, credentials.SENTRY_AUTH_TOKEN);
  }), /uploaded/);
  assert.ok(!existsSync(maps));
  for (const platform of ['darwin', 'win32-x64']) {
    assert.throws(() => installCli(dir.path, platform, {}, cmd => {
      assert.equal(cmd, 'curl');
      writeFileSync(join(dir.path, 'sentry-cli.tgz'), 'wrong bytes');
    }), /Unexpected CLI archive/);
  }
});
