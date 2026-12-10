import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it, vi } from 'vitest';
import {
  importLegacyMotion, LEGACY_MOTION_MAX_BYTES,
  type MotionImportChoice, type MotionImportTransport,
} from '../src/services/legacy-motion-import.js';

const alice = { accountId: 'alice', workspaceId: 'workspace-a' };
const bob = { accountId: 'bob', workspaceId: 'workspace-b' };
const html = '<div data-composition-id="main" data-start="0" data-duration="10" data-width="1920" data-height="1080"></div>';
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const signal = () => new AbortController().signal;
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function zip(files: Record<string, string>) {
  const archive = new JSZip();
  for (const [name, content] of Object.entries(files)) archive.file(name, content);
  return archive.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

type CloudChoice = Extract<MotionImportChoice, { destination: 'cloud' }>;
function select(bytes: Uint8Array, target = alice): CloudChoice {
  return {
    destination: 'cloud', confirmed: true, target,
    archive: { name: 'selected.zip', size: bytes.byteLength, sha256: hash(bytes), read: vi.fn(async () => bytes) },
  };
}

/**
 * Offline protocol fixture ONLY: uses tiny expansion limits and a composition
 * marker instead of the native Motion validator. No real account or cloud API.
 */
function fixture() {
  const projects = new Map<string, { projectId: string; zipBytes: Uint8Array }>();
  const pending = new Set<string>();
  let authenticated = alice;
  let beforeCommit = async () => {};
  const importSingle = vi.fn<MotionImportTransport['importSingle']>(async (req, abort) => {
    const base = { requestId: req.requestId, target: req.target };
    if (req.target.accountId !== authenticated.accountId || req.target.workspaceId !== authenticated.workspaceId) {
      return { ...base, status: 'rejected', reason: 'unauthorized' };
    }
    const previous = projects.get(req.requestId);
    if (previous) return { ...base, status: 'imported', projectId: previous.projectId };
    if (pending.has(req.requestId)) return { ...base, status: 'unknown' };
    pending.add(req.requestId);
    try {
      const archive = await JSZip.loadAsync(req.zipBytes);
      const files = Object.values(archive.files).filter((file) => !file.dir);
      if (files.length > 4) return { ...base, status: 'rejected', reason: 'limit' };
      const entries = files.filter((file) => /^(?:[^/]+\/)?index\.html$/.test(file.name));
      const text = entries.length === 1 ? await entries[0]!.async('string') : undefined;
      if (!text?.includes('data-composition-id')) return { ...base, status: 'rejected', reason: 'incompatible' };
      const lengths = await Promise.all(files.map(async (file) => (await file.async('uint8array')).length));
      if (lengths.reduce((sum, length) => sum + length, 0) > 512) {
        return { ...base, status: 'rejected', reason: 'limit' };
      }
      await beforeCommit();
      if (abort.aborted) return { ...base, status: 'cancelled' };
      const projectId = 'fixture-project-' + (projects.size + 1);
      projects.set(req.requestId, { projectId, zipBytes: new Uint8Array(req.zipBytes) });
      return { ...base, status: 'imported', projectId };
    } catch {
      return { ...base, status: 'rejected', reason: 'incompatible' };
    } finally {
      pending.delete(req.requestId);
    }
  });
  return {
    projects, transport: { importSingle },
    authenticate: (target: typeof alice) => { authenticated = target; },
    pauseAtCommit: (hook: typeof beforeCommit) => { beforeCommit = hook; },
  };
}

describe('legacy Motion adapter (fixture)', () => {
  it('only uploads explicit confirmed selections; local and pre-abort never read or send', async () => {
    const { transport } = fixture();
    const choice = select(await zip({ 'index.html': html }));
    const abort = new AbortController();
    abort.abort();
    expect(await importLegacyMotion({ destination: 'local' }, transport, signal())).toEqual({ status: 'kept-local' });
    expect(await importLegacyMotion(choice, transport, abort.signal)).toEqual({ status: 'cancelled' });
    expect(await importLegacyMotion({ ...choice, confirmed: false } as unknown as CloudChoice, transport, signal()))
      .toEqual({ status: 'rejected', reason: 'invalid-selection' });
    for (const workspaceId of ['', ' workspace-a ']) {
      expect(await importLegacyMotion({ ...choice, target: { ...alice, workspaceId } }, transport, signal()))
        .toEqual({ status: 'rejected', reason: 'invalid-selection' });
    }
    expect(choice.archive.read).not.toHaveBeenCalled();
    expect(transport.importSingle).not.toHaveBeenCalled();
  });

  it('reauthorizes replay across two accounts and binds separate workspace identities', async () => {
    const f = fixture();
    const bytes = await zip({ 'index.html': html, 'hyperframes.json': '{}' });
    const choice = select(bytes);
    f.authenticate(bob);
    expect(await importLegacyMotion(choice, f.transport, signal())).toEqual({ status: 'rejected', reason: 'unauthorized' });
    expect(f.projects.size).toBe(0);
    f.authenticate(alice);
    for (const target of [{ ...alice, workspaceId: bob.workspaceId }, { ...bob, workspaceId: alice.workspaceId }]) {
      expect(await importLegacyMotion(select(bytes, target), f.transport, signal()))
        .toEqual({ status: 'rejected', reason: 'unauthorized' });
    }
    const result = await importLegacyMotion(choice, f.transport, signal());
    expect(result.status).toBe('imported');
    f.authenticate(bob);
    expect(await importLegacyMotion(choice, f.transport, signal())).toEqual({ status: 'rejected', reason: 'unauthorized' });
    expect(f.projects.size).toBe(1);
    const ownChoice = select(bytes, bob);
    const own = await importLegacyMotion(ownChoice, f.transport, signal());
    expect(own.status).toBe('imported');
    expect(own).not.toEqual(result);
    expect(await importLegacyMotion(ownChoice, f.transport, signal())).toEqual(own);
    expect(f.projects.size).toBe(2); // one per authorized destination
    for (const target of [{ ...alice, workspaceId: bob.workspaceId }, { ...bob, workspaceId: alice.workspaceId }]) {
      f.authenticate(target);
      const selected = select(bytes, target);
      const independent = await importLegacyMotion(selected, f.transport, signal());
      expect(independent.status).toBe('imported');
      expect(independent).not.toEqual(result);
      expect(independent).not.toEqual(own);
    }
    expect(f.projects.size).toBe(4); // both account and workspace are independent identity dimensions
  });

  it('rejects unsupported packages and limits before creating anything', async () => {
    const f = fixture();
    const video = select(await zip({ 'preview.mp4': 'render-only' }));
    const multiple = select(await zip({ 'a/index.html': html, 'b/index.html': html }));
    const oversized = select(await zip({ 'index.html': html }));
    oversized.archive.size = LEGACY_MOTION_MAX_BYTES + 1;
    expect(await importLegacyMotion(oversized, f.transport, signal())).toEqual({ status: 'rejected', reason: 'limit' });
    expect(oversized.archive.read).not.toHaveBeenCalled();
    expect(await importLegacyMotion(video, f.transport, signal())).toEqual({ status: 'rejected', reason: 'incompatible' });
    expect(await importLegacyMotion(multiple, f.transport, signal())).toEqual({ status: 'rejected', reason: 'incompatible' });
    expect(await importLegacyMotion(select(Uint8Array.of(80, 75, 3, 4)), f.transport, signal()))
      .toEqual({ status: 'rejected', reason: 'incompatible' });
    const expanded = select(await zip({ 'index.html': html, 'asset.txt': 'x'.repeat(600) }));
    expect(await importLegacyMotion(expanded, f.transport, signal())).toEqual({ status: 'rejected', reason: 'limit' });
    const many = select(await zip({ 'index.html': html, a: '', b: '', c: '', d: '' }));
    expect(await importLegacyMotion(many, f.transport, signal())).toEqual({ status: 'rejected', reason: 'limit' });
    expect(f.projects.size).toBe(0);
  });

  it('honors authoritative cancellation before commit, then concurrent retry creates exactly one project', async () => {
    const f = fixture();
    const choice = select(await zip({ 'index.html': html }));
    const release = deferred();
    const entered = deferred();
    f.pauseAtCommit(async () => { entered.resolve(); await release.promise; });
    const abort = new AbortController();
    const pending = importLegacyMotion(choice, f.transport, abort.signal);
    await entered.promise;
    expect(await importLegacyMotion(choice, f.transport, signal())).toMatchObject({ status: 'unknown' });
    abort.abort();
    release.resolve();
    expect(await pending).toEqual({ status: 'cancelled' });
    expect(f.projects.size).toBe(0);
    const [a, b] = await Promise.all([importLegacyMotion(choice, f.transport, signal()), importLegacyMotion(choice, f.transport, signal())]);
    expect([a.status, b.status].sort()).toEqual(['imported', 'unknown']);
    const replay = await importLegacyMotion(choice, f.transport, signal());
    expect(replay).toEqual(a.status === 'imported' ? a : b);
    expect(f.projects.size).toBe(1);
  });

  it('reconciles a lost response without new project or original changes, including a fresh selection', async () => {
    const f = fixture();
    const source = await zip({ 'video/index.html': html, 'video/meta.json': '{"title":"fixture"}' });
    const dir = await mkdtemp(join(tmpdir(), 'motion-import-fixture-'));
    try {
      const path = join(dir, 'selected.zip');
      await writeFile(path, source);
      const choice = select(source);
      choice.archive.read = async () => readFile(path); // bounded synthetic file only
      const abort = new AbortController();
      const lost = await importLegacyMotion(choice, {
        async importSingle(req, requestSignal) {
          await f.transport.importSingle(req, requestSignal);
          abort.abort();
          throw new DOMException('connection lost', 'AbortError');
        },
      }, abort.signal);
      expect(lost.status).toBe('unknown');
      if (lost.status !== 'unknown') throw new Error('expected unknown');
      const fresh = select(await readFile(path));
      fresh.retryRequestId = lost.requestId;
      expect(await importLegacyMotion(fresh, f.transport, abort.signal)).toEqual(lost);
      const duringRead = new AbortController();
      const interrupted = { ...fresh, archive: { ...fresh.archive, async read() { duringRead.abort(); throw new Error('cancelled'); } } };
      expect(await importLegacyMotion(interrupted, f.transport, duringRead.signal)).toEqual(lost);
      const replay = await importLegacyMotion(fresh, f.transport, signal());
      expect(replay).toMatchObject({ status: 'imported', requestId: lost.requestId });
      expect(f.projects.size).toBe(1);
      expect(hash(await readFile(path))).toBe(hash(source));
      expect(hash(f.projects.get(lost.requestId)!.zipBytes)).toBe(hash(source)); // exact submitted bytes, not an export
      const changed = select(await zip({ 'index.html': html + 'changed' }));
      changed.retryRequestId = lost.requestId;
      expect(await importLegacyMotion(changed, f.transport, signal())).toEqual({ status: 'rejected', reason: 'invalid-selection' });
      expect(changed.archive.read).not.toHaveBeenCalled();
      const switched = { ...select(source, bob), retryRequestId: lost.requestId };
      expect(await importLegacyMotion(switched, f.transport, signal())).toEqual({ status: 'rejected', reason: 'invalid-selection' });
      expect(switched.archive.read).not.toHaveBeenCalled();
      expect(f.projects.size).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not submit changed bytes or accept a mismatched receipt', async () => {
    const f = fixture();
    const choice = select(await zip({ 'index.html': html }));
    choice.archive.sha256 = '0'.repeat(64);
    expect(await importLegacyMotion(choice, f.transport, signal())).toEqual({ status: 'rejected', reason: 'source-unavailable' });
    expect(f.transport.importSingle).not.toHaveBeenCalled();
    const valid = select(await zip({ 'index.html': html }));
    for (const target of [{ ...alice, workspaceId: bob.workspaceId }, { ...bob, workspaceId: alice.workspaceId }]) {
      expect(await importLegacyMotion(valid, {
        async importSingle(req) { return { requestId: req.requestId, target, status: 'imported', projectId: 'other' }; },
      }, signal())).toMatchObject({ status: 'unknown' });
    }
    expect(valid.archive.read).toHaveBeenCalledWith(valid.archive.size + 1, expect.any(AbortSignal));
  });

  it('keeps an authoritative commit even if the local abort arrives before the receipt', async () => {
    const f = fixture();
    const abort = new AbortController();
    const result = await importLegacyMotion(select(await zip({ 'index.html': html })), {
      async importSingle(req, requestSignal) {
        const receipt = await f.transport.importSingle(req, requestSignal);
        abort.abort();
        return receipt;
      },
    }, abort.signal);
    expect(result.status).toBe('imported');
    expect(f.projects.size).toBe(1);
  });
});
