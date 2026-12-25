import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readBack } from './read-back.mjs';

const repo = 'nexu-io/open-design';
const api = 'https://api.github.com/repos/' + repo;
const hex = data => createHash('sha256').update(data).digest('hex');

// Trust the signing job outputs, never digests obtained from the same public
// endpoint as the download. A changed tag or inventory invalidates the run.
export async function publicAssets({ plan, signed, id, sha, sumsId }, read = readBack) {
  assert(Number.isSafeInteger(id) && id > 0 && /^[a-f0-9]{40}$/.test(sha));
  const json = async path => JSON.parse(await read(api + path, { maxBytes: 1024 * 1024 }));
  const release = await json('/releases/tags/' + plan.tag);
  assert.equal(release.id, id);
  assert.equal(release.tag_name, plan.tag);
  assert.equal(release.draft, false);
  assert.equal(release.prerelease, true);
  let { object } = await json('/git/ref/tags/' + plan.tag);
  if (object.type === 'tag') {
    assert.match(object.sha, /^[a-f0-9]{40}$/);
    ({ object } = await json('/git/tags/' + object.sha));
  }
  assert.deepEqual([object.type, object.sha], ['commit', sha]);
  const files = plan.files.map(({ slot, name }) => {
    const file = signed[slot];
    assert.equal(file.name, name);
    return file;
  });
  const sums = files.map(f => f.hash + '  ' + f.name + '\n').join('');
  files.push({ name: 'SHA256SUMS', size: Buffer.byteLength(sums), hash: hex(sums), id: sumsId });
  assert.equal(release.assets.length, files.length);
  for (const file of files) {
    const asset = release.assets.find(a => a.name === file.name);
    assert(asset && Number.isSafeInteger(file.id) && file.id > 0 && asset.id === file.id &&
      asset.state === 'uploaded' && asset.size === file.size && Number.isSafeInteger(file.size) &&
      file.size > 0 && file.size < 2 ** 31 && /^[a-f0-9]{64}$/.test(file.hash) &&
      asset.digest === 'sha256:' + file.hash, 'Public inventory mismatch for ' + file.name);
  }
  return async name => {
    const file = files.find(f => f.name === name);
    assert(file, 'Unknown public asset');
    return read('https://github.com/' + repo + '/releases/download/' + plan.tag + '/' + name,
      { maxBytes: file.size, size: file.size, sha256: file.hash });
  };
}
