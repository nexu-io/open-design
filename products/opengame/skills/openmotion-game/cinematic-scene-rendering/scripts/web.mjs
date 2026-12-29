/** Build a standalone, self-hosted Three.js page from an embedded glTF binary. */
import { statSync } from 'node:fs';
import { copyFile, mkdir, open, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const skill = fileURLToPath(new URL('../', import.meta.url));
const { values } = parseArgs({ options: {
  demo: { type: 'boolean' }, source: { type: 'string' }, out: { type: 'string' },
  environment: { type: 'string' }, title: { type: 'string' }
} });
if (Boolean(values.demo) === Boolean(values.source) || !values.out) {
  throw new Error('Use --demo or --source model.glb, and --out NEW_DIRECTORY');
}
const model = values.demo ? path.join(skill, 'assets/canister.glb') : path.resolve(values.source);
const output = path.resolve(values.out);
const input = await open(model, 'r');
try {
  const header = Buffer.alloc(20);
  const { bytesRead } = await input.read(header, 0, 20, 0);
  const size = (await input.stat()).size;
  if (bytesRead !== 20 || header.toString('ascii', 0, 4) !== 'glTF' || header.readUInt32LE(4) !== 2 ||
      header.readUInt32LE(8) !== size || header.toString('ascii', 16, 20) !== 'JSON') {
    throw new Error('Expected a glTF 2.0 binary (.glb)');
  }
  const length = header.readUInt32LE(12);
  if (length > size - 20) throw new Error('Incomplete GLB JSON chunk');
  const metadata = Buffer.alloc(length);
  const bytes = await input.read(metadata, 0, length, 20);
  if (bytes.bytesRead !== length) throw new Error('Incomplete GLB JSON chunk');
  const json = JSON.parse(metadata.toString('utf8'));
  const external = [...(json.buffers ?? []), ...(json.images ?? [])].find(x => x.uri && !x.uri.startsWith('data:'));
  if (external) throw new Error('Embed external textures and buffers in the GLB before export');
  const codecs = ['KHR_draco_mesh_compression', 'KHR_texture_basisu', 'EXT_meshopt_compression', 'KHR_meshopt_compression'];
  if (json.extensionsRequired?.some(name => codecs.includes(name))) throw new Error('Export an uncompressed GLB for this viewer');
} finally {
  await input.close();
}

const sibling = model.slice(0, -path.extname(model).length) + '.world.hdr';
const candidate = values.environment || sibling;
const environment = statSync(candidate, { throwIfNoEntry: false })?.isFile() ? candidate : null;
if (values.environment && (!environment || !/\.hdr$/i.test(environment))) {
  throw new Error('Use a local equirectangular Radiance .hdr environment');
}
let entry;
try {
  entry = import.meta.resolve('three');
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  throw new Error('Install three@0.183.2 in the skill folder or a parent before building the viewer', { cause: error });
}
const three = fileURLToPath(new URL('../', entry));
const version = JSON.parse(await readFile(path.join(three, 'package.json'), 'utf8')).version;
if (version !== '0.183.2') throw new Error('Install three@0.183.2 alongside the skill');
const modules = ['controls/OrbitControls', 'environments/RoomEnvironment', 'lights/RectAreaLightUniformsLib',
  'lights/RectAreaLightTexturesLib', 'loaders/GLTFLoader', 'loaders/HDRLoader', 'utils/BufferGeometryUtils', 'utils/SkeletonUtils'];
const files = ['build/three.module.min.js', 'build/three.core.min.js', 'LICENSE',
  ...modules.map(name => 'examples/jsm/' + name + '.js')];
await mkdir(path.dirname(output), { recursive: true });
await mkdir(output); // Claim a new directory before writing any files.
try {
  for (const file of files) {
    const destination = path.join(output, 'vendor', file);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(three, file), destination);
  }
  await copyFile(model, path.join(output, 'scene.glb'));
  await copyFile(path.join(skill, 'web/viewer.mjs'), path.join(output, 'viewer.mjs'));
  if (environment) await copyFile(environment, path.join(output, 'environment.hdr'));
  const title = values.title || (values.demo ? 'Enamel and brass' : path.parse(model).name);
  const escapedTitle = title.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const html = await readFile(path.join(skill, 'web/index.html'), 'utf8');
  await writeFile(path.join(output, 'index.html'), html.replace('Scene study', () => escapedTitle));
  await writeFile(path.join(output, 'settings.json'), JSON.stringify({ environment: Boolean(environment), worldBackground: Boolean(environment && !values.environment) }));
} catch (error) {
  await rm(output, { recursive: true, force: true });
  throw error;
}
console.log('Static viewer created in ' + output);
