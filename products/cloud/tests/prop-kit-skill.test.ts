import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  applyParamOverrides,
  applyParamOverridesWithStats,
  parseAssetId,
  parseBlueprintMeta,
  parseParamRange,
  runBuild,
  runCheck,
  runInit,
  runSheet,
  runSync,
  validateGlbContract,
} from '../.agents/skills/opengame-prop-kit/scripts/prop-kit.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const LIVE_PROPS_ROOT = path.join(REPO_ROOT, 'templates', 'game-kits', 'props');

function patchGlbJson(glbBytes: Buffer, mutate: (doc: any) => void): Buffer {
  const jsonLen = glbBytes.readUInt32LE(12);
  const doc = JSON.parse(glbBytes.subarray(20, 20 + jsonLen).toString('utf8').trim());
  mutate(doc);
  let nextJson = Buffer.from(JSON.stringify(doc), 'utf8');
  const pad = (4 - (nextJson.length % 4)) % 4;
  if (pad) nextJson = Buffer.concat([nextJson, Buffer.alloc(pad, 0x20)]);
  const rest = glbBytes.subarray(20 + jsonLen);
  const totalLen = 20 + nextJson.length + rest.length;
  const header = Buffer.alloc(20);
  header.write('glTF', 0, 'ascii');
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLen, 8);
  header.writeUInt32LE(nextJson.length, 12);
  header.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([header, nextJson, rest]);
}

