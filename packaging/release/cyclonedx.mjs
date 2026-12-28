import assert from 'node:assert/strict';

// Closed subset of CycloneDX 1.6 used by sbom.mjs. Reject extra fields,
// including nested components and external references. See OPERATIONS.md.
function record(value, required, optional = []) {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Expected CycloneDX object');
  for (const key of required) assert(Object.hasOwn(value, key), 'Missing CycloneDX ' + key);
  for (const key of Object.keys(value)) assert(required.includes(key) || optional.includes(key),
    'Unexpected CycloneDX field');
}

function text(value) {
  assert(typeof value === 'string' && value.trim().length, 'Expected nonempty CycloneDX text');
}

function component(item) {
  record(item, ['type', 'name', 'bom-ref'], ['version', 'scope', 'hashes', 'purl', 'properties', 'licenses']);
  assert(['application', 'library', 'file'].includes(item.type), 'Unexpected CycloneDX component type');
  text(item.name);
  text(item['bom-ref']);
  if ('version' in item) {
    text(item.version);
    assert(item.version.length <= 1024);
  }
  if ('scope' in item) assert(['required', 'excluded'].includes(item.scope));
  if ('purl' in item) text(item.purl);
  if ('hashes' in item) {
    assert(Array.isArray(item.hashes));
    for (const entry of item.hashes) {
      record(entry, ['alg', 'content']);
      assert(['SHA-256', 'SHA-512'].includes(entry.alg));
      text(entry.content);
      assert(/^[a-f0-9]+$/.test(entry.content) && entry.content.length === (entry.alg === 'SHA-256' ? 64 : 128));
    }
  }
  if ('properties' in item) {
    assert(Array.isArray(item.properties));
    for (const property of item.properties) {
      record(property, ['name', 'value']);
      text(property.name);
      text(property.value);
    }
  }
  if ('licenses' in item) {
    assert(Array.isArray(item.licenses));
    for (const choice of item.licenses) {
      record(choice, ['license']);
      record(choice.license, ['name']);
      text(choice.license.name);
    }
  }
}

export function checkStructure(bom) {
  record(bom, ['bomFormat', 'specVersion', 'serialNumber', 'version', 'metadata', 'components', 'dependencies']);
  assert.equal(bom.bomFormat, 'CycloneDX');
  assert.equal(bom.specVersion, '1.6');
  assert.match(bom.serialNumber, /^urn:uuid:[a-f0-9]{8}-[a-f0-9]{4}-8[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
  assert.equal(bom.version, 1);
  record(bom.metadata, ['component']);
  component(bom.metadata.component);
  assert(Array.isArray(bom.components) && Array.isArray(bom.dependencies));
  for (const item of bom.components) component(item);
  for (const edge of bom.dependencies) {
    record(edge, ['ref', 'dependsOn']);
    text(edge.ref);
    assert(Array.isArray(edge.dependsOn));
    edge.dependsOn.forEach(text);
    assert.equal(new Set(edge.dependsOn).size, edge.dependsOn.length);
  }
}
