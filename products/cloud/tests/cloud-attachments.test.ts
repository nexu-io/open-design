// Conversation attachments for the cloud Agent (OPEND-6095): uploads and annotation screenshots are stored in
// Shelf, and each cloud turn hands Pilot an attachment list built from what the server stored.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ShelfError } from '@powerformer-internal/shelf-sdk';
import { designProjectsFor, diskDesignRecords } from '../design-projects.ts';
import { gameProjectsFor } from '../game-projects.ts';
import { setMotionProjectLister, runWithMotionProjectScope } from '../gateway/cloud/motion-projects.ts';
import { clearWorkspaceResourceCache, collectWorkspaceResources } from '../gateway/super-agent-resources.ts';
import {
  PILOT_ATTACHMENTS_MAX_BYTES,
  PILOT_ATTACHMENT_LIMITS,
  PILOT_ATTACHMENT_MESSAGES,
  attachedDesignProjectIds,
  attachedGameId,
  catalogBrandKitId,
  libraryAttachmentPath,
  preparePilotAttachments,
  withMotionTitles,
  type PilotAttachmentSources,
} from '../gateway/cloud/pilot/attachments.ts';
import { createPilotClient } from '../gateway/cloud/pilot/client.ts';
import { CloudTurnError } from '../gateway/cloud/pilot/models.ts';
import { createPilotSessions } from '../gateway/cloud/pilot/sessions.ts';
import { loadLibrarySkills, loadSkillCards } from '../shared/library-skill-catalog.ts';
import { sanitizeBrowserAnnotation } from '../shared/preview-bridge.ts';
import { ATTACHMENT_MESSAGES, attachmentProjectRequestId, shelfAttachmentStore } from '../gateway/cloud/shelf/attachments.ts';
import { setGameShelfForTesting, type ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { setLibraryAccess, type LibraryIndexInput } from '../gateway/cloud/shelf/library-index.ts';
import { SuperAgentConversations, setConversationStores, uploadRelativePath } from '../gateway/super-agent.ts';
import type { ConversationStores } from '../src/contracts/agent-conversations.ts';
import { libraryStorageLimit } from '../src/services/shelf-asset-store.ts';
import type { SuperAgentResourceAttachment } from '../shared/super-agent.ts';
import { fixture } from './fixtures.ts';
import { sharedConversations } from './shared-conversations.ts';

/** A Shelf stand-in: projects deduplicated by create request ID, files by project and path. */
function fakeShelf(options: { full?: boolean } = {}) {
  const projects = new Map<string, string>();
  const files = new Map<string, Uint8Array>();
  const creates: string[] = [];
  const commits: string[] = [];
  const key = (projectId: string, path: string) => `${projectId}:${path}`;
  const client = {
    async createProject(input: { requestId: string }) {
      creates.push(input.requestId);
      let projectId = projects.get(input.requestId);
      if (!projectId) {
        projectId = `p-${projects.size + 1}`;
        projects.set(input.requestId, projectId);
      }
      return { projectId, revision: '1' };
    },
    async commit(input: { projectId: string; requestId: string; puts?: { path: string; body: Uint8Array | string }[] }) {
      if (options.full) throw new ShelfError('too_large', 'Project quota exceeded', { status: 413 });
      commits.push(input.requestId);
      const written = [];
      for (const put of input.puts ?? []) {
        const body = typeof put.body === 'string' ? new TextEncoder().encode(put.body) : put.body;
        files.set(key(input.projectId, put.path), body);
        written.push({ path: put.path, size: body.byteLength, etag: `e-${put.path}` });
      }
      return { revision: String(files.size), files: written };
    },
    async read(input: { projectId: string; path: string }) {
      const body = files.get(key(input.projectId, input.path));
      if (!body) throw new ShelfError('not_found', 'No such file', { status: 404 });
      return { status: 'ok', body, revision: '1', etag: 'e' };
    },
    async stat(input: { projectId: string; path: string }) {
      const body = files.get(key(input.projectId, input.path));
      return body ? { path: input.path, size: body.byteLength, etag: 'e' } : null;
    },
    async list(input: { projectId: string; revision?: string }) {
      const prefix = `${input.projectId}:`;
      const entries = [...files].filter(([name]) => name.startsWith(prefix))
        .map(([name, body]) => ({ kind: 'file', path: name.slice(prefix.length), size: body.byteLength, etag: `e-${name}` }));
      return { revision: input.revision ?? 'r-latest', entries };
    },
  } as unknown as ShelfClient;
  return {
    client,
    files,
    creates,
    commits,
    has: (projectId: string, path: string) => files.has(key(projectId, path)),
    /** The project created by a request ID that starts with `prefix`. */
    projectOf: (prefix: string) => [...projects].find(([requestId]) => requestId.startsWith(prefix))?.[1],
  };
}

test('an upload keeps its folder path; .. and empty segments are not kept', () => {
  assert.equal(uploadRelativePath(undefined, 'a.png'), 'a.png');
  assert.equal(uploadRelativePath('levels/one/a.png', 'a.png'), 'levels/one/a.png');
  assert.equal(uploadRelativePath('levels\\two//./a.png', 'a.png'), 'levels/two/a.png');
  assert.throws(() => uploadRelativePath('../secret/a.png', 'a.png'), { message: ATTACHMENT_MESSAGES.invalidPath });
});

test('the Shelf store writes each file under its own ID in one workspace project and reads it back', () => fixture(async store => {
  const shelf = fakeShelf();
  const attachments = shelfAttachmentStore({ client: shelf.client, workspaceKey: 'ws-1' });
  const one = await attachments.write({ kind: 'upload', id: 'u-1', name: 'x.txt', relativePath: 'a/x.txt' }, Buffer.from('first'), 'text/plain');
  const two = await attachments.write({ kind: 'upload', id: 'u-2', name: 'x.txt', relativePath: 'b/x.txt' }, Buffer.from('second'), 'text/plain');
  assert.deepEqual(one.shelf, { projectId: 'p-1', path: 'u-1/a/x.txt' });
  assert.deepEqual(two.shelf, { projectId: 'p-1', path: 'u-2/b/x.txt' });
  assert.deepEqual(shelf.creates, [attachmentProjectRequestId('ws-1')], 'the project is created once and then kept in memory');
  // Another replica finds the same project again through the create request ID; nothing is written to its disk.
  const replica = shelfAttachmentStore({ client: shelf.client, workspaceKey: 'ws-1' });
  assert.deepEqual((await replica.write({ kind: 'upload', id: 'u-5', name: 'r.txt', relativePath: 'r.txt' }, Buffer.from('r'), 'text/plain')).shelf,
    { projectId: 'p-1', path: 'u-5/r.txt' });
  await assert.rejects(readFile(`${store.directory}/super-agent/attachments-project.json`), { code: 'ENOENT' });
  assert.equal((await attachments.read({ kind: 'upload', id: 'u-2', name: 'x.txt', relativePath: 'b/x.txt' }, two)).toString(), 'second');
  assert.equal(await attachments.find({ kind: 'upload', id: 'u-3', name: 'y.txt', relativePath: 'y.txt' }), null);

  // Copied into a game's project under the attachments folder; a file already there is not written again.
  const copiedFirst = await attachments.copyToGame('game-p', [{ from: one.shelf!, contentType: 'text/plain' }, { from: two.shelf!, contentType: 'text/plain' }]);
  assert.equal(copiedFirst, true, 'first copy commits new attachment files to Shelf');
  assert.equal(new TextDecoder().decode(shelf.files.get('game-p:.openmotion/attachments/u-1/a/x.txt')), 'first');
  assert.equal(new TextDecoder().decode(shelf.files.get('game-p:.openmotion/attachments/u-2/b/x.txt')), 'second');
  const commits = shelf.commits.length;
  const copiedSecond = await attachments.copyToGame('game-p', [{ from: one.shelf!, contentType: 'text/plain' }]);
  assert.equal(copiedSecond, false, 'idempotent repeat returns false when nothing was committed');
  assert.equal(shelf.commits.length, commits, 'nothing new to copy');

  // A library file recorded at a revision Shelf has since pruned is copied from the latest revision while its etag
  // still matches (OPEND-6655); a changed file is not copied in its place.
  const pruning = { ...shelf.client, read: async (input: { revision?: string }) => {
    if (input.revision === 'r-old') throw new ShelfError('not_found', 'revision not found', { status: 404 });
    return shelf.client.read(input as never);
  } } as ShelfClient;
  const pruned = shelfAttachmentStore({ client: pruning, workspaceKey: 'ws-1' });
  await pruned.copyToGame('game-q', [{ from: { ...one.shelf!, revision: 'r-old', etag: 'e' }, contentType: 'text/plain', path: 'library/x.txt' }]);
  assert.equal(new TextDecoder().decode(shelf.files.get('game-q:.openmotion/attachments/library/x.txt')), 'first');
  await assert.rejects(pruned.copyToGame('game-q', [{ from: { ...two.shelf!, revision: 'r-old', etag: 'changed' }, contentType: 'text/plain', path: 'library/y.txt' }]),
    { message: 'UPLOAD_NOT_FOUND' });
  assert.equal(shelf.has('game-q', '.openmotion/attachments/library/y.txt'), false);

  const full = shelfAttachmentStore({ client: fakeShelf({ full: true }).client, workspaceKey: 'ws-1' });
  await assert.rejects(full.write({ kind: 'upload', id: 'u-4', name: 'z.txt', relativePath: 'z.txt' }, Buffer.from('z'), 'text/plain'),
    (error: unknown) => error instanceof CloudTurnError && error.status === 413 && error.message === ATTACHMENT_MESSAGES.full);
}));

const copied: { projectId: string; paths: string[] }[] = [];

const sources = (overrides: Partial<PilotAttachmentSources> = {}): PilotAttachmentSources => ({
  upload: async id => (id === 'u-1'
    ? { relativePath: 'levels/one/map.json', mimeType: 'application/json', sizeBytes: 12, shelf: { projectId: 'p-1', path: 'u-1/levels/one/map.json' } }
    : id === 'u-2'
      ? { relativePath: 'levels/two/map.json', mimeType: 'application/json', sizeBytes: 14, shelf: { projectId: 'p-1', path: 'u-2/levels/two/map.json' } }
      : null),
  screenshot: async id => (id === 'shot-1' ? { shelf: { projectId: 'p-1', path: 'shot-1/shot-1.png' }, sizeBytes: 2048 } : null),
  hasGame: async gameId => gameId === 'game-1',
  copyToGame: async (projectId, files) => { copied.push({ projectId, paths: files.map(file => file.from.path) }); },
  ...overrides,
});

const ASSET_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VERSION_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const libraryVersion: NonNullable<PilotAttachmentSources['libraryVersion']> = async (assetId, versionId) =>
  (assetId === ASSET_ID && versionId === VERSION_ID
    ? { filename: 'hero.png', mimeType: 'image/png', sizeBytes: 4096, shelf: { projectId: 'game-other', path: 'assets/hero.png', revision: 'r7' } }
    : null);

const annotation = (extra: Partial<NonNullable<SuperAgentResourceAttachment['annotation']>> = {}): SuperAgentResourceAttachment => ({
  id: 'annot-1',
  kind: 'browser-annotation',
  title: 'Move it left',
  annotation: {
    mode: 'region',
    pageUrl: '/motion-api/games/game-1/play/index.html?omBridge=omb_secret',
    comment: 'Move this button to the left',
    region: { x: 10, y: 20, width: 80, height: 40 },
    viewport: { width: 1280, height: 800 },
    screenshotUrl: '/cloud-api/super-agent/chats/chat-1/annotations/shot-1.png',
    screenshotPath: '/data/ws/other/secret.png',
    artifactId: 'game:game-1',
    artifactKind: 'game-project',
    projectId: 'game-1',
    revision: 'rev-1',
    ...extra,
  },
});

function parse(text: string): Array<Record<string, any>> {
  const match = /^<opendesign_turn_attachments>\n([\s\S]*)\n<\/opendesign_turn_attachments>$/.exec(text);
  assert.ok(match, text);
  return JSON.parse(match[1]);
}

/** Where the game `game-1` is mounted in the sandbox. */
const GAME_DIR = '/workspace/projects/game-1/';

/**
 * What a turn hands Pilot for these attachments, with the files going to the Shelf project `projectId`, mounted at
 * `mountDir` (the game's directory by default).
 */
async function handOver(
  attachments: SuperAgentResourceAttachment[],
  options: { projectId?: string; mountDir?: string; showImages?: boolean; sources?: PilotAttachmentSources } = {},
) {
  const prepared = await preparePilotAttachments(attachments, options.sources ?? sources());
  assert.ok(prepared);
  const target = options.projectId ? { shelfProjectId: options.projectId, mountDir: options.mountDir ?? GAME_DIR } : undefined;
  return prepared.handOver({ ...(target ? { target } : {}), showImages: options.showImages ?? false });
}

test('the attachment list names same-named uploads by name and path in the game project, and writes out annotations and errors', async () => {
  copied.length = 0;
  const prevOrigin = process.env.PREVIEW_PUBLIC_ORIGIN;
  process.env.PREVIEW_PUBLIC_ORIGIN = 'https://preview.opengame.test';
  try {
    const { text, attachments } = await handOver([
      { id: 'u-1', kind: 'file', title: 'map.json', rootKey: 'upload', filePath: '/etc/passwd' },
      { id: 'u-2', kind: 'file', title: 'map.json', rootKey: 'upload' },
      { id: 'game:game-1:src/main.js', kind: 'file', title: 'main.js', rootKey: 'game:game-1', filePath: 'src/main.js' },
      { id: 'game-1', kind: 'game-project', title: 'Game' },
      annotation({
        element: {
          tagName: 'img',
          selector: '#hero',
          label: 'Hero om_gpt_lbl.sig-',
          text: 'Asset https://preview.opengame.test/motion-api/games/game-1/play/~t/om_gpt_txt.sig-/hero.png',
          htmlPreview: '<img id="hero" src="https://preview.opengame.test/motion-api/games/game-1/play/~t/om_gpt_html.sig-/hero.png?omBridge=omb_secret">',
          styles: {},
          rect: { x: 1, y: 2, width: 30, height: 30 },
          viewport: { width: 640, height: 360 },
          pageUrl: 'https://preview.opengame.test/motion-api/games/game-1/play/~t/om_gpt_el.sig-/index.html',
          sourceFile: 'https://preview.opengame.test/motion-api/games/game-1/play/~t/om_gpt_src.sig-/Hero.tsx',
        },
      }),
      annotation({
        mode: 'console',
        screenshotUrl: undefined,
        comment: undefined,
        consoleErrors: [
          '[error] Boom (https://preview.opengame.test/motion-api/games/game-1/play/~t/om_gpt_secret.sig-/main.js?omBridge=omb_secret:3)',
        ],
      }),
    ], { projectId: 'game-p', showImages: true });
    const entries = parse(text);
    assert.deepEqual(entries.map(entry => entry.type), ['uploaded-file', 'uploaded-file', 'project-file', 'preview-annotation', 'runtime-errors']);
    assert.deepEqual(entries.slice(0, 2).map(entry => [entry.name, entry.path]), [
      ['levels/one/map.json', `${GAME_DIR}.openmotion/attachments/u-1/levels/one/map.json`],
      ['levels/two/map.json', `${GAME_DIR}.openmotion/attachments/u-2/levels/two/map.json`],
    ]);
    assert.deepEqual(entries[2], { type: 'project-file', gameId: 'game-1', path: 'src/main.js' });
    assert.equal(entries[3].gameId, 'game-1');
    assert.equal(entries[3].artifactId, 'game:game-1');
    assert.equal(entries[3].revision, 'rev-1');
    assert.equal(entries[3].comment, 'Move this button to the left');
    assert.equal(entries[3].element.html, '<img id="hero" src="/motion-api/games/game-1/play/hero.png">');
    assert.equal(entries[3].element.sourceFile, '/motion-api/games/game-1/play/Hero.tsx');
    assert.deepEqual(entries[3].screenshot, { path: `${GAME_DIR}.openmotion/attachments/shot-1/shot-1.png`, shownToModel: true });
    assert.equal(entries[4].artifactId, 'game:game-1');
    assert.equal(entries[4].revision, 'rev-1');
    assert.deepEqual(entries[4].errors, ['[error] Boom (/motion-api/games/game-1/play/main.js:3)']);
    assert.doesNotMatch(text, /etc\/passwd|omb_secret|om_gpt_|preview\.opengame\.test|\/data\/ws/, 'paths, isolated origin, and tokens from the browser are not passed on');
    assert.deepEqual(copied, [{ projectId: 'game-p', paths: ['u-1/levels/one/map.json', 'u-2/levels/two/map.json', 'shot-1/shot-1.png'] }]);
    assert.deepEqual(attachments, [{
      kind: 'image', uri: 'shelf://projects/game-1/.openmotion/attachments/shot-1/shot-1.png', mimeType: 'image/png', name: 'shot-1.png', sizeBytes: 2048,
    }]);
    assert.equal(await preparePilotAttachments([{ id: 'game-1', kind: 'game-project', title: 'Game' }], sources()), undefined);
  } finally {
    if (prevOrigin === undefined) delete process.env.PREVIEW_PUBLIC_ORIGIN;
    else process.env.PREVIEW_PUBLIC_ORIGIN = prevOrigin;
  }
});

test('without a game project nothing is copied and the files are named without a path', async () => {
  copied.length = 0;
  const { text, attachments } = await handOver([{ id: 'u-1', kind: 'file', title: 'map.json', rootKey: 'upload' }, annotation()], { showImages: true });
  const entries = parse(text);
  assert.equal(entries[0].name, 'levels/one/map.json');
  assert.equal(entries[0].path, undefined);
  assert.equal(entries[1].screenshot, undefined);
  assert.deepEqual(copied, []);
  assert.deepEqual(attachments, []);
});

test('in a conversation without a game the files go to its read-only attachments project, and images name its sandbox path (OPEND-6562)', async () => {
  copied.length = 0;
  const prepared = await preparePilotAttachments([{ id: 'u-1', kind: 'file', title: 'map.json', rootKey: 'upload' }, annotation()], sources());
  assert.equal(prepared?.hasFiles, true);
  const refs = '/workspace/refs/_attachments/';
  const { text, attachments } = await handOver(
    [{ id: 'u-1', kind: 'file', title: 'map.json', rootKey: 'upload' }, annotation()],
    { projectId: 'chat-p', mountDir: refs, showImages: true },
  );
  const entries = parse(text);
  assert.equal(entries[0].path, `${refs}.openmotion/attachments/u-1/levels/one/map.json`);
  assert.deepEqual(entries[1].screenshot, { path: `${refs}.openmotion/attachments/shot-1/shot-1.png`, shownToModel: true });
  assert.deepEqual(copied, [{ projectId: 'chat-p', paths: ['u-1/levels/one/map.json', 'shot-1/shot-1.png'] }]);
  assert.deepEqual(attachments.map(ref => ref.uri), ['shelf://refs/_attachments/.openmotion/attachments/shot-1/shot-1.png']);
  // A turn with only references to Skills or projects has no file to copy.
  const none = await preparePilotAttachments([{ id: 'game:game-1:src/main.js', kind: 'file', title: 'main.js', rootKey: 'game:game-1', filePath: 'src/main.js' }], sources());
  assert.equal(none?.hasFiles, false);
});

test('images are shown to the model only when it takes them, by type and within Pilot\'s limits', async () => {
  const MiB = 1024 * 1024;
  const images: Record<string, { mimeType: string; sizeBytes: number }> = {
    'i-1': { mimeType: 'image/png', sizeBytes: 4 * MiB },
    'i-2': { mimeType: 'image/svg+xml', sizeBytes: 1000 },
    'i-3': { mimeType: 'image/jpeg', sizeBytes: 6 * MiB },
    ...Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`s-${index}`, { mimeType: 'image/webp', sizeBytes: 1 * MiB }])),
  };
  const imageSources = sources({
    upload: async id => (images[id] ? { relativePath: `${id}.img`, ...images[id], shelf: { projectId: 'p-1', path: `${id}/${id}.img` } } : null),
  });
  const items = Object.keys(images).map((id): SuperAgentResourceAttachment => ({ id, kind: 'file', title: id, rootKey: 'upload' }));
  const prepared = await preparePilotAttachments(items, imageSources);
  assert.equal(prepared?.hasImages, true);

  const shown = await handOver(items, { projectId: 'game-p', showImages: true, sources: imageSources });
  const names = shown.attachments.map(item => item.name);
  // The SVG is not an image type models take and the 6 MiB JPEG is over the per-image limit; the 4 MiB PNG and
  // twelve 1 MiB images stop at the per-input count.
  assert.equal(shown.attachments.length, PILOT_ATTACHMENT_LIMITS.count);
  assert.deepEqual(names.slice(0, 2), ['i-1.img', 's-0.img']);
  assert.ok(!names.includes('i-2.img') && !names.includes('i-3.img'));
  assert.ok(shown.attachments.every(item => item.kind === 'image' && item.uri.startsWith('shelf://projects/game-1/.openmotion/attachments/')));
  const bytes = shown.attachments.reduce((sum, item) => sum + (item.sizeBytes ?? 0), 0);
  assert.ok(bytes <= PILOT_ATTACHMENT_LIMITS.inputImageBytes);
  assert.equal(parse(shown.text).filter(entry => entry.shownToModel).length, PILOT_ATTACHMENT_LIMITS.count);

  const textOnly = await handOver(items, { projectId: 'game-p', showImages: false, sources: imageSources });
  assert.deepEqual(textOnly.attachments, []);
  assert.ok(parse(textOnly.text).every(entry => entry.path && !entry.shownToModel), 'the files are still in the project');
});

