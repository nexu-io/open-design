import { companionPath } from './formats';

const megabyte = 1024 ** 2;
export const gltfGuidance = 'Use uncompressed glTF with its local buffers and textures.';

export async function resolveGltfResources(bytes, modelPath, read, store) {
  const json = JSON.parse(new TextDecoder().decode(bytes));
  const resources = [...json.buffers ?? [], ...json.images ?? []];
  if (resources.length > 256 || json.extensionsUsed?.some(name => /draco|meshopt|basisu/i.test(name))) throw new Error(gltfGuidance);
  if (json.accessors?.some(accessor => !Number.isSafeInteger(accessor.count) || accessor.count < 0 || accessor.count > 4_000_000)) throw new Error(gltfGuidance);
  let budget = 96 * megabyte - bytes.byteLength;
  const resolved = new Map();
  for (const resource of resources) {
    const uri = resource.uri;
    if (uri === undefined) continue;
    if (typeof uri !== 'string') throw new Error(gltfGuidance);
    if (/^data:(?:application\/(?:octet-stream|gltf-buffer)|image\/(?:png|jpeg|webp|avif));base64,[\da-z+/=]*$/i.test(uri)) continue;
    if (!resolved.has(uri)) {
      const path = companionPath(modelPath, uri);
      const blob = await read(path, Math.min(budget, 48 * megabyte));
      budget -= blob.size;
      resolved.set(uri, store(path, blob));
    }
    resource.uri = resolved.get(uri);
  }
  return json;
}
