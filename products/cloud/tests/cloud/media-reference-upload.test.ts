import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import sharp from 'sharp';
import { classifyPilotMediaFailure } from '../../gateway/cloud/pilot/media-tracking-errors.ts';
import { OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES } from '../../shared/asset-limits.ts';
import type { Model } from '../../shared/gateway.ts';
import { isCloudError } from '../../src/contracts/errors.ts';
import {
  extractInvalidInputTrackingFields,
  runMediaGenerationPreflight,
  validateReferenceSizesWithGuidance,
} from '../../src/services/media-preflight-guidance.ts';
import { GatewayError } from '../../src/services/model-gateway.ts';
import { OpenDesignModelGateway } from '../../src/services/opendesign-adapter.ts';
import {
  computeCloudPerReferenceBudget,
  prepareCloudMediaReferenceForUpload,
} from '../../src/workers/media-reference-upload.ts';

async function makeSyntheticPng(width: number, height: number, alpha: boolean): Promise<Buffer> {
  const channels = alpha ? 4 : 3;
  const raw = Buffer.allocUnsafe(width * height * channels);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 7 + y * 3) & 0xff;
      raw[idx + 1] = (x * 5 + y * 11) & 0xff;
      raw[idx + 2] = ((x ^ y) * 13) & 0xff;
      if (alpha) raw[idx + 3] = ((x + y) & 1) === 0 ? 255 : 180;
    }
  }
  return sharp(raw, { raw: { width, height, channels } }).png({ compressionLevel: 0 }).toBuffer();
}