test('an attachment the cloud Agent cannot get stops the send', async () => {
  const rejects = (attachments: SuperAgentResourceAttachment[], status: number, message: string) => assert.rejects(
    preparePilotAttachments(attachments, sources()),
    (error: unknown) => error instanceof CloudTurnError && error.status === status && error.message === message,
  );
  await rejects([{ id: 'u-9', kind: 'file', title: 'gone.txt', rootKey: 'upload' }], 400, PILOT_ATTACHMENT_MESSAGES.missing);
  await rejects([annotation({ screenshotUrl: '/cloud-api/super-agent/chats/chat-1/annotations/shot-9.png' })], 400, PILOT_ATTACHMENT_MESSAGES.missing);
  await rejects([{ id: 'kit-1', kind: 'brand-kit', title: 'Brand' }], 400, PILOT_ATTACHMENT_MESSAGES.ownBrandKit);
  await rejects([{ id: 'custom:/etc:passwd', kind: 'file', title: 'passwd', rootKey: 'custom:/etc', filePath: 'passwd' }], 400, PILOT_ATTACHMENT_MESSAGES.unsupported);
  await rejects([{ id: 'x', kind: 'file', title: 'x', rootKey: 'game:game-1', filePath: '../other/x' }], 400, PILOT_ATTACHMENT_MESSAGES.unsupported);
  await rejects([annotation({ projectId: 'game-elsewhere' })], 404, PILOT_ATTACHMENT_MESSAGES.gameNotFound);
});

