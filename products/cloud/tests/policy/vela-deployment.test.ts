import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

function manifest(name: string): string {
  return readFileSync(new URL(`../../deploy/${name}`, import.meta.url), 'utf8');
}

test('API preflight and media submission share the digest-pinned SDK layer', () => {
  const dockerfile = manifest('Dockerfile.services');
  const layer = dockerfile.split(/^FROM prod-base AS media-gateway$/m)[1]?.split(/^FROM /m)[0];
  assert.ok(layer);
  assert.doesNotMatch(layer, /OPENDESIGN_VELA_SDK_ENABLED/);
  assert.match(layer, /--mount=type=secret,id=npm_registry,env=OPENGAME_NPM_REGISTRY,required=true/);
  assert.match(layer, /sh \/install-vela-sdk\.sh/);
  assert.match(layer, /USER node\nRUN node --input-type=module .*@powerformer-internal\/vela-sdk.*\nUSER root/);
  assert.doesNotMatch(layer, /id=vela_sdk|ARG VELA_SDK_INTEGRITY/);
  assert.deepEqual([...dockerfile.matchAll(/^FROM media-gateway AS (\S+)$/gm)].map(m => m[1]).sort(), ['api', 'worker-media']);
  assert.match(dockerfile, /^FROM prod-base AS worker-render$/m);
  assert.match(dockerfile, /^FROM prod-base AS catalog-sync$/m);
});

test('Compose and Kubernetes keep API and media worker on the same console URL without local rollout overrides', () => {
  const compose = manifest('docker-compose.services.yml');
  assert.doesNotMatch(compose + manifest('k8s/configmap.yaml') + manifest('services.env.example'), /OPENDESIGN_VELA_SDK_ENABLED/);
  for (const role of ['api', 'worker-media']) {
    const service = compose.split(`\n  ${role}:\n`)[1]?.split(/^  \S/m)[0];
    assert.ok(service);
    assert.match(service, /context: \.\.\s+secrets: \[npm_registry\]\s+dockerfile: deploy\/Dockerfile\.services/);
    assert.ok(service.includes(`target: ${role}\n`));
    assert.ok(service.includes('      OPENDESIGN_CONSOLE_URL: ${OPENDESIGN_CONSOLE_URL:-https://open-design.ai/cloud}\n'));
    assert.match(manifest(`k8s/${role}-deployment.yaml`),
      /- name: OPENDESIGN_CONSOLE_URL\s+valueFrom:\s+configMapKeyRef:\s+name: openmotion-config\s+key: OPENDESIGN_CONSOLE_URL\b/);
    assert.doesNotMatch(manifest(`k8s/${role}-deployment.yaml`), /OPENDESIGN_VELA_SDK_ENABLED/);
  }
  assert.doesNotMatch(manifest('k8s/worker-render-deployment.yaml'), /OPENDESIGN_VELA_SDK_ENABLED/);
});

test('Vela installer rejects a missing registry and checks the digest before extraction', t => {
  if (process.platform === 'win32') return t.skip('Linux image build script');
  const dir = mkdtempSync(join(tmpdir(), 'vela-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../../scripts/install-vela-sdk.sh', import.meta.url));
  const run = (registry: string) => spawnSync('sh', [script], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: [dir, dirname(process.execPath), '/usr/bin', '/bin'].join(':'), OPENGAME_NPM_REGISTRY: registry },
  });
  writeFileSync(join(dir, 'npm'), `#!/bin/sh
set -eu
test "$npm_config_registry" = "https://private.invalid/"
test "$1" = pack
for arg do spec="$arg"; done
version=$(printf '%s' "$spec" | sed -n 's|^@powerformer-internal/vela-sdk@||p')
case "$version" in [0-9]*.[0-9]*.[0-9]*) ;; *) exit 2 ;; esac
printf invalid > "powerformer-internal-vela-sdk-$version.tgz"
`, { mode: 0o700 });
  assert.match(run('').stderr, /Missing private npm registry/);
  for (const registry of [
    'https://registry.npmjs.org/', 'https://registry.npmjs.org./', 'http://private.invalid/',
    'https://user@private.invalid/', 'https://private.invalid/?query', 'https://private.invalid/ path',
  ]) {
    assert.match(run(registry).stderr, /private HTTPS registry/);
  }
  const mismatch = run('https://private.invalid/');
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /archive integrity mismatch/);
  assert.equal(existsSync(join(dir, 'node_modules')), false);
});

test('Vela installer makes owner-only tar entries readable to the runtime user', t => {
  if (process.platform === 'win32') return t.skip('Linux image build script');
  const dir = mkdtempSync(join(tmpdir(), 'vela-runtime-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = readFileSync(new URL('../../scripts/install-vela-sdk.sh', import.meta.url), 'utf8');
  const version = source.match(/^version='([^']+)'/m)?.[1];
  assert.ok(version);
  mkdirSync(join(dir, 'package/dist'), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'package/package.json'), JSON.stringify({
    name: '@powerformer-internal/vela-sdk', version, main: 'dist/index.cjs', exports: { '.': './dist/index.cjs', './node': './dist/node.cjs' },
  }), { mode: 0o600 });
  writeFileSync(join(dir, 'package/dist/index.cjs'),
    'exports.mediaPrepareInput = () => {}; exports.mediaGuidance = () => {}; exports.createMediaClient = () => ({ preflight() {}, submitPrepared() {} });', { mode: 0o600 });
  writeFileSync(join(dir, 'package/dist/node.cjs'), 'exports.prepareNodeImage = () => {};', { mode: 0o600 });
  const archive = join(dir, 'fixture.tgz');
  const pack = spawnSync('tar', ['-czf', archive, 'package'], { cwd: dir, encoding: 'utf8' });
  assert.equal(pack.status, 0, pack.stderr);
  const digest = createHash('sha512').update(readFileSync(archive)).digest('base64');
  const script = join(dir, 'install.sh');
  writeFileSync(script, source.replace(/^integrity='[^']+'/m, `integrity='sha512-${digest}'`));
  writeFileSync(join(dir, 'npm'), `#!/bin/sh
cp "$FIXTURE" "powerformer-internal-vela-sdk-${version}.tgz"
`, { mode: 0o700 });
  const installed = spawnSync('sh', [script], {
    cwd: dir, encoding: 'utf8',
    env: { PATH: [dir, dirname(process.execPath), '/usr/bin', '/bin'].join(':'), FIXTURE: archive,
      OPENGAME_NPM_REGISTRY: 'https://private.invalid/' },
  });
  assert.equal(installed.status, 0, installed.stderr);
  const sdk = join(dir, 'node_modules/@powerformer-internal/vela-sdk');
  for (const path of [dirname(sdk), sdk, join(sdk, 'dist')]) {
    assert.equal(statSync(path).mode & 0o777, 0o755, path);
  }
  for (const path of ['package.json', 'dist/index.cjs', 'dist/node.cjs']) {
    assert.equal(statSync(join(sdk, path)).mode & 0o777, 0o644, path);
  }
});
