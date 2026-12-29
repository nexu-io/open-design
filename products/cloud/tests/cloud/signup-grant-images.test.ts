import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseSignupGrantUsage, signupGrantSupportsImage, signupImageParameters } from '../../shared/signup-grant.ts';

function parseModel(fields: Record<string, unknown>) {
  return parseSignupGrantUsage({
    enabled: true, status: 'active', balanceUsd: '1', expiresAt: null, defaultImageModelId: 'test',
    models: [{ publicModelId: 'test', requestKind: 'image_generations', ...fields }],
  })?.models[0];
}

it('requires explicit image input support and applies the single input and output phase limits', () => {
  const legacy = parseModel({})!;
  assert.ok(signupGrantSupportsImage(legacy, 0));
  assert.equal(signupGrantSupportsImage(legacy, 1), false);
  const rule = parseModel({ imageToImage: true, textToImage: false, maxInputImages: 3, maxOutputImages: 2 })!;
  assert.deepEqual(signupImageParameters(rule, {}, false, 1), {});
  assert.equal(signupImageParameters(rule, {}, false), undefined);
  assert.equal(signupGrantSupportsImage(rule, 2), false);
  assert.equal(signupGrantSupportsImage(rule, 1, 2), false);
  for (const input of [{ images: [] }, { images: 'ref' }, { n: 2 }, { num_images: 2 }]) {
    assert.equal(signupImageParameters(rule, input, false, 1), undefined);
  }
  for (const fields of [{ maxInputImages: 1 }, { imageToImage: true }, { ...rule, maxOutputImages: 0 }]) {
    assert.equal(signupGrantSupportsImage(parseModel(fields)!, 1), false);
  }
});

it('discards malformed signup image capabilities', () => {
  for (const fields of [{ imageToImage: 'true' }, { textToImage: 1 }, { maxInputImages: -1 }, { maxOutputImages: 1.5 }]) {
    assert.equal(parseModel(fields), undefined);
  }
});

it('checks the merged model defaults for hidden references and multiple outputs', async () => {
  const { runMediaGenerationPreflight } = await import('../../src/services/media-preflight-guidance.ts');
  for (const defaults of [{ images: ['untrusted'] }, { n: 2 }]) {
    const model = {
      id: 'opendesign:test', provider: 'opendesign', modelId: 'test', label: 'Test',
      modality: 'image', mode: 'text-to-image', source: 'live', defaults,
    } as const;
    assert.throws(() => runMediaGenerationPreflight({
      modelForValidation: model, matchedCatalogModel: model, catalogModels: [model],
      parameters: {}, prompt: 'A flower', resolvedRefs: [], requireSignupGrant: true,
      signup: { rule: parseModel({})!, consoleUrl: 'https://example.test' },
    }), /Signup credit requires one output/);
  }
});

it('limits a grant-only reference model to a verified grant at preflight', async () => {
  const { runMediaGenerationPreflight } = await import('../../src/services/media-preflight-guidance.ts');
  const { normalizeCapabilities } = await import('../../src/services/opendesign-media-capabilities.ts');
  const { modelReferenceLimit } = await import('../../shared/gateway.ts');
  const model = {
    id: 'opendesign:test', provider: 'opendesign', modelId: 'test', label: 'Test',
    modality: 'image', mode: 'text-to-image', source: 'live',
    ...normalizeCapabilities({ kind: 'image', capabilities: { edits: false, max_input_images: 1 },
      signup_grant_options: { image_to_image: true, max_input_images: 1 } }),
  } as const;
  const request = {
    modelForValidation: model, matchedCatalogModel: model, catalogModels: [model],
    parameters: {}, prompt: 'Keep the flower', resolvedRefs: [{}],
  };
  const signup = { rule: parseModel({ imageToImage: true, maxInputImages: 1 })!, consoleUrl: 'https://example.test' };
  assert.equal(modelReferenceLimit(model), 0);
  for (const input of [request, { ...request, signup }, { ...request, requireSignupGrant: true }]) {
    assert.throws(() => runMediaGenerationPreflight(input), { code: 'INVALID_ARGUMENT' });
  }
  assert.doesNotThrow(() => runMediaGenerationPreflight({ ...request, requireSignupGrant: true, signup }));
});

it('rejects grant-only text-to-image without verified funding before enqueue', async () => {
  const { runMediaGenerationPreflight } = await import('../../src/services/media-preflight-guidance.ts');
  const model = {
    id: 'opendesign:test', provider: 'opendesign', modelId: 'test', label: 'Test',
    modality: 'image', mode: 'text-to-image', source: 'live', imageAccess: 'grant',
  } as const;
  const request = {
    modelForValidation: model, matchedCatalogModel: model, catalogModels: [model],
    parameters: {}, prompt: 'A flower', resolvedRefs: [],
  };
  const signup = { rule: parseModel({})!, consoleUrl: 'https://example.test' };
  for (const input of [request, { ...request, signup }, { ...request, requireSignupGrant: true }]) {
    assert.throws(() => runMediaGenerationPreflight(input), { code: 'FORBIDDEN' });
  }
  assert.doesNotThrow(() => runMediaGenerationPreflight({ ...request, requireSignupGrant: true, signup }));
});