test('a long attachment list is shortened to its byte budget without leaving any attachment out', async () => {
  const big = 'x'.repeat(6000);
  const items = Array.from({ length: 12 }, (_, index) => annotation({
    mode: 'code-selection', screenshotUrl: undefined, codeSnippet: `${index}${big}`, filePath: `src/file-${index}.js`,
  }));
  const { text } = await handOver(items, { projectId: 'game-p' });
  assert.ok(Buffer.byteLength(text, 'utf8') <= PILOT_ATTACHMENTS_MAX_BYTES);
  assert.deepEqual(parse(text).map(entry => entry.filePath), items.map((_, index) => `src/file-${index}.js`));
});

test('a preview annotation picks the game of the turn', () => {
  assert.equal(attachedGameId([annotation()]), 'game-1');
  assert.equal(attachedGameId([annotation(), { id: 'game-2', kind: 'game-project', title: 'Other' }]), 'game-2');
  assert.equal(attachedGameId([{ id: 'u-1', kind: 'file', title: 'a', rootKey: 'upload' }]), undefined);
});

let pilotPort = 0;

/**
 * Starts a Pilot stand-in. The process-wide Pilot client keeps the address it was first created with, so every
 * stand-in in this file listens on the same port.
 */
async function listenPilot(server: ReturnType<typeof createServer>): Promise<void> {
  await new Promise<void>(resolve => server.listen(pilotPort, '127.0.0.1', resolve));
  pilotPort = (server.address() as AddressInfo).port;
}

type PilotProject = { name: string; shelfProjectId: string; access: string };

/** Pilot's HTTP protocol, reduced to the calls a send makes. */
function startPilot(options: {
  /** Runs when an input arrives, as the Agent's work on it. */
  onInput?: (projects: readonly PilotProject[]) => void;
  /** The end of the input as Pilot reports it; completed by default. */
  final?: (projects: readonly PilotProject[]) => Record<string, unknown>;
} = {}) {
  const received: { text: string; attachments?: { uri: string }[] }[] = [];
  const mounts: { name: string; shelfProjectId: string; access: string; remount?: boolean }[] = [];
  const created = new Set<string>();
  const sessionProjects: PilotProject[] = [];
  const reply = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://pilot.test');
    if (req.method === 'GET' && url.pathname === '/v1/models') {
      return reply(res, 200, { models: [{ provider: 'vela', id: 'claude-haiku-5.5', label: 'Claude Haiku', default: true, inputModalities: ['text', 'image'] }] });
    }
    if (req.method === 'POST' && url.pathname === '/v1/sessions') {
      const body = await readBody(req);
      created.add(body.requestId);
      // Pilot mounts the projects named at creation, as it reports them back.
      sessionProjects.push(...(body.projects ?? []));
      return reply(res, 200, { sessionId: 's-1' });
    }
    if (req.method === 'POST' && (url.pathname === '/v1/sessions/s-1/inputs' || url.pathname === '/v1/sessions/s-1/controlled-inputs')) {
      const body = await readBody(req);
      received.push({ text: body.text, ...(body.attachments ? { attachments: body.attachments } : {}) });
      options.onInput?.([...sessionProjects, ...mounts]);
      if (url.pathname.endsWith('/controlled-inputs')) {
        return reply(res, 200, {
          commandId: 'cmd-1',
          requestId: body.requestId,
          runId: `run-${body.requestId}`,
          effectiveMediaPolicy: {
            version: 1,
            mode: body.mediaPolicy?.mode ?? 'ask',
            failFastOnApproval: Boolean(body.mediaPolicy?.failFastOnApproval),
            approvalTimeoutMs: Number(body.mediaPolicy?.approvalTimeoutMs ?? 300_000),
          },
          scopeRevisions: { workspace: 0, actor: 0, session: 0 },
          approvalsRevision: 0,
          consentRevision: 0,
        });
      }
      return reply(res, 200, { commandId: 'cmd-1' });
    }
    const approvalsMatch = /^\/v1\/sessions\/s-1\/inputs\/([^/]+)\/approvals$/.exec(url.pathname);
    if (req.method === 'GET' && approvalsMatch) {
      return reply(res, 200, {
        sessionId: 's-1',
        requestId: decodeURIComponent(approvalsMatch[1]),
        runId: `run-${decodeURIComponent(approvalsMatch[1])}`,
        inputState: 'completed',
        effectiveMediaPolicy: { version: 1, mode: 'ask', failFastOnApproval: false, approvalTimeoutMs: 300_000 },
        scopeRevisions: { workspace: 0, actor: 0, session: 0 },
        approvalsRevision: 0,
        consentRevision: 0,
        approvals: [],
      });
    }
    const mounted = (mount: { name: string; shelfProjectId: string; access: string }) => ({
      name: mount.name,
      shelfProjectId: mount.shelfProjectId,
      path: `/workspace/${mount.access === 'rw' ? 'projects' : 'refs'}/${mount.name}/`,
      writable: mount.access === 'rw',
    });
    if (req.method === 'POST' && url.pathname === '/v1/sessions/s-1/mounts') {
      const mount = await readBody(req);
      mounts.push(mount);
      return reply(res, 200, { mount: mounted(mount) });
    }
    if (req.method === 'GET' && url.pathname === '/v1/sessions/s-1') {
      return reply(res, 200, { sessionId: 's-1', mounts: [...new Map([...sessionProjects, ...mounts].map(mount => [mount.name, mounted(mount)])).values()] });
    }
    if (url.pathname === '/v1/sessions/s-1/inputs') {
      return reply(res, 200, {
        requestId: url.searchParams.get('requestId'), state: 'completed', finalCursor: '1', reason: null,
        ...options.final?.([...sessionProjects, ...mounts]),
      });
    }
    return reply(res, 404, { error: { code: 'not_found' } });
  });
  return { server, received, mounts, sessionProjects };
}