describe('Cloud Media Reference Upload Adaptation & 30 MiB Limit Alignment', () => {
  it('passes AMR-native images within the soft budget through untouched', async () => {
    const smallPng = await makeSyntheticPng(32, 32, false);
    const result = await prepareCloudMediaReferenceForUpload({
      bytes: smallPng,
      mimeType: 'image/png',
    });
    assert.equal(result.compressed, false);
    assert.equal(result.mimeType, 'image/png');
    assert.equal(result.bytes, smallPng);
  });

  it('compresses oversized opaque and alpha raster images below the soft budget via Sharp', async () => {
    const opaquePng = await makeSyntheticPng(1024, 1024, false);
    assert.ok(opaquePng.byteLength > 1_000_000, `expected >1MB uncompressed PNG, got ${opaquePng.byteLength}`);
    const opaqueAdapted = await prepareCloudMediaReferenceForUpload({
      bytes: opaquePng,
      mimeType: 'image/png',
      softBudgetBytes: 250_000,
      maxBytes: 500_000,
    });
    assert.equal(opaqueAdapted.compressed, true);
    assert.ok(opaqueAdapted.bytes.byteLength <= 250_000, `expected <=250KB, got ${opaqueAdapted.bytes.byteLength}`);
    assert.ok(opaqueAdapted.mimeType === 'image/webp' || opaqueAdapted.mimeType === 'image/jpeg');

    const alphaPng = await makeSyntheticPng(1024, 1024, true);
    assert.ok(alphaPng.byteLength > 1_000_000, `expected >1MB uncompressed RGBA PNG, got ${alphaPng.byteLength}`);
    const alphaAdapted = await prepareCloudMediaReferenceForUpload({
      bytes: alphaPng,
      mimeType: 'image/png',
      softBudgetBytes: 350_000,
      maxBytes: 600_000,
    });
    assert.equal(alphaAdapted.compressed, true);
    assert.equal(alphaAdapted.mimeType, 'image/webp');
    assert.ok(alphaAdapted.bytes.byteLength <= 350_000, `expected <=350KB, got ${alphaAdapted.bytes.byteLength}`);
    const meta = await sharp(alphaAdapted.bytes).metadata();
    assert.equal(meta.hasAlpha, true);
  });

  it('adapts a real 20–30 MiB source and retains its alpha channel', async () => {
    const source = await makeSyntheticPng(2560, 2160, true);
    assert.ok(source.length > 20 * 1024 * 1024 && source.length <= OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES);
    const upload = await prepareCloudMediaReferenceForUpload({ bytes: source, mimeType: 'image/png' });
    assert.equal(upload.mimeType, 'image/webp');
    assert.ok(upload.bytes.length <= computeCloudPerReferenceBudget(1));
    assert.equal((await sharp(upload.bytes).metadata()).hasAlpha, true);
  });

  it('enforces the source cap even when the upload budget is larger', async () => {
    const bytes = Buffer.alloc(OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES + 1);
    for (const maxBytes of [undefined, bytes.length + 1]) {
      await assert.rejects(
        prepareCloudMediaReferenceForUpload({ bytes, mimeType: 'image/png', maxBytes }),
        (error: unknown) => error instanceof GatewayError && error.code === 'asset_too_large' && error.status === 413,
      );
    }
  });

  it('fails open for undecodable buffers within maxBytes and throws asset_too_large above maxBytes', async () => {
    await assert.rejects(
      prepareCloudMediaReferenceForUpload({ bytes: Buffer.alloc(64), mimeType: 'image/tiff' }),
      (error: unknown) => error instanceof GatewayError && error.code === 'unsupported_media_type',
    );
    const fakeUnderCap = Buffer.alloc(64, 0x41);
    const ok = await prepareCloudMediaReferenceForUpload({
      bytes: fakeUnderCap,
      mimeType: 'image/png',
      softBudgetBytes: 32,
      maxBytes: 128,
    });
    assert.equal(ok.compressed, false);
    assert.equal(ok.bytes, fakeUnderCap);

    await assert.rejects(
      () =>
        prepareCloudMediaReferenceForUpload({
          bytes: Buffer.alloc(256, 0x41),
          mimeType: 'image/png',
          softBudgetBytes: 32,
          maxBytes: 128,
        }),
      (err: unknown) => err instanceof GatewayError && err.code === 'asset_too_large' && err.status === 400,
    );
  });

  it('computes per-reference budgets matching 8 MiB/image and 32 MiB/job with a 2 MiB floor', () => {
    assert.equal(computeCloudPerReferenceBudget(1), 8 * 1024 * 1024);
    assert.equal(computeCloudPerReferenceBudget(4), 8 * 1024 * 1024);
    assert.equal(computeCloudPerReferenceBudget(8), 4 * 1024 * 1024);
    assert.equal(computeCloudPerReferenceBudget(20), 2 * 1024 * 1024);
  });

  it('OpenDesignModelGateway.uploadReference defaults to 30 MiB (accepts 21 MiB, rejects 31 MiB)', async () => {
    let sawSizeBytes = 0;
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.opendesign.test',
      linkUrl: 'https://link.opendesign.test',
      internalToken: 'test-token',
      fetcher: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/media/uploads')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { size_bytes: number };
          sawSizeBytes = parsed.size_bytes;
          return new Response(
            JSON.stringify({ asset_id: 'od_ref_21mib', upload_url: 'https://storage.opendesign.test/put' }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        if (url === 'https://storage.opendesign.test/put') {
          return new Response('', { status: 200 });
        }
        if (url.endsWith('/media/uploads/od_ref_21mib/commit')) {
          return new Response(JSON.stringify({ status: 'ready' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('not found', { status: 404 });
      },
    });

    const bytes21MiB = Buffer.alloc(21 * 1024 * 1024, 0x22);
    const uploaded = await gateway.uploadReference(
      { workspaceId: 'ws-1', idempotencyKey: 'idem-21' },
      { bytes: bytes21MiB, mimeType: 'image/png', idempotencyKey: 'idem-21' },
    );
    assert.equal(uploaded.remoteAssetId, 'od_ref_21mib');
    assert.equal(sawSizeBytes, 21 * 1024 * 1024);

    const bytesOver30MiB = Buffer.alloc(OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES + 1, 0x33);
    await assert.rejects(
      () =>
        gateway.uploadReference(
          { workspaceId: 'ws-1', idempotencyKey: 'idem-31' },
          { bytes: bytesOver30MiB, mimeType: 'image/png', idempotencyKey: 'idem-31' },
        ),
      (err: unknown) => err instanceof GatewayError && err.code === 'asset_too_large' && err.status === 400,
    );
  });
});

describe('Synchronous Preflight Reference Size Validation & Tracking Fields', () => {
  const imageModel: Model = {
    id: 'opendesign:seedream-5.0-flash',
    provider: 'opendesign',
    modelId: 'seedream-5.0-flash',
    label: 'Seedream 5.0 Flash',
    modality: 'image',
    mode: 'text-to-image',
    source: 'live',
    maxInputImages: 4,
  };

  it('allows image references up to 30 MiB and synchronously rejects >30 MiB with HTTP 413 ASSET_TOO_LARGE', () => {
    assert.doesNotThrow(() =>
      validateReferenceSizesWithGuidance({
        resolvedRefs: [{ assetId: 'asset-30m', modality: 'image', sizeBytes: OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES }],
      }),
    );

    assert.throws(
      () =>
        runMediaGenerationPreflight({
          modelForValidation: imageModel,
          matchedCatalogModel: imageModel,
          catalogModels: [imageModel],
          parameters: {},
          prompt: 'edit this photo',
          resolvedRefs: [
            {
              assetId: 'asset-35m',
              modality: 'image',
              sizeBytes: OPEN_DESIGN_MAX_SOURCE_REFERENCE_BYTES + 1024,
            },
          ],
        }),
      (err: unknown) => {
        assert.ok(isCloudError(err));
        assert.equal(err.code, 'ASSET_TOO_LARGE');
        assert.equal(err.status, 413);
        assert.equal(err.details?.errorCode, 'asset_too_large');
        assert.equal(err.details?.invalidField, 'references');
        assert.equal(err.details?.errorReason, 'reference_exceeds_max_bytes');
        return true;
      },
    );

    assert.deepEqual(extractInvalidInputTrackingFields('asset_too_large'), {
      errorCode: 'asset_too_large',
      invalidField: 'references',
      errorReason: 'reference_exceeds_max_bytes',
    });
  });
});

describe('Pilot Media Error Classification Parity (No False unknown_error/product Fallthrough)', () => {
  it('classifies billing, quota, entitlement, validation, and auth/infra codes explicitly', () => {
    for (const text of [
      'Parameter validation failed: quality: unsupported value',
      'output: does not match any allowed combination in schema.',
      'output: unpublished output profile',
      "Resolution '3K' is not supported for aspect_ratio '3:2'",
      'Model "gpt-image-2.6-flare" does not support capability "shot-image" with 1 reference image(s).',
    ]) {
      assert.equal(classifyPilotMediaFailure(null, text).failureCode, 'invalid_input', text);
    }
    for (const code of ['billing_past_due', 'quota_exceeded', 'payment_required', 'insufficient_credits']) {
      const res = classifyPilotMediaFailure({ errorCode: code }, '');
      assert.equal(res.failureCode, 'insufficient_balance', `code=${code}`);
      assert.equal(res.failureCategory, 'user', `code=${code}`);
    }
    assert.equal(classifyPilotMediaFailure({ httpStatus: 402 }, '').failureCategory, 'user');

    for (const code of ['tier_model_not_entitled', 'signup_grant_restricted', 'plan_not_entitled', 'plan_required', 'upgrade_required']) {
      const res = classifyPilotMediaFailure({ errorCode: code }, '');
      assert.equal(res.failureCode, 'entitlement_required', `code=${code}`);
      assert.equal(res.failureCategory, 'user', `code=${code}`);
    }

    for (const code of ['asset_too_large', 'reference_too_large', 'unsupported_media_type', 'reference_invalid_format']) {
      const res = classifyPilotMediaFailure({ errorCode: code }, '');
      assert.equal(res.failureStage, 'validation', `code=${code}`);
      assert.equal(res.failureCode, 'invalid_input', `code=${code}`);
      assert.equal(res.failureCategory, 'product', `code=${code}`);
    }

    for (const code of ['unauthorized', 'unauthenticated', 'forbidden_api_key', 'database_unavailable']) {
      const res = classifyPilotMediaFailure({ errorCode: code }, '');
      assert.equal(res.failureCode, 'internal_error', `code=${code}`);
      assert.equal(res.failureCategory, 'infra', `code=${code}`);
    }
    assert.equal(classifyPilotMediaFailure({ httpStatus: 401 }, '').failureCategory, 'infra');
  });
});

it('uses the same live edit limits for the cloud adapter and the desktop catalog', async () => {
  const { parseOpenDesignMediaCatalog } = await import('../../gateway/opendesign.ts');
  for (const [published, expected] of [[undefined, 16], [0, 0], [1, 1], [6, 6]] as const) {
    const rows = [{
      model: 'gpt-image-2.6-flare', kind: 'image',
      capabilities: { edits: true, max_input_images: published },
    }];
    const gateway = new OpenDesignModelGateway({
      apiUrl: 'https://api.opendesign.test', linkUrl: 'https://link.opendesign.test',
      internalToken: 'test-token', fetcher: async () => Response.json({ models: rows }),
    });
    const [cloud] = await gateway.listMediaModels({ workspaceId: 'ws-1' });
    const [desktop] = parseOpenDesignMediaCatalog(rows, 'opendesign');
    for (const model of [cloud, desktop]) {
      assert.equal(model.supportsImageReference, expected > 0);
      assert.equal(model.maxInputImages, expected);
    }
  }
});
