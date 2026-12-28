import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  collectTouchedModelNodeIds,
  createCachedCatalogLoader,
  isKnownNonModelCapabilitySlug,
  summarizeCatalogModels,
  validateAuthoredNodeModels,
} from './catalog-guard.ts';
import type { CloudCatalogModelEntry } from './media.ts';

function makeCatalog(entries: Array<Partial<CloudCatalogModelEntry> & Pick<CloudCatalogModelEntry, 'id' | 'modality'>>): CloudCatalogModelEntry[] {
  return entries.map((entry) => ({
    name: entry.id,
    displayName: entry.id,
    providerId: 'opendesign-account',
    providerKind: 'opendesign-account',
    categories: [entry.modality.toUpperCase()],
    description: '',
    supportedModes: [],
    source: 'live',
    ...entry,
  }));
}

const LIVE_CATALOG = makeCatalog([
  { id: 'opendesign:nano-banana-3', modality: 'image' },
  { id: 'opendesign:doubao-seedance-2-0-260128', modality: 'video' },
  { id: 'opendesign:happywan', modality: 'video' },
  { id: 'opendesign:byteplus-tts-2', modality: 'audio', audioSubKind: 'tts' },
  { id: 'opendesign:elevenlabs-v3', modality: 'audio', audioSubKind: 'tts' },
  { id: 'opendesign:elevenlabs-music-v2', modality: 'audio', audioSubKind: 'music' },
]);