test('a cloud turn hands Pilot its uploads from Shelf, and an unknown upload fails the send before Pilot', () => fixture(async store => {
  const saved = { ...process.env };
  const shelf = fakeShelf();
  const pilot = startPilot();
  await listenPilot(pilot.server);
  setGameShelfForTesting(shelf.client);
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${(pilot.server.address() as AddressInfo).port}`;
    process.env.PILOT_TICKET = 'test-ticket';
    const service = new SuperAgentConversations(store);
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as any;

    const first = await service.saveUploadedFile('map.json', Buffer.from('{"level":1}'), 'application/json', 'levels/one/map.json');
    const second = await service.saveUploadedFile('map.json', Buffer.from('{"level":2}'), 'application/json', 'levels/two/map.json');
    assert.equal(first.title, 'levels/one/map.json');
    assert.equal(first.filePath, 'levels/one/map.json', 'the cloud returns no server path');
    assert.ok(shelf.has('p-1', `${first.id}/levels/one/map.json`));
    assert.equal((await service.readUploadedFile(second.id)).buffer.toString(), '{"level":2}');

    const chat = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    await service.start(chat.id, { requestId: 'req-1', text: 'Use these level maps', attachments: [first, second] }, runtime);
    const done = await service.waitForChat(chat.id);
    assert.equal(done.state, 'idle', done.error);
    assert.equal(pilot.received.length, 1);
    const [sent] = pilot.received;
    assert.ok(sent.text.startsWith('Use these level maps\n\n<opendesign_turn_attachments>'), sent.text);
    // This conversation has no game: the files go to its own attachments project, mounted read-only (OPEND-6562).
    assert.match(sent.text, /"name": "levels\/one\/map.json"/);
    assert.match(sent.text, new RegExp(`"path": "/workspace/refs/_attachments/\\.openmotion/attachments/${first.id}/levels/one/map\\.json"`));
    assert.match(sent.text, new RegExp(`"path": "/workspace/refs/_attachments/\\.openmotion/attachments/${second.id}/levels/two/map\\.json"`));
    const chatProject = shelf.projectOf('og-chat-attachments:');
    assert.ok(chatProject && chatProject !== 'p-1', 'not the workspace attachments project');
    assert.ok(shelf.has(chatProject, `.openmotion/attachments/${first.id}/levels/one/map.json`));
    assert.deepEqual(pilot.mounts, [{ name: '_attachments', shelfProjectId: chatProject, access: 'ro' }]);
    // Without a game to write, the session gets the conversation's writable outputs project (OPEND-6755).
    const outputsProject = shelf.projectOf('og-chat-outputs:');
    assert.ok(outputsProject && outputsProject !== chatProject);
    assert.deepEqual(pilot.sessionProjects, [{ name: '_outputs', shelfProjectId: outputsProject, access: 'rw' }]);
    assert.match(sent.text, /<outputs path="\/workspace\/projects\/_outputs\/">/);

    const missing = { ...first, id: '00000000-0000-4000-8000-000000000999' };
    await assert.rejects(service.start(chat.id, { requestId: 'req-2', text: 'And this one', attachments: [missing] }, runtime),
      (error: unknown) => error instanceof CloudTurnError && error.status === 400);
    assert.equal(pilot.received.length, 1, 'Pilot did not get the refused message');

    // A pasted PNG on a later turn is copied, the read-only mount is refreshed, and the model is shown the image.
    const star = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const png = await service.saveUploadedFile('star.png', star, 'image/png');
    await service.start(chat.id, { requestId: 'req-3', text: 'What colour is this star?', attachments: [png] }, runtime);
    assert.equal((await service.waitForChat(chat.id)).state, 'idle');
    assert.equal(pilot.received.length, 2);
    assert.ok(shelf.has(chatProject, `.openmotion/attachments/${png.id}/star.png`));
    assert.deepEqual(pilot.mounts[1], { name: '_attachments', shelfProjectId: chatProject, access: 'ro', remount: true });
    assert.deepEqual(pilot.received[1].attachments, [{
      kind: 'image', uri: `shelf://refs/_attachments/.openmotion/attachments/${png.id}/star.png`, mimeType: 'image/png', name: 'star.png', sizeBytes: star.byteLength,
    }]);

    // Another workspace cannot read this workspace's upload.
    await fixture(async other => {
      const elsewhere = new SuperAgentConversations(other);
      await assert.rejects(elsewhere.readUploadedFile(first.id), { message: 'UPLOAD_NOT_FOUND' });
    });
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

// What the Agent saves into a conversation's outputs project reaches the library however the turn ends (OPEND-6755).
test('a cloud turn without a game lists what the Agent saved into the outputs project in the library, also when the turn fails', () => fixture(async store => {
  const saved = { ...process.env };
  const shelf = fakeShelf();
  let ending: 'completed' | 'failed' = 'completed';
  let drawn = 0;
  const outputsOf = (projects: readonly PilotProject[]) => projects.find(project => project.name === '_outputs')?.shelfProjectId;
  const pilot = startPilot({
    onInput: projects => {
      const projectId = outputsOf(projects);
      if (projectId) shelf.files.set(`${projectId}:assets/drawing-${++drawn}.png`, new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    },
    // Pilot commits every writable mount when an input completes and reports the revisions.
    final: projects => ending === 'completed'
      ? { revisions: Object.fromEntries(projects.filter(project => project.access === 'rw').map(project => [project.shelfProjectId, 'r-1'])) }
      : { state: 'failed', reason: 'model_error' },
  });
  await listenPilot(pilot.server);
  setGameShelfForTesting(shelf.client);
  const indexed: LibraryIndexInput[] = [];
  setLibraryAccess(store.directory, {
    queueCancelledOutputs: async () => assert.fail('completed and failed turns do not wait for cancellation'),
    index: async input => { indexed.push(input); return { queued: input.files.length }; },
    versionFile: async () => null,
  });
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${(pilot.server.address() as AddressInfo).port}`;
    process.env.PILOT_TICKET = 'test-ticket';
    const service = new SuperAgentConversations(store);
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as any;
    const chat = await service.create({ engine: 'codex', permissionMode: 'on-request' });

    await service.start(chat.id, { requestId: 'req-1', text: 'Draw a pixel tree' }, runtime);
    const first = await service.waitForChat(chat.id);
    assert.equal(first.state, 'idle', first.error);
    const outputsProject = shelf.projectOf('og-chat-outputs:');
    assert.ok(outputsProject);
    assert.deepEqual(indexed.map(input => [input.projectId, input.revision, input.source, input.files.map(file => file.path)]),
      [[outputsProject, 'r-1', 'generated', ['assets/drawing-1.png']]]);

    ending = 'failed';
    await service.start(chat.id, { requestId: 'req-2', text: 'And a bush' }, runtime);
    assert.equal((await service.waitForChat(chat.id)).state, 'failed');
    assert.equal(indexed.length, 2, 'a failed turn still lists what was saved');
    assert.deepEqual([indexed[1].projectId, indexed[1].revision, indexed[1].source], [outputsProject, 'r-latest', 'generated']);
    assert.deepEqual(indexed[1].files.map(file => file.path).sort(), ['assets/drawing-1.png', 'assets/drawing-2.png']);
  } finally {
    process.env = saved;
    setLibraryAccess(store.directory, undefined);
    setGameShelfForTesting(undefined);
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

test('cloud uploads: the record is kept where every replica reads it, and without Shelf the file is refused instead of kept on the disk', () => fixture(async store => {
  const saved = { ...process.env };
  const shelf = fakeShelf();
  const conversations = sharedConversations();
  setConversationStores(store.directory, conversations.replica('replica-a'));
  setGameShelfForTesting(shelf.client);
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    const upload = await new SuperAgentConversations(store).saveUploadedFile('map.json', Buffer.from('{"level":1}'), 'application/json');
    assert.deepEqual(conversations.uploads.get(upload.id)?.shelf, { projectId: 'p-1', path: `${upload.id}/map.json` });
    assert.equal(
      conversations.uploads.get(upload.id)?.sha256,
      createHash('sha256').update(Buffer.from('{"level":1}')).digest('hex'),
    );
    await assert.rejects(readFile(`${store.directory}/super-agent/uploads/${upload.id}/meta.json`), { code: 'ENOENT' });

    setConversationStores(store.directory, conversations.replica('replica-b'));
    const replicaB = new SuperAgentConversations(store);
    assert.equal((await replicaB.readUploadedFile(upload.id)).buffer.toString(), '{"level":1}', 'another replica reads it');

    setGameShelfForTesting(null);
    await assert.rejects(replicaB.saveUploadedFile('next.json', Buffer.from('{}'), 'application/json'),
      (error: unknown) => error instanceof CloudTurnError && error.status === 503 && error.message === ATTACHMENT_MESSAGES.unavailable);
    assert.equal(conversations.uploads.size, 1, 'a refused file leaves no record');
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
  }
}));

test('the cloud resource list offers workspace games, bundled Design catalog items, official brand kits, and PG+Shelf design projects', () => fixture(async store => {
  const saved = { ...process.env };
  setGameShelfForTesting(null);
  clearWorkspaceResourceCache();
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    const { game } = await gameProjectsFor(store.directory).create({ prompt: 'A small space racer', multiplayer: false });
    await designProjectsFor(store.directory).create({ requestId: 'local-design-1', title: 'Local Only Design' });

    const all = await collectWorkspaceResources(store, { kind: 'all', limit: 600 });
    const kinds = new Set(all.items.map(item => item.kind));
    assert.deepEqual(
      [...kinds].sort(),
      ['brand-kit', 'design-skill', 'design-template', 'game-project'],
      'cloud excludes local design projects, local saved kits, desktop assets, motion resources, skills, workflows, and models',
    );
    assert.deepEqual(
      all.items.filter(item => item.kind === 'game-project').map(item => item.id),
      [game.id],
    );
    assert.equal(all.counts.designTemplates, 156);
    assert.equal(all.counts.designSkills, 72);
    assert.equal(all.counts.officialBrandKits, 152);
    assert.equal(all.counts.brandKits, 0);
    assert.equal(all.counts.designProjects, 0, 'local disk design projects remain hidden in cloud mode');

    const brands = await collectWorkspaceResources(store, { kind: 'brand-kit', limit: 300 });
    assert.equal(brands.items.length, 152);
    assert.ok(brands.items.every(item => item.id.startsWith('catalog:')));

    const designTemplates = await collectWorkspaceResources(store, { kind: 'design-template', limit: 600 });
    assert.equal(designTemplates.items.length, 156);

    const designSkills = await collectWorkspaceResources(store, { kind: 'design-skill', limit: 600 });
    assert.equal(designSkills.items.length, 72);

    // When Design Studio is backed by PG+Shelf stores (`local: false`), cloud lists workspace design projects with signed preview URLs.
    await fixture(async cloudStore => {
      const records = diskDesignRecords(path.join(cloudStore.directory, 'design'));
      const designService = designProjectsFor(cloudStore.directory);
      designService.setStores({
        records,
        files: {
          snapshot: async () => ({ revision: 'rev-1', files: [] }),
          revision: async () => 'rev-1',
          read: async () => Buffer.from('<!doctype html><h1>Hi</h1>'),
          create: async () => ({ shelfProjectId: 'shelf-design-1' }),
          commit: async () => ({ revision: 'rev-1', files: [] }),
          retain: async () => ({}),
          remove: async () => {},
          directory: () => undefined,
        },
        exports: {
          save: async () => ({}),
          read: async () => null,
          latest: async () => null,
          removeProject: async () => {},
        },
        previewBase: projectId => `https://preview.example.test/motion-api/design/raw/${projectId}/~t/tok/`,
        local: false,
      });
      const created = await designService.create({ requestId: 'cloud-design-1', title: 'Cloud Hosted Design' });
      const listed = await collectWorkspaceResources(cloudStore, { kind: 'design-project', limit: 50 });
      assert.equal(listed.items.length, 1);
      assert.equal(listed.items[0]!.id, created.id);
      assert.equal(
        listed.items[0]!.previewUrl,
        `https://preview.example.test/motion-api/design/raw/${created.id}/~t/tok/index.html`,
      );

      // When cloud Motion projects are registered via PG, cloud lists and searches them by title (OPEND-6781).
      const MOTION_ID = '8bc46b25-cc73-497c-9284-db902dc6b67c';
      const MOTION_TPL_ID = '9c2f5b41-7e31-4a82-9a14-31bc9c7420aa';
      setMotionProjectLister(cloudStore.directory, async () => [
        { id: MOTION_ID, title: '晨光' },
        { id: MOTION_TPL_ID, title: 'Launch Reel', templateId: 'kinetic-launch' },
      ]);
      try {
        const projects = await collectWorkspaceResources(cloudStore, { kind: 'projects', limit: 50 });
        assert.equal(projects.counts.motionProjects, 2);
        const motionItems = projects.items.filter(item => item.kind === 'motion-project');
        assert.deepEqual(motionItems, [
          { id: MOTION_ID, kind: 'motion-project', title: '晨光', subtitle: 'Motion project' },
          { id: MOTION_TPL_ID, kind: 'motion-project', title: 'Launch Reel', subtitle: 'Template · kinetic-launch' },
        ]);

        const searched = await collectWorkspaceResources(cloudStore, { kind: 'all', query: '晨光', limit: 60 });
        assert.deepEqual(
          searched.items.filter(item => item.kind === 'motion-project'),
          [{ id: MOTION_ID, kind: 'motion-project', title: '晨光', subtitle: 'Motion project' }],
        );
      } finally {
        setMotionProjectLister(cloudStore.directory, undefined);
      }
    });
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
    clearWorkspaceResourceCache();
  }
}));