test('parseBlueprintMeta, parseParamRange, and applyParamOverrides handle expressions, reassignments, and stats', () => {
  const src = [
    '# @title: Cyber Street Lamp',
    '# @desc: Dual-arm lamp with glowing heads',
    '# @featured: true',
    '# @movable: lamp_head, beacon',
    '# @param pole_h = 3.20 | 2.4..4.4 | Lamp height (m)',
    '# @tags: city, Urban, Lamp',
    'pole_h = 3.20 + 0.0  # inline comment',
    'pole_h = max(pole_h, 1.0)',
    'if pole_h == 3.20:',
    'base_r = 0.40',
  ].join('\n');

  const meta = parseBlueprintMeta(src);
  assert.equal(meta.title, 'Cyber Street Lamp');
  assert.equal(meta.description, 'Dual-arm lamp with glowing heads');
  assert.equal(meta.featured, true);
  assert.deepEqual(meta.movableNodes, ['lamp_head', 'beacon']);
  assert.deepEqual(meta.tags, ['city', 'urban', 'lamp']);
  assert.equal(meta.params.length, 1);
  assert.deepEqual(meta.params[0], {
    name: 'pole_h',
    default: 3.2,
    range: '2.4..4.4',
    label: 'Lamp height (m)',
  });
  assert.deepEqual(parseParamRange(meta.params[0].range), { min: 2.4, max: 4.4 });
  assert.equal(parseParamRange('bad'), null);

  const applied = applyParamOverridesWithStats(src, { pole_h: 4.4, missing_p: 1 });
  assert.equal(applied.replaced.has('pole_h'), true);
  assert.equal(applied.replaced.has('missing_p'), false);
  assert.match(applied.source, /^pole_h = 4\.4\s+# inline comment$/m);
  assert.match(applied.source, /^pole_h = max\(pole_h, 1\.0\)$/m);
  assert.match(applied.source, /^if pole_h == 3\.20:$/m);
  assert.equal(applyParamOverrides(src, { pole_h: 2.4 }).includes('pole_h = 2.4  # inline comment'), true);
});

test('parseAssetId rejects path traversal and invalid slugs', () => {
  assert.deepEqual(parseAssetId('towers/twin_turret'), {
    category: 'towers',
    name: 'twin_turret',
    id: 'towers/twin_turret',
  });
  assert.throws(() => parseAssetId('../evil/prop'), /Invalid asset id/);
  assert.throws(() => parseAssetId('../prop'), /Invalid category/);
  assert.throws(() => parseAssetId('towers/UpperCase'), /Invalid name/);
  assert.throws(() => parseAssetId('missing-slash'), /Invalid asset id/);
});

test('prop-kit check passes across all live built-in 3D prop kits and rejects missing --id or invalid --max-bytes', () => {
  const result = runCheck({ 'props-root': LIVE_PROPS_ROOT });
  assert.equal(result.ok, true, result.issues.join('\n'));
  assert.ok(result.checked >= 20);

  const missing = runCheck({ 'props-root': LIVE_PROPS_ROOT, id: 'environment/does_not_exist' });
  assert.equal(missing.ok, false);
  assert.equal(missing.checked, 0);
  assert.ok(missing.issues.some(i => i.includes('not found in manifest.json')));

  assert.throws(
    () => runCheck({ 'props-root': LIVE_PROPS_ROOT, 'max-bytes': 'not-a-number' }),
    /Invalid --max-bytes/,
  );
});

test('prop-kit check rejects a valueless --max-bytes instead of coercing boolean true to 1', () => {
  assert.throws(
    () => runCheck({ 'props-root': LIVE_PROPS_ROOT, 'max-bytes': true }),
    /Invalid --max-bytes: missing value/,
  );
  assert.throws(() => runCheck({ 'props-root': LIVE_PROPS_ROOT, 'max-bytes': '' }), /Invalid --max-bytes/);
  assert.throws(() => runCheck({ 'props-root': LIVE_PROPS_ROOT, 'max-bytes': '0' }), /Invalid --max-bytes/);
  assert.throws(() => runCheck({ 'props-root': LIVE_PROPS_ROOT, 'max-bytes': '1024.5' }), /Invalid --max-bytes/);
});

test('prop-kit build and sheet reject valueless numeric flags instead of coercing boolean true to 1', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opengame-prop-kit-flags-'));
  try {
    const propsRoot = path.join(tmpRoot, 'props');
    fs.mkdirSync(propsRoot, { recursive: true });
    fs.writeFileSync(
      path.join(propsRoot, 'manifest.json'),
      JSON.stringify({ version: 1, semanticSlots: [], count: 0, totalBytes: 0, totalTriangles: 0, assets: [] }),
      'utf8',
    );

    assert.throws(
      () => runBuild({ 'props-root': propsRoot, all: true, size: true }),
      /Invalid --size: missing value/,
    );
    assert.throws(
      () => runBuild({ 'props-root': propsRoot, all: true, size: '4096' }),
      /Invalid --size/,
    );
    await assert.rejects(
      runSheet({ 'props-root': propsRoot, out: path.join(tmpRoot, 'sheet.png'), cols: true }),
      /Invalid --cols: missing value/,
    );
    await assert.rejects(
      runSheet({ 'props-root': propsRoot, out: path.join(tmpRoot, 'sheet.png'), cols: '' }),
      /Invalid --cols/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('prop-kit build rejects unparseable @param ranges before invoking the Forma MCP server', () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opengame-prop-kit-range-'));
  const previousFormaCmd = process.env.FORMA_CMD;
  try {
    const propsRoot = path.join(tmpRoot, 'props');
    fs.mkdirSync(propsRoot, { recursive: true });

    const markerPath = path.join(tmpRoot, 'mcp-invoked.marker');
    const stubPath = path.join(tmpRoot, 'forma-stub.mjs');
    fs.writeFileSync(
      stubPath,
      [
        '#!/usr/bin/env node',
        "import fs from 'node:fs';",
        `fs.writeFileSync(${JSON.stringify(markerPath)}, 'invoked\\n');`,
        "let stdin = '';",
        "process.stdin.on('data', chunk => { stdin += chunk; });",
        "process.stdin.on('end', () => {",
        '  const out = [];',
        "  for (const line of stdin.split(/\\r?\\n/)) {",
        "    if (!line.trim()) continue;",
        '    const msg = JSON.parse(line);',
        '    if (msg.id === undefined) continue;',
        "    out.push(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'OK' }] } }));",
        '  }',
        "  process.stdout.write(out.join('\\n') + '\\n');",
        '});',
        '',
      ].join('\n'),
      'utf8',
    );
    fs.chmodSync(stubPath, 0o755);
    process.env.FORMA_CMD = stubPath;

    const initRes = runInit({
      'props-root': propsRoot,
      category: 'environment',
      name: 'bad_range',
      title: 'Bad Range Prop',
    });
    const patchedSource = fs.readFileSync(initRes.blueprintPath, 'utf8').replace(
      '# @param body_h = 1.20 | 0.8..1.8 | Main body height (m)',
      '# @param body_h = 1.20 | bogus-range | Main body height (m)',
    );
    assert.ok(patchedSource.includes('bogus-range'));
    fs.writeFileSync(initRes.blueprintPath, patchedSource, 'utf8');

    assert.throws(
      () => runBuild({ 'props-root': propsRoot, id: 'environment/bad_range' }),
      /unparseable parameter range[\s\S]*body_h[\s\S]*bogus-range/,
    );
    assert.equal(
      fs.existsSync(markerPath),
      false,
      'build must fail on the malformed range before starting the Forma MCP server',
    );
  } finally {
    if (previousFormaCmd === undefined) delete process.env.FORMA_CMD;
    else process.env.FORMA_CMD = previousFormaCmd;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('prop-kit init, pre-sync sheet, sync (preserving featured/license & --id scoping), check, and negative contract gates', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'opengame-prop-kit-'));
  try {
    const propsRoot = path.join(tmpRoot, 'props');
    fs.mkdirSync(propsRoot, { recursive: true });

    const initRes = runInit({
      'props-root': propsRoot,
      category: 'environment',
      name: 'test_beacon',
      title: 'Test Signal Beacon',
      desc: 'Test prop for contributor workflow verification',
      tags: 'signal,beacon,test',
    });
    assert.equal(initRes.id, 'environment/test_beacon');
    assert.ok(fs.existsSync(initRes.blueprintPath));

    const fixtureGlb = path.join(LIVE_PROPS_ROOT, 'glb', 'towers', 'twin_turret.glb');
    const fixturePng = path.join(LIVE_PROPS_ROOT, 'previews', 'towers', 'twin_turret.png');
    const glbDst = path.join(propsRoot, 'glb', 'environment', 'test_beacon.glb');
    const pngDst = path.join(propsRoot, 'previews', 'environment', 'test_beacon.png');
    fs.mkdirSync(path.dirname(glbDst), { recursive: true });
    fs.mkdirSync(path.dirname(pngDst), { recursive: true });
    fs.copyFileSync(fixtureGlb, glbDst);
    fs.copyFileSync(fixturePng, pngDst);

    const bpUpdated = fs.readFileSync(initRes.blueprintPath, 'utf8')
      .replace('# @movable: top_beacon', '# @movable: turret_head');
    fs.writeFileSync(initRes.blueprintPath, bpUpdated, 'utf8');

    // Pre-sync contact sheet must work directly from disk outputs before manifest registration.
    const sheetPath = path.join(tmpRoot, 'qa-sheet.png');
    const sheetRes = await runSheet({
      'props-root': propsRoot,
      ids: 'environment/test_beacon',
      out: sheetPath,
    });
    assert.equal(sheetRes.count, 1);
    assert.ok(fs.statSync(sheetPath).size > 1000);

    // Seed an existing manifest with featured: true and verify sync preserves featured + license.
    const manifestPath = path.join(propsRoot, 'manifest.json');
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        version: 1,
        provider: 'opengame-kits',
        license: 'Apache-2.0',
        semanticSlots: ['primary', 'secondary', 'trim', 'accent', 'emissive', 'glass'],
        count: 1,
        totalBytes: 0,
        totalTriangles: 0,
        assets: [
          {
            id: 'environment/test_beacon',
            featured: true,
            license: 'Apache-2.0',
            tags: ['legacy'],
            reviewedBy: 'catalog-reviewer',
            notes: 'hand-added entry metadata must survive sync',
          },
        ],
      }),
      'utf8',
    );

    // Add an unrelated unbuilt WIP blueprint on disk; scoped sync --id must skip it cleanly.
    runInit({
      'props-root': propsRoot,
      category: 'environment',
      name: 'wip_unbuilt',
      title: 'WIP Unbuilt',
    });

    assert.throws(
      () => runSync({ 'props-root': propsRoot, id: 'environment/unknown_prop' }),
      /not found on disk/,
    );

    const manifest = runSync({ 'props-root': propsRoot, id: 'environment/test_beacon' });
    assert.equal(manifest.count, 1);
    assert.equal(manifest.assets[0].id, 'environment/test_beacon');
    assert.equal(manifest.assets[0].featured, true);
    assert.equal(manifest.assets[0].license, 'Apache-2.0');
    assert.ok(manifest.assets[0].tags.includes('legacy'));
    assert.ok(manifest.assets[0].tags.includes('signal'));
    assert.equal(manifest.totalBytes, manifest.assets[0].bytes);
    assert.equal(manifest.totalTriangles, manifest.assets[0].triangles);
    // Unknown top-level and per-asset metadata must survive a scoped sync.
    assert.equal(manifest.provider, 'opengame-kits');
    assert.equal(manifest.license, 'Apache-2.0');
    assert.equal(manifest.assets[0].reviewedBy, 'catalog-reviewer');
    assert.equal(manifest.assets[0].notes, 'hand-added entry metadata must survive sync');

    // Remove the unbuilt WIP blueprint so full catalog check passes.
    fs.rmSync(path.join(propsRoot, 'blueprints', 'environment', 'wip_unbuilt.forma'));
    const checkRes = runCheck({ 'props-root': propsRoot });
    assert.equal(checkRes.ok, true, checkRes.issues.join('\n'));

    // A full sync must preserve the same custom metadata as a scoped --id sync.
    const fullManifest = runSync({ 'props-root': propsRoot });
    assert.equal(fullManifest.count, 1);
    assert.equal(fullManifest.provider, 'opengame-kits');
    assert.equal(fullManifest.license, 'Apache-2.0');
    assert.equal(fullManifest.assets[0].reviewedBy, 'catalog-reviewer');
    const checkAfterFullSync = runCheck({ 'props-root': propsRoot });
    assert.equal(checkAfterFullSync.ok, true, checkAfterFullSync.issues.join('\n'));

    // Parameter metadata drift (range and name) must fail check, not only a count mismatch.
    const syncedManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.ok(Array.isArray(syncedManifest.assets[0].params) && syncedManifest.assets[0].params.length > 0);
    const rangeDrift = structuredClone(syncedManifest);
    rangeDrift.assets[0].params[0].range = '9.90..9.90';
    fs.writeFileSync(manifestPath, JSON.stringify(rangeDrift, null, 2), 'utf8');
    const rangeDriftCheck = runCheck({ 'props-root': propsRoot });
    assert.equal(rangeDriftCheck.ok, false);
    assert.ok(
      rangeDriftCheck.issues.some(i => i.includes('params differ') && i.includes('range') && i.includes('9.90..9.90')),
      rangeDriftCheck.issues.join('\n'),
    );

    const nameDrift = structuredClone(syncedManifest);
    nameDrift.assets[0].params[0].name = 'renamed_param';
    fs.writeFileSync(manifestPath, JSON.stringify(nameDrift, null, 2), 'utf8');
    const nameDriftCheck = runCheck({ 'props-root': propsRoot });
    assert.equal(nameDriftCheck.ok, false);
    assert.ok(
      nameDriftCheck.issues.some(i => i.includes('params differ') && i.includes('renamed_param')),
      nameDriftCheck.issues.join('\n'),
    );

    fs.writeFileSync(manifestPath, JSON.stringify(syncedManifest, null, 2), 'utf8');
    const restoredCheck = runCheck({ 'props-root': propsRoot });
    assert.equal(restoredCheck.ok, true, restoredCheck.issues.join('\n'));

    // Negative contract checks: undeclared movable node, external URI, and unnamed material.
    const glbBuf = fs.readFileSync(glbDst);
    const badMovable = validateGlbContract(glbBuf, { movableNodes: ['nonexistent_part'] });
    assert.ok(badMovable.errors.some(e => e.includes('nonexistent_part')));

    const withExternalUri = patchGlbJson(glbBuf, doc => {
      doc.images = [{ uri: 'https://evil.example/tex.png' }];
    });
    const badUri = validateGlbContract(withExternalUri, { movableNodes: ['turret_head'] });
    assert.ok(badUri.errors.some(e => e.includes('external URIs not allowed')));

    // Embedded data: URIs are self-contained and must not be reported as external references.
    const withDataUri = patchGlbJson(glbBuf, doc => {
      doc.images = [
        { uri: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==' },
        { uri: 'DATA:application/octet-stream;base64,AAAA' },
      ];
    });
    const dataUriReport = validateGlbContract(withDataUri, { movableNodes: ['turret_head'] });
    assert.equal(
      dataUriReport.errors.some(e => e.includes('external URIs not allowed')),
      false,
      dataUriReport.errors.join('; '),
    );

    // Long external URIs must be truncated in the error message.
    const longUri = `https://evil.example/${'a'.repeat(200)}.png`;
    const withLongUri = patchGlbJson(glbBuf, doc => {
      doc.images = [{ uri: longUri }];
    });
    const longUriIssue = validateGlbContract(withLongUri, { movableNodes: ['turret_head'] })
      .errors.find(e => e.includes('external URIs not allowed'));
    assert.ok(longUriIssue, 'long external URI must still fail the contract');
    assert.ok(longUriIssue.includes('...'));
    assert.equal(longUriIssue.includes(longUri), false);
    assert.ok(longUriIssue.length < 400, longUriIssue);

    const withUnnamedMat = patchGlbJson(glbBuf, doc => {
      doc.materials.push({ pbrMetallicRoughness: {} });
    });
    const badMat = validateGlbContract(withUnnamedMat, { movableNodes: ['turret_head'] });
    assert.ok(badMat.errors.some(e => e.includes('unnamed material')));

    // Dangling directory symlink inside blueprints/ must be rejected by init.
    fs.symlinkSync(path.join(tmpRoot, 'does-not-exist'), path.join(propsRoot, 'blueprints', 'evil_link'));
    assert.throws(
      () => runInit({ 'props-root': propsRoot, category: 'evil_link', name: 'x', title: 'X' }),
      /Refusing symbolic link/,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
