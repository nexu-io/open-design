import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  createRecentGitBundle,
  dryRunSourceUpdateArtifacts,
  packagePrebuiltStudioOutputs,
  publishSourceUpdateArtifacts,
  validateStorageConfig,
} from '../.github/scripts/publish-source-update.mjs';
import { readProjectZip } from '../shared/project-zip.ts';
import {
  SOURCE_UPDATE_BUNDLES_PREFIX,
  SOURCE_UPDATE_MANIFEST_KEY,
} from '../shared/source-update-artifacts.ts';

const execFileAsync = promisify(execFile);

async function runGit(cwd, args) {
  const { stdout } = await execFileAsync('git', args, {
    cwd,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
  return String(stdout ?? '').trim();
}

test('validateStorageConfig enforces R2 HTTPS endpoint, public HTTPS origin, and bucket name', () => {
  const ok = validateStorageConfig({
    endpoint: 'https://account123.r2.cloudflarestorage.com',
    bucket: 'opengame-releases',
    origin: 'https://releases.open-design.ai',
  });
  assert.equal(ok.endpoint, 'https://account123.r2.cloudflarestorage.com');
  assert.equal(ok.origin, 'https://releases.open-design.ai');
  assert.throws(() => validateStorageConfig({ endpoint: 'https://example.com', bucket: 'opengame-releases' }));
  assert.throws(() => validateStorageConfig({ endpoint: 'https://a.r2.cloudflarestorage.com', bucket: 'BAD_BUCKET' }));
});

test('packagePrebuiltStudioOutputs omits source maps, verifies ZIP round-trip, and computes content-addressed hashes', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-pub-studio-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  await mkdir(path.join(root, 'studio/src'), { recursive: true });
  await mkdir(path.join(root, 'studio/build/editor-assets'), { recursive: true });
  await mkdir(path.join(root, 'mcp-ui/template-recommendations/build'), { recursive: true });
  await mkdir(path.join(root, 'web'), { recursive: true });
  await writeFile(path.join(root, 'studio/src/app.ts'), 'export const v = 1;\n');
  await writeFile(path.join(root, 'studio/build/index.html'), '<!doctype html><title>Studio</title>\n');
  await writeFile(path.join(root, 'studio/build/editor-assets/app.js'), 'console.log("ok");\n');
  await writeFile(path.join(root, 'studio/build/editor-assets/app.js.map'), '{"version":3,"sources":[]}\n');
  await writeFile(path.join(root, 'mcp-ui/template-recommendations/build/index.html'), '<div>cards</div>\n');
  await writeFile(path.join(root, 'web/inline-video.html'), '<div>inline</div>\n');

  const pkg = await packagePrebuiltStudioOutputs(root, { origin: 'https://releases.open-design.ai' });
  const unpacked = readProjectZip(pkg.zipBytes);

  assert.equal(unpacked.has('studio/build/index.html'), true);
  assert.equal(unpacked.has('studio/build/editor-assets/app.js'), true);
  assert.equal(unpacked.has('studio/build/editor-assets/app.js.map'), false, 'Source maps must be excluded from prebuilt zip');
  assert.equal(unpacked.has('mcp-ui/template-recommendations/build/index.html'), true);
  assert.equal(unpacked.has('web/inline-video.html'), true);
  assert.equal(pkg.meta.url, `https://releases.open-design.ai/${SOURCE_UPDATE_BUNDLES_PREFIX}${pkg.meta.inputsSha256}.zip`);
  assert.equal(pkg.meta.bytes, pkg.zipBytes.length);

  // Removing a required SOURCE_BUILD_OUTPUTS entry must fail packaging instead of shipping an incomplete zip
  await rm(path.join(root, 'web/inline-video.html'));
  await assert.rejects(
    () => packagePrebuiltStudioOutputs(root, { origin: 'https://releases.open-design.ai' }),
    /Missing required Studio build output: web\/inline-video\.html/,
  );
});

test('createRecentGitBundle and publishSourceUpdateArtifacts publish once and reuse unchanged Studio bundles', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-pub-e2e-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  await runGit(root, ['init', '-b', 'main']);
  await mkdir(path.join(root, 'studio/src'), { recursive: true });
  await mkdir(path.join(root, 'studio/build'), { recursive: true });
  await mkdir(path.join(root, 'mcp-ui/template-recommendations/build'), { recursive: true });
  await mkdir(path.join(root, 'web'), { recursive: true });
  await writeFile(path.join(root, 'studio/src/app.ts'), 'export const v = 1;\n');
  await writeFile(path.join(root, 'studio/build/index.html'), '<html>v1</html>\n');
  await writeFile(path.join(root, 'mcp-ui/template-recommendations/build/index.html'), '<div>cards</div>\n');
  await writeFile(path.join(root, 'web/inline-video.html'), '<div>inline</div>\n');
  await runGit(root, ['add', '.']);
  await runGit(root, ['commit', '-m', 'Initial commit']);
  for (let i = 2; i <= 4; i++) {
    await writeFile(path.join(root, 'README.md'), `v${i}\n`);
    await runGit(root, ['add', 'README.md']);
    await runGit(root, ['commit', '-m', `Commit ${i}`]);
  }
  const headCommit = await runGit(root, ['rev-parse', 'HEAD']);

  const bundle = await createRecentGitBundle(root, headCommit, {
    origin: 'https://releases.open-design.ai',
    depths: [2],
  });
  assert.ok(bundle, 'Expected recent git bundle');
  assert.equal(bundle.meta.commit, headCommit);
  assert.equal(bundle.meta.commitCount, 2);

  // Mock S3 + public CDN store
  const bucketObjects = new Map();
  const putKeys = [];
  const mockRun = async (file, args) => {
    if (file === 'git') {
      const { stdout } = await execFileAsync('git', args, { cwd: root });
      return String(stdout ?? '');
    }
    if (file === 'aws') {
      const op = args[args.indexOf('s3api') + 1];
      const key = args[args.indexOf('--key') + 1];
      if (op === 'head-object') {
        if (!bucketObjects.has(key)) throw new Error('An error occurred (404) when calling the HeadObject operation: Not Found');
        return '{}';
      }
      if (op === 'put-object') {
        const bodyPath = args[args.indexOf('--body') + 1];
        bucketObjects.set(key, await readFile(bodyPath));
        putKeys.push(key);
        return '{}';
      }
    }
    throw new Error(`Unexpected command: ${file} ${args.join(' ')}`);
  };
  const mockFetch = async (url) => {
    const u = new URL(String(url));
    const key = u.pathname.replace(/^\/+/, '');
    const buf = bucketObjects.get(key);
    if (!buf) return new Response('not found', { status: 404 });
    return new Response(buf, { status: 200 });
  };

  const config = {
    endpoint: 'https://acct.r2.cloudflarestorage.com',
    bucket: 'opengame-releases',
    origin: 'https://releases.open-design.ai',
  };

  const first = await publishSourceUpdateArtifacts(root, config, {
    commit: headCommit,
    run: mockRun,
    fetcher: mockFetch,
    publishedAt: '2026-12-03T01:00:00.000Z',
  });
  assert.equal(first.uploadedStudioBundle, true);
  assert.equal(first.manifest.commit, headCommit);
  assert.ok(bucketObjects.has(SOURCE_UPDATE_MANIFEST_KEY));
  assert.ok(putKeys.includes(`${SOURCE_UPDATE_BUNDLES_PREFIX}${first.manifest.studioBundle.inputsSha256}.zip`));

  // Second publish on a non-Studio commit reuses the immutable Studio bundle without re-uploading it
  await writeFile(path.join(root, 'README.md'), 'v5\n');
  await runGit(root, ['add', 'README.md']);
  await runGit(root, ['commit', '-m', 'Docs only']);
  const nextCommit = await runGit(root, ['rev-parse', 'HEAD']);

  putKeys.length = 0;
  const second = await publishSourceUpdateArtifacts(root, config, {
    commit: nextCommit,
    run: mockRun,
    fetcher: mockFetch,
    publishedAt: '2026-12-03T01:05:00.000Z',
  });
  assert.equal(second.uploadedStudioBundle, false, 'Unchanged Studio bundle must be reused');
  assert.equal(second.manifest.commit, nextCommit);
  assert.equal(second.manifest.studioBundle.inputsSha256, first.manifest.studioBundle.inputsSha256);
  assert.equal(putKeys.some(k => k.endsWith('.zip')), false);

  // Heartbeat publish on the same commit reuses both Studio and git bundles, rewriting only latest.json
  putKeys.length = 0;
  const heartbeat = await publishSourceUpdateArtifacts(root, config, {
    commit: nextCommit,
    run: mockRun,
    fetcher: mockFetch,
    publishedAt: '2026-12-03T06:00:00.000Z',
  });
  assert.equal(heartbeat.uploadedStudioBundle, false);
  assert.equal(heartbeat.uploadedGitBundle, false);
  assert.equal(heartbeat.manifest.publishedAt, '2026-12-03T06:00:00.000Z');
  assert.deepEqual(putKeys, [SOURCE_UPDATE_MANIFEST_KEY]);
});