test('an OAuth agent lists only its own Motion projects through the request scope (OPEND-6781)', () => fixture(async store => {
  const saved = { ...process.env };
  setGameShelfForTesting(null);
  clearWorkspaceResourceCache();
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    const owner = '00000000-0000-4000-8000-000000000001';
    const MINE = '8bc46b25-cc73-497c-9284-db902dc6b67c';
    const LEGACY = '1f8e3b6a-2c47-4b0f-9f1a-6d0b6b0f7c11';
    const TEAMMATE = 'c0f4e6f6-0dd0-4a63-8a5a-2c2a5a0f4d22';
    const listed: Array<{ restrictToOwnerUserId?: string } | undefined> = [];
    // Stands in for the api's lister, which narrows the same way in SQL.
    setMotionProjectLister(store.directory, scope => {
      listed.push(scope);
      const all = [{ id: MINE, title: 'My cut' }, { id: LEGACY, title: 'Old cut' }, { id: TEAMMATE, title: 'Teammate cut' }];
      return Promise.resolve(scope?.restrictToOwnerUserId ? all.filter(project => project.id !== TEAMMATE) : all);
    });
    try {
      const workspace = await collectWorkspaceResources(store, { kind: 'motion-project', limit: 50 });
      assert.equal(workspace.items.length, 3, 'a browser session sees the workspace projects');
      assert.equal(listed.at(-1), undefined, 'and asks the lister without a scope');

      const agent = await runWithMotionProjectScope({ restrictToOwnerUserId: owner }, () =>
        collectWorkspaceResources(store, { kind: 'motion-project', limit: 50 }),
      );
      assert.deepEqual(listed.at(-1), { restrictToOwnerUserId: owner }, 'the request scope reaches the registered lister');
      assert.deepEqual(agent.items.map(item => item.id), [MINE, LEGACY], 'a teammate project stays out of an OAuth turn');

      // The scope belongs to its own request: the next call is not narrowed by it.
      const after = await collectWorkspaceResources(store, { kind: 'motion-project', limit: 50 });
      assert.equal(after.items.length, 3);
      assert.equal(listed.at(-1), undefined);
    } finally {
      setMotionProjectLister(store.directory, undefined);
    }
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
    clearWorkspaceResourceCache();
  }
}));

