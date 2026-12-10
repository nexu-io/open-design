import { createHash } from 'node:crypto';
import {
  GAME_STUDIO_HTML_MAX_BYTES,
  gameStudioHandoffSchema,
  type GameStudioHandoffReceipt,
} from '@open-design/contracts';
import { describe, expect, it } from 'vitest';
import { bundleStandaloneHtml } from '../../src/artifacts/standalone-html.js';
import {
  prepareGameStudioHandoff,
  type GameStudioHandoffPackage,
} from '../../src/integrations/game-studio-handoff.js';

const requestId = 'a0000000-0000-4000-8000-000000000001';
const workspaceA = 'fixture-workspace-a';
const workspaceB = 'fixture-workspace-b';
const sharedLegacyId = 'same_project_id_in_both_products';

const selection = {
  requestId,
  destinationWorkspaceId: workspaceA,
  confirmed: true,
};
const local = { ...selection, source: { product: 'open-design', kind: 'local-html-export' } };
const cloud = {
  ...selection,
  source: { product: 'opengame', kind: 'cloud-project', sourceRef: 'fixture-game-source-ref' },
};
const template = {
  ...selection,
  source: { product: 'opengame', kind: 'template', sourceRef: 'fixture-template-source-ref' },
};
// Synthetic, original one-file HTML export. No user data or remote dependencies.
const exportedHtml = Buffer.from('<!doctype html><button onclick="this.textContent=\'Point!\'">Score</button>');
const templateRefB = 'fixture-template-source-ref-b';

type Actor = 'a' | 'b';

// Executable contract example, NOT an implementation of Game authorization,
// persistence or publication. The fixture picker is the only issuer of refs.
class FixtureReceiver {
  gameReads = 0;
  private receipts = new Map<string, { payload: string; receipt: GameStudioHandoffReceipt }>();

  accept(actor: Actor, handoff: GameStudioHandoffPackage): GameStudioHandoffReceipt {
    const manifest = gameStudioHandoffSchema.parse(handoff.manifest);
    const { requestId, destinationWorkspaceId, source } = manifest;
    if (destinationWorkspaceId !== (actor === 'a' ? workspaceA : workspaceB)) {
      throw new Error('Destination denied');
    }
    let origin: GameStudioHandoffReceipt['source'];
    if (source.kind === 'local-html-export') {
      if (!handoff.html || handoff.html.byteLength !== source.byteLength ||
        createHash('sha256').update(handoff.html).digest('hex') !== source.sha256) {
        throw new Error('Attachment mismatch');
      }
      origin = { product: source.product, kind: source.kind, sha256: source.sha256 };
    } else {
      if (handoff.html !== undefined) throw new Error('Unexpected attachment');
      // Resolve fixture reference and grant BEFORE any Game project lookup.
      // A can remix the private project; template refs are issued per actor.
      if (source.kind === 'cloud-project' && source.sourceRef === cloud.source.sourceRef && actor === 'a') {
        origin = { product: source.product, kind: source.kind, sourceId: sharedLegacyId, revision: 'cloud-r1' };
      } else if (source.kind === 'template' && source.sourceRef === (actor === 'a' ? template.source.sourceRef : templateRefB)) {
        origin = { product: source.product, kind: source.kind, sourceId: 'fixture-template', revision: 'template-r1' };
      } else {
        throw new Error('Source denied');
      }
    }
    const key = JSON.stringify([actor, destinationWorkspaceId, requestId]);
    const payload = JSON.stringify(manifest);
    const existing = this.receipts.get(key);
    if (existing) {
      if (existing.payload !== payload) throw new Error('Idempotency conflict');
      return existing.receipt;
    }
    if (origin.product === 'opengame') this.gameReads++;
    const receipt = {
      destinationWorkspaceId,
      requestId,
      gameProjectId: 'new-game-' + (this.receipts.size + 1),
      source: origin,
    };
    this.receipts.set(key, { payload, receipt });
    return receipt;
  }
}