test('dryRunSourceUpdateArtifacts packages both bundles without uploading', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'om-pub-dry-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  await runGit(root, ['init', '-b', 'main']);
  await mkdir(path.join(root, 'studio/src'), { recursive: true });
  await mkdir(path.join(root, 'studio/build'), { recursive: true });
  await mkdir(path.join(root, 'mcp-ui/template-recommendations/build'), { recursive: true });
  await mkdir(path.join(root, 'web'), { recursive: true });
  await writeFile(path.join(root, 'studio/src/app.ts'), 'export const v = 1;\n');
  await writeFile(path.join(root, 'studio/build/index.html'), '<html>v1</html>\n');
  await writeFile(path.join(root, 'mcp-ui/template-recommendations/build/index.html'), '<div>cards</div>\n');
  await writeFile(path.join(root, 'web/inline-video.html'), '<div>inline</div>\n');
  for (let i = 1; i <= 16; i++) {
    await writeFile(path.join(root, 'README.md'), `v${i}\n`);
    await runGit(root, ['add', '.']);
    await runGit(root, ['commit', '-m', `Commit ${i}`]);
  }
  const headCommit = await runGit(root, ['rev-parse', 'HEAD']);
  const commands = [];
  const run = async (file, args) => {
    commands.push(file);
    assert.equal(file, 'git', 'Dry run must not call the storage CLI');
    const { stdout } = await execFileAsync('git', args, { cwd: root });
    return String(stdout ?? '');
  };

  const result = await dryRunSourceUpdateArtifacts(root, { origin: 'https://releases.open-design.ai', run });
  assert.equal(result.commit, headCommit);
  assert.equal(result.studioBundle.fileCount, 3);
  assert.equal(result.gitBundle?.commit, headCommit);
  assert.equal(result.gitBundle?.commitCount, 15);
  assert(commands.every(file => file === 'git'));
});

test('source update workflow reads internal SDKs through Warp and never publishes from pull requests', async () => {
  const workflow = await readFile(new URL('../.github/workflows/publish-source-update.yml', import.meta.url), 'utf8');
  assert(workflow.includes('environment:\n      name: opengame-ci-npm\n      deployment: false\n'));
  assert(workflow.includes("github.event.pull_request.head.repo.full_name == github.repository"));
  assert(workflow.includes('package-manager-cache: false') && !workflow.includes('cache: npm'));
  assert(workflow.includes('run: node scripts/warp-npm-ci.mjs') && !/\bnpm ci\b/.test(workflow));
  const [beforePublish, publish] = workflow.split('      - name: Publish manifest, prebuilt Studio bundle, and incremental git bundle\n');
  assert(publish.startsWith("        if: github.event_name != 'pull_request'\n"));
  assert(!beforePublish.includes('OPENGAME_R2_'), 'Only the publish step may read R2 credentials');
  assert(beforePublish.includes("        if: github.event_name == 'pull_request'\n        run: node .github/scripts/publish-source-update.mjs --dry-run\n"));
});
