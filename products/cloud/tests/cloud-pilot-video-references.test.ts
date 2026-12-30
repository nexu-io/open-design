import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DesignProjects, diskDesignRecords } from '../design-projects.ts';
import { preparePilotAttachments, type PilotAttachmentSources } from '../gateway/cloud/pilot/attachments.ts';
import { checkPilotDelivery, type PilotDeliveryGames } from '../gateway/cloud/pilot/delivery.ts';
import { buildPilotInput } from '../gateway/cloud/pilot/input.ts';
import { buildCloudHostEnvironment } from '../gateway/cloud/pilot/instructions.ts';
import type { ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { shelfDesignFiles } from '../gateway/cloud/shelf/design-files.ts';

const uploads = new Map([
  ['end.png', 'image/png'], ['start.jpg', 'image/jpeg'], ['clip.mp4', 'video/mp4'], ['voice.wav', 'audio/wav'],
]);
const upload = (id: string) => ({
  id, kind: 'file' as const, rootKey: 'upload', title: 'forged', filePath: '/workspace/projects/other/forged.mp4',
});
const sources: PilotAttachmentSources = {
  async upload(id) {
    const mimeType = uploads.get(id);
    return mimeType ? {
      relativePath: id, mimeType, sizeBytes: 128, shelf: { projectId: 'workspace-uploads', path: 'files/' + id },
    } : null;
  },
  async screenshot() { return null; },
  async hasGame() { return false; },
  async copyToGame() { assert.fail('No copy expected'); },
};

for (const mountDir of ['/workspace/refs/_attachments/', '/workspace/projects/game1/']) {
  test('Pilot resolves mixed references through authorized Shelf uploads at ' + mountDir, async () => {
    const copied: string[] = [];
    const ids = [...uploads.keys()];
    const prepared = await preparePilotAttachments([...ids, ids[0]].map(upload), {
      ...sources,
      async copyToGame(projectId, files) {
        assert.equal(projectId, 'authorized-target');
        copied.push(...files.map(file => file.from.path));
      },
    });
    assert.ok(prepared);
    const { text, attachments } = await prepared.handOver({
      target: { mountDir, shelfProjectId: 'authorized-target' }, showImages: true,
    });
    const input = buildPilotInput({ text: 'Animate from start.jpg to end.png', attachments: text });
    assert.deepEqual(copied, ids.map(id => 'files/' + id));
    assert.doesNotMatch(input, /forged|workspace-uploads/);
    for (const [id, type] of uploads) {
      assert.ok(input.includes(mountDir + '.openmotion/attachments/files/' + id));
      assert.ok(input.includes(type));
    }
    assert.deepEqual(attachments.map(entry => entry.name), ['end.png', 'start.jpg']);
    assert.doesNotMatch(text, /first_frame|last_frame/, 'upload order does not assign frame roles');
  });
}

test('Pilot refuses unavailable upload IDs and never invents a path for unmounted media', async () => {
  await assert.rejects(preparePilotAttachments([upload('clip.mp4'), upload('foreign.mp4')], sources),
    { code: 'attachment_missing' });
  const prepared = await preparePilotAttachments([upload('clip.mp4')], sources);
  assert.ok(prepared);
  const handover = await prepared.handOver({ showImages: true });
  assert.doesNotMatch(handover.text, /"path"|forged/);
  assert.deepEqual(handover.attachments, []);
});

test('Pilot video instructions gate advanced references on discovery and keep frame controls separate', () => {
  const instructions = buildCloudHostEnvironment();
  assert.match(instructions, /image-to-video.*dry-run.*references:.*kind,path,role.*reference_images/);
  assert.match(instructions, /first_frame.*last_frame.*never mixed/);
  assert.match(instructions, /omni_reference_task_type.*edit.*extend/);
  assert.match(instructions, /media_sdk_required.*stop.*Never drop inputs/);
});

const videoPath = 'assets/intro.mp4';
function entry(path: string, revision: string) {
  return { kind: 'file' as const, path, size: 1024, etag: path + '-' + revision };
}

test('Game indexes the output video once at the committed revision and ignores attached inputs', async () => {
  let filesDigest: string | undefined;
  const games: PilotDeliveryGames = {
    async withShelfDeliveryLock(_id, check) { return check(); },
    async shelfProject() { return { projectId: 'shelf-game', filesDigest }; },
    async recordShelfDelivery(_id, digest) { filesDigest = digest; return { title: 'Game' }; },
  };
  const indexed: string[] = [];
  const deliver = () => checkPilotDelivery({
    games, gameId: 'game1', revision: '2',
    shelf: {
      async list({ projectId, revision }) {
        assert.equal(projectId, 'shelf-game');
        assert.equal(revision, '2');
        return { revision: '2', entries: ['index.html', videoPath, '.openmotion/attachments/files/clip.mp4'].map(p => entry(p, '2')) };
      },
    },
    async indexLibrary({ files, revision }) { indexed.push(...files.map(file => revision + '/' + file.path)); },
  });
  assert.equal(await deliver(), 'delivered');
  assert.equal(await deliver(), 'unchanged');
  assert.deepEqual(indexed, ['2/' + videoPath]);
});

test('Design saves the video and its page as a single Agent revision across replay', async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pilot-video-design-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  let revision = '1';
  const client = {
    async createProject() { return { projectId: 'shelf-design', revision }; },
    async list({ projectId }: { projectId: string }) {
      assert.equal(projectId, 'shelf-design');
      const paths = revision === '1' ? ['index.html'] : ['index.html', videoPath];
      return { revision, entries: paths.map(file => entry(file, revision)) };
    },
  } as unknown as ShelfClient;
  const designs = new DesignProjects(root);
  designs.setStores({
    records: diskDesignRecords(path.join(root, 'records')),
    files: shelfDesignFiles({ client, ownerKey: 'ws/team/u/member' }),
    exports: {
      async save() { return {}; }, async read() { return null; },
      async latest() { return null; }, async removeProject() {},
    },
    local: false,
  });
  const project = await designs.create({ requestId: 'create-design', title: 'Launch page', scenario: 'web' });
  revision = '2';
  const tracking = { chatId: 'chat1', turnId: 'turn1' };
  const result = await designs.recordAgentChange(project.id, '', tracking);
  assert.equal(result.contentChanged, true);
  assert.equal(result.version?.revision, '2');
  assert.ok(result.version?.files.some(file => file.path === videoPath));
  const replay = await designs.recordAgentChange(project.id, '', tracking);
  assert.equal(replay.version, null);
  assert.equal(replay.contentChanged, false);
  const { versions, currentVersionId } = await designs.listVersions(project.id);
  assert.equal(currentVersionId, result.version.id);
  assert.equal(versions.filter(version => version.revision === '2').length, 1);
});