describe('draft Game Studio handoff fixtures', () => {
  it('packages the real standalone exporter output and records its content origin', async () => {
    const result = await bundleStandaloneHtml({ entryPath: 'index.html', html: exportedHtml.toString(), readAsset: async () => null });
    expect(result.externalDependencies).toEqual([]);
    const output = Buffer.from(result.html);
    const localDigest = createHash('sha256').update(output).digest('hex');
    const bytes = Buffer.from(output);
    const handoff = prepareGameStudioHandoff(local, bytes);
    bytes.fill(0);
    expect(handoff.html).toEqual(output);
    expect(handoff.manifest).toEqual({
      schema: 'open-design.game-studio-handoff.v1',
      requestId,
      destinationWorkspaceId: workspaceA,
      source: { ...local.source, sha256: localDigest, byteLength: output.byteLength },
    });
    const receiver = new FixtureReceiver();
    const receipt = receiver.accept('a', handoff);
    expect(receipt.source).toEqual({ ...local.source, sha256: localDigest });
    expect(receiver.accept('a', prepareGameStudioHandoff(local, output))).toEqual(receipt);
    expect(() => receiver.accept('a', prepareGameStudioHandoff(local, Buffer.from('<html>changed</html>')))).toThrow('Idempotency conflict');
    expect(receiver.gameReads).toBe(0);
    handoff.html!.fill(0);
    expect(() => receiver.accept('a', handoff)).toThrow('Attachment mismatch');
  });

  it.each([
    [cloud, sharedLegacyId, 'cloud-r1'],
    [template, 'fixture-template', 'template-r1'],
  ] as const)('maps an authorized reference and retries the same operation', (input, sourceId, revision) => {
    const receiver = new FixtureReceiver();
    const handoff = prepareGameStudioHandoff(input);
    expect(handoff.html).toBeUndefined();
    const receipt = receiver.accept('a', handoff);
    expect(receipt.source).toEqual({ product: 'opengame', kind: input.source.kind, sourceId, revision });
    const retry = prepareGameStudioHandoff({ ...input, requestId: requestId.toUpperCase() });
    expect(retry).toEqual(handoff);
    expect(receiver.accept('a', retry)).toEqual(receipt);
    expect(receiver.gameReads).toBe(1);
    const other = input === cloud ? template : cloud;
    expect(() => receiver.accept('a', prepareGameStudioHandoff(other))).toThrow('Idempotency conflict');
  });

  it('keeps the same request ID isolated by account and destination', () => {
    const receiver = new FixtureReceiver();
    const a = receiver.accept('a', prepareGameStudioHandoff(template));
    expect(() => receiver.accept('b', prepareGameStudioHandoff(template))).toThrow('Destination denied');
    expect(() => receiver.accept('b', prepareGameStudioHandoff({
      ...cloud, destinationWorkspaceId: workspaceB,
    }))).toThrow('Source denied');
    expect(() => receiver.accept('b', prepareGameStudioHandoff({ ...template, destinationWorkspaceId: workspaceB }))).toThrow('Source denied');
    const b = receiver.accept('b', prepareGameStudioHandoff({
      ...template, destinationWorkspaceId: workspaceB, source: { ...template.source, sourceRef: templateRefB },
    }));
    expect(b.gameProjectId).not.toBe(a.gameProjectId);
    expect(b.destinationWorkspaceId).toBe(workspaceB);
  });

  it('never treats an old Motion or ambiguous ID as a Game source reference', () => {
    const receiver = new FixtureReceiver();
    for (const source of [
      { product: 'openmotion', kind: 'cloud-project', sourceRef: sharedLegacyId },
      { kind: 'cloud-project', sourceRef: sharedLegacyId },
      { product: 'opengame', kind: 'cloud-project', projectId: sharedLegacyId },
      sharedLegacyId,
    ]) {
      expect(() => prepareGameStudioHandoff({ ...selection, source })).toThrow();
    }
    // A caller that lies about the product and passes a bare ID instead of
    // an issued ref still fails reference verification before lookup.
    const wronglyTagged = prepareGameStudioHandoff({
      ...cloud, source: { ...cloud.source, sourceRef: sharedLegacyId },
    });
    expect(() => receiver.accept('a', wronglyTagged)).toThrow('Source denied');
    expect(() => receiver.accept('a', prepareGameStudioHandoff({
      ...template, source: { ...template.source, sourceRef: cloud.source.sourceRef },
    }))).toThrow('Source denied');
    expect(receiver.gameReads).toBe(0);
  });

  it('requires explicit selection and refuses unsupported packages', () => {
    expect(() => prepareGameStudioHandoff({ ...cloud, confirmed: false })).toThrow();
    expect(() => prepareGameStudioHandoff({ ...cloud, confirmed: undefined })).toThrow();
    expect(() => prepareGameStudioHandoff({ ...cloud, destinationWorkspaceId: '' })).toThrow();
    expect(() => prepareGameStudioHandoff({ ...cloud, source: { ...cloud.source, extra: true } })).toThrow();
    expect(() => prepareGameStudioHandoff(local)).toThrow('Missing or oversized HTML');
    expect(() => prepareGameStudioHandoff(local, Buffer.alloc(0))).toThrow('Missing or oversized HTML');
    expect(() => prepareGameStudioHandoff(local, new ArrayBuffer(8) as unknown as Uint8Array)).toThrow();
    expect(() => prepareGameStudioHandoff(local, Buffer.alloc(GAME_STUDIO_HTML_MAX_BYTES + 1))).toThrow('Missing or oversized HTML');
    expect(() => prepareGameStudioHandoff(template, exportedHtml)).toThrow('Unexpected HTML attachment');
    expect(() => gameStudioHandoffSchema.parse({ ...prepareGameStudioHandoff(cloud).manifest, schema: 'v2' })).toThrow();
  });
});
