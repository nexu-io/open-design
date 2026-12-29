import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { normalizeCapabilities } from '../../src/services/opendesign-media-capabilities.ts';

for (const [grant, capability, allowed] of [
  [1, undefined, true], [3, 1, true], [2, 8, true], [0, 1, false], [1, 0, false],
  [1, -1, false], [2, 0.5, false], ['1', 1, false], [1, null, false], [undefined, 2, false],
] as const) {
  it(`normalizes grant reference count ${grant} with native limit ${capability}`, () => {
    const result = normalizeCapabilities({
      kind: 'image', capabilities: { edits: false, max_input_images: capability },
      signup_grant_options: { image_to_image: true, max_input_images: grant },
    });
    assert.equal(Boolean(result.supportsSignupGrantReference), allowed);
    assert.equal(result.supportsImageReference, false);
  });
}
