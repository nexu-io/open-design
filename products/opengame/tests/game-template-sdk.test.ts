import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkGameTemplateSdk } from '../scripts/check-game-template-sdk.ts';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));

const VALID_SDK_MAIN = `
const getSdk = () => window.OpenDesignGameSDK;

export async function boot() {
  const sdk = getSdk();
  try { await sdk?.init?.(); } catch (_) {}
  sdk?.platform?.onAudioChange?.(() => {});
  sdk?.platform?.onPauseChange?.(() => {});
  sdk?.lifecycle?.firstFrameReady?.();
  sdk?.lifecycle?.ready?.();
}

export async function loadBest() {
  const storage = getSdk()?.storage;
  if (storage?.getJson) return storage.getJson('best', { score: 0 });
  try { return JSON.parse(localStorage.getItem('best') || '{}'); } catch (_) { return { score: 0 }; }
}

export function start() {
  getSdk()?.lifecycle?.gameplayStart?.();
}

export function stop() {
  getSdk()?.lifecycle?.gameplayStop?.();
}

export async function revive() {
  const ads = getSdk()?.ads;
  if (!ads) return false;
  const res = await ads.showRewarded('revive');
  if (res.rewarded === true) return true;
  return false;
}
`;

async function writeFixtureTemplate(
  root: string,
  id: string,
  card: Record<string, unknown>,
  files: Record<string, string>,
) {
  const dir = path.join(root, 'templates/games', id);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'game.json'), JSON.stringify({ id, title: id, status: 'published', ...card }, null, 2));
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
}

test('checkGameTemplateSdk accepts compliant strict SDK templates and rejects missing hooks or bad ads', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'opengame-tpl-sdk-'));
  t.after(() => rm(dir, { recursive: true, force: true }));

  await mkdir(path.join(dir, 'templates/games'), { recursive: true });
  await writeFile(
    path.join(dir, 'templates/game-sdk-baseline.json'),
    JSON.stringify({ schemaVersion: 1, templates: ['good-game'] }, null, 2),
  );

  await writeFixtureTemplate(
    dir,
    'good-game',
    {
      ads: {
        placements: [
          { id: 'revive', kind: 'rewarded', label: 'Revive after defeat' },
        ],
      },
    },
    {
      'index.html': '<!doctype html><script type="module" src="./src/main.js"></script>',
      'src/main.js': VALID_SDK_MAIN,
    },
  );

  const ok = await checkGameTemplateSdk({ repoRoot: dir });
  assert.deepEqual(ok.findings, []);
  assert.deepEqual(ok.strictChecked, ['good-game']);

  // Missing audio/pause/init/storage hooks + dead declared placement fail strict check
  await writeFixtureTemplate(
    dir,
    'broken-game',
    {
      ads: {
        placements: [
          { id: 'revive', kind: 'rewarded', label: 'Revive' },
          { id: 'unused_bonus', kind: 'rewarded', label: 'Unused bonus' },
        ],
      },
    },
    {
      'index.html': '<!doctype html><script type="module" src="./src/main.js"></script>',
      'src/main.js': `
        localStorage.setItem('best', '1');
        export async function badRevive() {
          await window.OpenDesignGameSDK?.ads?.showRewarded('revive');
          return true;
        }
      `,
    },
  );
  await writeFile(
    path.join(dir, 'templates/game-sdk-baseline.json'),
    JSON.stringify({ schemaVersion: 1, templates: ['broken-game', 'good-game'] }, null, 2),
  );

  const bad = await checkGameTemplateSdk({ repoRoot: dir });
  const codes = new Set(bad.findings.filter((f) => f.id === 'broken-game').map((f) => f.code));
  assert(codes.has('AD002'), 'Expected AD002 for unguarded showRewarded');
  assert(codes.has('AD004'), 'Expected AD004 for missing lifecycle hooks');
  assert(codes.has('SDK001'), 'Expected SDK001 for bare localStorage');
  assert(codes.has('TPL_SDK_INIT'), 'Expected TPL_SDK_INIT');
  assert(codes.has('TPL_SDK_STORAGE'), 'Expected TPL_SDK_STORAGE');
  assert(codes.has('TPL_SDK_AUDIO_HOOK'), 'Expected TPL_SDK_AUDIO_HOOK');
  assert(codes.has('TPL_SDK_PAUSE_HOOK'), 'Expected TPL_SDK_PAUSE_HOOK');
  assert(codes.has('TPL_SDK_UNUSED_PLACEMENT'), 'Expected TPL_SDK_UNUSED_PLACEMENT');
});

for (const prefix of ['', 'products/opengame']) test(`checkGameTemplateSdk enforces playableAd boundary and newly added template ratchet${prefix && ' in a subdirectory'}`, async (t) => {
  const repo = await mkdtemp(path.join(tmpdir(), 'opengame-tpl-sdk-git-'));
  const dir = path.join(repo, prefix);
  t.after(() => rm(repo, { recursive: true, force: true }));

  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: repo,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test',
      GIT_AUTHOR_EMAIL: 'test@example.invalid',
      GIT_COMMITTER_NAME: 'Test',
      GIT_COMMITTER_EMAIL: 'test@example.invalid',
    },
  }).trim();

  git('init', '--initial-branch=main');
  await mkdir(path.join(dir, 'templates/games'), { recursive: true });
  await writeFile(
    path.join(dir, 'templates/game-sdk-baseline.json'),
    JSON.stringify({ schemaVersion: 1, templates: [] }, null, 2),
  );
  await writeFixtureTemplate(dir, 'legacy-game', {}, {
    'index.html': '<!doctype html><script>localStorage.setItem("x", "1");</script>',
  });
  git('add', '.');
  git('commit', '-m', 'base');
  const baseSha = git('rev-parse', 'HEAD');

  // Add a brand-new regular template without SDK + a playableAd violating ads boundary
  await writeFixtureTemplate(dir, 'new-unenrolled', {}, {
    'index.html': '<!doctype html><script>console.log("hi");</script>',
  });
  await writeFixtureTemplate(
    dir,
    'bad-playable-ad',
    {
      playableAd: true,
      ads: { placements: [{ id: 'revive', kind: 'rewarded', label: 'No ads in playable ad' }] },
    },
    {
      'index.html': '<!doctype html><script>window.OpenDesignGameSDK?.ads?.showRewarded("revive");</script>',
    },
  );
  git('add', '.');
  git('commit', '-m', 'add templates');

  const res = await checkGameTemplateSdk({ repoRoot: dir, baseSha });
  assert(
    res.findings.some((f) => f.id === 'new-unenrolled' && f.code === 'TPL_SDK_ENROLL'),
    'Newly added regular template must require enrollment in game-sdk-baseline.json',
  );
  assert(
    res.findings.some((f) => f.id === 'bad-playable-ad' && f.code === 'TPL_SDK_PLAYABLE_ADS'),
    'playableAd template must reject ads declaration/calls',
  );
  assert.equal(
    res.findings.filter((f) => f.id === 'legacy-game').length,
    0,
    'Existing legacy template without hard errors stays warning-free until migrated',
  );
});

test('repository game templates pass checkGameTemplateSdk with all baseline templates verified', async () => {
  const res = await checkGameTemplateSdk({ repoRoot });
  assert.deepEqual(res.findings, []);
  assert(res.baselineTemplates >= 5, `Expected at least 5 pilot templates enrolled, got ${res.baselineTemplates}`);
});
