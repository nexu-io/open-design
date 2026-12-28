import test from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeStandardPng,
  encodeRgbaPng,
  ensureTransparentBackgroundFallback,
  shouldAttemptTransparentBackgroundFallback,
} from '../gateway/transparent-background-fallback.ts';
import type { GenerationJob } from '../shared/gateway.ts';

function makeJob(overrides: Partial<Pick<GenerationJob, 'modality' | 'capabilityId' | 'parameters' | 'model'>> = {}) {
  return {
    modality: 'image' as const,
    capabilityId: 'remove-background',
    parameters: { background: 'transparent' },
    model: {
      id: 'account:gpt-image-2.6-sunburst',
      provider: 'account',
      modelId: 'gpt-image-2.6-sunburst',
      label: 'GPT Image 2.6 Sunburst',
      modality: 'image' as const,
      mode: 'text-to-image' as const,
      source: 'live' as const,
    },
    ...overrides,
  };
}

function createSolidCanvas(width: number, height: number, r: number, g: number, b: number, a = 255): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = r;
    rgba[i + 1] = g;
    rgba[i + 2] = b;
    rgba[i + 3] = a;
  }
  return rgba;
}

function paintRect(rgba: Uint8Array, width: number, x0: number, y0: number, x1: number, y1: number, r: number, g: number, b: number, a = 255) {
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const off = (y * width + x) * 4;
      rgba[off] = r;
      rgba[off + 1] = g;
      rgba[off + 2] = b;
      rgba[off + 3] = a;
    }
  }
}

function alphaAt(rgba: Uint8Array, width: number, x: number, y: number): number {
  return rgba[(y * width + x) * 4 + 3];
}

test('shouldAttemptTransparentBackgroundFallback scopes strictly to OpenDesign transparent/remove-background image jobs', () => {
  assert.equal(shouldAttemptTransparentBackgroundFallback(makeJob()), true);
  assert.equal(shouldAttemptTransparentBackgroundFallback(makeJob({
    capabilityId: undefined,
    parameters: { background: 'transparent' },
    model: { ...makeJob().model, id: 'opendesign:gpt-image-2.6-flare', provider: 'opendesign' },
  })), true);
  assert.equal(shouldAttemptTransparentBackgroundFallback(makeJob({
    capabilityId: 'remove-background',
    parameters: {},
  })), true);
  assert.equal(shouldAttemptTransparentBackgroundFallback(makeJob({
    capabilityId: 'image-edit',
    parameters: {},
  })), false);
  assert.equal(shouldAttemptTransparentBackgroundFallback(makeJob({
    model: { ...makeJob().model, id: 'openai:gpt-image-1', provider: 'openai' },
  })), false);
  assert.equal(shouldAttemptTransparentBackgroundFallback(makeJob({ modality: 'video' })), false);
});

test('self-disables and returns original bytes untouched when PNG already has native transparency', async () => {
  const rgba = createSolidCanvas(32, 32, 0, 0, 0, 0);
  paintRect(rgba, 32, 8, 8, 24, 24, 210, 60, 40, 255);
  const input = encodeRgbaPng(32, 32, rgba);

  const output = await ensureTransparentBackgroundFallback(makeJob(), input);
  assert.equal(output, input, 'native transparent PNG must be returned byte-for-byte untouched');
});

test('strips uniform solid white outer backdrop while preserving interior white subject highlights and feathering edges', async () => {
  const width = 40, height = 40;
  const rgba = createSolidCanvas(width, height, 255, 255, 255, 255);
  // Draw a dark-blue object in the center with a 1px anti-aliased fringe and an interior pure-white highlight.
  paintRect(rgba, width, 9, 9, 31, 31, 220, 225, 235, 255); // soft edge ring (~44 dist from white)
  paintRect(rgba, width, 10, 10, 30, 30, 30, 60, 180, 255); // main subject
  paintRect(rgba, width, 16, 16, 24, 24, 255, 255, 255, 255); // interior white highlight (must stay opaque!)
  const input = encodeRgbaPng(width, height, rgba);

  const output = await ensureTransparentBackgroundFallback(makeJob(), input);
  assert.notEqual(output, input);
  const decoded = decodeStandardPng(output)!;
  assert.ok(decoded, 'output must be a valid RGBA PNG');
  assert.equal(decoded.width, width);
  assert.equal(decoded.height, height);

  // Outer corners must be fully transparent.
  assert.equal(alphaAt(decoded.rgba, width, 0, 0), 0);
  assert.equal(alphaAt(decoded.rgba, width, 39, 39), 0);
  // Anti-aliased border ring should be semi-transparent (feathered).
  const fringeAlpha = alphaAt(decoded.rgba, width, 9, 20);
  assert.ok(fringeAlpha > 0 && fringeAlpha < 255, `expected semi-transparent fringe, got alpha=${fringeAlpha}`);
  // Main subject and interior white highlight must remain completely opaque.
  assert.equal(alphaAt(decoded.rgba, width, 12, 12), 255);
  assert.equal(alphaAt(decoded.rgba, width, 20, 20), 255);
});

test('handles a subject touching the bottom edge on a solid backdrop', async () => {
  const width = 40, height = 40;
  const rgba = createSolidCanvas(width, height, 248, 248, 248, 255);
  // Portrait torso touching the bottom border (bottom-left/right still solid backdrop or bottom middle covered).
  paintRect(rgba, width, 10, 12, 30, 40, 180, 90, 50, 255);
  const input = encodeRgbaPng(width, height, rgba);

  const output = await ensureTransparentBackgroundFallback(makeJob(), input);
  const decoded = decodeStandardPng(output)!;
  assert.equal(alphaAt(decoded.rgba, width, 2, 2), 0);
  assert.equal(alphaAt(decoded.rgba, width, 38, 2), 0);
  assert.equal(alphaAt(decoded.rgba, width, 20, 39), 255);
});

test('leaves non-uniform complex backgrounds and blank all-white canvases untouched', async () => {
  // Complex scene with varied gradient/multicolored border.
  const complex = new Uint8Array(32 * 32 * 4);
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const off = (y * 32 + x) * 4;
      complex[off] = (x * 8) & 0xff;
      complex[off + 1] = (y * 8) & 0xff;
      complex[off + 2] = ((x + y) * 4) & 0xff;
      complex[off + 3] = 255;
    }
  }
  const complexPng = encodeRgbaPng(32, 32, complex);
  assert.equal(await ensureTransparentBackgroundFallback(makeJob(), complexPng), complexPng);

  // All-white canvas (>98% removed) must abort safely rather than returning an empty transparent image.
  const blankPng = encodeRgbaPng(32, 32, createSolidCanvas(32, 32, 255, 255, 255, 255));
  assert.equal(await ensureTransparentBackgroundFallback(makeJob(), blankPng), blankPng);

  // Corrupt/unknown bytes must never throw.
  const junk = Buffer.from('not-a-valid-image');
  assert.equal(await ensureTransparentBackgroundFallback(makeJob(), junk), junk);
});