test('a library asset is copied into the game project pinned to its revision, under its own asset and version', async () => {
  const copies: { projectId: string; files: Parameters<PilotAttachmentSources['copyToGame']>[1] }[] = [];
  const withLibrary = sources({
    libraryVersion,
    copyToGame: async (projectId, files) => { copies.push({ projectId, files }); },
  });
  const asset: SuperAgentResourceAttachment = { id: ASSET_ID, versionId: VERSION_ID, kind: 'asset', title: 'Hero', modality: 'image' };
  const { text, attachments } = await handOver([asset], { projectId: 'game-p', showImages: true, sources: withLibrary });
  const target = libraryAttachmentPath(ASSET_ID, VERSION_ID, 'hero.png');
  assert.deepEqual(copies, [{
    projectId: 'game-p',
    files: [{ from: { projectId: 'game-other', path: 'assets/hero.png', revision: 'r7' }, contentType: 'image/png', path: target }],
  }]);
  assert.deepEqual(parse(text), [{
    type: 'library-asset', name: 'Hero', assetId: ASSET_ID, versionId: VERSION_ID, mimeType: 'image/png', sizeBytes: 4096,
    path: `${GAME_DIR}.openmotion/attachments/${target}`, shownToModel: true,
  }]);
  assert.deepEqual(attachments.map(ref => [ref.uri, ref.name]), [[`shelf://projects/game-1/.openmotion/attachments/${target}`, 'hero.png']]);

  // Without a cloud library, or for a version not in this workspace's library, the send stops.
  await assert.rejects(preparePilotAttachments([asset], sources()),
    (error: unknown) => error instanceof CloudTurnError && error.message === PILOT_ATTACHMENT_MESSAGES.unsupported);
  await assert.rejects(preparePilotAttachments([{ ...asset, versionId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' }], withLibrary),
    (error: unknown) => error instanceof CloudTurnError && error.message === PILOT_ATTACHMENT_MESSAGES.missing);
});

test('an upload written to Shelf is handed to the library; screenshots are not, and a library failure keeps the upload', () => fixture(async store => {
  const shelf = fakeShelf();
  const indexed: unknown[] = [];
  let failIndex = false;
  const attachments = shelfAttachmentStore({
    client: shelf.client, workspaceKey: 'ws-1',
    indexLibrary: () => async input => {
      if (failIndex) throw new Error('library unavailable');
      indexed.push(input);
    },
  });
  const upload = await attachments.write({ kind: 'upload', id: 'u-1', name: 'a.png', relativePath: 'a.png' }, Buffer.from('png!'), 'image/png');
  assert.deepEqual(indexed, [{
    projectId: upload.shelf!.projectId,
    revision: '1',
    files: [{ path: 'u-1/a.png', size: 4, etag: 'e-u-1/a.png' }],
    source: 'upload',
  }]);
  await attachments.write({ kind: 'screenshot', dir: '', id: 'shot-1', filename: 'shot-1.png' }, Buffer.from('png!'), 'image/png');
  assert.equal(indexed.length, 1);
  failIndex = true;
  const kept = await attachments.write({ kind: 'upload', id: 'u-2', name: 'b.png', relativePath: 'b.png' }, Buffer.from('png!'), 'image/png');
  assert.ok(shelf.has(kept.shelf!.projectId, 'u-2/b.png'));
}));

test('a design template is handed to the Agent by its ID and catalog title; an attached design project is mounted, not handed over (OPEND-6489)', async () => {
  const withCatalog = sources({
    catalogEntry: async (kind, id) => (kind === 'design-template' && id === 'dashboard' ? { title: 'Dashboard' } : null),
  });
  const template: SuperAgentResourceAttachment = { id: 'dashboard', kind: 'design-template', title: 'Old title' };
  const project: SuperAgentResourceAttachment = { id: 'design-1', kind: 'design-project', title: 'Deck' };
  const { text, attachments } = await handOver([template, project], { sources: withCatalog });
  assert.deepEqual(parse(text), [{ type: 'design-template', templateId: 'dashboard', title: 'Dashboard' }]);
  assert.deepEqual(attachments, []);
  await assert.rejects(preparePilotAttachments([{ ...template, id: 'gone' }], withCatalog),
    (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.code === 'template_not_found');
});

test('a design Skill and a catalog Brand Kit reach the Agent by ID; the user\'s own Brand Kit and a missing design project are refused (OPEND-6489)', async () => {
  const lookups: string[] = [];
  const designs = new Set(['design-1']);
  const withCatalog = sources({
    catalogEntry: async (kind, id) => {
      lookups.push(`${kind}:${id}`);
      if (kind === 'design-skill' && id === 'pitch-deck') return { title: 'Pitch deck', scenario: 'deck' };
      if (kind === 'design-system' && id === 'linear') return { title: 'Linear' };
      if (kind === 'skill') return undefined;
      return null;
    },
    hasDesign: async projectId => designs.has(projectId),
  });
  const skill: SuperAgentResourceAttachment = { id: 'pitch-deck', kind: 'design-skill', title: 'Old' };
  const kit: SuperAgentResourceAttachment = { id: 'catalog:linear', kind: 'brand-kit', title: 'Linear' };
  const { text } = await handOver([skill, kit, { id: 'design-1', kind: 'design-project', title: 'Deck' }], { sources: withCatalog });
  assert.deepEqual(parse(text), [
    { type: 'design-skill', skillId: 'pitch-deck', title: 'Pitch deck', scenario: 'deck' },
    { type: 'design-system', designSystemId: 'linear', title: 'Linear' },
  ]);
  assert.deepEqual(lookups, ['design-skill:pitch-deck', 'design-system:linear']);

  const rejects = (attachment: SuperAgentResourceAttachment, code: string, message: string) =>
    assert.rejects(preparePilotAttachments([attachment], withCatalog),
      (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.code === code && error.message === message);
  await rejects({ ...skill, id: 'gone' }, 'skill_not_found', PILOT_ATTACHMENT_MESSAGES.skillNotFound);
  await rejects({ ...kit, id: 'catalog:gone' }, 'brand_kit_not_found', PILOT_ATTACHMENT_MESSAGES.brandKitNotFound);
  await rejects({ ...kit, id: 'kit-of-mine' }, 'brand_kit_unsupported', PILOT_ATTACHMENT_MESSAGES.ownBrandKit);
  await rejects({ id: 'design-gone', kind: 'design-project', title: 'Deck' }, 'design_project_not_found', PILOT_ATTACHMENT_MESSAGES.designProjectNotFound);
  // A catalog this deployment does not have refuses the attachment rather than calling it missing.
  await rejects({ id: 'brand-promo', kind: 'skill', title: 'Brand promo' }, 'attachment_unsupported', PILOT_ATTACHMENT_MESSAGES.unsupported);
});

test('a Motion project and a Motion editor annotation name the project by ID for the Agent\'s Motion tools, with or without a game (OPEND-6673)', async () => {
  const MOTION_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const project: SuperAgentResourceAttachment = { id: MOTION_ID, kind: 'motion-project', title: 'Promo cut' };
  const selection = annotation({
    mode: 'motion-selection',
    pageUrl: `/motion-api/editor/${MOTION_ID}`,
    region: undefined,
    viewport: undefined,
    screenshotUrl: undefined,
    comment: 'Shorten the intro',
    filePath: 'index.html',
    artifactId: `motion:${MOTION_ID}`,
    artifactKind: 'motion-project',
    projectId: MOTION_ID,
    revision: undefined,
  });
  for (const projectId of ['game-p', undefined]) {
    copied.length = 0;
    const { text, attachments } = await handOver([project, selection], { projectId });
    const [projectEntry, selectionEntry] = parse(text);
    assert.deepEqual(projectEntry, { type: 'motion-project', studio: 'motion', projectId: MOTION_ID, title: 'Promo cut' });
    assert.equal(selectionEntry.type, 'preview-annotation');
    assert.equal(selectionEntry.studio, 'motion');
    assert.equal(selectionEntry.projectId, MOTION_ID);
    assert.equal(selectionEntry.gameId, undefined);
    assert.equal(selectionEntry.comment, 'Shorten the intro');
    assert.deepEqual(attachments, []);
    assert.deepEqual(copied, [], 'nothing is copied into the game');
  }
  const untitled = await handOver([{ ...project, title: '' }]);
  assert.deepEqual(parse(untitled.text), [{ type: 'motion-project', studio: 'motion', projectId: MOTION_ID }]);
  const refused = (attachment: SuperAgentResourceAttachment) => assert.rejects(
    preparePilotAttachments([attachment], sources()),
    (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.message === PILOT_ATTACHMENT_MESSAGES.unsupported,
  );
  await refused({ ...project, id: '' });
  await refused({ ...project, id: `${MOTION_ID}${'x'.repeat(20000)}` });
  const legacy = await handOver([annotation({ artifactKind: 'motion-project', projectId: 'not-a-project-id', screenshotUrl: undefined })]);
  const [legacyEntry] = parse(legacy.text);
  assert.equal(legacyEntry.type, 'preview-annotation', 'an annotation without a valid project ID is still handed over');
  assert.equal(legacyEntry.projectId, undefined);
});

test('a Motion project the workspace does not have, or keeps in the trash, stops the send; its title is the workspace\'s (OPEND-6673)', async () => {
  const LIVE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const GONE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  const asked: string[] = [];
  const withMotion = sources({
    motionProject: async projectId => { asked.push(projectId); return projectId === LIVE ? { title: 'Promo cut' } : null; },
  });
  const sent: SuperAgentResourceAttachment[] = [{ id: LIVE, kind: 'motion-project', title: 'Stale title' }, { id: 'game-1', kind: 'game-project', title: 'Game' }];
  const { text } = await handOver(sent, { sources: withMotion });
  assert.deepEqual(parse(text), [{ type: 'motion-project', studio: 'motion', projectId: LIVE, title: 'Promo cut' }]);
  // The conversation keeps the workspace title too, so later turn contexts list the same name.
  const prepared = await preparePilotAttachments(sent, withMotion);
  assert.deepEqual(withMotionTitles(sent, prepared?.motionTitles), [{ id: LIVE, kind: 'motion-project', title: 'Promo cut' }, sent[1]]);
  const unchecked = await preparePilotAttachments(sent, sources());
  assert.deepEqual(withMotionTitles(sent, unchecked?.motionTitles), sent, 'a title nothing checked stays as sent');
  const notFound = (attachment: SuperAgentResourceAttachment) => assert.rejects(
    preparePilotAttachments([attachment], withMotion),
    (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.code === 'motion_project_not_found'
      && error.message === PILOT_ATTACHMENT_MESSAGES.motionProjectNotFound,
  );
  await notFound({ id: GONE, kind: 'motion-project', title: 'Deleted' });
  await notFound(annotation({ artifactKind: 'motion-project', projectId: GONE, screenshotUrl: undefined }));
  assert.deepEqual(asked, [LIVE, LIVE, GONE, GONE]);
  const failing = sources({ motionProject: async () => { throw new Error('database down'); } });
  await assert.rejects(preparePilotAttachments([{ id: LIVE, kind: 'motion-project', title: 'x' }], failing),
    (error: unknown) => error instanceof CloudTurnError && error.status === 503 && error.code === 'motion_projects_unavailable');
});

test('a Motion Skill or template is named by its ID and catalog title, with or without a game (OPEND-6350)', async () => {
  const lookups: string[] = [];
  const withCatalog = sources({
    catalogEntry: async (kind, id) => {
      lookups.push(`${kind}:${id}`);
      if (kind === 'skill' && id === 'brand-promo') return { title: 'Brand promo' };
      if (kind === 'motion-template' && id === 'tpl-1') return { title: 'Product launch' };
      return null;
    },
  });
  const skill: SuperAgentResourceAttachment = { id: 'brand-promo', kind: 'skill', title: 'Old title' };
  const template: SuperAgentResourceAttachment = { id: 'tpl-1', kind: 'motion-template', title: 'Launch' };
  for (const projectId of [undefined, 'game-p']) {
    const { text, attachments } = await handOver([skill, template], { projectId, sources: withCatalog });
    assert.deepEqual(parse(text), [
      { type: 'skill', skillId: 'brand-promo', title: 'Brand promo' },
      { type: 'motion-template', templateId: 'tpl-1', title: 'Product launch' },
    ]);
    assert.deepEqual(attachments, []);
  }
  assert.deepEqual(lookups.slice(0, 2), ['skill:brand-promo', 'motion-template:tpl-1']);

  const rejects = (attachment: SuperAgentResourceAttachment, using: PilotAttachmentSources, code: string, message: string) =>
    assert.rejects(preparePilotAttachments([attachment], using),
      (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.code === code && error.message === message);
  await rejects({ ...skill, id: 'gone' }, withCatalog, 'skill_not_found', PILOT_ATTACHMENT_MESSAGES.skillNotFound);
  await rejects({ ...template, id: 'gone' }, withCatalog, 'template_not_found', PILOT_ATTACHMENT_MESSAGES.templateNotFound);
  // A deployment without the Motion catalog refuses them rather than dropping them.
  await rejects(skill, sources(), 'attachment_unsupported', PILOT_ATTACHMENT_MESSAGES.unsupported);
  // A catalog that cannot be read is temporarily unavailable, not a missing Skill.
  await assert.rejects(
    preparePilotAttachments([skill], sources({ catalogEntry: async () => { throw new Error('catalog down'); } })),
    (error: unknown) => error instanceof CloudTurnError && error.status === 503 && error.code === 'catalog_unavailable'
      && error.message === PILOT_ATTACHMENT_MESSAGES.catalogUnavailable,
  );
});

test('a Skills page technique card without a library SKILL.md hands the Agent its technique (OPEND-6350)', async () => {
  const cards = await loadSkillCards();
  const library = new Set((await loadLibrarySkills(undefined, false)).map(item => item.id));
  const card = cards.get('godot');
  assert.ok(card?.technique && card.title, 'godot is a technique card on the Skills page');
  assert.equal(library.has('godot'), false, 'godot has no library SKILL.md');

  const withCards = sources({
    catalogEntry: async (_kind, id) => {
      const found = cards.get(id);
      return found?.technique ? { title: found.title, technique: found.technique, repository: found.repository } : null;
    },
  });
  const { text } = await handOver([{ id: 'godot', kind: 'skill', title: 'Godot' }], { sources: withCards });
  assert.deepEqual(parse(text), [{
    type: 'skill', skillId: 'godot', title: card.title, technique: card.technique,
    ...(card.repository ? { repository: card.repository } : {}),
  }]);
});

test('uploads enforce conversation ownership across start, enqueueMessage, and updateQueuedMessage (OPEND-6430)', () => fixture(async store => {
  const saved = { ...process.env };
  const shelf = fakeShelf();
  const pilot = startPilot();
  await listenPilot(pilot.server);
  setGameShelfForTesting(shelf.client);
  let service: SuperAgentConversations | undefined;
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    process.env.PILOT_URLS = `http://127.0.0.1:${(pilot.server.address() as AddressInfo).port}`;
    process.env.PILOT_TICKET = 'test-ticket';
    const client = createPilotClient(process.env)!;
    service = new SuperAgentConversations(store, {
      pilotSessions: createPilotSessions({
        workspaceDir: store.directory,
        persist: async () => {},
        client: () => client,
      }),
    });
    const runtime = { origin: 'http://127.0.0.1:4173', phase1: () => { throw new Error('not used'); } } as any;

    const chatG1 = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    const chatG2 = await service.create({ engine: 'codex', permissionMode: 'on-request' });

    // Invalid chatId is rejected at upload time.
    await assert.rejects(
      service.saveUploadedFile('bad.txt', Buffer.from('x'), 'text/plain', undefined, '../bad'),
      /Invalid conversation ID/,
    );

    // Upload explicitly scoped to G1 cannot be attached to G2 via start, queue, or queue edit.
    const g1Upload = await service.saveUploadedFile(
      'g1-only.txt',
      Buffer.from('belongs to G1'),
      'text/plain',
      'g1-only.txt',
      chatG1.id,
    );
    const isMismatch = (error: unknown) =>
      error instanceof CloudTurnError && error.status === 409 && error.code === 'ATTACHMENT_CHAT_MISMATCH';

    await assert.rejects(
      service.start(chatG2.id, { requestId: 'req-g2-start', text: 'Use G1 file', attachments: [g1Upload] }, runtime),
      isMismatch,
    );
    await assert.rejects(
      service.enqueueMessage(chatG2.id, { requestId: 'req-g2-queue', text: 'Queue G1 file', attachments: [g1Upload] }),
      isMismatch,
    );

    // Queue a valid message in G2, then verify patching it to attach G1's upload is rejected.
    const queuedInG2 = await service.enqueueMessage(chatG2.id, { requestId: 'req-g2-valid', text: 'Valid queued message' });
    const queuedId = queuedInG2.queuedMessages?.[0]?.id;
    assert.ok(queuedId);
    await assert.rejects(
      service.updateQueuedMessage(chatG2.id, queuedId!, { text: 'Hijack G1 upload', attachments: [g1Upload] }),
      isMismatch,
    );
    assert.equal(pilot.received.length, 0, 'mismatched upload never reaches Pilot');

    // G1 itself can use its own upload cleanly.
    await service.start(chatG1.id, { requestId: 'req-g1-ok', text: 'Use my G1 file', attachments: [g1Upload] }, runtime);
    assert.equal((await service.waitForChat(chatG1.id)).state, 'idle');
    assert.equal(pilot.received.length, 1);

    // An unbound draft upload is NOT claimed if a start fails (e.g. nonexistent conversation ID).
    const draftUpload = await service.saveUploadedFile('draft.txt', Buffer.from('draft notes'), 'text/plain');
    await assert.rejects(
      service.start('00000000-0000-4000-8000-000000000404', { requestId: 'req-missing-chat', text: 'Missing chat', attachments: [draftUpload] }, runtime),
      /CONVERSATION_NOT_FOUND/,
    );
    assert.equal((await service.uploadMeta(draftUpload.id))?.chatId, undefined, 'failed start must not claim unbound upload');

    // Once accepted by G1, the draft upload is claimed and then blocked from G2.
    await service.start(chatG1.id, { requestId: 'req-g1-claim', text: 'Claim draft upload', attachments: [draftUpload] }, runtime);
    assert.equal((await service.waitForChat(chatG1.id)).state, 'idle');
    assert.equal((await service.uploadMeta(draftUpload.id))?.chatId, chatG1.id);

    await assert.rejects(
      service.start(chatG2.id, { requestId: 'req-g2-reuse-draft', text: 'Reuse claimed draft', attachments: [draftUpload] }, runtime),
      isMismatch,
    );
  } finally {
    await service?.close();
    process.env = saved;
    setGameShelfForTesting(undefined);
    pilot.server.closeAllConnections?.();
    await new Promise<void>(resolve => pilot.server.close(() => resolve()));
  }
}));

/** Holds every claim until `count` have arrived, so the claims of a test really are in flight together. */
function claimBarrier(count: number) {
  let arrived = 0;
  let release = () => {};
  const all = new Promise<void>(resolve => { release = resolve; });
  // A test that never reaches the count ends by itself instead of hanging on the barrier.
  setTimeout(release, 5_000).unref?.();
  return async () => {
    arrived += 1;
    if (arrived >= count) release();
    await all;
  };
}

/** The stores, with every upload claim waiting for the others of the test before it is made. */
function racingClaims(stores: ConversationStores, arrive: () => Promise<void>): ConversationStores {
  return {
    ...stores,
    uploads: {
      ...stores.uploads,
      claimChat: async (uploadId, chatId) => {
        await arrive();
        return await stores.uploads.claimChat(uploadId, chatId);
      },
    },
  };
}

test('a queued edit another replica drops before the save does not lock its draft upload (OPEND-6430)', () => fixture(async store => {
  const conversations = sharedConversations();
  setConversationStores(store.directory, conversations.replica('replica-a'));
  const service = new SuperAgentConversations(store);
  try {
    const editing = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    const other = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    const draft = await service.saveUploadedFile('draft.txt', Buffer.from('draft notes'), 'text/plain');
    assert.equal((await service.uploadMeta(draft.id))?.chatId, undefined, 'an upload without a conversation is a draft');
    const queueId = (await service.enqueueMessage(editing.id, { requestId: 'req-edit-1', text: 'Draft without the file' }))
      .queuedMessages?.[0]?.id;
    const otherQueueId = (await service.enqueueMessage(other.id, { requestId: 'req-other-1', text: 'Draft without the file' }))
      .queuedMessages?.[0]?.id;
    assert.ok(queueId && otherQueueId);

    // The queued message is gone before this edit's save lands, so the edit cannot be saved at all.
    conversations.beforeSave.push(() => conversations.saveElsewhere(editing.id, saved => {
      saved.queuedMessages = saved.queuedMessages?.filter(item => item.id !== queueId);
    }));
    await assert.rejects(
      service.updateQueuedMessage(editing.id, queueId!, { text: 'Send the draft', attachments: [draft] }),
      /Queued message is no longer pending|CHAT_SAVE_CONFLICT/,
    );
    assert.equal((await service.uploadMeta(draft.id))?.chatId, undefined, 'a rejected edit claims no draft upload');
    assert.equal(
      conversations.stored(editing.id).queuedMessages?.some(item => item.id === queueId) ?? false,
      false,
      'the queued message another replica removed stays removed',
    );

    // The person moves the same draft into the other conversation, which is still allowed to claim it.
    await service.updateQueuedMessage(other.id, otherQueueId!, { text: 'Send the draft here', attachments: [draft] });
    assert.equal((await service.uploadMeta(draft.id))?.chatId, other.id, 'the draft is attachable elsewhere after the failed edit');
  } finally {
    await service.close();
  }
}));

test('two conversations claiming one draft upload at once: one wins and the other is refused (OPEND-6430)', () => fixture(async store => {
  const conversations = sharedConversations();
  const arrive = claimBarrier(2);
  setConversationStores(store.directory, racingClaims(conversations.replica('replica-a'), arrive));
  const replicaA = new SuperAgentConversations(store);
  setConversationStores(store.directory, racingClaims(conversations.replica('replica-b'), arrive));
  const replicaB = new SuperAgentConversations(store);
  try {
    const chatA = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    const chatB = await replicaA.create({ engine: 'codex', permissionMode: 'on-request' });
    const draft = await replicaA.saveUploadedFile('shared.txt', Buffer.from('one file, two conversations'), 'text/plain');

    // Both replicas queue a message with the same draft upload; both claims are in flight before either is made.
    const settle = (run: Promise<unknown>) => run.then(() => 'queued' as const, (error: unknown) => error);
    const outcomes = await Promise.all([
      settle(replicaA.enqueueMessage(chatA.id, { requestId: 'req-a-1', text: 'Use it here', attachments: [draft] })),
      settle(replicaB.enqueueMessage(chatB.id, { requestId: 'req-b-1', text: 'Use it there', attachments: [draft] })),
    ]);
    const winner = outcomes.findIndex(outcome => outcome === 'queued');
    assert.equal(outcomes.filter(outcome => outcome === 'queued').length, 1, 'exactly one conversation claims the draft');
    const refused = outcomes[1 - winner];
    assert.ok(
      refused instanceof CloudTurnError && refused.status === 409 && refused.code === 'ATTACHMENT_CHAT_MISMATCH',
      'the claim that lost reports the draft as another conversation\'s',
    );
    const winnerId = winner === 0 ? chatA.id : chatB.id;
    const loserId = winner === 0 ? chatB.id : chatA.id;
    assert.equal((await replicaA.uploadMeta(draft.id))?.chatId, winnerId, 'the winner keeps the draft');
    assert.equal((await replicaA.get(loserId)).queuedMessages?.length ?? 0, 0, 'the refused message is not left queued');

    // The losing claim never overwrites the winner: that conversation cannot take the draft afterwards either.
    await assert.rejects(
      replicaA.enqueueMessage(loserId, { requestId: 'req-loser-2', text: 'Try the draft again', attachments: [draft] }),
      (error: unknown) => error instanceof CloudTurnError && error.code === 'ATTACHMENT_CHAT_MISMATCH',
    );
    assert.equal((await replicaA.uploadMeta(draft.id))?.chatId, winnerId, 'the winner\'s conversation is unchanged');

    // The upload record itself refuses the second claim, not only the queue in front of it.
    const direct = await replicaA.saveUploadedFile('direct.txt', Buffer.from('claimed once'), 'text/plain');
    const claims = await Promise.all([
      conversations.replica('replica-a').uploads.claimChat(direct.id, 'chat-one'),
      conversations.replica('replica-b').uploads.claimChat(direct.id, 'chat-two'),
    ]);
    assert.deepEqual([...claims].sort(), ['claimed', 'conflict'], 'one claim binds the upload and the other is refused');
    const boundTo = claims[0] === 'claimed' ? 'chat-one' : 'chat-two';
    assert.equal(
      (await conversations.replica('replica-a').uploads.read(direct.id))?.chatId,
      boundTo,
      'the refused claim never overwrites the winner',
    );
  } finally {
    await replicaA.close();
    await replicaB.close();
  }
}));

test('motion-project attachments and motion editor annotations serialize for cloud Pilot turns', async () => {
  const projectId = '11111111-1111-4111-8111-111111111111';
  const motionAttachment: SuperAgentResourceAttachment = {
    id: projectId,
    kind: 'motion-project',
    title: 'Launch Reel',
  };
  const motionAnnotation: SuperAgentResourceAttachment = {
    id: 'motion-sel-1',
    kind: 'browser-annotation',
    title: 'Headline · 2.4s',
    annotation: {
      mode: 'motion-selection',
      pageUrl: `/#project/${projectId}`,
      pageTitle: 'Launch Reel',
      artifactId: `motion:${projectId}`,
      artifactKind: 'motion-project',
      projectId,
      compositionPath: 'scenes/intro.html',
      timeSec: 2.4,
      durationSec: 12,
      timeRange: { start: 2.0, end: 4.5 },
      comment: 'Make this headline brighter',
      selectedElements: [
        {
          label: 'Headline',
          tagName: 'h1',
          selector: '#hero-title',
          hfId: 'hf-1',
          sourceFile: '/~t/om_gpt_secret123.sig456/scenes/intro.html?omBridge=tok_secret',
          text: 'Config 2026 https://preview.example/~t/om_gpt_secret123.sig456/index.html?omBridge=tok_secret',
        },
      ],
      timelineClips: [
        {
          id: 'clip-1',
          label: 'Intro ?omBridge=tok_secret',
          start: 0,
          duration: 4.5,
          track: 0,
          kind: 'composition',
          sourceFile: '/~t/om_gpt_secret123.sig456/scenes/intro.html?omBridge=tok_secret',
          selector: '#clip-1[data-url="https://preview.example/~t/om_gpt_secret123.sig456/clip.mp4?omBridge=tok_secret"]',
          src: 'https://preview.example/~t/om_gpt_secret123.sig456/assets/intro.mp4?omBridge=tok_secret',
        },
      ],
    },
  };
  const sanitized = sanitizeBrowserAnnotation(motionAnnotation.annotation!);
  assert.doesNotMatch(
    JSON.stringify(sanitized.timelineClips),
    /om_gpt_secret123|omBridge|tok_secret/,
    'sanitizeBrowserAnnotation redacts timeline clip sourceFile, selector, and src',
  );
  const { text } = await handOver([motionAttachment, motionAnnotation], { projectId: 'game-p' });
  const entries = parse(text);
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], {
    type: 'motion-project',
    studio: 'motion',
    projectId,
    title: 'Launch Reel',
  });
  assert.equal(entries[1].type, 'preview-annotation');
  assert.equal(entries[1].studio, 'motion');
  assert.equal(entries[1].projectId, projectId);
  assert.equal(entries[1].compositionPath, 'scenes/intro.html');
  assert.equal(entries[1].timeSec, 2.4);
  assert.deepEqual(entries[1].timeRange, { start: 2.0, end: 4.5 });
  assert.equal((entries[1].timelineClips as Array<{ id: string }>)[0].id, 'clip-1');
  assert.equal((entries[1].selectedElements as Array<{ selector: string }>)[0].selector, '#hero-title');
  assert.doesNotMatch(text, /om_gpt_secret123|omBridge|tok_secret/, 'Motion selection fields redact preview tokens');
});

test('brand-kit catalog attachments accept both catalog:<id> and design-system:<id> prefixes while still rejecting user brand kits', async () => {
  assert.equal(catalogBrandKitId('catalog:vercel'), 'vercel');
  assert.equal(catalogBrandKitId('design-system:vercel'), 'vercel');
  assert.equal(catalogBrandKitId('user-brand-kit-1'), undefined);

  const catalogLookups: Array<{ kind: string; id: string }> = [];
  const prepared = await preparePilotAttachments(
    [
      { id: 'catalog:vercel', kind: 'brand-kit', title: 'Vercel' },
      { id: 'design-system:linear', kind: 'brand-kit', title: 'Linear' },
    ],
    {
      upload: async () => null,
      screenshot: async () => null,
      hasGame: async () => false,
      copyToGame: async () => {},
      catalogEntry: async (kind, id) => {
        catalogLookups.push({ kind, id });
        return { title: id === 'vercel' ? 'Vercel' : 'Linear' };
      },
    },
  );
  assert.ok(prepared);
  const { text } = await prepared.handOver({ showImages: false });
  assert.deepEqual(catalogLookups, [
    { kind: 'design-system', id: 'vercel' },
    { kind: 'design-system', id: 'linear' },
  ]);
  const entries = parse(text);
  assert.deepEqual(entries, [
    { type: 'design-system', designSystemId: 'vercel', title: 'Vercel' },
    { type: 'design-system', designSystemId: 'linear', title: 'Linear' },
  ]);

  await assert.rejects(
    preparePilotAttachments(
      [{ id: 'my-private-kit', kind: 'brand-kit', title: 'Private Kit' }],
      {
        upload: async () => null,
        screenshot: async () => null,
        hasGame: async () => false,
        copyToGame: async () => {},
        catalogEntry: async () => ({ title: 'Private Kit' }),
      },
    ),
    (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.code === 'brand_kit_unsupported',
  );
});

test('design review browser-annotations validate design project membership, emit studio=design & commentId, and extract target project IDs', async () => {
  const designProjectId = 'design-ann-proj-1';
  const annotationAttachment: SuperAgentResourceAttachment = {
    id: 'ann-design-1',
    kind: 'browser-annotation',
    title: 'Design Review Comment',
    subtitle: 'index.html',
    annotation: {
      mode: 'design-comment',
      projectId: designProjectId,
      revision: '3',
      commentId: 'cmt_001',
      filePath: 'index.html',
      artifactId: designProjectId,
      artifactKind: 'design-project',
      comment: 'Update hero headline to Launch 2026',
    },
  };
  assert.deepEqual(attachedDesignProjectIds([annotationAttachment]), [designProjectId]);

  const prepared = await preparePilotAttachments([annotationAttachment], {
    upload: async () => null,
    screenshot: async () => null,
    hasGame: async () => false,
    hasDesign: async id => id === designProjectId,
    copyToGame: async () => {},
  });
  assert.ok(prepared);
  const { text } = await prepared.handOver({ showImages: false });
  const entries = parse(text);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].type, 'preview-annotation');
  assert.equal(entries[0].studio, 'design');
  assert.equal(entries[0].projectId, designProjectId);
  assert.equal(entries[0].commentId, 'cmt_001');
  assert.equal(entries[0].filePath, 'index.html');

  await assert.rejects(
    preparePilotAttachments([annotationAttachment], {
      upload: async () => null,
      screenshot: async () => null,
      hasGame: async () => false,
      hasDesign: async () => false,
      copyToGame: async () => {},
    }),
    (error: unknown) => error instanceof CloudTurnError && error.status === 400 && error.code === 'design_project_not_found',
  );
});

test('OPEND-8595: uploaded-file entries expose uploadId and readChatUploadBytes enforces strict lowercase chatId ownership', () => fixture(async store => {
  const saved = { ...process.env };
  const shelf = fakeShelf();
  setGameShelfForTesting(shelf.client);
  try {
    process.env.APP_DEPLOYMENT_MODE = 'cloud';
    const service = new SuperAgentConversations(store);
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02]);

    const chatA = await service.create({ engine: 'codex', permissionMode: 'on-request' });
    const chatB = await service.create({ engine: 'codex', permissionMode: 'on-request' });

    // 1. Upload explicitly scoped to chatA (e.g. uploaded inside an existing conversation)
    const scopedUpload = await service.saveUploadedFile('F018.png', png, 'image/png', undefined, chatA.id);
    const prepared = await preparePilotAttachments([scopedUpload], {
      upload: async id => (id === scopedUpload.id ? { relativePath: 'F018.png', mimeType: 'image/png', sizeBytes: png.length, shelf: null } : null),
      screenshot: async () => null,
      hasGame: async () => false,
      copyToGame: async () => {},
    });
    assert.ok(prepared);
    const entries = parse((await prepared.handOver({ showImages: false })).text);
    assert.equal(entries[0].type, 'uploaded-file');
    assert.equal(entries[0].uploadId, scopedUpload.id);

    // Same conversation (even uppercase chatId) reads bytes cleanly
    const okScoped = await service.readChatUploadBytes(chatA.id.toUpperCase(), scopedUpload.id);
    assert.equal(okScoped.uploadId, scopedUpload.id);
    assert.equal(okScoped.filename, 'F018.png');
    assert.deepEqual(okScoped.bytes, png);

    // Different conversation is rejected with 403 ATTACHMENT_CHAT_MISMATCH
    await assert.rejects(
      () => service.readChatUploadBytes(chatB.id, scopedUpload.id),
      (err: unknown) => err instanceof CloudTurnError && err.status === 403 && err.code === 'ATTACHMENT_CHAT_MISMATCH',
    );

    // Missing chatId is rejected with 403 UPLOAD_CHAT_REQUIRED
    await assert.rejects(
      () => service.readChatUploadBytes('   ', scopedUpload.id),
      (err: unknown) => err instanceof CloudTurnError && err.status === 403 && err.code === 'UPLOAD_CHAT_REQUIRED',
    );

    // 2. Draft upload created on landing composer before chatId existed: rejected until attached to chat message history
    const draftUpload = await service.saveUploadedFile('hero.png', png, 'image/png');
    await assert.rejects(
      () => service.readChatUploadBytes(chatB.id, draftUpload.id),
      (err: unknown) => err instanceof CloudTurnError && err.status === 403 && err.code === 'ATTACHMENT_CHAT_MISMATCH',
    );
  } finally {
    process.env = saved;
    setGameShelfForTesting(undefined);
  }
}));

test('OPEND-9284: Pilot asset attachment maps Shelf file_bytes 413 to CloudTurnError 413 attachment_too_large', async () => {
  await assert.rejects(
    () => preparePilotAttachments(
      [{ kind: 'asset', id: '66666666-6666-4666-8666-666666666666', versionId: '77777777-7777-4777-8777-777777777777', title: '45s.mp4' }],
      {
        upload: async () => null,
        screenshot: async () => null,
        hasGame: async () => false,
        copyToGame: async () => {},
        libraryVersion: async () => { throw libraryStorageLimit(undefined, 'file_bytes'); },
      },
    ),
    (err: unknown) => err instanceof CloudTurnError
      && err.status === 413
      && err.code === 'attachment_too_large'
      && err.message === PILOT_ATTACHMENT_MESSAGES.assetTooLarge,
  );
});
