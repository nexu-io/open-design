// A local CLI preload. Never reach GitHub or mount an image in signer tests.
export function feedFixture(version, target, hash, fault = '') {
  const sha = 'a'.repeat(40);
  const run = { id: 42, run_attempt: 1, head_sha: sha, event: 'push', head_branch: 'next-beta-publish',
    path: '.github/workflows/next-beta-publish.yml', status: 'completed', conclusion: 'success' };
  const name = 'OpenDesign-' + version + '-' + target + (target === 'win32-x64' ? '.exe' : '.dmg');
  const asset = { name, digest: 'sha256:' + hash, state: 'uploaded', size: 7 };
  const release = { tag_name: 'desktop-next-v' + version, body: 'Notes\n\nOpenDesign desktop beta · ' + sha + ' · run 42',
    draft: false, prerelease: true, assets: [asset] };
  const job = (title, steps) => ({ name: title, run_id: 42, run_attempt: 1, head_sha: sha, conclusion: 'success',
    steps: steps.map(step => ({ name: step, conclusion: 'success' })) });
  const gate = job('public-check', ['Require proofs and all public installer checks']);
  const native = job('proof / recheck (' + target + ')', ['Verify ' + name + ' ' + asset.digest,
    'Check native trust, install, launch offline and uninstall']);
  if (fault === 'run') run.id++;
  if (fault === 'stamp') release.body += '0';
  if (fault === 'branch') run.head_branch = 'next';
  if (fault === 'workflow') run.path = '.github/workflows/other.yml';
  if (fault === 'retry') run.run_attempt++;
  if (fault === 'gate') gate.steps[0].conclusion = 'failure';
  if (fault === 'mac-only') native.steps[0].name = 'Verify OpenDesign-' + version + '-darwin-arm64.dmg ' + asset.digest;
  if (fault === 'native') native.conclusion = 'failure';
  if (fault === 'digest') native.steps[0].name += '0';
  if (fault === 'mixed') native.run_id++;
  const replies = {
    '/actions/runs/42': run,
    '/actions/runs/42/attempts/1/jobs?per_page=100': { total_count: 2, jobs: [gate, native] },
    ['/releases/tags/' + release.tag_name]: release,
    ['/git/ref/tags/' + release.tag_name]: { object: { type: 'commit', sha: fault === 'tag' ? 'b'.repeat(40) : sha } },
  };
  const preload = `
    import { mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
    import { join } from 'node:path';
    import childProcess from 'node:child_process';
    const replies = ${JSON.stringify(replies)};
    globalThis.fetch = async (url, init) => {
      const base = 'https://api.github.com/repos/nexu-io/open-design';
      if (!url.href.startsWith(base) || init.credentials !== 'omit') throw Error();
      return Response.json(replies[url.href.slice(base.length)]);
    };
    const team = JSON.parse(readFileSync(new URL(${JSON.stringify(new URL('../../../packaging/rehearsal/public.json', import.meta.url).href)}))).appleTeamId;
    childProcess.spawnSync = (tool, args) => {
      let stdout = '', stderr = '';
      if (tool.endsWith('/hdiutil') && args[0] === 'detach') rmSync(args[1], { recursive: true });
      if (args[0] === 'attach' || args[0] === '-x') {
        const root = args[0] === 'attach' ? args.at(-2) : args.at(-1);
        const app = join(root, 'OpenDesign.app/Contents/Resources/app');
        mkdirSync(app, { recursive: true });
        writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'opendesign-next-test', version: ${JSON.stringify(version)} }));
        if (args[0] === '-x' && readFileSync(args[2], 'utf8') === 'changed') writeFileSync(join(app, 'extra'), 'changed');
      }
      if (tool.endsWith('/spctl')) stderr = 'source=Notarized Developer ID\\norigin=Developer ID Application: Test (' + team + ')';
      if (tool.endsWith('/plutil')) stdout = '1.0.0';
      if (tool.endsWith('/lipo')) stdout = ${JSON.stringify(target === 'darwin-x64' ? 'x86_64' : 'arm64')};
      return { status: 0, stdout, stderr };
    };
  `;
  return ['--import', 'data:text/javascript,' + encodeURIComponent(preload)];
}