describe('OPEND-8533: Cloud canvas authoring model catalog guard', () => {
  it('blocks capability slug model="sound-effects" with explicit no-SFX guidance and available audio models', () => {
    assert.equal(isKnownNonModelCapabilitySlug('sound-effects'), true);
    assert.equal(isKnownNonModelCapabilitySlug('opendesign:sound-effects'), true);
    assert.equal(isKnownNonModelCapabilitySlug('elevenlabs-music-v2'), false);

    const res = validateAuthoredNodeModels(
      [
        { id: 'script-1', type: 'script', data: { label: 'Script', prompt: 'Hero story' } },
        { id: 'img-1', type: 'image', data: { model: 'nano-banana-3', prompt: 'Sword' } },
        { id: 'vid-1', type: 'video', data: { model: 'doubao-seedance-2-0-260128', prompt: 'Fight' } },
        { id: 'tts-1', type: 'audio', data: { model: 'byteplus-tts-2', dialogueText: '走！' } },
        { id: 'bgm-1', type: 'audio', data: { model: 'elevenlabs-music-v2', mode: 'text-to-music', prompt: 'Epic' } },
        { id: 'sfx-1', type: 'audio', data: { model: 'sound-effects', mode: 'text-to-sfx', prompt: 'Sword clash' } },
        { id: 'sfx-2', type: 'audio', data: { model: 'sound-effects', prompt: 'Wind howling' } },
      ],
      { liveCatalog: LIVE_CATALOG },
    );

    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 2);
    assert.deepEqual(res.violations.map((v) => v.nodeId), ['sfx-1', 'sfx-2']);
    assert.equal(res.violations[0].reason, 'capability_not_model');
    assert.match(res.message, /UNAVAILABLE_CLOUD_MODEL/);
    assert.match(res.message, /sfx-1/);
    assert.match(res.message, /No cloud sound-effects \(sfx\) model is currently available/);
    assert.match(res.message, /byteplus-tts-2/);
    assert.match(res.message, /elevenlabs-music-v2/);
    assert.deepEqual(res.availableModels?.audio.sfx, []);
    assert.deepEqual(res.availableModels?.audio.tts, ['byteplus-tts-2', 'elevenlabs-v3']);
    assert.deepEqual(res.availableModels?.audio.music, ['elevenlabs-music-v2']);
  });

  it('still blocks capability slugs like "sound-effects" even when live catalog is unavailable', () => {
    const res = validateAuthoredNodeModels([
      { id: 'sfx-1', type: 'audio', data: { model: 'sound-effects', prompt: 'Thunder' } },
      { id: 'img-1', type: 'image', data: { model: 'nano-banana-3', prompt: 'Sky' } },
    ]);
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 1);
    assert.equal(res.violations[0].nodeId, 'sfx-1');
    assert.equal(res.violations[0].reason, 'capability_not_model');
  });

  it('accepts valid live models, opendesign-prefixed IDs, and known cloud aliases', () => {
    const res = validateAuthoredNodeModels(
      [
        { id: 'img-1', type: 'image', data: { model: 'nano-banana-3-t2i' } },
        { id: 'vid-1', type: 'video', data: { model: 'happywan-i2v' } },
        { id: 'tts-1', type: 'audio', data: { model: 'opendesign:byteplus-tts-2' } },
        { id: 'bgm-1', type: 'audio', data: { model: 'elevenlabs-music-v2' } },
        { id: 'txt-1', type: 'text', data: { model: 'custom-llm-ignored' } },
      ],
      { liveCatalog: LIVE_CATALOG },
    );
    assert.equal(res.ok, true);
    assert.equal(res.violations.length, 0);
  });

  it('automatically accepts live SFX models once provisioned in AMR catalog', () => {
    const catalogWithSfx = [
      ...LIVE_CATALOG,
      ...makeCatalog([{ id: 'opendesign:elevenlabs-sound-effects-v3', modality: 'audio', audioSubKind: 'sfx' }]),
    ];
    const summary = summarizeCatalogModels(catalogWithSfx);
    assert.deepEqual(summary.audio.sfx, ['elevenlabs-sound-effects-v3']);

    const okRes = validateAuthoredNodeModels(
      [{ id: 'sfx-1', type: 'audio', data: { model: 'elevenlabs-sound-effects-v3', mode: 'text-to-sfx' } }],
      { liveCatalog: catalogWithSfx },
    );
    assert.equal(okRes.ok, true);
  });

  it('rejects unknown models and cross-modality mismatches with actionable hints', () => {
    const res = validateAuthoredNodeModels(
      [
        { id: 'vid-bad', type: 'video', data: { model: 'nano-banana-3' } },
        { id: 'aud-missing', type: 'audio', data: { model: 'elevenlabs-sound-v99', mode: 'text-to-sfx' } },
      ],
      { liveCatalog: LIVE_CATALOG },
    );
    assert.equal(res.ok, false);
    assert.equal(res.violations.length, 2);
    assert.equal(res.violations[0].reason, 'modality_mismatch');
    assert.match(res.violations[0].message, /uses a "image" model on a "video" node/);
    assert.equal(res.violations[1].reason, 'unavailable_model');
    assert.match(res.violations[1].message, /No cloud sound-effects \(sfx\) model is currently available/);
  });

  it('scopes incremental validation via targetNodeIds so deleting or editing unrelated nodes is not blocked', () => {
    const touched = collectTouchedModelNodeIds({
      operations: [
        { op: 'update_node', nodeId: 'img-1', data: { prompt: 'Updated prompt only' } },
        { op: 'delete_node', nodeId: 'sfx-legacy' },
      ],
    });
    assert.ok(touched instanceof Set);
    assert.equal(touched.size, 0);

    const touchedWithModel = collectTouchedModelNodeIds({
      operations: [{ op: 'update_node', nodeId: 'img-1', data: { model: 'nano-banana-3' } }],
    });
    assert.deepEqual([...(touchedWithModel ?? [])], ['img-1']);

    const fullGraphTouch = collectTouchedModelNodeIds({
      graph: { nodes: [{ id: 'a', type: 'image', data: {} }] },
    });
    assert.equal(fullGraphTouch, undefined);

    const res = validateAuthoredNodeModels(
      [
        { id: 'img-1', type: 'image', data: { model: 'nano-banana-3' } },
        { id: 'sfx-legacy', type: 'audio', data: { model: 'sound-effects' } },
      ],
      { liveCatalog: LIVE_CATALOG, targetNodeIds: touchedWithModel },
    );
    assert.equal(res.ok, true);
  });

  it('caches live catalog per workspace+member, deduplicates in-flight calls, and fails open on errors', async () => {
    let calls = 0;
    let clock = 1_000;
    const loader = createCachedCatalogLoader(
      async (actor) => {
        calls += 1;
        if (actor.workspaceId === 'ws-fail') throw new Error('upstream 503');
        await new Promise((r) => setTimeout(r, 10));
        return LIVE_CATALOG;
      },
      { ttlMs: 5_000, now: () => clock },
    );

    const actor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'editor' };
    const [a, b] = await Promise.all([loader(actor), loader(actor)]);
    assert.equal(calls, 1, 'concurrent calls must share one in-flight request');
    assert.equal(a?.length, LIVE_CATALOG.length);
    assert.equal(b?.length, LIVE_CATALOG.length);

    clock += 2_000;
    await loader(actor);
    assert.equal(calls, 1, 'within TTL should hit cache');

    clock += 4_000;
    await loader(actor);
    assert.equal(calls, 2, 'after TTL expiry should refresh');

    const failRes = await loader({ workspaceId: 'ws-fail', memberId: 'm-1', role: 'editor' });
    assert.equal(failRes, undefined, 'transient upstream errors must fail open');
  });

  it('SHD-1074: marks empty-modality violations non-retryable without misleading switch guidance and skips caching text-only catalogs', async () => {
    const textOnlyCatalog = makeCatalog([{ id: 'gemini-3.8-flash', modality: 'text' }]);
    const res = validateAuthoredNodeModels(
      [
        { id: 'img-1', type: 'image', data: { model: 'nano-banana-3', prompt: 'Hero' } },
        { id: 'vid-1', type: 'video', data: { model: 'happywan', prompt: 'Motion' } },
      ],
      { liveCatalog: textOnlyCatalog },
    );
    assert.equal(res.ok, false);
    assert.equal(res.retryable, false);
    assert.deepEqual(res.unavailableModalities, ['image', 'video']);
    assert.equal(res.violations.every((v) => v.modalityUnavailable === true), true);
    assert.match(res.message, /No cloud image models are currently available/);
    assert.match(res.message, /Do not retry by guessing/i);
    assert.doesNotMatch(res.message, /Switch to an authorized model/);

    let calls = 0;
    const loader = createCachedCatalogLoader(async (actor) => {
      calls += 1;
      return actor.appUserId === 'app-pro' ? LIVE_CATALOG : textOnlyCatalog;
    });
    const freeActor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'owner', appUserId: 'app-free' };
    await loader(freeActor);
    await loader(freeActor);
    assert.equal(calls, 2, 'text-only (media-empty) catalog must not be cached across requests');

    const proActor = { workspaceId: 'ws-1', memberId: 'm-1', role: 'owner', appUserId: 'app-pro' };
    await loader(proActor);
    await loader(proActor);
    assert.equal(calls, 3, 'populated media catalog caches per workspace+member+role+appUserId');

    // Partial-modality workspace (image available, video empty): capability_not_model & modality_mismatch on video still mark modalityUnavailable & retryable=false
    const imageOnlyCatalog = makeCatalog([{ id: 'opendesign:nano-banana-3', modality: 'image' }]);
    const partialRes = validateAuthoredNodeModels(
      [
        { id: 'vid-cap', type: 'video', data: { model: 'image-to-video', prompt: 'Pan' } },
        { id: 'vid-mis', type: 'video', data: { model: 'nano-banana-3', prompt: 'Pan' } },
      ],
      { liveCatalog: imageOnlyCatalog },
    );
    assert.equal(partialRes.ok, false);
    assert.equal(partialRes.retryable, false);
    assert.deepEqual(partialRes.unavailableModalities, ['video']);
    assert.doesNotMatch(partialRes.message, /Use a concrete model ID from GET \/api\/opentv\/models/);
  });
});
