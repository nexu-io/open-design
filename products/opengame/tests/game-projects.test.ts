import { installLegacyArcade } from './legacy-arcade-fixture.ts';
import { loadMarketTrendsFeed, loadTrendBoardFeed, resolveRemoteFeedUrl } from '../shared/external-playable-loader.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';
import { AssetLibrary } from '../gateway/asset-library.ts';
import { mcpRegistry } from '../mcp.ts';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile, readFile, readdir, rename, symlink, cp, stat } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import vm from 'node:vm';
import { diskGameStore, BoundedExternalCoverCache, EXTERNAL_COVER_CACHE_TTL_MS, EXTERNAL_COVER_MAX_BYTES, EXTERNAL_COVER_MAX_ENTRIES, GameProjects, GameRuntime, gameHttp, attachGameRooms, gameProjectsFor, loadExternalPlayableCover, loadExternalPlayableFeed, starterLogic, dispatchGameTool, startGameBrowserPage, injectCocosChunkGuardHtml, inspectPublishPortability, TERMINAL_GAME_PHASES, isTerminalGameState } from '../game-projects.ts';
import { readCachedWebPublishShareStats } from '../gateway/web-publish.ts';
import { installCloudTrackingBridgeHooks, runWithCloudTrackingActor } from '../gateway/cloud-tracking-context.ts';
import type { CloudBridgeWorkCreatedEvent, CloudTrackingBridgeHooks } from '../shared/cloud-tracking-bridge.ts';
import type { ShelfClient } from '../gateway/cloud/shelf/client.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { gameTools } from '../shared/game-tools.ts';
import { normalizeToolInput, phase1Tools, validateInput } from '../shared/phase1-tools.ts';
import type { GameBrief } from '../shared/game-contract.ts';

// Legacy runtime tests deliberately exercise starter(), independent of new kit files.
const legacyKits = await mkdtemp(path.join(tmpdir(), 'openmotion-legacy-kits-'));
after(() => rm(legacyKits, {recursive:true,force:true}));
for (const folder of ['coop-3d', 'vendor', 'characters']) {
  await cp(new URL(`../templates/game-kits/${folder}/`, import.meta.url), path.join(legacyKits, folder), {recursive:true});
}

const brief: GameBrief = { prompt:'A small space racer', genre:'racing', style:'pixel', setting:'space', multiplayer:false };
// RFC 6455 sample handshake nonce, derived at runtime so release scanners do not read it as a credential.
const wsKey = Buffer.from('the sample nonce').toString('base64');

async function fixture(run: (service: GameProjects, workspace: string) => Promise<void>) {
  const dir = await mkdtemp(path.join(tmpdir(),'openmotion-game-'));
  try {
    const service=new GameProjects(dir,path.join(dir,'templates'),legacyKits);
    gameProjectsFor(dir).kits=legacyKits;
    gameProjectsFor(dir).templates=service.templates; // Isolate adapter tests from concurrently edited bundled templates.
    await run(service,dir);
  }
  finally { await rm(dir,{recursive:true,force:true}); }
}

test('renaming a game updates the entry title and preserves it across Agent edits', () => fixture(async service => {
  const { game } = await service.create(brief);
  const source = '<!doctype html><html><head><!-- <title>Comment</title> --><script>const other = "<title>Script</title>";</script><title>Old title</title></head><body><svg><title>Icon</title></svg></body></html>';
  await service.write(game.id, [{ path: 'index.html', content: source }]);
  await service.updateMeta(game.id, { title: 'Old title', i18n: { 'zh-CN': { title: '旧名称', description: '说明' } } });
  await service.status(game.id, 'ready');

  const renamed = await service.rename(game.id, 'Nova & <Stars>');
  assert.equal(renamed.title, 'Nova & <Stars>');
  assert.deepEqual(renamed.i18n?.['zh-CN'], { title: renamed.title, description: '说明' });
  assert.equal(renamed.status, 'ready');
  assert.equal(renamed.playUrl, game.playUrl);
  const index = (await service.read(game.id, 'index.html')).content;
  const managedTitleScript = /<script data-openmotion-game-title>[\s\S]*?<\/script>/g;
  assert.equal([...index.matchAll(managedTitleScript)].length, 1);
  assert.equal(index.replace(managedTitleScript, ''), source.replace('Old title', 'Nova &amp; &lt;Stars&gt;'));
  await service.rename(game.id, renamed.title);
  assert.equal((await service.read(game.id, 'index.html')).content, index);

  const edited = await service.updateMeta(game.id, { title: 'Agent title', i18n: { 'zh-CN': { title: '另一名称', controls: '点击' } } });
  assert.equal(edited.title, renamed.title);
  assert.deepEqual(edited.i18n?.['zh-CN'], { title: renamed.title, description: '说明', controls: '点击' });
  await service.write(game.id, [{ path: 'index.html', content: '<!doctype html><svg><title>Icon</title></svg>' }]);
  const regeneratedIndex = (await service.read(game.id, 'index.html')).content;
  assert.equal(regeneratedIndex.replace(managedTitleScript, ''), '<!doctype html><title>Nova &amp; &lt;Stars&gt;</title><svg><title>Icon</title></svg>');
}));

test('forwards sanitized share referrals on game creation and remix without affecting request replay', () =>
  fixture(async (service, workspace) => {
    const events: CloudBridgeWorkCreatedEvent[] = [];
    installCloudTrackingBridgeHooks({
      onWorkCreated(_actor, event) { events.push(event); },
    } as CloudTrackingBridgeHooks);
    try {
      await runWithCloudTrackingActor({ accountId: 'creator', externalWorkspaceId: null, workspaceType: 'personal' }, workspace, async () => {
        const created = await service.create({ ...brief, requestId: 'referral-create', refShareId: 'share_1' });
        const replay = await service.create({ ...brief, requestId: 'referral-create', refShareId: 'share_2' });
        assert.equal(replay.game.id, created.game.id);
        const remixed = await service.remix(created.game.id, { requestId: 'referral-remix', refShareId: ' share_3 ' });
        const replayedRemix = await service.remix(created.game.id, { requestId: 'referral-remix' });
        assert.equal(replayedRemix.game.id, remixed.game.id);
        const privateRemix = await service.remix(created.game.id, { refShareId: 'https://private.example/path' });

        assert.deepEqual(events.map(event => [event.workId, event.sourceWorkId, event.refShareId]), [
          [created.game.id, undefined, 'share_1'],
          [remixed.game.id, created.game.id, 'share_3'],
          [privateRemix.game.id, created.game.id, undefined],
        ]);
      });
    } finally { installCloudTrackingBridgeHooks(null); }
  }));

test('draft lifecycle, remix, persisted local viewer and concurrent counters',()=>fixture(async(service,workspace)=>{
  assert.deepEqual(await service.catalog(),{games:[]});
  const { game, agentInstruction }=await service.create(brief);
  assert.equal(game.status,'draft'); assert.equal(game.maxPlayers,1);
  assert.match(agentInstruction,/pixel style, racing, space setting\. A small space racer/);
  assert.doesNotMatch(agentInstruction,/openmotion_generate_asset/);
  assert.doesNotMatch(agentInstruction,/openmotion_read_workflow/);
  assert.match(agentInstruction,/opendesign:\/\/workflow\/game\/start/);
  assert.match(agentInstruction,/opendesign_discover/);
  assert.match(agentInstruction,/opendesign_capability_run/);
  assert.doesNotMatch(agentInstruction,/\bopenmotion_[a-z_]+\b/);
  assert.match(agentInstruction,/OpenDesign Game Studio/); assert.match(agentInstruction,new RegExp(game.id));
  assert.match((await service.read(game.id,'index.html')).content,/<title>Game draft<\/title>/);
  assert.equal((await service.validate(game.id)).passed,true);
  await Promise.all(Array.from({length:12},()=>service.interact(game.id,'play')));
  assert.equal((await service.interact(game.id,'reaction',1)).likes,1);
  let card=await service.interact(game.id,'reaction',-1); assert.equal(card.likes,0); assert.equal(card.dislikes,1);
  card=await service.interact(game.id,'reaction',0); assert.equal(card.dislikes,0);
  assert.equal((await service.interact(game.id,'favorite',true)).favorite,true);
  card=await new GameProjects(workspace).get(game.id); assert.equal(card.plays,12); assert.equal(card.favorite,true);
  const stored=JSON.parse(await readFile(path.join(workspace,'games',game.id,'game.json'),'utf8'));
  assert.equal(stored.reaction,undefined); assert.equal(stored.favorite,undefined); assert.equal(stored.plays,0);
  await assert.rejects(service.interact(game.id,'reaction',2),/reaction/);
  await assert.rejects(service.interact(game.id,'favorite','true'),/boolean/);
  const remix=await service.remix(game.id); assert.equal(remix.game.remixOf,game.id); assert.equal(remix.game.plays,0); assert.equal(remix.game.favorite,false); assert.match(remix.agentInstruction,/remix/);
  assert.equal((await service.read(remix.game.id,'index.html')).content,(await service.read(game.id,'index.html')).content);
  await service.status(remix.game.id,'ready'); await service.publish(remix.game.id);
  assert.equal((await service.catalog()).games[0].id,remix.game.id);
  await service.write(remix.game.id,[{path:'index.html',content:'<!doctype html><title>Edited</title>'}]);
  assert.equal((await service.get(remix.game.id)).status,'building');
  await service.delete(game.id); await assert.rejects(service.get(game.id),/not found/);
  assert.equal((await service.get(remix.game.id)).remixOf,game.id);
}));

test('a save that finds its game deleted by another replica reports it missing and restores the source', () => fixture(async service => {
  const created = await service.create(brief);
  const id = created.game.id;
  const before = (await service.read(id, 'index.html')).content;
  // Another replica deletes the game after this one read it: the store refuses the save and writes nothing.
  const disk = diskGameStore(service.root);
  service.setGameStore({ ...disk, save: async () => { throw Object.assign(new Error(`Game ${id} does not exist`), { code: 'ENOENT' }); } });
  await assert.rejects(service.rename(id, 'Renamed'), { status: 404, code: 'GAME_NOT_FOUND' });
  await assert.rejects(
    service.write(id, [{ path: 'index.html', content: '<!doctype html><title>Edited</title>' }]),
    { status: 404, code: 'GAME_NOT_FOUND' },
    'the source write is rolled back without trying to save the metadata again',
  );
  assert.equal((await service.read(id, 'index.html')).content, before);
}));

test('local remix request IDs converge across workers and recover a staged result', () => fixture(async (service, workspace) => {
  const source = await service.create(brief);
  const peer = new GameProjects(workspace, service.templates, legacyKits);
  const options = { requestId: 'retry-local', style: 'voxel' as const };
  const [a, b] = await Promise.all([service.remix(source.game.id, options), peer.remix(source.game.id, options)]);
  assert.deepEqual(a, b);
  const gameIds = async () => (await readdir(service.root, { withFileTypes: true })).filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name).sort();
  assert.deepEqual(await gameIds(), [source.game.id, a.game.id].sort());
  assert.equal(a.game.shelfProjectId, undefined);
  assert.equal(a.game.shelfRevision, undefined);
  await assert.rejects(peer.remix(source.game.id, { ...options, style: '3d' }), { status: 409 });
  await assert.rejects(peer.remix(a.game.id, options), { status: 409 });
  await assert.rejects(peer.remix(source.game.id, { templatePublicationId: '00000000-0000-4000-8000-000000000001' }), { status: 404 });

  const key = createHash('sha256').update(options.requestId).digest('hex');
  const requestPath = path.join(service.root, `.remix-${key}.json`);
  const complete = JSON.parse(await readFile(requestPath + '.complete', 'utf8'));
  const stage = '.remix-stage-' + complete.attemptId;
  await rename(path.join(service.root, a.game.id), path.join(service.root, stage));
  assert.deepEqual(await peer.remix(source.game.id, options), a);
  assert.deepEqual(await gameIds(), [source.game.id, a.game.id].sort());
  // A pre-upgrade completion has the full result in the original request file and a key-derived stage.
  delete complete.attemptId;
  await writeFile(requestPath, JSON.stringify(complete));
  await rm(requestPath + '.complete');
  await rename(path.join(service.root, a.game.id), path.join(service.root, '.remix-stage-' + key));
  assert.deepEqual(await service.remix(source.game.id, options), a);
  await peer.delete(a.game.id);
  await assert.rejects(service.remix(source.game.id, options), { status: 410 });

  const other = new GameProjects(path.join(workspace, 'other'), service.templates, legacyKits);
  const otherGame = await other.create(brief);
  assert.notEqual((await other.remix(otherGame.game.id, options)).game.id, a.game.id);
  const raced = await Promise.allSettled([
    service.remix(source.game.id, { requestId: 'different-payloads', style: 'voxel' }),
    peer.remix(source.game.id, { requestId: 'different-payloads', style: '3d' }),
  ]);
  assert.equal(raced.filter(outcome => outcome.status === 'fulfilled').length, 1);
  assert.equal(raced.find(outcome => outcome.status === 'rejected')?.reason.status, 409);

  const program = `import { GameProjects } from ${JSON.stringify(new URL('../game-projects.ts', import.meta.url).href)};
    const [workspace, templates, kits, sourceId] = process.argv.slice(1);
    const copy = await new GameProjects(workspace, templates, kits).remix(sourceId, { requestId: 'child-workers' });
    console.log(JSON.stringify(copy));`;
  const child = () => promisify(execFile)(process.execPath, ['--input-type=module', '-e', program, workspace, service.templates, legacyKits, source.game.id]);
  const children = await Promise.all([child(), child()]);
  assert.deepEqual(JSON.parse(children[0].stdout), JSON.parse(children[1].stdout));
  assert.equal((await gameIds()).length, 3);
}));

test('templates are optional, read-only and remix into independent owned files',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief),template=path.join(service.templates,'racer');
  await mkdir(template,{recursive:true}); await writeFile(path.join(template,'game.json'),JSON.stringify({...game,id:'racer',status:'published',source:'template',tags:['TOP赚钱']}));
  await writeFile(path.join(template,'index.html'),'<title>Template</title>');
  assert.equal((await service.get('racer')).source,'template');
  assert.deepEqual((await service.get('racer')).tags,['TOP赚钱']);
  const raw=JSON.parse(await readFile(path.join(template,'game.json'),'utf8')); raw.cover='cover.png'; delete raw.remixOf; await writeFile(path.join(template,'game.json'),JSON.stringify(raw));
  assert.equal((await service.get('racer')).cover,'/api/games/racer/play/cover.png'); assert.equal((await service.get('racer')).remixOf,null);
  await assert.rejects(service.write('racer',[{path:'index.html',content:'bad'}]),/not found/);
  await assert.rejects(service.delete('racer'),/not found/); await assert.rejects(service.publish('racer'),/not found/);
  const remix=await service.remix('racer'); await service.write(remix.game.id,[{path:'index.html',content:'<title>Remixed</title>'}]);
  assert.equal((await service.read('racer','index.html')).content,'<title>Template</title>');
  assert.equal(remix.game.cover,`/api/games/${remix.game.id}/play/cover.png?updatedAt=${encodeURIComponent(remix.game.updatedAt)}`);
  assert.equal(remix.game.tags,undefined);
  assert.equal(remix.game.source,'mine'); assert.equal(remix.game.status,'draft');
  await service.interact('racer','favorite',true); assert.equal((await service.get('racer')).favorite,true);
}));

test('a one-click remix copies the template project files and briefs an in-place edit that keeps the copy playable',()=>fixture(async(service)=>{
  const {game}=await service.create(brief),template=path.join(service.templates,'goose');
  await mkdir(path.join(template,'assets'),{recursive:true});
  await writeFile(path.join(template,'game.json'),JSON.stringify({...game,id:'goose',status:'published',source:'template'}));
  await writeFile(path.join(template,'index.html'),'<title>Goose</title>');
  await writeFile(path.join(template,'assets','goose.txt'),'honk');
  const copy=await service.remix('goose',{ready:true});
  // Ready immediately: the copy plays before any Agent turn.
  assert.equal(copy.game.status,'ready'); assert.equal(copy.game.remixOf,'goose');
  assert.equal((await service.read(copy.game.id,'index.html')).content,'<title>Goose</title>');
  assert.equal((await service.read(copy.game.id,'assets/goose.txt')).content,'honk');
  const handoff=await service.handoff(copy.game.id);
  assert.match(handoff.agentInstruction,/copied from a complete, playable built-in template/);
  assert.match(handoff.agentInstruction,/keep it playable while you work\./);
  assert.match(handoff.agentInstruction,/Do NOT set its status to "building"/);
  assert.match(handoff.agentInstruction,/open your reply with one short sentence in the user's language telling them they can keep playing the copy/);
  assert.match(handoff.agentInstruction,/if they were already playing, they can click Refresh above the preview to load it/);
  assert.doesNotMatch(handoff.agentInstruction,/refreshes once the changes are done|change is live in the preview/);
  assert.equal(handoff.agentInstruction.match(/Do NOT set its status to "building"/gi)?.length,1);
  assert.match(handoff.agentInstruction,/smallest in-place edits/);
  assert.match(handoff.agentInstruction,/Verify once: opendesign_verify\(studio="game", projectId="[^"]+", verifier="validate"\), then a single opendesign_verify\(studio="game", projectId="[^"]+", verifier="playtest", params=\{requireSelfTests:true\}\)/);
  // A game built from a brief has no template files to copy and keeps the full build workflow.
  const scratch=await service.handoff(game.id);
  assert.doesNotMatch(scratch.agentInstruction,/keep it playable while you work/);
  assert.match(scratch.agentInstruction,/Use the OpenDesign Game Studio workflow to build/);
}));

test('safe static/text paths reject traversal, metadata, symlinks, invalid batches and oversized text',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief);
  for(const unsafe of ['../outside','/index.html','assets/../../outside','assets\\outside','.state.json','assets/./a.js']) {
    await assert.rejects(service.staticFile(game.id,unsafe));
    await assert.rejects(service.write(game.id,[{path:unsafe,content:'bad'}]));
  }
  await assert.rejects(service.write(game.id,[{path:'game.json',content:'{}'}]),/text/);
  await assert.rejects(service.write(game.id,[{path:'one.js',content:'ok'},{path:'../bad',content:'bad'}]));
  await assert.rejects(service.read(game.id,'one.js')); // preflight before any write
  await assert.rejects(service.write(game.id,[{path:'large.js',content:'x'.repeat(8*1024*1024+1)}]),/8 MiB/);
  await symlink(workspace,path.join(service.root,game.id,'escape'));
  await assert.rejects(service.staticFile(game.id,'escape/games/.state.json'));
  await assert.rejects(service.write(game.id,[{path:'escape/out.js',content:'bad'}]),/Symlink/);
  await assert.rejects(service.staticFile(game.id,'game.json'),/metadata/);
  const file=await service.staticFile(game.id,'index.html'); assert.match(file.mime,/text\/html/);
}));

test('multiplayer validation, determinism, contract errors, CDN rules and publication gate',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,multiplayer:true}); assert.equal(game.maxPlayers,4);
  assert.equal((await service.validate(game.id)).passed,true);
  assert.equal((await service.publish(game.id)).roomInviteUrlPattern,game.playUrl+'?room={room}');
  for(const source of [starterLogic+'\nMath.random();',starterLogic+'\nDate.now();',starterLogic+'\nrequire("fs");',starterLogic.replace('export function viewFor','function viewFor'),starterLogic.replace('return state; }','while(true){} }')]) {
    await service.write(game.id,[{path:'logic.js',content:source}]);
    assert.equal((await service.validate(game.id)).passed,false);
    await assert.rejects(service.publish(game.id),/validation failed/);
  }
  await service.write(game.id,[{path:'logic.js',content:starterLogic},{path:'index.html',content:'<script src="https://cdn.jsdelivr.net/example.js"></script>'}]);
  assert.equal((await service.validate(game.id)).passed,true);
  for(const host of ['wss://evil.example/room','https://evil.example/track','//evil.example/track','https://cdn.jsdelivr.net.evil.example/a.js']) {
    await service.write(game.id,[{path:'index.html',content:`<script src="${host}"></script>`}]); assert.equal((await service.validate(game.id)).passed,false);
  }
  // XML namespace identifiers are not network requests; a script loaded from the same host still is.
  await service.write(game.id,[{path:'index.html',content:'<script>document.createElementNS("http://www.w3.org/1999/xhtml","canvas");document.createElementNS("http://www.w3.org/2000/svg","svg")</script>'}]);
  assert.equal((await service.validate(game.id)).passed,true);
  await service.write(game.id,[{path:'index.html',content:'<script src="http://www.w3.org/1999/xhtml/evil.js"></script>'}]); assert.equal((await service.validate(game.id)).passed,false);
  await service.write(game.id,[{path:'index.html',content:'<script>\n//rendering comment\n</script>'},{path:'logic.js',content:starterLogic.replace('maxPlayers: 4','maxPlayers: 2')}]);
  assert.equal((await service.validate(game.id)).passed,true); assert.equal((await service.publish(game.id)).game.maxPlayers,2);
  const a=new GameRuntime(starterLogic,'same'),b=new GameRuntime(starterLogic,'same');
  for(const runtime of [a,b]) {runtime.setup(['a','b']); runtime.tick(1); runtime.apply('a',{type:'score'}); runtime.apply('b',{type:'invalid'});}
  assert.deepEqual(a.view('a'),{scores:{a:1,b:0}}); assert.deepEqual(a.view('a'),b.view('a'));
  assert.throws(()=>new GameRuntime(starterLogic+'\nFunction("return process")();','escape'),/Code generation/);
}));

test('MCP game tools author single-player games and preserve access to existing multiplayer games',()=>fixture(async(service,workspace)=>{
  assert.equal(gameTools.length,17);
  assert.ok(gameTools.some(tool => tool.name === 'openmotion_game_customize'));
  assert.ok(gameTools.some(tool=>tool.name==='openmotion_game_community'));
  assert.ok(gameTools.some(tool=>tool.name==='openmotion_game_tune'));
  assert.ok(gameTools.some(tool=>tool.name==='openmotion_game_compliance_audit'));
  for(const tool of gameTools) assert.match(tool.title,/^OpenMotion · /);
  validateInput(gameTools[0].inputSchema,brief);
  validateInput(gameTools[0].inputSchema,{prompt:brief.prompt});
  validateInput(gameTools[0].inputSchema,normalizeToolInput(gameTools[0].inputSchema,{prompt:brief.prompt,genre:null,style:null,setting:null}));
  assert.throws(()=>validateInput(gameTools[0].inputSchema,{...brief,genre:'invalid'}));
  assert.throws(()=>validateInput(gameTools[0].inputSchema,{...brief,multiplayer:'yes'}));
  // Gemini function declarations reject non-string or empty enum values (e.g. null, false).
  const checkEnums = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray((node as { enum?: unknown }).enum)) {
      for (const [i, value] of (node as { enum: unknown[] }).enum.entries()) {
        assert.equal(typeof value, 'string', `${path}.enum[${i}] must be a string`);
        assert.ok((value as string).length > 0, `${path}.enum[${i}] must be non-empty`);
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (key !== 'enum') checkEnums(child, `${path}.${key}`);
    }
  };
  for (const tool of phase1Tools) checkEnums(tool.inputSchema, tool.name);
  for (const [name, args] of [
    ['openmotion_game_create',{...brief,multiplayer:true}],
    ['motion_game_create',{brief:{...brief,multiplayer:true}}],
  ] as const) {
    await assert.rejects(dispatchGameTool(name,args,workspace),/single-player games only/);
  }
  const solo=await dispatchGameTool('openmotion_game_create',{prompt:brief.prompt},workspace);
  assert.equal(solo.game.multiplayer,false);
  const existing=(await service.create({...brief,multiplayer:true})).game;
  await assert.rejects(dispatchGameTool('openmotion_game_write_files',{id:existing.id,files:[{path:'index.html',content:'unwritten'}]},workspace),/single-player games only/);
  await assert.rejects(dispatchGameTool('openmotion_game_set_status',{id:existing.id,status:'building'},workspace),/single-player games only/);
  const existingCard=await dispatchGameTool('openmotion_game_get',{id:existing.id},workspace);
  assert.equal(existingCard.multiplayer,true);
  assert.equal(existingCard.status,'draft');
  const created:any=await dispatchGameTool('motion_game_create',brief,workspace);
  const detail:any=await dispatchGameTool('openmotion_game_get',{id:created.game.id},workspace);
  assert.equal(detail.id,created.game.id); assert.equal(detail.files[0].path,'index.html');
  assert.equal((await dispatchGameTool('motion_game_validate',{id:detail.id},workspace) as any).passed,true);
  await dispatchGameTool('motion_game_set_status',{id:detail.id,status:'ready'},workspace);
  assert.equal((await dispatchGameTool('motion_game_publish',{id:detail.id},workspace) as any).game.status,'published');
}));

async function listen(t: any, server: ReturnType<typeof createServer>) {
  try { await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);}); return true; }
  catch(e) { if(['EPERM','EACCES'].includes((e as NodeJS.ErrnoException).code??'')){t.skip('Loopback listen is denied by this environment');return false;}throw e; }
}
async function input(req: any,max=1024*1024) {let text='';for await(const chunk of req){text+=chunk;if(Buffer.byteLength(text)>max)throw Error('Too large');}return JSON.parse(text||'{}');}
function httpCall(port: number,method: string,url: string,body?: unknown) {
  return new Promise<{status:number;body:string;headers:any}>((resolve,reject)=>{
    const req=request({hostname:'127.0.0.1',port,method,path:url,headers:{'Content-Type':'application/json'}},res=>{let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve({status:res.statusCode!,body,headers:res.headers}));});req.on('error',reject);req.end(body===undefined?undefined:JSON.stringify(body));
  });
}
test('HTTP lifecycle and static MIME/traversal round trip',async t=>fixture(async(_,workspace)=>{
  const server=createServer((req,res)=>{void gameHttp(req,res,new URL(req.url!,'http://localhost'),workspace,input);});
  if(!await listen(t,server))return;
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const port=(server.address() as any).port;
  const created=await httpCall(port,'POST','/api/games',brief); assert.equal(created.status,201);
  const game=JSON.parse(created.body).game;
  assert.equal((await httpCall(port,'GET','/api/games')).status,200);
  assert.equal((await httpCall(port,'GET',`/api/games/${game.id}`)).status,200);
  const staticResult=await httpCall(port,'GET',game.playUrl);assert.equal(staticResult.status,200);assert.match(staticResult.headers['content-type'],/text\/html/);
  for(const bad of ['%2e%2e%2fgame.json','assets%2f..%2f..%2fsecret','%5c..%5csecret']) assert.notEqual((await httpCall(port,'GET',`/api/games/${game.id}/play/${bad}`)).status,200);
  assert.equal(JSON.parse((await httpCall(port,'POST',`/api/games/${game.id}/play`)).body).plays,1);
  assert.equal(JSON.parse((await httpCall(port,'POST',`/api/games/${game.id}/reaction`,{value:1})).body).likes,1);
  assert.equal(JSON.parse((await httpCall(port,'POST',`/api/games/${game.id}/favorite`,{favorite:true})).body).favorite,true);
  const remix=await httpCall(port,'POST',`/api/games/${game.id}/remix`);assert.equal(remix.status,201);
  assert.equal((await httpCall(port,'DELETE',`/api/games/${game.id}`)).status,200);
  assert.equal((await httpCall(port,'GET',game.playUrl)).status,404);
}));
function inbox(socket: WebSocket) {
  const messages:any[]=[],waiting:{predicate:(m:any)=>boolean;resolve:(m:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}[]=[];
  socket.addEventListener('message',e=>{const message=JSON.parse(String(e.data));const index=waiting.findIndex(w=>w.predicate(message));if(index<0)messages.push(message);else{const [w]=waiting.splice(index,1);clearTimeout(w.timer);w.resolve(message);}});
  return (predicate:(m:any)=>boolean)=>{const index=messages.findIndex(predicate);if(index>=0)return Promise.resolve(messages.splice(index,1)[0]);return new Promise<any>((resolve,reject)=>{const waiter={predicate,resolve,reject,timer:setTimeout(()=>reject(Error('Room response timeout')),3000)};waiting.push(waiter);});};
}
test('authoritative room: two clients join/start, legal and illegal inputs, state and over',async t=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,multiplayer:true});
  await service.write(game.id,[{path:'logic.js',content:starterLogic.replace('minPlayers: 1','minPlayers: 2').replace('return { over: false };','return { over: Object.values(state.scores).some(score => score >= 2), winners: Object.keys(state.scores).filter(id => state.scores[id] >= 2) };')}]);
  const server=createServer(),closeRooms=attachGameRooms(server,workspace);
  if(!await listen(t,server))return;
  t.after(()=>{closeRooms();return new Promise<void>(resolve=>server.close(()=>resolve()));});
  const url=`ws://127.0.0.1:${(server.address() as any).port}/api/games/${game.id}/rooms/test`;
  const a=new WebSocket(url),b=new WebSocket(url),nextA=inbox(a),nextB=inbox(b);
  await Promise.all([once(a,'open'),once(b,'open')]);
  a.send(JSON.stringify({type:'join',name:'A'}));const joinedA=await nextA(m=>m.type==='joined');
  a.send(JSON.stringify({type:'start'}));assert.match((await nextA(m=>m.type==='error')).message,/Not enough/);
  b.send(JSON.stringify({type:'join',name:'B'}));const joinedB=await nextB(m=>m.type==='joined');assert.equal(joinedB.players.length,2);
  a.send(JSON.stringify({type:'start'}));await nextA(m=>m.type==='state');await nextB(m=>m.type==='state');
  a.send(JSON.stringify({type:'input',action:{type:'score'}}));b.send(JSON.stringify({type:'input',action:{type:'invalid'}}));
  const state=await nextB(m=>m.type==='state'&&m.view.scores[joinedA.playerId]===1);assert.equal(state.view.scores[joinedB.playerId],0);
  a.send(JSON.stringify({type:'input',action:{type:'score'}}));
  const over=await nextB(m=>m.type==='over');assert.deepEqual(over.winners,[joinedA.playerId]);
  a.send(JSON.stringify({type:'input',action:{type:'score'}}));assert.match((await nextA(m=>m.type==='error')).message,/not running/);
  a.close();b.close();
}));

// Exercise the production adapters when the sandbox forbids localhost listeners.
import { Duplex, Readable } from 'node:stream';
import { EventEmitter } from 'node:events';
import { handler } from '../server.ts';
import { WorkspaceStore } from '../workspace.ts';

test('mounted game HTTP adapters block multiplayer authoring while preserving local play',()=>fixture(async(service,workspace)=>{
  const store=new WorkspaceStore(workspace);
  async function call(method:string,url:string,body?:unknown) {
    const req=Readable.from(body===undefined?[]:[Buffer.from(JSON.stringify(body))]) as any;
    Object.assign(req,{method,url,headers:{host:'localhost',origin:'http://localhost','content-type':'application/json'}});
    let status=0,data:Buffer=Buffer.alloc(0);const headers:Record<string,unknown>={};
    const res=Object.assign(new EventEmitter(), {setHeader(key:string,value:unknown){headers[key.toLowerCase()]=value;},writeHead(code:number,values:Record<string,unknown>){status=code;for(const [key,value] of Object.entries(values??{}))headers[key.toLowerCase()]=value;},end(value?:any){data=Buffer.from(value??'');}}) as any;
    await handler(req,res,store,{} as any);return {status,data,headers};
  }
  for (const prefix of ['/api/games','/motion-api/games']) {
    const rejected=await call('POST',prefix,{...brief,multiplayer:true});
    assert.equal(rejected.status,400);
    assert.match(rejected.data.toString(),/single-player games only/);
  }
  const legacy=(await service.create({...brief,multiplayer:true})).game;
  for (const [method,action] of [['POST','remix'],['GET','handoff']]) {
    const rejected=await call(method,`/motion-api/games/${legacy.id}/${action}`);
    assert.equal(rejected.status,400);
    assert.match(rejected.data.toString(),/single-player games only/);
  }
  assert.equal((await call('GET',legacy.playUrl)).status,302);
  const created=await call('POST','/api/games',{prompt:brief.prompt});assert.equal(created.status,201);
  const game=JSON.parse(created.data.toString()).game;
  assert.equal(game.multiplayer,false);
  const metadata=await call('POST',`/motion-api/games/${game.id}/update-meta`,{title:'HTTP metadata',controls:'Keyboard and touch'});assert.equal(metadata.status,200);assert.equal(JSON.parse(metadata.data.toString()).title,'HTTP metadata');
  const catalog=await call('GET','/motion-api/games');assert.equal(catalog.status,200,catalog.data.toString());
  const played=await call('GET',game.playUrl);assert.equal(played.status,200);assert.match(String(played.headers['content-type']),/text\/html/);
  assert.equal(JSON.parse((await call('POST',`/api/games/${game.id}/play`)).data.toString()).plays,1);
  assert.equal((await call('GET',`/api/games/${game.id}/play/%2e%2e%2fgame.json`)).status,400);
  assert.equal((await call('GET',`/api/games/${game.id}/play/game.json`)).status,404);
  assert.equal((await call('DELETE',`/motion-api/games/${game.id}`)).status,200);
}));
class MemorySocket extends Duplex {
  output=new EventEmitter();
  _read() {}
  _write(chunk:Buffer,_encoding:string,done:(e?:Error)=>void) {this.output.emit('wire',Buffer.from(chunk));done();}
  receive(value:unknown) {
    const payload=Buffer.from(JSON.stringify(value)),mask=Buffer.from([1,2,3,4]),header=Buffer.alloc(payload.length<126?2:4);
    header[0]=0x81;header[1]=0x80|(payload.length<126?payload.length:126);if(header.length===4)header.writeUInt16BE(payload.length,2);
    for(let i=0;i<payload.length;i++)payload[i]^=mask[i%4];
    this.emit('data',Buffer.concat([header,mask,payload]));
  }
}
function memoryInbox(socket:MemorySocket) {
  const messages:any[]=[];const events=new EventEmitter();
  socket.output.on('wire',buffer=>{
    if(buffer.toString().startsWith('HTTP/1.1 101')) {messages.push({type:'upgrade'});events.emit('message');return;}
    if(buffer[0]!==0x81)return;
    const offset=buffer[1]<126?2:buffer[1]===126?4:10;messages.push(JSON.parse(buffer.subarray(offset).toString()));events.emit('message');
  });
  return async(predicate:(message:any)=>boolean)=>{
    const deadline=Date.now()+3000;
    while(true){const index=messages.findIndex(predicate);if(index>=0)return messages.splice(index,1)[0];await new Promise<void>((resolve,reject)=>{const timeout=setTimeout(()=>{events.off('message',onMessage);reject(Error('Memory socket timeout'));},Math.max(1,deadline-Date.now()));const onMessage=()=>{clearTimeout(timeout);resolve();};events.once('message',onMessage);});}
  };
}

test('in-memory WebSocket upgrades and masked frames drive a two-player authoritative round',()=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,multiplayer:true});
  await service.write(game.id,[{path:'logic.js',content:starterLogic.replace('minPlayers: 1','minPlayers: 2').replace('return { over: false };','return { over: Object.values(state.scores).some(n => n >= 2), winners: Object.keys(state.scores).filter(id => state.scores[id] >= 2) };')}]);
  const server=createServer(),close=attachGameRooms(server,workspace),a=new MemorySocket(),b=new MemorySocket(),nextA=memoryInbox(a),nextB=memoryInbox(b);
  try{
    const upgrade=(socket:MemorySocket)=>server.emit('upgrade',{method:'GET',url:`/api/games/${game.id}/rooms/memory`,headers:{host:'localhost','sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},socket,Buffer.alloc(0));
    upgrade(a);upgrade(b);await nextA(m=>m.type==='upgrade');await nextB(m=>m.type==='upgrade');
    a.receive({type:'join',name:'A'});const playerA=(await nextA(m=>m.type==='joined')).playerId;
    a.receive({type:'start'});assert.match((await nextA(m=>m.type==='error')).message,/Not enough/);
    b.receive({type:'join',name:'B'});const joinedB=await nextB(m=>m.type==='joined');assert.equal(joinedB.players.length,2);
    a.receive({type:'start'});a.receive({type:'input',action:{type:'score'}});b.receive({type:'input',action:{type:'invalid'}});
    const state=await nextB(m=>m.type==='state'&&m.view.scores[playerA]===1);assert.equal(state.view.scores[joinedB.playerId],0);
    a.receive({type:'input',action:{type:'score'}});assert.deepEqual((await nextB(m=>m.type==='over')).winners,[playerA]);
    a.receive({type:'input',action:{type:'score'}});assert.match((await nextA(m=>m.type==='error')).message,/not running/);
  }finally{close();a.destroy();b.destroy();}
}));

test('masked client frames of 125–129 bytes all parse (a 16-bit length of 127 is not the 64-bit marker)',()=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,multiplayer:true});
  const server=createServer(),close=attachGameRooms(server,workspace),a=new MemorySocket(),nextA=memoryInbox(a);
  try{
    server.emit('upgrade',{method:'GET',url:`/api/games/${game.id}/rooms/sizes`,headers:{host:'localhost','sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},a,Buffer.alloc(0));
    await nextA(m=>m.type==='upgrade');
    a.receive({type:'join',name:'A'});await nextA(m=>m.type==='joined');
    let destroyed=false;a.on('close',()=>{destroyed=true;});
    a.receive({type:'start'});await nextA(m=>m.type==='state');
    const base=JSON.stringify({type:'input',action:{pad:''}}).length;
    for(const size of [125,126,127,128,129]){a.receive({type:'input',action:{pad:'x'.repeat(size-base)}});await nextA(m=>m.type==='state'||m.type==='error');}
    assert.equal(destroyed,false);
  }finally{close();a.destroy();}
}));

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const kitRoot = new URL('../templates/game-kits/', import.meta.url);

async function fakeKits(workspace: string) {
  const kits = path.join(workspace, 'kits');
  const soloLogic = starterLogic.replace('maxPlayers: 4', 'maxPlayers: 1');
  for (const [file, content] of Object.entries({
    'arcade-2d/index.html': '<canvas id="game"></canvas>',
    'arcade-2d/logic.js': soloLogic,
    'arcade-2d/assets/marker.txt': 'arcade asset',
    'arcade-2d/kits/OneHandInput.js': '// touch controls',
    'coop-3d/index.html': '<canvas id="coop"></canvas>',
    'coop-3d/logic.js': starterLogic,
    'vendor/three.module.min.js': '// local three',
    'characters/marker.txt': 'coop character',
  })) {
    await mkdir(path.dirname(path.join(kits, file)), {recursive:true});
    await writeFile(path.join(kits, file), content);
  }
  return {kits, soloLogic, service:new GameProjects(workspace, path.join(workspace, 'templates'), kits)};
}

test('single-player pixel platformer starts with only an HTML entry and keeps kit metadata private',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const {game}=await service.create({...brief,prompt:'A single-player pixel platformer',genre:'platformer'});
  assert.equal(game.multiplayer,false);assert.equal(game.maxPlayers,1);assert(!('kit' in game));
  const detail = await service.detail(game.id);
  assert.deepEqual(detail.files.map(file => file.path).filter(file => file !== 'game.json'), ['index.html']);
  const entry = await service.read(game.id, 'index.html');
  assert.doesNotMatch(entry.content, /<script|<canvas/i);
  assert.equal(await service.isUntouchedDraft(game.id), true);
  assert.ok((await service.validate(game.id)).warnings.some(w => w.includes('still equals the starter kit')));
  assert(!('kit' in await service.get(game.id)));assert(!('kit' in (await service.catalog()).games[0]));
  const remix=await service.remix(game.id);assert(!('kit' in remix.game));
  assert.equal((await service.read(remix.game.id, 'index.html')).content, entry.content);
  // A single-player meta export must not enable room checks, redirects or invites.
  await service.write(game.id,[{path:'client.js',content:'const ui="<button>Join room</button>";'}]);
  const result=await service.validate(game.id);assert(result.passed,JSON.stringify(result));assert(!result.warnings.some(w=>/room query/.test(w)));
  assert.equal((await service.publish(game.id)).roomInviteUrlPattern,undefined);
  for(const prefix of ['/api','/motion-api','/cloud-api']) {
    let status=0;let headers:Record<string,string>={};
    await gameHttp({method:'GET'} as any,{writeHead(code:number,values:Record<string,string>){status=code;headers=values;},end(){}} as any,new URL(`${prefix}/games/${game.id}/play/index.html`,'http://localhost'),workspace,async()=>({}));
    assert.equal(status,200);assert.equal(headers.Location,undefined);
  }
}));

test('multiplayer shooter selects coop with vendor and characters',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);const {game}=await service.create({...brief,genre:'shooter',multiplayer:true});
  assert.equal((await service.read(game.id,'index.html')).content,'<canvas id="coop"></canvas>');
  assert.equal((await service.read(game.id,'characters/marker.txt')).content,'coop character');
  assert.equal((await service.read(game.id,'vendor/three.module.min.js')).content,'// local three');
  assert.equal(JSON.parse(await readFile(path.join(service.root,game.id,'game.json'),'utf8')).kit,'coop-3d');
}));

test('multiplayer without a genre selects coop; other multiplayer genres keep the room starter, never arcade',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const kitOf=async(id:string)=>JSON.parse(await readFile(path.join(service.root,id,'game.json'),'utf8')).kit;
  const open=await service.create({prompt:'做个和朋友一起打僵尸的小游戏',multiplayer:true,genre:null,style:null,setting:null});
  assert.equal(await kitOf(open.game.id),'coop-3d');
  for(const genre of ['casual','platformer','racing','story','horror'] as const) {
    const {game}=await service.create({...brief,genre,style:null,multiplayer:true});
    assert.equal(await kitOf(game.id),'starter',genre);
    assert.match((await service.read(game.id,'index.html')).content,/Copy invite link/);
    await assert.rejects(service.read(game.id,'assets/marker.txt'),/ENOENT/);
  }
}));

test('portrait briefs are stored and told to the Agent; invalid orientation is rejected',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const {game}=await service.create({...brief,orientation:'portrait'});
  assert.equal(game.orientation,'portrait');
  const stored=JSON.parse(await readFile(path.join(service.root,game.id,'game.json'),'utf8'));
  assert.match(stored.rawPrompt,/portrait 9:16 phone game/);
  const plain=await service.create(brief);assert.equal(plain.game.orientation,'landscape');
  await assert.rejects(service.create({...brief,orientation:'square'} as any),/Invalid orientation/);
}));

test('playable-ad briefs are portrait single-player only and carry the ad recipe to the Agent',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const {game,agentInstruction}=await service.create({...brief,orientation:'portrait',playableAd:true});
  assert.equal(game.playableAd,true);
  assert.doesNotMatch(agentInstruction,/inline in index\.html/i);
  assert.doesNotMatch(agentInstruction,/loads nothing from the network/i);
  assert.match(agentInstruction,/opendesign_discover/);
  const stored=JSON.parse(await readFile(path.join(service.root,game.id,'game.json'),'utf8'));
  assert.match(stored.rawPrompt,/portrait 9:16 phone game/);
  assert.match(stored.rawPrompt,/Format: playable ad/);
  // Handoff refreshes legacy stored playable-ad suffixes so resumed drafts inherit the current unified media guidance.
  const metaPath=path.join(service.root,game.id,'game.json');
  await writeFile(metaPath,JSON.stringify({...stored,rawPrompt:`${brief.prompt}\n\nFormat: playable ad. Follow the playable-ad recipe in the openmotion-game skill (references/game-playable-ad.md): one self-contained HTML that loads nothing from the network.`}));
  const handoff=await service.handoff(game.id);
  assert.doesNotMatch(handoff.agentInstruction,/loads nothing from the network/i);
  assert.doesNotMatch(handoff.agentInstruction,/inline in index\.html/i);
  assert.match(handoff.agentInstruction,/opendesign_discover/);
  // Direct same-orientation remix of a legacy playable ad also refreshes the stored suffix and instruction.
  const legacyRemix=await service.remix(game.id);
  assert.doesNotMatch(legacyRemix.agentInstruction,/loads nothing from the network/i);
  assert.doesNotMatch(legacyRemix.agentInstruction,/inline in index\.html/i);
  assert.match(legacyRemix.agentInstruction,/opendesign_discover/);
  const legacyRemixStored=JSON.parse(await readFile(path.join(service.root,legacyRemix.game.id,'game.json'),'utf8'));
  assert.doesNotMatch(legacyRemixStored.rawPrompt,/loads nothing from the network/i);
  // Landscape or multiplayer briefs ignore the flag rather than building a broken ad.
  const wide=await service.create({...brief,orientation:'landscape',playableAd:true});assert.equal(wide.game.playableAd,undefined);
  const party=await service.create({...brief,multiplayer:true,orientation:'portrait',playableAd:true});assert.equal(party.game.playableAd,undefined);
  const plain=JSON.parse(await readFile(path.join(service.root,wide.game.id,'game.json'),'utf8'));assert.doesNotMatch(plain.rawPrompt,/playable ad/);
  await assert.rejects(service.create({...brief,orientation:'portrait',playableAd:'yes'} as any),/Invalid playableAd/);
}));

test('a remix of a playable ad keeps the ad recipe in its Agent instruction',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const ad=(await service.create({...brief,orientation:'portrait',playableAd:true})).game;
  const remix=await service.remix(ad.id);
  assert.equal(remix.game.playableAd,true);
  assert.match(remix.agentInstruction,/Format: playable ad/);
  const stored=JSON.parse(await readFile(path.join(service.root,remix.game.id,'game.json'),'utf8'));
  assert.match(stored.rawPrompt,/Format: playable ad/);
}));

test('a playable ad may name store pages, other games may not; threshold 0 skips the movement assertion',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const store="<script>const config={store:{ios:'https://apps.apple.com/app/id1',android:'https://play.google.com/store/apps/details?id=a.b'}};</script>";
  const ad=(await service.create({...brief,orientation:'portrait',playableAd:true})).game;
  await service.write(ad.id,[{path:'index.html',content:store}]);
  assert.equal((await service.validate(ad.id)).diagnostics.filter((d:any)=>/External network host/.test(d.message)).length,0);
  const plain=(await service.create(brief)).game;
  await service.write(plain.id,[{path:'index.html',content:store}]);
  assert.ok((await service.validate(plain.id)).diagnostics.some((d:any)=>/apps\.apple\.com/.test(d.message)));
  const base={before:{state:{selfId:'a',players:{a:{x:0,z:0}}}},after:{state:{selfId:'a',phase:'playing',players:{a:{x:0,z:0}}}},clients:1,script:[{type:'click',x:10,y:10}] as any,mobile:{width:390,height:844,scrollWidth:390}};
  const movement=(t?:number,extra:any={})=>gamePlaytestAssertions({...base,...extra,movementThreshold:t}).find((a:any)=>a.name==='scriptedMovement') as any;
  // Threshold 0 skips movement and says so; the record never claims a threshold that was not checked.
  const skipped=movement(0);
  assert.equal(skipped.passed,true);assert.equal(skipped.skipped,true);assert.equal(skipped.expected,'movement not asserted (threshold 0)');assert.equal(skipped.reason,undefined);
  assert.equal(movement().passed,false);
  // A missing authoritative state still fails even when movement is skipped.
  const blind=movement(0,{after:{}});assert.equal(blind.passed,false);assert.match(blind.reason,/Missing authoritative/);
}));

test('single-player 3D racing stays blank unless runtimeKits opts into three-3d',()=>fixture(async(_,workspace)=>{
  const {service} = await fakeKits(workspace);
  const racing = {...brief, genre: 'racing' as const, style: '3d' as const, prompt: 'Make a 3D racing game'};
  const {game: blank3d} = await service.create(racing);
  const {game: flat} = await service.create(brief);
  assert.equal((await service.reuseDraft(flat.id, racing))?.game.id, flat.id);
  const cleanBlank = await service.remix(blank3d.id, { cleanScaffold: true });
  for (const id of [blank3d.id, flat.id, cleanBlank.game.id]) {
    const detail = await service.detail(id);
    assert.deepEqual(detail.files.map(file => file.path).filter(file => file !== 'game.json').sort(), ['index.html']);
    assert.doesNotMatch((await service.read(id,'index.html')).content, /<script|<canvas/i);
  }
  const racingWithKit = {...racing, runtimeKits: ['three-3d'] as const};
  const {game} = await service.create(racingWithKit);
  assert.equal((await service.reuseDraft(flat.id, racingWithKit))?.game.id, flat.id);
  const clean = await service.remix(game.id, { cleanScaffold: true, runtimeKits: ['three-3d'] });
  for (const id of [game.id, flat.id, clean.game.id]) {
    const detail = await service.detail(id);
    assert.deepEqual(detail.files.map(file => file.path).filter(file => file !== 'game.json').sort(), ['index.html', 'vendor/three.module.min.js']);
    assert.doesNotMatch((await service.read(id,'index.html')).content, /<script|<canvas/i);
  }
  assert.equal(await service.isUntouchedDraft(game.id), true);
  await service.write(game.id, [{ path: 'vendor/three.module.min.js', content: '// edited' }]);
  assert.equal(await service.isUntouchedDraft(game.id), false);
}));

test('explicit runtimeKits at create, post-create installRuntimeKits, and missing-kit validate hints work without echoing source code',()=>fixture(async(_,workspace)=>{
  const {service} = await fakeKits(workspace);
  // Create with explicit portrait runtime kit: files copied on disk, starterKits stays private, untouched until edited.
  const {game: createdWithKit} = await service.create({
    ...brief,
    orientation: 'portrait',
    runtimeKits: ['one-hand-input'],
  });
  assert.equal('starterKits' in createdWithKit, false);
  assert.equal((await service.read(createdWithKit.id, 'kits/OneHandInput.js')).content, '// touch controls');
  assert.equal(await service.isUntouchedDraft(createdWithKit.id), true);

  // Blank game referencing missing kits/*, vendor/*, and characters/* gets exact actionable game-kit:* diagnostics.
  const {game} = await service.create(brief);
  await service.write(game.id, [
    { path: 'index.html', content: '<!doctype html><script type="module" src="./kits/PlayableShell.js"></script><script type="module" src="./client.js"></script>' },
    { path: 'client.js', content: 'import "./kits/OneHandInput.js";\nimport "./vendor/three.module.min.js";\nconst HERO_MODEL = "./characters/Knight.glb";\nconsole.log(HERO_MODEL);' },
  ]);
  const missingVal = await service.validate(game.id);
  assert.equal(missingVal.passed, false);
  const messages = missingVal.diagnostics.map(d => d.message).join('\n');
  assert.match(messages, /game-kit:one-hand-input/);
  assert.match(messages, /game-kit:playable-shell/);
  assert.match(messages, /game-kit:three-3d/);
  assert.match(messages, /game-kit:characters-cc0/);

  // Install kits directly on disk: returns metadata only (zero raw source code), bumps visualRevision atomically,
  // idempotent on retry, and 409 on conflict.
  const metaBeforeInstall = await service.readMetadata(game.id);
  const installed = await service.installRuntimeKits(game.id, ['game-kit:one-hand-input', 'three-3d', 'characters-cc0']);
  assert.equal(installed.projectId, game.id);
  assert.equal(installed.catalogId, 'game-kit:one-hand-input');
  assert.deepEqual(installed.kitIds, ['one-hand-input', 'three-3d', 'characters-cc0']);
  assert.ok(installed.installed.includes('kits/OneHandInput.js'));
  assert.ok(installed.installed.includes('vendor/three.module.min.js'));
  assert.ok(installed.installed.includes('characters/marker.txt'));
  assert.doesNotMatch(JSON.stringify(installed), /touch controls|local three|coop character/);
  const metaAfterInstall = await service.readMetadata(game.id);
  assert.notEqual(metaAfterInstall.visualRevision, metaBeforeInstall.visualRevision);

  const repeated = await service.installRuntimeKits(game.id, ['one-hand-input']);
  assert.deepEqual(repeated.installed, []);
  assert.deepEqual(repeated.skipped, ['kits/OneHandInput.js']);
  assert.equal((await service.readMetadata(game.id)).visualRevision, metaAfterInstall.visualRevision);

  // Atomic rollback on local install failure: a metadata commit error rolls back every staged kit file so retry self-heals.
  const { game: rollbackGame } = await service.create(brief);
  const storeRef = (service as unknown as { games: { save: (...args: any[]) => Promise<void> } }).games;
  const origSave = storeRef.save.bind(storeRef);
  let failNextSave = true;
  storeRef.save = async (...args: any[]) => {
    if (failNextSave) {
      failNextSave = false;
      throw new Error('simulated metadata commit failure');
    }
    return origSave(...args);
  };
  try {
    await assert.rejects(
      service.installRuntimeKits(rollbackGame.id, ['one-hand-input', 'three-3d']),
      /simulated metadata commit failure/,
    );
    await assert.rejects(service.read(rollbackGame.id, 'kits/OneHandInput.js'), /ENOENT/);
    await assert.rejects(service.read(rollbackGame.id, 'vendor/three.module.min.js'), /ENOENT/);
    const healed = await service.installRuntimeKits(rollbackGame.id, ['one-hand-input', 'three-3d']);
    assert.ok(healed.installed.includes('kits/OneHandInput.js'));
    assert.ok(healed.installed.includes('vendor/three.module.min.js'));

    // Atomic rollback on reuseDraft with runtimeKits: a metadata commit failure leaves no partial kit files on disk.
    const { game: reuseRollback } = await service.create(brief);
    failNextSave = true;
    await assert.rejects(
      service.reuseDraft(reuseRollback.id, { ...brief, runtimeKits: ['three-3d', 'one-hand-input'] }),
      /simulated metadata commit failure/,
    );
    await assert.rejects(service.read(reuseRollback.id, 'vendor/three.module.min.js'), /ENOENT/);
    await assert.rejects(service.read(reuseRollback.id, 'kits/OneHandInput.js'), /ENOENT/);
    const reused = await service.reuseDraft(reuseRollback.id, { ...brief, runtimeKits: ['three-3d', 'one-hand-input'] });
    assert.equal(reused?.game.id, reuseRollback.id);
    assert.equal((await service.read(reuseRollback.id, 'vendor/three.module.min.js')).content, '// local three');
    assert.equal((await service.read(reuseRollback.id, 'kits/OneHandInput.js')).content, '// touch controls');
  } finally {
    storeRef.save = origSave;
  }

  // Editing an installed kit file prevents silent overwrite on reinstall.
  await service.write(game.id, [{ path: 'kits/OneHandInput.js', content: '// author customized' }]);
  await assert.rejects(
    service.installRuntimeKits(game.id, ['one-hand-input']),
    (err: any) => err?.status === 409 && err?.code === 'RUNTIME_KIT_CONFLICT',
  );
}));

test('portrait drafts stay blank on reuse until the author adds a helper',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  const {game}=await service.create(brief);
  const portrait = await service.reuseDraft(game.id, {...brief, orientation:'portrait', playableAd:true});
  assert.equal(portrait?.game.id, game.id);
  const detail = await service.detail(game.id);
  assert.deepEqual(detail.files.map(file => file.path).filter(file => file !== 'game.json').sort(), ['index.html']);
  assert.equal(await service.isUntouchedDraft(game.id), true);
  await service.write(game.id, [{path:'kits/OneHandInput.js',content:'// touch controls'}]);
  assert.equal(await service.isUntouchedDraft(game.id), false);
}));

test('legacy arcade validation compares its own logic baseline and warns below 20 changed lines',()=>fixture(async(_,workspace)=>{
  const {service,soloLogic}=await fakeKits(workspace);const {game}=await service.create(brief);
  await installLegacyArcade(service, game.id);
  assert.equal(await service.isUntouchedDraft(game.id), true);
  assert.equal(await service.reuseDraft(game.id, {...brief, prompt:'Build a portrait racer', orientation:'portrait'}), null);
  const remix = await service.remix(game.id);
  assert.equal((await service.read(remix.game.id, 'assets/marker.txt')).content, 'arcade asset');
  await service.write(game.id, [{ path: 'index.html', content: '<script type="module" src="./logic.js"></script>' }]);
  for(const lines of [0,19,20]) {
    await service.write(game.id,[{path:'logic.js',content:soloLogic+Array.from({length:lines},(_,i)=>`const custom${i}=${i};`).join('\n')}]);
    const result=await service.validate(game.id);assert(result.passed);assert.equal(result.warnings.some(w=>/fewer than 20/.test(w)),lines<20);
  }
}));

test('offline co-op kit scaffolds shooter/3d multiplayer with all relative runtime assets',()=>fixture(async(service)=>{
  for (const selection of [{genre:'shooter' as const,style:'pixel' as const},{genre:'racing' as const,style:'3d' as const}]) {
    const {game}=await service.create({...brief,...selection,multiplayer:true});
    const files=(await service.detail(game.id)).files.map(f=>f.path);
    for(const file of ['logic.js','index.html','client.js','style.css','vendor/three.module.min.js','vendor/GLTFLoader.js','vendor/SkeletonUtils.js','vendor/BufferGeometryUtils.js','characters/Mage.glb','characters/Knight.glb','characters/LICENSE-KayKit.txt']) assert(files.includes(file),file);
    const validation=await service.validate(game.id);assert.equal(validation.passed,true);assert.deepEqual(validation.diagnostics,[]);assert(validation.warnings.some(w=>/starter kit/.test(w)));
    assert.equal((await service.staticFile(game.id,'characters/Mage.glb')).mime,'model/gltf-binary');
    const client=(await service.read(game.id,'client.js')).content;
    assert.match(client,/\.\/characters\/Mage.glb/);assert.match(client,/sessionStorage/);
    for(const file of ['GLTFLoader.js','SkeletonUtils.js','BufferGeometryUtils.js']) {
      const code=(await service.read(game.id,'vendor/'+file)).content;
      assert(!/from\s+['"](?:three|\.\.\/)/.test(code));assert.match(code,/from ['"]\.\/three.module.min.js['"]/);
    }
  }
}));

test('dependency-free GLB inspector reads Mage and Knight animation names and durations',async()=>{
  const run=promisify(execFile);
  for (const [name,triangles] of [['Mage',5683],['Knight',6952]] as const) {
    const {stdout}=await run(process.execPath,['scripts/game-glb-inspect.mjs',`templates/game-kits/characters/${name}.glb`]);
    const result=JSON.parse(stdout);assert.equal(result.triangleCount,triangles);assert.equal(result.boneCount,41);assert.equal(result.animations.length,12);
    for(const clip of ['Idle','Walking_A','Running_A','Jump_Full_Short','Dodge_Forward','Spellcast_Shoot','1H_Melee_Attack_Chop','1H_Ranged_Shoot','Block','Hit_A','Death_A','Cheer']) assert(result.animations.some((c:any)=>c.name===clip&&c.duration>0),clip);
    assert.match(await readFile(new URL('characters/README.md',kitRoot),'utf8'),/Spellcast_Shoot/);
  }
});

test('co-op logic rejects forged events, normalizes movement, advances waves, loses and restarts by vote',async()=>{
  const source=await readFile(new URL('coop-3d/logic.js',kitRoot),'utf8');
  const a=new GameRuntime(source,'coop'),b=new GameRuntime(source,'coop');
  for(const runtime of [a,b]) {
    runtime.setup(['a','b']);
    runtime.apply('a',{type:'membership',player:'cheater',connected:true});
    runtime.apply('a',{type:'tick'});
    assert.equal(runtime.view('a').tick,0);assert.equal(runtime.view('a').players.cheater,undefined);
    const initial=runtime.view('a').players.a;
    runtime.apply('a',{type:'move',dx:1,dz:1,ax:0,az:1,fire:false,aimed:false});runtime.tick(1);
    const p=runtime.view('a').players.a;assert(Math.abs(Math.hypot(p.x-initial.x,p.z-initial.z)-.25)<1e-10);
    runtime.membership('c',true); assert(runtime.view('c').players.c.connected);
    runtime.membership('c',false);
    // No active defenders: enemies eventually destroy the objective.
    runtime.membership('a',false);runtime.membership('b',false);
    for(let t=2;t<5000&&!runtime.over().over;t++) runtime.tick(t);
    assert.equal(runtime.view('a').result,'loss');assert.equal(runtime.view('a').objective,0);
    runtime.membership('a',true);runtime.membership('b',true);
    runtime.apply('a',{type:'restart'});assert.equal(runtime.over().over,true);
    runtime.apply('b',{type:'restart'});assert.equal(runtime.over().over,false);assert.equal(runtime.view('a').objective,100);
  }
  assert.deepEqual(a.view('a'),b.view('a'));
  // Pure module harness checks the final-wave boundary without depending on aim skill.
  const logic=await import(new URL('coop-3d/logic.js',kitRoot).href);
  const ctx={tick:1,now:50,random:()=>.5},state=logic.setup(ctx,['a']);
  state.wave=state.totalWaves;state.nextWave=2;ctx.tick=2;
  assert.equal(logic.applyAction(state,null,{type:'tick'},ctx).result,'win');
  assert.deepEqual(logic.isGameOver(state,ctx),{over:true,winners:['a']});
});

test('room frames reclaim reconnect tokens, admit late players, reject token theft and enforce capacity',()=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,genre:'shooter',style:'3d',multiplayer:true});
  const server=createServer(),close=attachGameRooms(server,workspace),all:MemorySocket[]=[];
  async function connect() {
    const socket=new MemorySocket();all.push(socket);const next=memoryInbox(socket);
    server.emit('upgrade',{method:'GET',url:`/api/games/${game.id}/rooms/reconnect`,headers:{host:'localhost','sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},socket,Buffer.alloc(0));
    await next(m=>m.type==='upgrade');return {socket,next};
  }
  try {
    const a=await connect();a.socket.receive({type:'join',name:'A'});const joined=await a.next(m=>m.type==='joined');assert.equal(typeof joined.reconnectToken,'string');
    a.socket.receive({type:'start'});await a.next(m=>m.type==='state');
    const b=await connect();b.socket.receive({type:'join',name:'Late B'});const late=await b.next(m=>m.type==='joined');
    assert.notEqual(late.playerId,joined.playerId);assert((await b.next(m=>m.type==='state')).view.players[late.playerId].connected);
    b.socket.receive({type:'input',action:{type:'move',dx:1,dz:0,ax:0,az:1,fire:false,aimed:false}});
    await b.next(m=>m.type==='state'&&m.view.players[late.playerId].x>0);
    a.socket.destroy();await once(a.socket,'close');
    const reclaimed=await connect();reclaimed.socket.receive({type:'join',reconnectToken:joined.reconnectToken});
    const back=await reclaimed.next(m=>m.type==='joined');assert.equal(back.playerId,joined.playerId);assert.equal(back.reconnectToken,joined.reconnectToken);
    assert.equal((await reclaimed.next(m=>m.type==='state')).view.players[joined.playerId].connected,true);
    const c=await connect();c.socket.receive({type:'join',reconnectToken:joined.reconnectToken});assert.match((await c.next(m=>m.type==='error')).message,/already connected/);
    c.socket.receive({type:'join',reconnectToken:'invalid'});assert.match((await c.next(m=>m.type==='error')).message,/expired/);
    c.socket.receive({type:'join'});const jc=await c.next(m=>m.type==='joined');assert.equal(jc.players.length,3);
    const d=await connect();d.socket.receive({type:'join'});await d.next(m=>m.type==='joined');
    const e=await connect();e.socket.receive({type:'join'});assert.match((await e.next(m=>m.type==='error')).message,/Room full/);
  } finally {close();for(const socket of all)socket.destroy();}
}));


test('four reference defenders can clear all five waves with the actual simulation',async()=>{
  const source=await readFile(new URL('coop-3d/logic.js',kitRoot),'utf8'),runtime=new GameRuntime(source,'reachable-win');
  runtime.setup(['a','b','c','d']);
  const routes=[0,1,2,3].map(i=>runtime.referenceRoute(i));
  for(let tick=1;tick<3000&&!runtime.over().over;tick++){runtime.tick(tick);for(let i=0;i<4;i++)for(const step of routes[i])if(tick>=step.fromTick&&tick<=step.toTick)runtime.apply(['a','b','c','d'][i],step.action);}
  assert.equal(runtime.view('a').wave,5);assert.equal(runtime.view('a').result,'win');
  assert.deepEqual(runtime.over().winners,['a','b','c','d']);
});

test('expired reconnect tokens release seats without reclaiming the former identity',async t=>fixture(async(_,workspace)=>{
  t.mock.timers.enable({apis:['Date'],now:100000});
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,genre:'shooter',multiplayer:true});
  const server=createServer(),close=attachGameRooms(server,workspace),sockets:MemorySocket[]=[];
  async function connect() {
    const socket=new MemorySocket();sockets.push(socket);const next=memoryInbox(socket);
    server.emit('upgrade',{method:'GET',url:`/api/games/${game.id}/rooms/expiry`,headers:{host:'localhost','sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},socket,Buffer.alloc(0));
    await next(m=>m.type==='upgrade');return {socket,next};
  }
  try {
    const a=await connect();a.socket.receive({type:'join'});const joined=await a.next(m=>m.type==='joined');
    a.socket.receive({type:'start'});await a.next(m=>m.type==='state');
    a.socket.destroy();await once(a.socket,'close');t.mock.timers.setTime(130001);
    const b=await connect();b.socket.receive({type:'join',reconnectToken:joined.reconnectToken});assert.match((await b.next(m=>m.type==='error')).message,/expired/);
    b.socket.receive({type:'join'});const fresh=await b.next(m=>m.type==='joined');assert.notEqual(fresh.playerId,joined.playerId);
    const state=await b.next(m=>m.type==='state');assert.equal(state.view.players[joined.playerId],undefined);assert(state.view.players[fresh.playerId].connected);
  } finally {close();for(const socket of sockets)socket.destroy();}
}));

import { runInNewContext } from 'node:vm';
import { tools as legacyTools } from '../mcp-tools.ts';

test('sandbox previews get CORS and correct module/model MIME on both mounted prefixes',()=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,genre:'shooter',multiplayer:true});
  const store=new WorkspaceStore(workspace),dir=(await service.locate(game.id)).dir;
  for(const name of ['sample.mjs','sample.webp','sample.wasm']) await writeFile(path.join(dir,name),'fixture');
  async function call(url:string) {
    const req=Readable.from([]) as any;Object.assign(req,{method:'GET',url,headers:{host:'localhost',origin:'null'}});
    let status=0;const headers:Record<string,unknown>={};
    const res={setHeader(k:string,v:unknown){headers[k.toLowerCase()]=v;},writeHead(code:number,values:Record<string,unknown>){status=code;for(const [k,v] of Object.entries(values??{}))headers[k.toLowerCase()]=v;},end(){}} as any;
    await handler(req,res,store,{} as any);return {status,headers};
  }
  for(const prefix of ['/api/games','/motion-api/games']) {
    for(const [file,type] of [['client.js','text/javascript'],['sample.mjs','text/javascript'],['characters/Mage.glb','model/gltf-binary'],['sample.webp','image/webp'],['sample.wasm','application/wasm']]) {
      const result=await call(`${prefix}/${game.id}/play/${file}`);assert.equal(result.status,200);assert.equal(result.headers['access-control-allow-origin'],'*');assert(String(result.headers['content-type']).startsWith(type));
    }
    const metadata=await call(`${prefix}/${game.id}`);assert.equal(metadata.status,200);assert.equal(metadata.headers['access-control-allow-origin'],undefined);
    assert.equal((await call(`${prefix}/${game.id}/play/game.json`)).status,404);
  }
}));

test('rooms accept sandbox and loopback origins on both prefixes and reject foreign origins/hosts',()=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,genre:'shooter',multiplayer:true});
  const server=createServer(),close=attachGameRooms(server,workspace),sockets:MemorySocket[]=[];
  let room=0;
  try {
    for(const prefix of ['/api/games','/motion-api/games']) for(const origin of [undefined,'null','http://localhost:5173','http://127.0.0.1:5174','https://[::1]:5173']) {
      const socket=new MemorySocket();sockets.push(socket);const next=memoryInbox(socket);
      const wire=once(socket.output,'wire');
      server.emit('upgrade',{method:'GET',url:`${prefix}/${game.id}/rooms/preview-${++room}`,headers:{host:'localhost:3000',origin,'sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},socket,Buffer.alloc(0));
      assert.match((await wire)[0].toString(),/^HTTP\/1.1 101/);
      socket.receive({type:'join'});const joined=await next(m=>m.type==='joined');
      socket.receive({type:'start'});assert.equal((await next(m=>m.type==='state')).view.players[joined.playerId].connected,true);
      socket.destroy();
    }
    for(const [host,origin] of [['localhost:3000','https://foreign.example'],['localhost:3000','http://localhost.evil.example:5173'],['foreign.example','null'],['localhost:3000','file://localhost'],['localhost:3000','malformed']]) {
      const socket=new MemorySocket();sockets.push(socket);const wire=once(socket.output,'wire');
      server.emit('upgrade',{method:'GET',url:`/motion-api/games/${game.id}/rooms/rejected`,headers:{host,origin,'sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},socket,Buffer.alloc(0));
      assert.match((await wire)[0].toString(),/^HTTP\/1.1 400/);
    }
  } finally {close();for(const socket of sockets)socket.destroy();}
}));

test('both generated clients build ws/wss room URLs from the served location and preserve proxy prefixes',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,multiplayer:true}),basic=(await service.read(game.id,'client.js')).content;
  const kit=await readFile(new URL('coop-3d/client.js',kitRoot),'utf8');
  const kitUrl=kit.slice(kit.indexOf('  const roomUrl ='),kit.indexOf('  socket.onopen'));
  for(const source of [basic,kitUrl]) for(const protocol of ['http:','https:']) for(const prefix of ['/api/games','/motion-api/games']) {
    const href=`${protocol}//localhost:5173${prefix}/project/play/index.html?room=touch-room#ignored`;
    const observed:string[]=[];
    runInNewContext(source,{
      URL,URLSearchParams,location:{href,protocol,pathname:new URL(href).pathname,search:'?room=touch-room'},roomId:'touch-room',
      WebSocket:class {constructor(url:string){observed.push(url);}},
      document:{querySelector:()=>({getContext:()=>({})})},addEventListener(){},sessionStorage:{getItem:()=>null},setTimeout,clearTimeout,
    });
    assert.deepEqual(observed,[`${protocol==='http:'?'ws:':'wss:'}//localhost:5173${prefix}/project/rooms/touch-room`]);
  }
}));

test('metadata tool persists safe owned fields and locale merges, preserves counters and warns without blocking publication',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief);
  await service.write(game.id,['plan.md','assets.csv','verification.md'].map(name=>({path:'design/'+name,content:'Test fixture; project verification pending.'})));
  await service.write(game.id,[{path:'index.html',content:'<!doctype html><title>Orbit Guard</title><canvas id="game"></canvas>'}]);
  const initial=await service.publish(game.id);assert.equal(initial.game.status,'published');assert.equal(initial.warnings.length,2);
  await service.interact(game.id,'play');
  await service.write(game.id,[{path:'assets/cover.svg',content:'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>'}]);
  const patch={id:game.id,title:'Orbit Guard',description:'Defend the orbital gate.',controls:'WASD or touch joystick',cover:'assets/cover.svg',i18n:{'zh-CN':{title:'轨道守卫',description:'守住轨道大门。',controls:'键盘或触控摇杆'}}};
  const tool=gameTools.find(t=>t.name==='openmotion_game_update_meta')!;validateInput(tool.inputSchema,patch);
  assert.throws(()=>validateInput(tool.inputSchema,{...patch,i18n:{'zh-CN':{unknown:'bad'}}}));
  const updated:any=await dispatchGameTool(tool.name,patch,workspace);assert.equal(updated.title,patch.title);assert.equal(updated.plays,1);
  assert.equal(updated.cover,`/api/games/${game.id}/play/assets/cover.svg?updatedAt=${encodeURIComponent(updated.updatedAt)}`);assert.deepEqual(updated.i18n,patch.i18n);assert.equal(updated.rawPrompt,undefined);
  const stored=JSON.parse(await readFile(path.join(service.root,game.id,'game.json'),'utf8'));assert.equal(stored.cover,'assets/cover.svg');assert.equal(stored.rawPrompt,brief.prompt);
  await service.publish(game.id);
  const translated=await dispatchGameTool('motion_game_update_meta',{id:game.id,i18n:{'zh-CN':{controls:'触控移动'},en:{title:'Orbit Guard'}}},workspace) as any;
  assert.equal(translated.i18n['zh-CN'].title,'轨道守卫');assert.equal(translated.i18n['zh-CN'].controls,'触控移动');assert.equal(translated.status,'published');
  assert.deepEqual((await service.publish(game.id)).warnings,[]);
  await dispatchGameTool(tool.name,{id:game.id,title:brief.prompt},workspace);
  assert.equal((await service.publish(game.id)).warnings.length,1); // description edits must not hide raw-prompt titles
  const before=await readFile(path.join(service.root,game.id,'game.json'),'utf8');
  for(const bad of [{title:''},{title:'x'.repeat(201)},{description:42},{controls:null},{status:'published'},{cover:'../secret.png'},{cover:'/cover.png'},{cover:'https://foreign.example/a.png'},{cover:'client.js'},{cover:'assets/missing.png'},{cover:'assets/cover.svg?bad'}, {i18n:[]},{i18n:{'zh-CN':{title:7}}},{i18n:{'../bad':{title:'bad'}}}]) {
    await assert.rejects(service.updateMeta(game.id,bad as any));assert.equal(await readFile(path.join(service.root,game.id,'game.json'),'utf8'),before);
  }
  await symlink(path.join(service.root,game.id,'assets/cover.svg'),path.join(service.root,game.id,'assets/link.svg'));
  await assert.rejects(service.updateMeta(game.id,{cover:'assets/link.svg'}),/Symlink/);
  const template=path.join(service.templates,'metadata-template');await mkdir(template,{recursive:true});await writeFile(path.join(template,'game.json'),JSON.stringify(game));
  await assert.rejects(service.updateMeta('metadata-template',{title:'No write'}),/not found/);
  const long=await service.create({...brief,prompt:'Long original brief '.repeat(10)});
  assert.ok((await service.publish(long.game.id)).warnings.some(w => w.includes('title still matches the raw prompt')));
}));

test('new metadata tool is registered consistently in shared phase-one and legacy lists',async()=>{
  const profile=JSON.parse(await readFile(new URL('../shared/mcp-profiles.json',import.meta.url),'utf8'));
  const names=gameTools.map(tool=>tool.name);
  assert.deepEqual(profile.phase1.tools.filter((name:string)=>name.startsWith('openmotion_game_')),names);
  assert.deepEqual(phase1Tools.filter(tool=>tool.name.startsWith('openmotion_game_')).map(tool=>tool.name),names);
  assert.deepEqual(legacyTools.filter(tool=>tool.name.startsWith('openmotion_game_')).map(tool=>tool.name),names);
});

test('validation checks external client.js URLs with the same CDN allowlist and permits an absent optional client',()=>fixture(async(service)=>{
  const {game}=await service.create(brief);assert.equal((await service.validate(game.id)).passed,true);
  for(const url of ['https://foreign.example/script.js','//foreign.example/script.js','https://cdn.jsdelivr.net.evil.example/script.js','wss://foreign.example/room']) {
    await service.write(game.id,[{path:'client.js',content:`fetch('${url}');`}]);
    const result=await service.validate(game.id);assert.equal(result.passed,false);assert(result.diagnostics.some(d=>d.path==='client.js'&&d.message.includes('External network host')));
  }
  for(const url of ['https://cdn.jsdelivr.net/package/file.js','https://unpkg.com/package/file.js','https://cdnjs.cloudflare.com/file.js','./vendor/module.js']) {
    await service.write(game.id,[{path:'client.js',content:`import '${url}';`}]);assert.equal((await service.validate(game.id)).passed,true);
  }
  const coop=await service.create({...brief,genre:'shooter',multiplayer:true});const runtime=new GameRuntime((await service.read(coop.game.id,'logic.js')).content,'solo');assert.equal(runtime.meta.minPlayers,1);
  const basic=await service.create({...brief,multiplayer:true});assert.equal(new GameRuntime((await service.read(basic.game.id,'logic.js')).content,'solo-basic').meta.minPlayers,1);
}));

test('validation and publication require entry scripts and stylesheets to resolve to playable files', () => fixture(async service => {
  const { game } = await service.create(brief);
  await service.write(game.id, [{
    path: 'index.html',
    content: '<link href=./assets/theme.css rel=stylesheet><script type=module src="./assets/runtime.mjs?v=1"></script>',
  }]);
  await service.status(game.id, 'ready');
  const validation = await service.validate(game.id);
  assert.equal(validation.passed, false);
  assert.deepEqual(validation.diagnostics.map(item => item.message), [
    'Referenced stylesheet not found: ./assets/theme.css',
    'Referenced script not found: ./assets/runtime.mjs?v=1',
  ]);
  await assert.rejects(service.publish(game.id), /Game validation failed/);
  assert.equal((await service.get(game.id)).status, 'ready');

  await service.write(game.id, [
    { path: 'assets/theme.css', content: 'canvas { display: block }' },
    { path: 'assets/runtime.mjs', content: 'document.body.dataset.loaded = "true";' },
  ]);
  assert.equal((await service.validate(game.id)).passed, true);
  assert.equal((await service.publish(game.id)).game.status, 'published');
}));

test('playable ads reject CDN dependencies and allow inline assets and store CTA destinations', () => fixture(async service => {
  const { game } = await service.create({ ...brief, orientation: 'portrait', playableAd: true });
  await service.write(game.id, [{
    path: 'index.html',
    content: '<link rel="alternate stylesheet" href="https://cdn.jsdelivr.net/npm/normalize.css"><script src=//unpkg.com/gsap></script>',
  }]);
  const validation = await service.validate(game.id);
  assert.equal(validation.passed, false);
  assert(validation.diagnostics.some(item => /External stylesheet.*normalize\.css/.test(item.message)));
  assert(validation.diagnostics.some(item => /External script.*unpkg\.com/.test(item.message)));
  await assert.rejects(service.publish(game.id), /Game validation failed/);

  await service.write(game.id, [{
    path: 'index.html',
    content: '<style>@import "https://cdn.jsdelivr.net/npm/normalize.css";</style>',
  }]);
  await assert.rejects(service.publish(game.id), /External network host is not allowed: cdn\.jsdelivr\.net/);

  await service.write(game.id, [{
    path: 'index.html',
    content: [
      '<!-- <script src="absent.js"></script> -->',
      '<style>canvas { display: block }</style>',
      '<script>const store = "https://apps.apple.com/app/id1";</script>',
    ].join('\n'),
  }]);
  assert.equal((await service.validate(game.id)).passed, true);
  assert.equal((await service.publish(game.id)).game.status, 'published');
}));

test('co-op lobby joins a room on load without typing and survives an opaque iframe denying history replacement',async()=>{
  const source=await readFile(new URL('coop-3d/client.js',kitRoot),'utf8'),html=await readFile(new URL('coop-3d/index.html',kitRoot),'utf8');
  assert.doesNotMatch(html,/id="room"|id="join"/);
  const start=source.indexOf('roomId = room;'),join=source.slice(start,source.indexOf('connect();',start)+'connect();'.length);
  const elements:any={'room-code':{textContent:''}};let connected=0;
  runInNewContext('let roomId,tokenKey;const room="sandbox-room";'+join,{
    $:(id:string)=>elements[id],URL,location:{href:'http://localhost:5173/motion-api/games/example/play/index.html',pathname:'/motion-api/games/example/play/index.html'},
    history:{replaceState(){throw Error('SecurityError');}},connect(){connected++;},
  });
  assert.equal(connected,1);assert.equal(elements['room-code'].textContent,'sandbox-room');
});

import { gameCoverDimensions, assertGameCoverSize, gameChangedLines, validateGameScript } from '../game-projects.ts';
import { browserExecutable } from '../browser.ts';

function pngHeader(width:number,height:number) {
  const data=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(data);data.writeUInt32BE(width,16);data.writeUInt32BE(height,20);return data;
}
test('cover dimensions enforce minimum size and 16:9 tolerance for raster and SVG inputs',()=>{
  for(const [w,h] of [[960,540],[1280,720],[1920,1080],[1260,720]]) {const size=gameCoverDimensions(pngHeader(w,h),'.png');assert.deepEqual(size,{width:w,height:h});assertGameCoverSize(size);}
  for(const [w,h] of [[959,540],[960,539],[1280,800],[1280,1280],[2000,720]]) assert.throws(()=>assertGameCoverSize(gameCoverDimensions(pngHeader(w,h),'.png')),/960x540/);
  assert.deepEqual(gameCoverDimensions(Buffer.from('<svg viewBox="0 0 1280 720"></svg>'),'.svg'),{width:1280,height:720});
  assert.throws(()=>gameCoverDimensions(Buffer.from('<svg/>'),'.svg'),/dimensions/);
  assert.throws(()=>gameCoverDimensions(Buffer.from('not an image'),'.png'),/dimensions/);
  const gif=Buffer.alloc(10);gif.write('GIF89a');gif.writeUInt16LE(1280,6);gif.writeUInt16LE(720,8);assert.deepEqual(gameCoverDimensions(gif,'.gif'),{width:1280,height:720});
  const webp=Buffer.alloc(30);webp.write('RIFF');webp.write('WEBP',8);webp.write('VP8X',12);webp.writeUIntLE(1279,24,3);webp.writeUIntLE(719,27,3);assert.deepEqual(gameCoverDimensions(webp,'.webp'),{width:1280,height:720});
});

test('metadata rejects small and browser-window-shaped covers without changing saved metadata',()=>fixture(async(service)=>{
  const {game}=await service.create(brief),dir=(await service.locate(game.id)).dir;
  await writeFile(path.join(dir,'small.png'),pngHeader(640,360));await writeFile(path.join(dir,'window.png'),pngHeader(1280,900));
  for(const cover of ['small.png','window.png'])await assert.rejects(service.updateMeta(game.id,{cover}),/960x540/);
  assert.equal((await service.get(game.id)).cover,null);
}));

test('headless scripts are bounded key/mouse/wait actions rather than JavaScript or desktop commands',()=>{
  const script=[{type:'key',key:'w',event:'down'},{type:'wait',ms:200},{type:'key',key:'w',event:'up'},{type:'mouse',event:'click',selector:'#nova'},{type:'mouse',event:'move',x:10,y:20}];
  assert.deepEqual(validateGameScript(script),script);
  for(const bad of [[{type:'eval',code:'process.exit()'}],[{type:'key',key:'Meta+L'}],[{type:'mouse',event:'click',selector:'body button'}],[{type:'mouse',event:'move',x:-1,y:20}],[{type:'wait',ms:10001}],Array.from({length:7},()=>({type:'wait',ms:10000})),Array(101).fill({type:'wait',ms:0})]) assert.throws(()=>validateGameScript(bad));
});

test('new server headless tools expose schema/dispatch validation without starting a browser',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create({...brief,genre:'shooter',multiplayer:true});
  const capture=gameTools.find(t=>t.name==='openmotion_game_capture_cover')!,play=gameTools.find(t=>t.name==='openmotion_game_playtest')!;
  validateInput(capture.inputSchema,{id:game.id,delayMs:0,actions:[{type:'mouse',event:'click',selector:'#nova'}]});
  validateInput(play.inputSchema,{id:game.id,clients:2,durationMs:1000,scripts:[[{type:'key',key:'w'}],[]]});
  assert.throws(()=>validateInput(play.inputSchema,{id:game.id,clients:5,durationMs:1}));
  await assert.rejects(dispatchGameTool(play.name,{id:game.id,clients:5,durationMs:0},workspace),/clients/);
  await assert.rejects(dispatchGameTool(capture.name,{id:game.id,delayMs:-1},workspace),/delayMs/);
  await assert.rejects(service.playtest(game.id,{clients:2,scripts:[[],[],[]]}),/one script/);
  await assert.rejects(service.captureCover(game.id,{actions:[{type:'eval'} as any]}),/Only key/);
}));

test('validation returns advisory starter and missing-cover warnings without failing a valid game',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,genre:'shooter',multiplayer:true});const source=(await service.read(game.id,'logic.js')).content;
  assert.equal(gameChangedLines(source,source),0);assert.equal(gameChangedLines('a\nb\nc','a\nb\nd'),1);
  assert.equal(gameChangedLines(source.replace('enemyPerWave: 2','enemyPerWave: 3'),source),1);
  let result=await service.validate(game.id);assert(result.passed);assert(result.warnings.some(w=>/starter kit/.test(w)));assert(result.warnings.some(w=>/cover/.test(w)));
  await service.write(game.id,[{path:'logic.js',content:source+'\n'+Array.from({length:25},(_,i)=>`const unique${i}=${i};`).join('\n')}]);
  result=await service.validate(game.id);assert(result.passed);assert(!result.warnings.some(w=>/starter kit/.test(w)));
}));

async function coopLogic(){return import(new URL('coop-3d/logic.js',kitRoot).href);}
function context(){let seed=42;return {tick:0,now:0,random(){seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296;}};}
test('co-op spawn order, skill cooldowns, damage/down states and revive are authoritative and deterministic',async()=>{
  const logic=await coopLogic();
  async function run(){
    const ctx=context();let state=logic.setup(ctx,['first','second']);assert.notDeepEqual([state.players.first.x,state.players.first.z],[state.players.second.x,state.players.second.z]);
    state=logic.applyAction(state,null,{type:'membership',player:'third',connected:true},ctx);assert.equal(state.players.third.order,2);
    assert(logic.validateAction(state,'first',{type:'skill',skill:'dash'},ctx));
    const start={x:state.players.first.x,z:state.players.first.z};state=logic.applyAction(state,'first',{type:'skill',skill:'dash'},ctx);
    assert.equal(Math.hypot(state.players.first.x-start.x,state.players.first.z-start.z),4.5);
    assert.equal(logic.validateAction(state,'first',{type:'skill',skill:'dash'},ctx),false);
    const ready=state.players.first.dashReady;ctx.tick=ready-1;assert(!logic.validateAction(state,'first',{type:'skill',skill:'dash'},ctx));ctx.tick=ready;assert(logic.validateAction(state,'first',{type:'skill',skill:'dash'},ctx));
    const p=state.players.first;state.enemies=[{id:5,x:p.x,z:p.z+1,hp:2,maxHP:2,kind:'hunter',attackReady:0,hitTick:-100}];
    state=logic.applyAction(state,'first',{type:'skill',skill:'nova'},ctx);assert(state.enemies[0].hp<=0);assert(state.events.some(e=>e.type==='death'));
    assert(!logic.validateAction(state,'first',{type:'skill',skill:'nova'},ctx));
    state=logic.setup(context(),['first','second']);state.phase='combat';state.nextWave=10000;
    const victim=state.players.first;victim.hp=12;victim.aimed=true;victim.fire=false;victim.lastInput=1;
    state.enemies=[{id:100,x:victim.x,z:victim.z+.5,hp:1000,maxHP:1000,kind:'hunter',attackReady:0,hitTick:-100}];
    ctx.tick=1;ctx.now=50;state=logic.applyAction(state,null,{type:'tick'},ctx);assert.equal(victim.hp,0);assert(victim.downed);assert(state.events.some(e=>e.type==='hurt'));assert(state.events.some(e=>e.type==='down'));
    assert(!logic.validateAction(state,'first',{type:'skill',skill:'nova'},ctx));
    state.enemies=[];state.phase='breather';state.nextWave=10000;state.players.second.x=victim.x+1;state.players.second.z=victim.z;
    for(let i=2;i<=40;i++){ctx.tick=i;state=logic.applyAction(state,null,{type:'tick'},ctx);}assert(victim.downed);assert.equal(victim.reviveProgress,39);
    ctx.tick=41;state=logic.applyAction(state,null,{type:'tick'},ctx);assert(!victim.downed);assert.equal(victim.hp,60);assert(state.events.some(e=>e.type==='revive'));
    return JSON.parse(JSON.stringify(state));
  }
  assert.deepEqual(await run(),await run());
});

test('solo downed player respawns after five seconds and area skills damage only nearby enemies',async()=>{
  const logic=await coopLogic(),ctx=context();let state=logic.setup(ctx,['solo']);const p=state.players.solo;
  p.hp=0;p.downed=true;p.downTick=0;state.nextWave=10000;
  for(let tick=1;tick<100;tick++){ctx.tick=tick;state=logic.applyAction(state,null,{type:'tick'},ctx);}assert(p.downed);
  ctx.tick=100;state=logic.applyAction(state,null,{type:'tick'},ctx);assert(!p.downed);assert.equal(p.hp,100);
  state.enemies=[{id:1,x:p.x+1,z:p.z,hp:5},{id:2,x:p.x+10,z:p.z,hp:5}];
  state=logic.applyAction(state,'solo',{type:'skill',skill:'nova'},ctx);assert.equal(state.enemies[0].hp,2);assert.equal(state.enemies[1].hp,5);
});

test('headless capture reaches a playable canvas while background polling remains active',async t=>fixture(async(service)=>{
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable; no browser download attempted');return;}
  const {game}=await service.create(brief);
  await service.write(game.id,[
    {path:'index.html',content:'<!doctype html><canvas id="game" width="1280" height="720"></canvas><script src="./client.js"></script>'},
    {path:'client.js',content:`const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');let heartbeats=0;
      window.__omGame={getState:()=>({running:true,heartbeats})};
      function frame(){ctx.fillStyle='#246';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#fbbf24';ctx.fillRect(240,180,320,240);requestAnimationFrame(frame);}frame();
      setInterval(()=>fetch('./heartbeat.txt?tick='+Date.now()).then(response=>{if(response.ok)heartbeats++;}).catch(()=>{}),100);`},
    {path:'heartbeat.txt',content:'alive'},
  ]);
  try{
    const cover=await service.captureCover(game.id,{delayMs:500});
    assert.deepEqual(gameCoverDimensions(await readFile(cover.screenshotPath),'.png'),{width:1280,height:720});
    assert(cover.diagnostics.authoritative?.state.heartbeats>=2,'Background requests must still complete while capturing');
    assert(cover.diagnostics.metrics.fpsEstimate>0);
    assert.equal(cover.diagnostics.consoleErrors.length,0,JSON.stringify(cover.diagnostics.consoleErrors));
    assert.equal(cover.diagnostics.failedRequests.length,0,JSON.stringify(cover.diagnostics.failedRequests));
  }catch(error){if(/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))){t.skip('Sandbox blocks local Chrome or loopback: '+String(error).slice(0,300));return;}throw error;}
}));

test('server headless capture/playtest use isolated clients and canvas-only output when Chrome and loopback are available',async t=>fixture(async(service)=>{
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable; no browser download attempted');return;}
  const {game}=await service.create({...brief,genre:'shooter',style:'3d',multiplayer:true});
  try{
    const cover=await service.captureCover(game.id,{delayMs:500});assert.equal(cover.cover,'assets/cover.png');
    assert.deepEqual(gameCoverDimensions(await readFile(cover.screenshotPath),'.png'),{width:1280,height:720});
    const run=await service.playtest(game.id,{clients:2,durationMs:700,scripts:[[{type:'key',key:'w',event:'down'},{type:'wait',ms:350},{type:'key',key:'w',event:'up'}],[{type:'key',key:'a',event:'down'},{type:'wait',ms:350},{type:'key',key:'a',event:'up'},{type:'mouse',event:'click',selector:'#nova'}]]});
    assert.equal(run.clients.length,2);
    for(const client of run.clients){assert(client.assertions.every(a=>a.passed),JSON.stringify(client.assertions));assert.equal(client.metrics.roomJoined,true);assert.equal(client.metrics.playerCount,2);assert(client.metrics.fpsEstimate>0);assert.equal(client.consoleErrors.length,0,JSON.stringify(client.consoleErrors));assert.equal(client.failedRequests.length,0,JSON.stringify(client.failedRequests));assert.deepEqual(gameCoverDimensions(await readFile(client.screenshotPath),'.png'),{width:1280,height:720});}
  }catch(error){if(/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))){t.skip('Sandbox blocks local Chrome or loopback: '+String(error).slice(0,300));return;}throw error;}
}));

test('a cloud revision copy loads its /motion-api playUrl in the headless browser (OPEND-6533)',async t=>{
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable; no browser download attempted');return;}
  const previousMode=runtimeEnv.raw('deploymentMode');
  runtimeEnv.set('deploymentMode','cloud');
  const tmp=await mkdtemp(path.join(tmpdir(),'game-cloud-capture-'));
  const sources:Record<string,string>={
    'index.html':'<!doctype html><canvas id="game" width="1280" height="720"></canvas><script src="./client.js"></script>',
    'client.js':"const c=document.querySelector('canvas'),x=c.getContext('2d');window.__omGame={getState:()=>({running:true})};(function f(){x.fillStyle='#246';x.fillRect(0,0,c.width,c.height);x.fillStyle='#fbbf24';x.fillRect(240,180,320,240);requestAnimationFrame(f);})();",
  };
  const gameId='cloud-capture';
  const now=new Date().toISOString();
  const metadata={id:gameId,title:'Cloud capture',description:'',genre:'casual',orientation:'landscape',multiplayer:false,maxPlayers:1,status:'ready',cover:null,playUrl:`/api/games/${gameId}/play/index.html`,source:'mine',remixOf:null,controls:'',createdAt:now,updatedAt:now};
  let copy:Awaited<ReturnType<typeof copyGameRevision>>|undefined;
  try{
    copy=await copyGameRevision({gameId,metadata,files:Object.keys(sources).map(file=>({path:file})),tmpDir:tmp,read:async relative=>Buffer.from(sources[relative])});
    assert.match((await copy.service.get(gameId)).playUrl,/^\/motion-api\/games\//,'cloud cards point playUrl at /motion-api');
    const cover=await copy.service.captureCover(gameId,{delayMs:300});
    assert.deepEqual(gameCoverDimensions(await readFile(cover.screenshotPath),'.png'),{width:1280,height:720});
    assert.equal(cover.diagnostics.failedRequests.length,0,JSON.stringify(cover.diagnostics.failedRequests));
  }catch(error){if(/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))){t.skip('Sandbox blocks local Chrome or loopback: '+String(error).slice(0,300));return;}throw error;}
  finally{
    await copy?.dispose();
    runtimeEnv.set('deploymentMode',previousMode);
    await rm(tmp,{recursive:true,force:true});
  }
});

test('a DOM game without canvas or #game records its trailer clips in the headless browser (OPEND-6533)',async t=>{
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable; no browser download attempted');return;}
  const tmp=await mkdtemp(path.join(tmpdir(),'game-dom-trailer-'));
  // The page check and the trailer cover accept a visible #app, #root, main or svg root; recording must accept it too.
  const sources:Record<string,string>={
    'index.html':'<!doctype html><style>body{margin:0;background:#123}main{position:relative;width:100vw;height:100vh}#star{position:absolute;width:80px;height:80px;background:#fbbf24}</style><main><div id="star"></div><p>Score <span id="score">0</span></p></main><script src="./client.js"></script>',
    'client.js':"const star=document.getElementById('star');let x=0;window.__omGame={getState:()=>({running:true})};setInterval(()=>{x=(x+12)%600;star.style.left=x+'px';star.style.top=(100+x/3)+'px';},50);",
  };
  const gameId='dom-trailer';
  const now=new Date().toISOString();
  const metadata={id:gameId,title:'DOM trailer',description:'',genre:'casual',orientation:'landscape',multiplayer:false,maxPlayers:1,status:'ready',cover:null,playUrl:`/api/games/${gameId}/play/index.html`,source:'mine',remixOf:null,controls:'',createdAt:now,updatedAt:now};
  let copy:Awaited<ReturnType<typeof copyGameRevision>>|undefined;
  try{
    copy=await copyGameRevision({gameId,metadata,files:Object.keys(sources).map(file=>({path:file})),tmpDir:tmp,read:async relative=>Buffer.from(sources[relative])});
    const runId=randomUUID();
    const recorded=await copy.service.recordTrailerClips(gameId,runId);
    assert.deepEqual(recorded.clips,[1,2,3].map(index=>`trailer/clips/${runId}-${index}.mp4`));
    for(const clip of recorded.clips)assert((await stat(path.join(recorded.root,clip))).size>0,clip);
  }catch(error){
    if(/ffmpeg is unavailable/i.test(String(error))){t.skip('Local ffmpeg is unavailable');return;}
    if(/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))){t.skip('Sandbox blocks local Chrome or loopback: '+String(error).slice(0,300));return;}
    throw error;
  }
  finally{
    await copy?.dispose();
    await rm(tmp,{recursive:true,force:true});
  }
});

test('procedural enemy geometry and instanced eyes build from the actual client source without WebGL',async()=>{
  const THREE=await import(new URL('vendor/three.module.min.js',kitRoot).href);
  const {mergeGeometries}=await import(new URL('vendor/BufferGeometryUtils.js',kitRoot).href);
  const source=await readFile(new URL('coop-3d/client.js',kitRoot),'utf8');
  const geometry=source.slice(source.indexOf('const enemyParts ='),source.indexOf('const decalMaterial='));
  const scene=new THREE.Scene();runInNewContext(geometry,{THREE,mergeGeometries,scene});
  assert.equal(scene.children.length,2);
  for(const mesh of scene.children){assert(mesh.isInstancedMesh);assert(mesh.geometry.getAttribute('position').count>0);assert.equal(mesh.instanceMatrix.count,64);}
});

import { gameNextSteps, gamePlaytestAssertions, validateSimulationRoute } from '../game-projects.ts';

test('simulation is deterministic and the shipped reference wins while idle loses for 1–4 players',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create({...brief,genre:'shooter',style:'3d',multiplayer:true});
  for(const players of [1,2,3,4]) {
    const reference=await service.simulate(game.id,{players,scripts:'reference',maxTicks:2500});
    const idle=await service.simulate(game.id,{players,scripts:'idle',maxTicks:2000});
    assert.equal(reference.result.over,true);assert.equal(reference.result.winners?.length,players,JSON.stringify(reference.timeline.at(-1)));
    assert.equal(reference.timeline.at(-1)?.state.phase,'win');assert(reference.result.tick<=2500);
    assert.equal(idle.result.over,true);assert.deepEqual(idle.result.winners,[]);assert.equal(idle.timeline.at(-1)?.state.phase,'loss');
    assert.equal(idle.timeline.at(-1)?.state.objective,0);assert(idle.result.tick<=2000);
    assert(reference.timeline.length<=100);assert.equal(reference.timeline[0].tick,0);assert.equal(reference.timeline.at(-1)?.tick,reference.result.tick);
    for(let i=1;i<reference.timeline.length;i++)assert(reference.timeline[i].tick>reference.timeline[i-1].tick);
    if(players===2)assert.deepEqual(reference,await dispatchGameTool('openmotion_game_simulate',{id:game.id,players,scripts:'reference',maxTicks:2500},workspace));
  }
}));

test('simulation validates route bounds, falls back to viewFor and leaves game files unchanged',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,multiplayer:true});
  const before=await readFile(path.join(service.root,game.id,'game.json'),'utf8');
  const source=starterLogic.replace('return { over: false };','return { over: Object.values(state.scores).some(n=>n>=3), winners: Object.keys(state.scores).filter(id=>state.scores[id]>=3) };');
  await service.write(game.id,[{path:'logic.js',content:source}]);
  const metadata=await readFile(path.join(service.root,game.id,'game.json'),'utf8');
  const scripts=[[{fromTick:1,toTick:3,action:{type:'score'}}],'idle'] as any;
  const run=await service.simulate(game.id,{players:2,scripts,maxTicks:20});assert.deepEqual(run.result,{over:true,winners:['player-1'],tick:3});assert.equal(run.timeline.at(-1)?.state.scores['player-1'],3);
  assert.equal(await readFile(path.join(service.root,game.id,'game.json'),'utf8'),metadata);assert.notEqual(before,undefined);
  const idle=await service.simulate(game.id,{players:1,scripts:'idle',maxTicks:10});assert.equal(idle.result.over,false);assert.equal(idle.result.tick,10);
  await assert.rejects(service.simulate(game.id,{players:1,scripts:'reference',maxTicks:10}),/referenceRoute/);
  for(const route of [[{fromTick:0,toTick:2,action:{}}],[{fromTick:3,toTick:2,action:{}}],[{fromTick:1,toTick:10001,action:{}}],[{fromTick:1,toTick:2,action:null}],Array(1001).fill({fromTick:1,toTick:1,action:{}})])assert.throws(()=>validateSimulationRoute(route));
  await assert.rejects(service.simulate(game.id,{players:0,scripts:'idle',maxTicks:10}),/players/);
  await assert.rejects(service.simulate(game.id,{players:1,scripts:[],maxTicks:10}),/one simulation route/);
  await assert.rejects(service.simulate(game.id,{players:1,scripts:'idle',maxTicks:10001}),/maxTicks/);
  assert.throws(()=>validateSimulationRoute(Array.from({length:17},()=>({fromTick:1,toTick:1,action:{type:'score'}}))),/16 simulation actions/);
  await assert.rejects(service.simulate(game.id,{players:1,scripts:[Array.from({length:11},()=>({fromTick:1,toTick:10000,action:{type:'score'}}))],maxTicks:10000}),/100000/);
  const tool=gameTools.find(t=>t.name==='openmotion_game_simulate')!;validateInput(tool.inputSchema,{id:game.id,players:2,scripts,maxTicks:20});
}));

test('validate gives one non-blocking reminder for each missing design artifact',()=>fixture(async(service)=>{
  const {game}=await service.create(brief),files=['design/plan.md','design/assets.csv','design/verification.md'];
  for(let index=0;index<=files.length;index++){
    const result=await service.validate(game.id);assert(result.passed);
    for(let i=0;i<files.length;i++)assert.equal(result.warnings.filter(w=>w.includes(files[i])).length,i<index?0:1,files[i]);
    if(index<files.length)await service.write(game.id,[{path:files[index],content:'Project-specific draft; results pending.'}]);
  }
}));

test('publish returns exactly three follow-up prompts derived from the plan when supplied',()=>fixture(async(service)=>{
  for(const plan of ['', '# Sample\n\n## Follow-up opportunities\n- Add a shield orb.\n- Add a moon arena.\n- Improve rescue feedback.\n\n## Other\n- Ignore this.']) {
    const {game}=await service.create(brief);
    if(plan)await service.write(game.id,[{path:'design/plan.md',content:plan}]);
    const {nextSteps}=await service.publish(game.id);assert.equal(nextSteps.length,3);assert(nextSteps.every(text=>typeof text==='string'&&text.length>5&&text.length<=200));
    if(plan)assert.deepEqual(nextSteps,['Add a shield orb.','Add a moon arena.','Make a gameplay trailer for this game with openmotion_game_trailer.']);
  }
  assert.equal(gameNextSteps('# Test\n## Follow-up opportunities\n- Same\n- Same').length,3);
}));

test('playtest assertions distinguish authoritative motion, phase, player count and mobile overflow',()=>{
  const before={state:{selfId:'a',players:{a:{x:0,z:0,connected:true},b:{x:2,z:0,connected:true}},phase:'combat'}};
  const after={state:{...before.state,players:{...before.state.players,a:{x:1,z:0,connected:true}}}};
  const base={before,after,clients:2,script:[{type:'key',key:'w',event:'down'}] as any,mobile:{width:390,height:844,scrollWidth:390,overflowElements:[]}};
  const pass=gamePlaytestAssertions(base);assert.equal(pass.length,4);assert(pass.every(item=>item.passed));
  assert.equal(gamePlaytestAssertions({...base,after:before}).find(a=>a.name==='scriptedMovement')?.passed,false);
  assert.equal(gamePlaytestAssertions({...base,clients:3}).find(a=>a.name==='playerCount')?.passed,false);
  assert.equal(gamePlaytestAssertions({...base,expectedPhase:'win'}).find(a=>a.name==='phase')?.passed,false);
  assert.equal(gamePlaytestAssertions({...base,mobile:{width:390,height:844,scrollWidth:600}}).find(a=>a.name==='mobileHorizontalOverflow')?.passed,false);
  assert.equal(gamePlaytestAssertions({...base,mobile:{width:390,height:844,scrollWidth:390,overflowElements:['hud']}}).find(a=>a.name==='mobileHorizontalOverflow')?.passed,false);
  assert.equal(gamePlaytestAssertions({...base,after:null}).filter(a=>!a.passed).length,3);
});

test('co-op public test hooks return snapshots and send actions through the actual room sender',async()=>{
  const source=await readFile(new URL('coop-3d/client.js',kitRoot),'utf8');
  const hook=source.slice(source.indexOf('window.__omGame=Object.freeze'),source.indexOf('const debugPanel='));
  const view={players:{a:{hp:100,connected:true}},enemies:[],shots:[],tick:4,phase:'combat'},sent:any[]=[],window:any={};
  runInNewContext(hook,{window,view,playerId:'a',measuredFPS:50,renderer:{info:{render:{calls:42}}},socket:{readyState:1},WebSocket:{OPEN:1},send:(message:any)=>sent.push(message)});
  const snapshot=window.__omGame.getState();snapshot.players.a.hp=0;assert.equal(view.players.a.hp,100);assert.equal(snapshot.selfId,'a');
  assert.equal(window.__omGame.getStats().drawCalls,42);assert.equal(window.__omGame.getStats().tick,4);
  assert(window.__omGame.sendAction({type:'skill',skill:'nova'}));assert.equal(sent[0].type,'input');
  assert.match(source,/has\('debug'\)/);
});

test('continuous zero-motion/no-fire input remains an idle loss rather than an automatic win',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,genre:'shooter',multiplayer:true});
  const run=await service.simulate(game.id,{players:1,scripts:[[{fromTick:1,toTick:2000,action:{type:'move',dx:0,dz:0,ax:0,az:1,fire:false,aimed:false}}]],maxTicks:2000});
  assert(run.result.over);assert.deepEqual(run.result.winners,[]);assert.equal(run.timeline.at(-1)?.state.phase,'loss');
}));

import { inspectProject, pluginRoot as trailerRuntimeRoot } from '../hyperframes.ts';
import { copyGameRevision, gameTrailerComposition, trailerTransition } from '../game-projects.ts';
import type { GameCard, GameTrailer } from '../shared/game-contract.ts';
import type { GameMediaStore, GameTrailerStore, StoredGameTrailer } from '../src/contracts/game-media.ts';

async function waitTrailer(service:GameProjects,id:string) {
  const deadline=Date.now()+5000;
  while(Date.now()<deadline){const job=await service.trailer(id);if(['ready','failed'].includes(job.status))return job;await new Promise(resolve=>setTimeout(resolve,5));}
  throw Error('Trailer fixture did not reach a terminal state');
}
class StubTrailerProjects extends GameProjects {
  stages:string[]=[];failure?:'recording'|'composing'|'rendering';hold?:Promise<void>;
  protected override async recordTrailer(id:string,root:string,runId:string,onClip:(clips:string[])=>Promise<void>) {
    this.stages.push((await this.trailer(id)).status);if(this.hold)await this.hold;
    const clips:string[]=[];await mkdir(path.join(root,'trailer/clips'),{recursive:true});
    for(let i=0;i<3;i++){const file=`trailer/clips/${runId}-${i+1}.mp4`;await writeFile(path.join(root,file),Buffer.from('test-only clip bytes'));clips.push(file);await onClip([...clips]);if(this.failure==='recording')throw Error('Fixture recorder failed');}
    return clips;
  }
  protected override async composeTrailer(game:GameCard,_root:string,_clips:string[],onProject:(id:string)=>Promise<void>) {
    this.stages.push((await this.trailer(game.id)).status);const projectId='11111111-1111-4111-8111-111111111111';await onProject(projectId);if(this.failure==='composing')throw Error('Fixture composition failed');return projectId;
  }
  protected override async renderTrailer(_projectId:string) {
    this.stages.push('rendering');if(this.failure==='rendering')throw Error('Fixture render failed');
    const file=path.join(path.dirname(this.root),'fixture-export.mp4');await writeFile(file,'test-only rendered bytes');return file;
  }
}

test('trailer composition is deterministic, localized, editable native HTML and references every clip and cover',()=>{
  const game={title:'Base title',description:'Defend <the gate>',controls:'WASD & click',genre:'shooter',multiplayer:true,i18n:{'zh-CN':{title:'晶石守卫',controls:'键盘与触控'}}} as GameCard;
  const clips=['assets/gameplay-1.mp4','assets/gameplay-2.mp4','assets/gameplay-3.mp4'];
  const built=gameTrailerComposition(game,clips,'assets/cover.png');assert.deepEqual(built,gameTrailerComposition(game,clips,'assets/cover.png'));
  assert.equal(built.composition.title,'晶石守卫');assert.equal(built.composition.duration,19);assert.equal(built.composition.fps,30);
  assert.match(built.html,/data-composition-id="game-trailer"/);assert.match(built.html,/window.__timelines/);assert.match(built.files.map(f=>f.content).join('\n'),/Play now/);assert.match(built.files.map(f=>f.content).join('\n'),/键盘与触控/);
  assert.match(built.files.map(f=>f.content).join('\n'),/Defend &lt;the gate&gt;/);for(const file of [...clips,'assets/cover.png'])assert(built.html.includes(file));
  assert.equal(gameTrailerComposition(game,clips.slice(0,2),'assets/cover.png').composition.duration,15.5);
  for(const [id,start] of [['title-card',.1],['end-card',0]] as const){
    const scene=built.files.find(f=>f.path===`compositions/${id}.html`)!.content,window:any={},starts:number[]=[];
    runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(scene)![1],{window,gsap:{timeline:()=>({fromTo:(_target:any,_from:any,_to:any,at:number)=>starts.push(at)})}});
    assert.deepEqual(starts,[start]);assert(window.__timelines[id]);
  }
  assert.doesNotMatch(built.html,/timeline\.fromTo\('#(?:title-text|end-cta)/);

  assert.throws(()=>gameTrailerComposition(game,['../bad.mp4','assets/b.mp4'],'assets/cover.png'),/Unsafe/);
  assert.throws(()=>gameTrailerComposition(game,[],'assets/cover.png'),/2–3/);
});

test('a kept trailer file is served with no-store for browsers and CDNs (OPEND-6533)',async t=>fixture(async(_,workspace)=>{
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates')),{game}=await service.create(brief);
  await service.status(game.id,'ready');await service.startTrailer(game.id);assert.equal((await waitTrailer(service,game.id)).status,'ready');
  const server=createServer((req,res)=>{void gameHttp(req,res,new URL(req.url!,'http://localhost'),workspace,input);});
  if(!await listen(t,server))return;
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const port=(server.address() as any).port;
  // A private draft's trailer must not be kept by a shared cache and replayed to people who cannot open the game.
  const served=await httpCall(port,'GET',`/api/games/${game.id}/play/trailer/trailer.mp4`);
  assert.equal(served.status,200);assert.equal(served.body,'test-only rendered bytes');
  assert.equal(served.headers['cache-control'],'no-store');
  assert.equal(served.headers['cdn-cache-control'],'no-store');assert.equal(served.headers['cloudflare-cdn-cache-control'],'no-store');
}));

test('persistent trailer state machine, active coalescing, restart and catalog projection use the GameTrailer contract',()=>fixture(async(_,workspace)=>{
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates')),{game}=await service.create(brief);
  await assert.rejects(service.startTrailer(game.id),/ready or published/);await service.status(game.id,'ready');
  let release!:()=>void;service.hold=new Promise(resolve=>release=resolve);
  const start=await service.startTrailer(game.id);assert.equal(start.status,'recording');assert.equal(start.progress,0);assert.equal((start as any).runId,undefined);
  assert.equal((await service.startTrailer(game.id)).status,'recording');assert.equal((await service.get(game.id)).trailer?.status,'recording');
  release();service.hold=undefined;const finished=await waitTrailer(service,game.id);assert.equal(finished.status,'ready');assert.equal(finished.progress,1);assert.equal(finished.clips?.length,3);assert(finished.projectId);assert.equal(finished.videoUrl,`/api/games/${game.id}/play/trailer/trailer.mp4`);
  assert.deepEqual(service.stages,['recording','composing','rendering']);assert.equal((await new GameProjects(workspace).get(game.id)).trailer?.status,'ready');
  assert.equal((await service.catalog()).games[0].trailer?.videoUrl,finished.videoUrl);
  const media=await service.staticFile(game.id,'trailer/trailer.mp4');assert.equal(media.mime,'video/mp4');assert.equal(media.data.toString(),'test-only rendered bytes');
  await assert.rejects(service.staticFile(game.id,'trailer/job.json'),/Private/);await assert.rejects(service.write(game.id,[{path:'trailer/job.json',content:'{}'}]),/text source/);
  const second=await service.startTrailer(game.id);assert.equal(second.status,'recording');await waitTrailer(service,game.id);assert.equal(service.stages.length,6);
  assert(trailerTransition('recording','composing'));assert(trailerTransition('composing','rendering'));assert(trailerTransition('rendering','ready'));assert(trailerTransition('recording','failed'));assert(!trailerTransition('recording','ready'));assert(!trailerTransition('ready','recording'));
}));

test('interrupted trailer jobs fail on recovery and failures retain completed clips and partial project identity',()=>fixture(async(_,workspace)=>{
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates')),{game}=await service.create(brief);await service.status(game.id,'ready');
  await mkdir(path.join(service.root,game.id,'trailer'),{recursive:true});
  await writeFile(path.join(service.root,game.id,'trailer/job.json'),JSON.stringify({runId:'stopped-process',status:'rendering',progress:.7,clips:['kept.mp4'],projectId:'kept-project',updatedAt:new Date(0).toISOString()}));
  const recovered=await new GameProjects(workspace).trailer(game.id);assert.equal(recovered.status,'failed');assert.match(recovered.error!,/service restart/);assert.deepEqual(recovered.clips,['kept.mp4']);assert.equal(recovered.projectId,'kept-project');
  for(const failure of ['recording','composing','rendering'] as const){service.failure=failure;await service.startTrailer(game.id);const job=await waitTrailer(service,game.id);assert.equal(job.status,'failed');assert.match(job.error!,new RegExp(failure+' failed'));assert(job.clips!.length>0);if(failure!=='recording')assert(job.projectId);}
}));

test('live trailer owners in another service process are coalesced and private owner fields stay internal',()=>fixture(async(_,workspace)=>{
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates')),{game}=await service.create(brief);await service.status(game.id,'ready');
  await mkdir(path.join(service.root,game.id,'trailer'),{recursive:true});
  const stored={runId:'another-service',ownerPid:process.pid,status:'recording',clips:[],updatedAt:new Date().toISOString()};
  await writeFile(path.join(service.root,game.id,'trailer/job.json'),JSON.stringify(stored));
  const result=await service.startTrailer(game.id);assert.equal(result.status,'recording');assert.equal((result as any).ownerPid,undefined);assert.equal((result as any).runId,undefined);assert.deepEqual(service.stages,[]);
  assert.equal(JSON.parse(await readFile(path.join(service.root,game.id,'trailer/job.json'),'utf8')).runId,'another-service');
}));

/** Trailer and media stores shared by two servers, as PostgreSQL and Shelf are in the cloud (OPEND-6399). */
function sharedTrailerStores(){
  const trailers=new Map<string,StoredGameTrailer>(),media=new Map<string,Buffer>(),alive=new Set<string>();
  const trailerStore:GameTrailerStore={
    read:async gameId=>trailers.get(gameId)??null,
    begin:async(gameId,trailer)=>{const current=trailers.get(gameId);if(current&&['recording','composing','rendering'].includes(current.status)&&alive.has(current.runId))return current;trailers.set(gameId,trailer);return trailer;},
    save:async(gameId,trailer)=>{trailers.set(gameId,trailer);},
    replace:async(gameId,expected,next)=>{const current=trailers.get(gameId);if(current?.runId!==expected.runId||current.updatedAt!==expected.updatedAt)return false;trailers.set(gameId,next);return true;},
    ownerAlive:async(_gameId,trailer)=>alive.has(trailer.runId),
    keepAlive:(_gameId,runId)=>{alive.add(runId);return()=>alive.delete(runId);},
    remove:async gameId=>{trailers.delete(gameId);},
  };
  const mediaStore:GameMediaStore={
    keep:async(gameId,name,file)=>{media.set(`${gameId}/${name}`,await readFile(file));},
    read:async(gameId,name)=>media.get(`${gameId}/${name}`)??null,
    remove:async(gameId,which)=>{for(const key of [...media.keys()])if(key.startsWith(`${gameId}/`)&&(!which||which(key.slice(gameId.length+1))))media.delete(key);},
  };
  return {trailers,media,alive,trailerStore,mediaStore};
}

test('with a trailer runner, the run is handed off instead of recorded here, and status reads move it on (OPEND-6533)',()=>fixture(async(_,workspace)=>{
  const shared=sharedTrailerStores();
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates'));service.setTrailerStore(shared.trailerStore);service.setMediaStore(shared.mediaStore);
  const started:Array<{gameId:string;publicId:string;mode:string;files:string[]}>=[],advanced:string[]=[];let failStart=false;
  service.setTrailerRunner({
    start:async run=>{if(failStart)throw Error('queue down');started.push({gameId:run.gameId,publicId:run.publicId,mode:run.mode,files:(await readdir(run.gameDir)).sort()});},
    advance:async(gameId,job)=>{advanced.push(job.status);const next={...job,status:'rendering' as const,exportJobId:'export-1',claimedAt:new Date().toISOString(),retrying:{step:'rendering',since:new Date().toISOString()}};await shared.trailerStore.save(gameId,next);return next;},
  });
  const {game}=await service.create(brief);await service.status(game.id,'ready');
  const start=await service.startTrailer(game.id,{mode:'playable_fail_close'});
  assert.equal(start.status,'recording');assert.deepEqual(service.stages,[],'nothing is recorded in this process');
  assert.equal(started.length,1);assert.equal(started[0].mode,'playable_fail_close');assert(started[0].files.includes('game.json'),'the runner gets the game folder');
  const status=await service.trailer(game.id);assert.equal(status.status,'rendering');assert.deepEqual(advanced,['recording']);
  for(const field of ['exportJobId','claimedAt','retrying'])assert.equal((status as any)[field],undefined,`${field} stays private`);assert.equal(shared.trailers.get(game.id)?.exportJobId,'export-1');
  // A run the runner could not take fails at once, with the reason.
  shared.trailers.set(game.id,{...shared.trailers.get(game.id)!,status:'failed'});failStart=true;
  const failed=await service.startTrailer(game.id);assert.equal(failed.status,'failed');assert.match(failed.error!,/^Recording failed: queue down/);
}));

test('cloud trailers are recorded in the trailer store and their files kept in the media store, so another server serves them',()=>fixture(async(_,workspace)=>{
  const shared=sharedTrailerStores();
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates'));service.setTrailerStore(shared.trailerStore);service.setMediaStore(shared.mediaStore);
  const {game}=await service.create(brief);await service.status(game.id,'ready');
  let release!:()=>void;service.hold=new Promise(resolve=>release=resolve);
  await service.startTrailer(game.id);assert.equal(shared.alive.size,1,'the running server marks its run alive');
  release();service.hold=undefined;const finished=await waitTrailer(service,game.id);assert.equal(finished.status,'ready');
  assert.equal(shared.alive.size,0,'a finished run is no longer marked');
  assert.equal(shared.trailers.get(game.id)?.status,'ready');
  await assert.rejects(readFile(path.join(service.root,game.id,'trailer/job.json')),{code:'ENOENT'},'no job file is written beside the game');
  assert.deepEqual([...shared.media.keys()].sort(),[...finished.clips!.map(url=>`${game.id}/${url.slice(`/api/games/${game.id}/play/`.length)}`),`${game.id}/trailer/trailer.mp4`].sort());
  // A second run replaces the first run's clips.
  const firstClips=[...shared.media.keys()].filter(key=>key.includes('/trailer/clips/'));
  await service.startTrailer(game.id);const again=await waitTrailer(service,game.id);assert.equal(again.status,'ready');
  const clips=[...shared.media.keys()].filter(key=>key.includes('/trailer/clips/'));
  assert.equal(clips.length,3);assert(clips.every(key=>!firstClips.includes(key)),'earlier clips are removed');
  // Another server whose disk never held the trailer serves the same state and video.
  await rm(path.join(service.root,game.id,'trailer'),{recursive:true,force:true});
  const other=new GameProjects(workspace);other.setTrailerStore(shared.trailerStore);other.setMediaStore(shared.mediaStore);
  assert.equal((await other.trailer(game.id)).status,'ready');
  assert.equal((await other.staticFile(game.id,'trailer/trailer.mp4')).data.toString(),'test-only rendered bytes');
  await assert.rejects(other.staticFile(game.id,'trailer/missing.mp4'),/not found/);
  // A run whose server stopped is reported as interrupted by the next reader.
  shared.trailers.set(game.id,{...shared.trailers.get(game.id)!,runId:'stopped-server',status:'rendering'});
  const recovered=await other.trailer(game.id);assert.equal(recovered.status,'failed');assert.match(recovered.error!,/service restart/);
  await other.delete(game.id);assert.equal(shared.trailers.has(game.id),false);assert.equal(shared.media.size,0,'deleting the game removes its kept files');
}));

test('a Shelf-bound game records a trailer on a server whose disk never held its files (OPEND-6399)',()=>fixture(async(_,workspace)=>{
  const projectId='trailer-shelf-project';
  // Records where the cover would be read from, and what that copy holds at that moment.
  class CopyAwareTrailerProjects extends StubTrailerProjects {
    composed:{gameDir?:string;entry?:Buffer}[]=[];
    protected override async composeTrailer(game:GameCard,root:string,clips:string[],onProject:(id:string)=>Promise<void>,options:{gameDir?:string}={}) {
      this.composed.push({gameDir:options.gameDir,entry:options.gameDir?await readFile(path.join(options.gameDir,'index.html')):undefined});
      return super.composeTrailer(game,root,clips,onProject);
    }
  }
  const service=new CopyAwareTrailerProjects(workspace,path.join(workspace,'templates'),legacyKits);
  service.setShelfClient({ createProject: async () => ({ projectId, revision: 'initial' }) } as ShelfClient, workspace);
  const shared=sharedTrailerStores();service.setTrailerStore(shared.trailerStore);service.setMediaStore(shared.mediaStore);
  const {game}=await service.create({...brief,requestId:'trailer-shelf'});await service.status(game.id,'ready');
  const dir=path.join(service.root,game.id);
  // The delivered files: those of the same brief built on a local disk.
  const plain=new GameProjects(path.join(workspace,'plain'),path.join(workspace,'templates'),legacyKits);
  const local=path.join(plain.root,(await plain.create(brief)).game.id);
  const committed=new Map<string,Buffer>();
  for(const relative of (await readdir(local,{recursive:true,withFileTypes:true})).filter(entry=>entry.isFile()).map(entry=>path.relative(local,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')))
    if(relative!=='game.json'&&!relative.startsWith('.'))committed.set(relative,await readFile(path.join(local,relative)));
  assert(committed.has('index.html'),'the fixture game has an entry page');
  const reads:(string|undefined)[]=[];
  service.setShelfRemixWriter(undefined,async(id,file,revision)=>{assert.equal(id,projectId);reads.push(revision);
    const bytes=committed.get(file);if(!bytes)throw Object.assign(new Error(`${file} is not in Shelf`),{code:'ENOENT'});return bytes;},
    async id=>{assert.equal(id,projectId);return {revision:'delivered',files:[...committed].map(([file,bytes])=>({path:file,bytes:bytes.length}))};});
  // This server holds none of the game's files, only its metadata (kept in PostgreSQL in the cloud).
  const serverFiles=async()=>(await readdir(dir).catch(()=>[] as string[])).filter(name=>name!=='game.json'&&!name.startsWith('.')).sort();
  assert.deepEqual(await serverFiles(),[]);
  await service.startTrailer(game.id);let job=await waitTrailer(service,game.id);
  assert.equal(job.status,'ready',job.error);
  assert(reads.length>0&&reads.every(revision=>revision==='delivered'),'every file is read at the listed revision');
  const [first]=service.composed;
  assert(first.gameDir&&!first.gameDir.startsWith(dir),'the cover is read from the revision copy');
  assert.deepEqual(first.entry,committed.get('index.html'));
  await assert.rejects(readdir(first.gameDir!),{code:'ENOENT'},'the revision copy is removed after the run');
  assert.deepEqual(await serverFiles(),['trailer'],'the game files are not kept in the server folder');
  // A file left in the server folder by an earlier revision does not take part in validation.
  await writeFile(path.join(dir,'stale.js'),'fetch("https://tracker.invalid/collect")');
  await service.startTrailer(game.id);job=await waitTrailer(service,game.id);
  assert.equal(job.status,'ready',job.error);
}));

test('a Shelf-bound game is validated against a Shelf revision and becomes ready only when that revision passes (OPEND-6782)',()=>fixture(async(_,workspace)=>{
  const projectId='validate-shelf-project';
  const service=new GameProjects(workspace,path.join(workspace,'templates'),legacyKits);
  service.setShelfClient({ createProject: async () => ({ projectId, revision: 'initial' }) } as ShelfClient, workspace);
  const {game}=await service.create({...brief,requestId:'validate-shelf'});
  assert.equal(game.status,'draft');
  // Each revision holds the files of the same brief built on a local disk, edited so it is no longer the starter kit.
  const plain=new GameProjects(path.join(workspace,'plain'),path.join(workspace,'templates'),legacyKits);
  const local=path.join(plain.root,(await plain.create(brief)).game.id);
  const starter=new Map<string,Buffer>();
  for(const relative of (await readdir(local,{recursive:true,withFileTypes:true})).filter(entry=>entry.isFile()).map(entry=>path.relative(local,path.join(entry.parentPath,entry.name)).split(path.sep).join('/')))
    if(relative!=='game.json'&&!relative.startsWith('.'))starter.set(relative,await readFile(path.join(local,relative)));
  const entry=starter.get('index.html')!.toString();
  const revisions=new Map<string,Map<string,Buffer>>([
    ['legacy-blank',new Map([['index.html',Buffer.from(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Game draft</title><canvas id="game" width="800" height="600"></canvas><script>const c=document.querySelector('canvas'),g=c.getContext('2d');function draw(t){g.clearRect(0,0,c.width,c.height);g.fillRect(200+100*Math.sin(t/1000),250,30,30);requestAnimationFrame(draw)}requestAnimationFrame(draw);</script></html>`)]])],
    ['passing',new Map([...starter,['index.html',Buffer.from(entry.replace('</html>','<!-- edited --></html>'))]])],
    ['earlier',new Map([...starter,['index.html',Buffer.from(entry.replace('</html>','<!-- earlier --></html>'))]])],
    ['broken',new Map([...starter,['index.html',Buffer.from(entry.replace('</html>','<script src="https://tracker.invalid/collect.js"></script></html>'))]])],
    ['case-clash',new Map([...starter,['index.html',Buffer.from(entry.replace('</html>','<!-- clash --></html>'))],['INDEX.html',Buffer.from(entry)]])],
  ]);
  let latest='broken',readFails=false;
  const reads:(string|undefined)[]=[];
  service.setShelfRemixWriter(undefined,async(id,file,revision)=>{assert.equal(id,projectId);reads.push(revision);
    if(readFails)throw Object.assign(new Error('Shelf is unavailable'),{status:503});
    const bytes=revisions.get(revision!)?.get(file);if(!bytes)throw Object.assign(new Error(`${file} is not in Shelf`),{code:'ENOENT'});return bytes;},
    async(id,revision)=>{assert.equal(id,projectId);const name=revision??latest;
      return {revision:name,files:[...revisions.get(name)!].map(([file,bytes])=>({path:file,bytes:bytes.length}))};});
  // The server folder holds only the game's metadata, so its files are read from the revision.
  assert.deepEqual((await readdir(path.join(service.root,game.id))).filter(name=>!name.startsWith('.')),['game.json']);
  assert.equal((await service.validate(game.id,{revision:'passing'})).passed,true);
  assert(reads.length>0&&reads.every(revision=>revision==='passing'),'every file is read at the requested revision');
  assert.equal((await service.promoteIfValid(game.id, 'legacy-blank')).status, 'draft');
  assert.equal((await service.validate(game.id)).passed,false,'without a revision the latest one is validated');
  // A delivery of failing files leaves the game unready; one that passes makes it ready.
  await service.recordShelfDelivery(game.id,'digest-broken',true,'broken');
  assert.equal((await service.get(game.id)).status,'draft');
  assert.equal((await service.promoteIfValid(game.id,'broken')).status,'draft');
  // Files that cannot be read are not failing files: the error reaches the caller so it can check them again.
  readFails=true;
  await assert.rejects(service.promoteIfValid(game.id,'passing'),{status:503});
  assert.equal((await service.get(game.id)).status,'draft');
  readFails=false;
  // Files Shelf holds in a form a game cannot use fail the check instead of looking unreadable, so nothing retries them.
  assert.equal((await service.promoteIfValid(game.id,'case-clash')).status,'draft');
  // Files without an entry replace the delivered revision: it is not validated in their place.
  await service.recordShelfDelivery(game.id,'digest-no-entry',false,'no-entry');
  assert.equal((await service.get(game.id)).deliveredShelfRevision,undefined);
  // Only the revision that was delivered last becomes ready.
  await service.recordShelfDelivery(game.id,'digest-passing',true,'passing');
  assert.equal((await service.promoteIfValid(game.id,'earlier')).status,'draft','a passing revision older than the delivery is not promoted');
  assert.equal((await service.promoteIfValid(game.id,'passing')).status,'ready');
}));

test('a revision copy that fails to read a file leaves nothing behind and stops reading (OPEND-6399)',async()=>{
  const tmp=await mkdtemp(path.join(tmpdir(),'game-copy-failure-'));
  try{
    const files=Array.from({length:40},(_,i)=>({path:`assets/part-${i}.bin`}));
    let reads=0;
    await assert.rejects(copyGameRevision({gameId:'copy-failure',metadata:{id:'copy-failure'},files,tmpDir:tmp,read:async relative=>{
      reads++;await new Promise(resolve=>setTimeout(resolve,relative.endsWith('-0.bin')?0:5));
      if(relative.endsWith('-0.bin'))throw new Error('Shelf is unavailable');return Buffer.from(relative);
    }}),/Shelf is unavailable/);
    await new Promise(resolve=>setTimeout(resolve,50));
    assert.deepEqual(await readdir(tmp),[],'the copy is removed and nothing writes into it afterwards');
    assert(reads<=8,`reading stops after the failure (${reads} reads)`);
  }finally{await rm(tmp,{recursive:true,force:true});}
});

test('playtest screenshots are served from the media store',()=>fixture(async(_,workspace)=>{
  const shared=sharedTrailerStores(),service=new GameProjects(workspace);service.setMediaStore(shared.mediaStore);
  const {game}=await service.create(brief);
  shared.media.set(`${game.id}/playtests/shot-1.png`,Buffer.from('png bytes'));
  const file=await service.playtestDiagnosticFile(game.id,'shot-1.png');assert.equal(file.data.toString(),'png bytes');assert.equal(file.mime,'image/png');
  assert.equal((await service.staticFile(game.id,'assets/playtests/shot-1.png')).data.toString(),'png bytes');
  await assert.rejects(service.playtestDiagnosticFile(game.id,'missing.png'),/not found/);
  await assert.rejects(service.playtestDiagnosticFile(game.id,'../escape.png'),/Unsafe game file path/);
}));

test('a playtest keeps the screenshots it wrote in the media store, and a failed copy does not fail the playtest',()=>fixture(async(_,workspace)=>{
  const shared=sharedTrailerStores(),service=new GameProjects(workspace);service.setMediaStore(shared.mediaStore);
  const {game}=await service.create(brief);
  const dir=service.playtestDiagnosticsDir(game.id);await mkdir(path.join(dir,'burst'),{recursive:true});
  for(const name of ['shot.png','burst/frame-1.webp','sheet.jpg'])await writeFile(path.join(dir,name),name);
  const outside=path.join(workspace,'outside.png');await writeFile(outside,'outside');
  const keep=(clients:unknown[])=>(service as unknown as {keepPlaytestFiles(id:string,clients:unknown[]):Promise<void>}).keepPlaytestFiles(game.id,clients);
  await keep([{screenshotPath:path.join(dir,'shot.png'),screenshots:[{path:path.join(dir,'burst/frame-1.webp')},{path:outside}],contactSheetPath:path.join(dir,'sheet.jpg')},{}]);
  assert.deepEqual([...shared.media.keys()].sort(),[`${game.id}/playtests/burst/frame-1.webp`,`${game.id}/playtests/sheet.jpg`,`${game.id}/playtests/shot.png`],'files outside the playtest folder are not kept');
  shared.mediaStore.keep=async()=>{throw new Error('Shelf project is full');};
  await writeFile(path.join(dir,'late.png'),'late');
  await keep([{screenshotPath:path.join(dir,'late.png')}]);
  assert.equal((await service.playtestDiagnosticFile(game.id,'late.png')).data.toString(),'late','this server still serves a screenshot it could not keep');
}));

test('a trailer run another server replaced keeps none of its files',()=>fixture(async(_,workspace)=>{
  const shared=sharedTrailerStores();
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates'));service.setTrailerStore(shared.trailerStore);service.setMediaStore(shared.mediaStore);
  const {game}=await service.create(brief);await service.status(game.id,'ready');
  let release!:()=>void;service.hold=new Promise(resolve=>release=resolve);
  await service.startTrailer(game.id);
  // Another server took over the game's trailer while this run was stalled.
  const replaced={...shared.trailers.get(game.id)!,runId:'other-server'};shared.trailers.set(game.id,replaced);
  shared.media.set(`${game.id}/trailer/clips/other-server-1.mp4`,Buffer.from('their clip'));
  release();service.hold=undefined;
  for(let i=0;i<200&&shared.alive.size;i++)await new Promise(resolve=>setTimeout(resolve,5));
  assert.equal(shared.alive.size,0,'the replaced run ended');
  assert.deepEqual([...shared.media.keys()],[`${game.id}/trailer/clips/other-server-1.mp4`],'it neither kept files nor removed the other run\'s clips');
  assert.equal(shared.trailers.get(game.id)?.runId,'other-server');
}));

test('template trailer jobs use a writable workspace overlay without modifying the bundled game',()=>fixture(async(_,workspace)=>{
  const service=new StubTrailerProjects(workspace,path.join(workspace,'templates')),{game}=await service.create(brief),template=path.join(service.templates,'trailer-template');
  await mkdir(template,{recursive:true});const metadata=JSON.stringify({...game,status:'published',id:'trailer-template',source:'template'});await writeFile(path.join(template,'game.json'),metadata);await writeFile(path.join(template,'index.html'),'<canvas id="game"></canvas>');
  await service.startTrailer('trailer-template');const job=await waitTrailer(service,'trailer-template');assert.equal(job.status,'ready');
  assert.equal(await readFile(path.join(template,'game.json'),'utf8'),metadata);await assert.rejects(readFile(path.join(template,'trailer/job.json')));
  assert.equal((await service.get('trailer-template')).trailer?.status,'ready');assert.equal((await service.staticFile('trailer-template','trailer/trailer.mp4')).mime,'video/mp4');
  assert.equal(JSON.parse(await readFile(path.join(workspace,'game-trailers/trailer-template/trailer/job.json'),'utf8')).status,'ready');
}));

class NativeTrailerProjectFixture extends GameProjects {
  createNative(game:GameCard,root:string,clips:string[]){return this.composeTrailer(game,root,clips,async()=>{});}
}
test('trailer composition uses the actual MCP native-project creation path and creates an independent editable project',async t=>fixture(async(_,workspace)=>{
  const previous=process.env.HYPERFRAMES_HISTORY_ROOT;process.env.HYPERFRAMES_HISTORY_ROOT=path.join(workspace,'native-history');
  t.after(()=>{if(previous===undefined)delete process.env.HYPERFRAMES_HISTORY_ROOT;else process.env.HYPERFRAMES_HISTORY_ROOT=previous;});
  const service=new NativeTrailerProjectFixture(workspace,path.join(workspace,'templates')),{game}=await service.create(brief),root=(await service.locate(game.id)).dir;
  await service.write(game.id,[{path:'cover.svg',content:'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"/>'}]);await service.updateMeta(game.id,{cover:'cover.svg'});
  await mkdir(path.join(root,'trailer/clips'),{recursive:true});const clips=['trailer/clips/1.mp4','trailer/clips/2.mp4','trailer/clips/3.mp4'];for(const clip of clips)await writeFile(path.join(root,clip),'stub bytes: composition-only test');
  const projectId=await service.createNative(await service.get(game.id),root,clips),store=new WorkspaceStore(workspace),project=store.forProject(projectId);
  assert(store.projectCatalog().projects.some(p=>p.id===projectId));assert(store.projectCatalog().sessions!.some(s=>s.artifacts.some(a=>a.projectId===projectId)));
  assert.match((await project.readFile('index.html')).content,/data-composition-id="game-trailer"/);assert.equal(JSON.parse((await project.readFile('trailer.json')).content).duration,19);
  for(const asset of ['cover.svg','gameplay-1.mp4','gameplay-2.mp4','gameplay-3.mp4'])assert((await readFile(path.join(project.projectDirectory,'assets',asset))).length>0);
  for(const id of ['title-card','end-card']){assert.match((await project.readFile('index.html')).content,new RegExp('data-composition-src="compositions/'+id+'\\.html"'));const scene=(await project.readFile('compositions/'+id+'.html')).content;assert.match(scene,/<template>/);assert(scene.includes('data-composition-id="'+id+'"'));assert(scene.includes("window.__timelines['"+id+"']"));}
  const lint=await inspectProject(trailerRuntimeRoot,project.projectDirectory,'lint');assert.equal(lint.exitCode,0,JSON.stringify(lint.result));
  const shorter=gameTrailerComposition(await service.get(game.id),['assets/gameplay-1.mp4','assets/gameplay-2.mp4'],'assets/cover.svg');
  await project.writeFiles((await project.get()).revision,shorter.files);
  const shorterLint=await inspectProject(trailerRuntimeRoot,project.projectDirectory,'lint');assert.equal(shorterLint.exitCode,0,JSON.stringify(shorterLint.result));
}));

test('trailer HTTP and MCP status/start adapters use the shared domain service',()=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create(brief),tool=gameTools.find(t=>t.name==='openmotion_game_trailer')!;
  validateInput(tool.inputSchema,{id:game.id,action:'start'});assert.throws(()=>validateInput(tool.inputSchema,{id:game.id,action:'merge'}));
  await assert.rejects(dispatchGameTool(tool.name,{id:game.id,action:'start'},workspace),/ready or published/);
  async function call(method:string,url:string){const req=Readable.from([]) as any;req.method=method;req.headers={};let status=0,body='';const res={writeHead(code:number){status=code;},end(value:any){body=String(value??'');}} as any;await gameHttp(req,res,new URL(url,'http://localhost'),workspace,async()=>({}));return {status,body};}
  assert.equal((await call('POST',`/api/games/${game.id}/trailer`)).status,409);assert.equal((await call('GET',`/motion-api/games/${game.id}/trailer`)).status,404);
  await mkdir(path.join(service.root,game.id,'trailer'),{recursive:true});await writeFile(path.join(service.root,game.id,'trailer/job.json'),JSON.stringify({runId:'fixture',status:'failed',error:'Fixture',updatedAt:new Date().toISOString()}));
  assert.equal(JSON.parse((await call('GET',`/api/games/${game.id}/trailer`)).body).error,'Fixture');assert.equal((await dispatchGameTool(tool.name,{id:game.id,action:'status'},workspace) as GameTrailer).status,'failed');
}));

test('real gameplay recording and native trailer rendering stay wired when all local prerequisites are available',async t=>fixture(async(_,workspace)=>{
  const probe=createServer();if(!await listen(t,probe))return;await new Promise<void>(resolve=>probe.close(()=>resolve()));
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable; nothing was downloaded');return;}
  const {verificationBinaries}=await import('../scripts/verify-export.ts');const {execute,pluginRoot}=await import('../hyperframes.ts');
  const {nativeRuntimeStatus}=await import('../scripts/npm-runtime.mjs');const native=await nativeRuntimeStatus(pluginRoot);
  if(native.managed&&!native.capabilities.export){t.skip('Existing native export components are unavailable; no preparation was started');return;}
  try{for(const binary of Object.values(verificationBinaries()))if((await execute(binary,['-version'],workspace,10000)).code)throw Error('Native binary is unavailable');}
  catch(error){if(/ENOENT|EACCES|unavailable/.test(String(error))){t.skip(String(error));return;}throw error;}
  const previous=process.env.HYPERFRAMES_HISTORY_ROOT;process.env.HYPERFRAMES_HISTORY_ROOT=path.join(workspace,'native-history');
  t.after(()=>{if(previous===undefined)delete process.env.HYPERFRAMES_HISTORY_ROOT;else process.env.HYPERFRAMES_HISTORY_ROOT=previous;});
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,genre:'shooter',style:'3d',multiplayer:true});
  await service.status(game.id,'ready');assert.equal((await service.startTrailer(game.id)).status,'recording');
  const deadline=Date.now()+31*60*1000;let job=await service.trailer(game.id);
  while(Date.now()<deadline&&!['failed','ready'].includes(job.status)){await new Promise(resolve=>setTimeout(resolve,250));job=await service.trailer(game.id);}
  if(job.status==='failed'&&/EPERM|EACCES|Failed to launch|sandbox|NATIVE_RUNTIME_NOT_READY/i.test(job.error??'')){t.skip(job.error);return;}
  assert.equal(job.status,'ready',job.error);assert.equal(job.clips?.length,3);assert(job.projectId);assert(job.videoUrl);
  const media=await service.staticFile(game.id,'trailer/trailer.mp4');assert.equal(media.data.toString('ascii',4,8),'ftyp');
}));

test('multiplayer entry redirects both prefixes to a fresh room and preserves queries; assets and solo pages stay direct',()=>fixture(async(service,workspace)=>{
  const multi=(await service.create({...brief,multiplayer:true})).game,solo=(await service.create(brief)).game;
  async function get(url:string){let status=0;const headers:Record<string,string>={};let body:any;await gameHttp({method:'GET'} as any,{writeHead(code:number,values:Record<string,string>){status=code;Object.assign(headers,values);},end(value:any){body=value;}} as any,new URL(url,'http://localhost'),workspace,async()=>({}));return {status,headers,body};}
  const rooms=new Set<string>();
  for(const prefix of ['/api','/motion-api'])for(const entry of ['', 'index.html']){
    const url=`${prefix}/games/${multi.id}/play/${entry}?debug=1&lang=zh-CN`,response=await get(url);assert.equal(response.status,302);
    const redirect=new URL(response.headers.Location,'http://localhost');assert.equal(redirect.pathname,new URL(url,'http://localhost').pathname);assert.equal(redirect.searchParams.get('debug'),'1');assert.equal(redirect.searchParams.get('lang'),'zh-CN');assert.match(redirect.searchParams.get('room')!,/^[a-z0-9]{8}$/);rooms.add(redirect.searchParams.get('room')!);
    assert.equal((await get(redirect.pathname+redirect.search)).status,200);
    assert.equal((await get(`${prefix}/games/${solo.id}/play/${entry}?debug=1`)).status,200);
    assert.equal((await get(`${prefix}/games/${multi.id}/play/${entry}?room=existing`)).status,200);
    assert.equal((await get(`${prefix}/games/${multi.id}/play/logic.js`)).status,200);
  }
  assert.equal(rooms.size,4);
}));

test('multiplayer validation blocks room entry inputs and join buttons, warns on missing room reads, and gates publish',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,multiplayer:true});
  const cases=[['index.html','<input id="room-code">'],['index.html',"<input name='roomCode' type='text'>"],['client.js','const ui=`<input placeholder="请输入房间号">`;'],['index.html','<label for="code">房间号</label><input id="code">'],['index.html','<label>Room code <input></label>'],['client.js','const ui=`<button>Join <span>room</span></button>`;'],['index.html','<button>加入房间</button>'],['client.js',"button.textContent='Join room';"]];
  for(const [file,source] of cases){await service.write(game.id,[{path:'index.html',content:'<canvas id="game"></canvas>'},{path:'client.js',content:'const room = new URLSearchParams(location.search).get("room");'}]);await service.write(game.id,[{path:file,content:source}]);const validation=await service.validate(game.id);assert.equal(validation.passed,false,source);assert(validation.diagnostics.some(d=>d.path===file&&/forbidden/.test(d.message)),source);await assert.rejects(service.publish(game.id),/validation/i);}
  await service.write(game.id,[{path:'index.html',content:'<canvas id="game"></canvas><input id="nickname"><input type="hidden" id="room"><p>Room code: demo</p><button>Copy invite link</button><button id="start">Start</button>'},{path:'client.js',content:'const room = new URL(location.href).searchParams.get("room");'}]);
  assert.equal((await service.validate(game.id)).passed,true);assert(!(await service.validate(game.id)).warnings.some(w=>/room query/.test(w)));
  await service.write(game.id,[{path:'client.js',content:'const name="player";'}]);assert((await service.validate(game.id)).warnings.some(w=>/room query/.test(w)));
  const solo=(await service.create(brief)).game;await service.write(solo.id,[{path:'index.html',content:'<input placeholder="Room"><button>Join room</button>'}]);assert.equal((await service.validate(solo.id)).passed,true);
}));

test('playtest autoJoin assertion requires evidence within five seconds captured before any scripted input',()=>{
  const base={before:null,after:null,clients:1,script:[],mobile:{width:390,height:844,scrollWidth:390}};
  for(const [joined,elapsedMs,expected] of [[true,0,true],[true,5000,true],[true,5001,false],[false,null,false]] as const){const assertion=gamePlaytestAssertions({...base,autoJoin:{joined,elapsedMs}}).find(a=>a.name==='autoJoin');assert.equal(assertion?.passed,expected);}
});

test('actual headless join probe observes sockets and authoritative hooks without input',async()=>{
  const source=await readFile(new URL('../game-projects.ts',import.meta.url),'utf8');
  const injected=/await page.evaluateOnNewDocument\(`([\s\S]*?)`\);/.exec(source)![1];
  for(const mode of ['socket','hook'] as const){
    let now=100;const frames:(()=>void)[]=[];
    class Socket {listener?: (e:any)=>void;addEventListener(_name:string,listener:(e:any)=>void){this.listener=listener;}}
    const window:any={WebSocket:Socket};
    runInNewContext(injected,{window,document:{},performance:{now:()=>now},requestAnimationFrame:(frame:()=>void)=>frames.push(frame)});
    assert.equal(window.__openmotionGameProbe.roomJoined,false);
    now=420;
    if(mode==='socket'){const socket=new window.WebSocket();socket.listener({data:JSON.stringify({type:'joined',players:['one']})});}
    else{window.__omGame={getState:()=>({selfId:'one',players:{one:{connected:true}}})};frames.shift()!();}
    assert.equal(window.__openmotionGameProbe.roomJoined,true);assert.equal(window.__openmotionGameProbe.joinedAtMs,420);
    now=6000;frames.shift()!();assert.equal(window.__openmotionGameProbe.joinedAtMs,420);
  }
  assert(source.indexOf('const autoJoin=await page.evaluate')<source.indexOf('startGameBrowserPage(page, !!recording'));
});

test('basic multiplayer starter auto-joins a generated room and exposes copy/start without room inputs',()=>fixture(async(service)=>{
  const {game}=await service.create({...brief,multiplayer:true});const html=(await service.read(game.id,'index.html')).content,client=(await service.read(game.id,'client.js')).content;
  assert.match(html,/Copy invite link/);assert.match(html,/id="room-code"/);assert.match(html,/>Start<\/button>/);assert.doesNotMatch(html,/<input\b/i);
  const nodes=new Map<string,any>(['#room-code','#invite','#start','canvas'].map(id=>[id,{getContext:()=>({}),onclick:null,textContent:''}]));
  const sockets:any[]=[];let copied='';class Socket {onopen?:()=>void;onmessage?:()=>void;url:string;constructor(url:string){this.url=url;sockets.push(this);}send(){}close(){}}
  runInNewContext(client,{URL,location:{href:`http://localhost${game.playUrl}`,pathname:game.playUrl,protocol:'http:'},crypto:{randomUUID:()=> '12345678-abcd'},history:{replaceState(){throw Error('opaque origin');}},document:{querySelector:(id:string)=>nodes.get(id)},WebSocket:Socket,addEventListener(){},navigator:{clipboard:{writeText:async(text:string)=>{copied=text;}}},console});
  assert.equal(sockets.length,1);assert.match(sockets[0].url,/\/rooms\/12345678$/);assert.equal(nodes.get('#room-code').textContent,'12345678');await nodes.get('#invite').onclick();assert.equal(new URL(copied).searchParams.get('room'),'12345678');
}));

test('reserved source aliases and tampered metadata cannot redirect saves',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief), metadata=path.join(service.root,game.id,'game.json');
  const original=await readFile(metadata,'utf8');
  for(const file of ['GAME.JSON','Game.Json','./game.json','TRAILER/x.js','trailer/X.js']) {
    await assert.rejects(service.write(game.id,[{path:file,content:'{}'}]));
    assert.equal(await readFile(metadata,'utf8'),original);
  }
  for(const method of ['write','updateMeta','status'] as const){
    await writeFile(metadata,JSON.stringify({...game,id:'../escaped'}));
    if(method==='write')await service.write(game.id,[{path:'safe.js',content:'// safe'}]);
    else if(method==='updateMeta')await service.updateMeta(game.id,{title:'Safe title'});
    else await service.status(game.id,'ready');
    assert.equal(JSON.parse(await readFile(metadata,'utf8')).id,game.id);
    await assert.rejects(readFile(path.join(workspace,'escaped','game.json')),/ENOENT/);
  }
  await assert.rejects((service as any).save('../escape',game),/Invalid.*id/);
}));

test('source batches reject path conflicts and roll back source and status after a save failure',()=>fixture(async(service)=>{
  const {game}=await service.create(brief);await service.status(game.id,'ready');
  const root=(await service.locate(game.id)).dir, before=await readFile(path.join(root,'index.html'),'utf8'),meta=await readFile(path.join(root,'game.json'),'utf8');
  for(const paths of [['a.js','a.js/b.js'],['A.js/b.js','a.js'],['same.js','SAME.js']]) {
    await assert.rejects(service.write(game.id,[{path:'index.html',content:'changed'},...paths.map(path=>({path,content:'new'}))]),/conflict|duplicate/i);
    assert.equal(await readFile(path.join(root,'index.html'),'utf8'),before);
    assert.equal(await readFile(path.join(root,'game.json'),'utf8'),meta);
  }
  const save=(service as any).save;
  (service as any).save=async()=>{throw Error('Injected metadata save failure');};
  try{await assert.rejects(service.write(game.id,[{path:'index.html',content:'changed'},{path:'new/folder/file.js',content:'new'}]),/Injected/);}
  finally{(service as any).save=save;}
  assert.equal(await readFile(path.join(root,'index.html'),'utf8'),before);
  assert.equal(await readFile(path.join(root,'game.json'),'utf8'),meta);
  await assert.rejects(readFile(path.join(root,'new/folder/file.js')),/ENOENT/);
  const detail=service.detail;
  service.detail=async()=>{throw Error('Injected receipt failure');};
  try{await assert.rejects(service.write(game.id,[{path:'index.html',content:'changed again'}]),/receipt failure/);}
  finally{service.detail=detail;}
  assert.equal(await readFile(path.join(root,'index.html'),'utf8'),before);
  assert.equal(await readFile(path.join(root,'game.json'),'utf8'),meta);
  await service.write(game.id,[{path:'index.html',content:'committed'}]);
  assert.equal((await service.get(game.id)).status,'building');
  assert.equal(await readFile(path.join(root,'index.html'),'utf8'),'committed');
}));

test('HTML and SVG have one opaque-origin sandbox CSP with local asset and room access',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief);await service.write(game.id,[{path:'image.svg',content:'<svg xmlns="http://www.w3.org/2000/svg"/>'}]);
  for(const prefix of ['/api/games','/motion-api/games'])for(const file of ['index.html','image.svg']){
    let headers:Record<string,any>={};
    await gameHttp({method:'GET',headers:{host:'localhost:4321'}} as any,{writeHead(status:number,h:Record<string,any>){assert.equal(status,200);headers=h;},end(){}} as any,new URL(`${prefix}/${game.id}/play/${file}`,'http://localhost'),workspace,async()=>({}));
    const csp=headers['Content-Security-Policy'];assert.equal(typeof csp,'string');
    assert.match(csp,/(?:^|;)\s*sandbox allow-scripts allow-forms allow-pointer-lock allow-popups allow-modals(?:;|$)/);
    assert.match(csp,/(?:^|;)\s*form-action 'none'(?:;|$)/);
    assert.doesNotMatch(csp,/allow-same-origin/);assert.equal(csp.match(/sandbox/g).length,1);
    assert.match(csp,/blob: data:|data: blob:/);assert(csp.includes(`ws://localhost:4321${prefix}/${game.id}/rooms/`));
    for (const directive of ['script-src', 'style-src']) {
      const sources = csp.split('; ').find((value: string) => value.startsWith(directive))?.split(' ');
      assert.equal(sources?.includes('data:'), file === 'index.html');
      assert.equal(sources?.includes('blob:'), file === 'index.html');
    }
    assert.equal(headers['Access-Control-Allow-Origin'],'*');
  }
}));

test('both bundled starter logic modules simulate and inert determinism examples are allowed',()=>fixture(async(_,workspace)=>{
  const service=new GameProjects(workspace,path.join(workspace,'templates'));
  for(const multiplayer of [false,true]){
    const {game}=await service.create({...brief,multiplayer,genre:'shooter'});
    if (!multiplayer) await installLegacyArcade(service, game.id);
    const run=await service.simulate(game.id,{players:1,scripts:'idle',maxTicks:3});assert.equal(run.result.tick,3);
  }
  new GameRuntime(starterLogic+'\n// Math.random Date.now require import\nconst examples=["Math.random()",`Date.now()`,/require/];','examples');
  for(const code of ['Math.random()','Math["random"]()','Date.now()','Date["now"]()','require("fs")','import("fs")','`value ${Math.random()}`'])assert.throws(()=>new GameRuntime(starterLogic+`;${code};`,'reject'),/cannot import\/require.*ctx\.random\(\)/);
  assert.throws(
    ()=>new GameRuntime(starterLogic+'\nexport default { meta };','reject-default'),
    /cannot use export default.*meta, setup, validateAction, applyAction, isGameOver, viewFor/,
  );
  assert.throws(
    ()=>new GameRuntime('export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };','reject-missing'),
    /Missing logic exports: setup, validateAction, applyAction, isGameOver, viewFor \(required named exports: meta, setup, validateAction, applyAction, isGameOver, viewFor\)/,
  );
  assert.throws(
    ()=>new GameRuntime(starterLogic+'\nexport * from "./other.js";','reject-reexport'),
    /Re-exports are unavailable in logic\.js/,
  );
}));

test('empty continuation floods, unfinished messages and oversized receive buffers disconnect',t=>fixture(async(_,workspace)=>{
  const service=gameProjectsFor(workspace),{game}=await service.create({...brief,multiplayer:true});
  const server=createServer(),close=attachGameRooms(server,workspace),sockets:MemorySocket[]=[];
  try{
    async function connect(room:string){const socket=new MemorySocket();sockets.push(socket);const next=memoryInbox(socket);server.emit('upgrade',{method:'GET',url:`/api/games/${game.id}/rooms/${room}`,headers:{host:'localhost',origin:'null','sec-websocket-key':wsKey,'sec-websocket-version':'13',upgrade:'websocket'}},socket,Buffer.alloc(0));await next(m=>m.type==='upgrade');socket.receive({type:'join'});await next(m=>m.type==='joined');return socket;}
    const empty=(opcode:number)=>Buffer.from([opcode,0x80,1,2,3,4]);
    const flood=await connect('flood');for(let i=0;i<100&&!flood.destroyed;i++)flood.emit('data',empty(i?0:1));assert.equal(flood.destroyed,true);
    const huge=await connect('huge');huge.emit('data',Buffer.concat(Array.from({length:22000},()=>empty(0x89))));assert.equal(huge.destroyed,true);
    const slow=await connect('slow');t.mock.timers.enable({apis:['setTimeout']});slow.emit('data',empty(1));t.mock.timers.tick(10001);assert.equal(slow.destroyed,true);t.mock.timers.reset();
  }finally{t.mock.timers.reset();close();for(const socket of sockets)socket.destroy();}
}));

test('legacy arcade playtest starts gameplay and passes movement when Chrome and loopback are available',async t=>fixture(async(_,workspace)=>{
  const service=new GameProjects(workspace,path.join(workspace,'templates'));gameProjectsFor(workspace).kits=service.kits;
  const {game}=await service.create(brief);
  await installLegacyArcade(service, game.id);
  try{
    const run=await service.playtest(game.id);const movement=run.clients[0].assertions.find(a=>a.name==='scriptedMovement');
    assert(movement,JSON.stringify(run.clients[0].assertions));assert.equal(movement.passed,true,JSON.stringify(run.clients[0]));
    assert.deepEqual(run.clients[0].failedRequests,[]);assert.deepEqual(run.clients[0].consoleErrors,[]);
  }catch(error){if(/EPERM|EACCES|Chrome|Chromium|browser.*not|executable/i.test(String(error)))t.skip('Local Chrome or loopback unavailable: '+String(error));else throw error;}
}));


test('isolated startup uses the visible start control or start hook before observing running ticks',async()=>{
  for(const button of [true,false]){
    const order:string[]=[],state={tick:0,phase:'playing'},window={__omGame:{getState:()=>state,start:()=>order.push('hook')}};
    const page={
      async evaluate(fn:Function){return runInNewContext(`(${fn.toString()})()`,{window});},
      async $(selector:string){assert.match(selector,/#start/);return button?{async click(){order.push('click');}}:null;},
      async waitForFunction(fn:Function,_options:unknown,tick:number){order.push('wait');assert.equal(runInNewContext(`(${fn.toString()})(${tick})`,{window}),false);state.tick=1;assert.equal(runInNewContext(`(${fn.toString()})(${tick})`,{window}),true);},
    };
    await startGameBrowserPage(page as any);
    assert.deepEqual(order,[button?'click':'hook','wait']);
  }
});

test('legacy arcade input uses its horizontal keyboard controls for both press and release',()=>fixture(async(_,workspace)=>{
  const service=new GameProjects(workspace,path.join(workspace,'templates')),{game}=await service.create(brief);
  await installLegacyArcade(service, game.id);
  let scripts:any;
  (service as any).runBrowser=async(_id:string,_clients:number,inputs:any)=>{scripts=inputs;return {clients:[]};};
  await service.playtest(game.id);
  assert.deepEqual(scripts[0],[{type:'key',key:'d',event:'down'},{type:'wait',ms:350},{type:'key',key:'d',event:'up'}]);
  const client=(await service.read(game.id,'client.js')).content;assert.match(client,/KeyD/);
}));

test('single-player workspace drafts return a complete Agent handoff; templates do not',()=>fixture(async(service,workspace)=>{
  const created=await service.create({...brief,prompt:'Zombie night shift',orientation:'portrait'});
  const handoff=await service.handoff(created.game.id);
  assert.equal(handoff.gameId,created.game.id); assert.equal(handoff.status,'draft');
  assert.equal(handoff.agentInstruction,created.agentInstruction);
  for(const part of [created.game.id,'opendesign_project_read','opendesign_project_write','Zombie night shift','portrait 9:16','Build a single-player game']) assert(handoff.agentInstruction.includes(part),part);
  await service.status(created.game.id,'building'); assert.equal((await service.handoff(created.game.id)).status,'building');
  const template=path.join(service.templates,'racer'); await mkdir(template,{recursive:true});
  await writeFile(path.join(template,'game.json'),JSON.stringify({...created.game,id:'racer',status:'published',source:'template'}));
  await writeFile(path.join(template,'index.html'),'<title>Template</title>');
  await assert.rejects(service.handoff('racer'),/not found/);
  const remix=await service.remix('racer'); const again=await service.handoff(remix.game.id);
  assert.equal(again.agentInstruction,remix.agentInstruction); assert.match(again.agentInstruction,/remix game/);
}));

test('game tools use the runtime root that the host passes, so packaged builds find puppeteer-core and hyperframes',()=>fixture(async(_,workspace)=>{
  const runtime=path.join(workspace,'installed-runtime');
  const created=await dispatchGameTool('openmotion_game_create',{...brief},workspace,runtime);
  assert.equal(gameProjectsFor(workspace).runtimeRoot,runtime);
  // Without a runtime root the existing service keeps the last one; a fresh workspace falls back to the plugin root.
  assert.notEqual(gameProjectsFor(path.join(workspace,'other')).runtimeRoot,runtime);
  // Playtest resolves puppeteer-core from the runtime root: an empty runtime fails there, not in the plugin checkout.
  await assert.rejects(dispatchGameTool('openmotion_game_playtest',{id:created.game.id,clients:1,durationMs:0},workspace,runtime),/puppeteer-core/);
}));

test('catalog reports an unreadable game folder instead of failing, and a failed create leaves no orphan',()=>fixture(async(service,workspace)=>{
  const { game }=await service.create(brief);
  await mkdir(path.join(service.root,'orphan-without-game-json'));
  await mkdir(path.join(service.root,'malformed')); await writeFile(path.join(service.root,'malformed','game.json'),'{ not json');
  const catalog=await service.catalog();
  assert.deepEqual(catalog.games.map(card=>card.id),[game.id]);
  assert.deepEqual(catalog.issues?.map(issue=>issue.id).sort(),['malformed','orphan-without-game-json']);
  // A kit that cannot be copied (here a symlink, which project files never follow) aborts create and removes its folder.
  const kits=await mkdtemp(path.join(tmpdir(),'openmotion-broken-kits-'));
  try {
    await mkdir(path.join(kits,'vendor'));
    await writeFile(path.join(kits,'vendor','source.js'),'export const value = 1;');
    await symlink(path.join(kits,'vendor','source.js'),path.join(kits,'vendor','linked.js'));
    const broken=new GameProjects(workspace,service.templates,kits);
    await assert.rejects(broken.create({...brief,style:'3d',runtimeKits:['three-3d']}));
    assert.deepEqual((await service.catalog()).games.map(card=>card.id),[game.id]);
    assert.equal((await service.catalog()).issues?.length,2);
  } finally { await rm(kits,{recursive:true,force:true}); }
}));

test('single-player games run the bounded logic.js smoke check before publication',()=>fixture(async(_,workspace)=>{
  const service=new GameProjects(workspace,path.join(workspace,'templates'),path.resolve('templates/game-kits'));
  const { game }=await service.create(brief);
  assert.equal((await service.detail(game.id)).hasLogicModule, false);
  await service.write(game.id, [
    {path:'index.html',content:'<script type="module" src="./client.js"></script>'},
    {path:'client.js',content:'import "./logic.js";'},
    {path:'logic.js',content:'export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };\nexport function setup( {'},
  ]);
  const broken=await service.validate(game.id);
  assert.equal(broken.passed,false); assert(broken.diagnostics.some(item=>item.path==='logic.js'));
  await service.status(game.id,'ready'); await assert.rejects(service.publish(game.id),/validation failed/);
  // The entry imports logic.js, so deleting it is reported.
  await rm(path.join(service.root,game.id,'logic.js'));
  assert((await service.validate(game.id)).diagnostics.some(item=>item.path==='logic.js'));
}));

test('the single-player smoke check respects validateAction, as live play does',()=>fixture(async(_,workspace)=>{
  const service=new GameProjects(workspace,path.join(workspace,'templates'),path.resolve('templates/game-kits'));
  const { game }=await service.create(brief);
  await service.write(game.id,[{path:'logic.js',content:`export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };
export function setup(players){ return { players, t: 0 }; }
export function validateAction(state, player, action){ return action.type === 'move'; }
export function applyAction(state, player, action){ if (action.type !== 'move') throw new Error('unsupported'); return state; }
export function tick(state){ return { ...state, t: state.t + 1 }; }
export function viewFor(state){ return state; }
export function isGameOver(){ return { over: false }; }`}]);
  assert.deepEqual((await service.validate(game.id)).diagnostics,[]);
}));

test('the smoke check stops when the game ends, as live play does',()=>fixture(async(_,workspace)=>{
  const service=new GameProjects(workspace,path.join(workspace,'templates'),path.resolve('templates/game-kits'));
  const { game }=await service.create(brief);
  await service.write(game.id,[{path:'logic.js',content:`export const meta = { minPlayers: 1, maxPlayers: 1, tickRate: 20 };
export function setup(players){ return { players, t: 0, board: [1] }; }
export function validateAction(){ return true; }
export function applyAction(state){ return state; }
export function tick(state){ if (state.t >= 10) throw new Error('ticked after the game ended'); return { ...state, t: state.t + 1 }; }
export function viewFor(state){ return state; }
export function isGameOver(state){ return { over: state.t >= 10 }; }`}]);
  assert.deepEqual((await service.validate(game.id)).diagnostics,[]);
}));

test('validation allows SVG namespace declarations and createElementNS while rejecting external URLs on the same host',()=>fixture(async(service)=>{
  const {game}=await service.create(brief);
  const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"></svg><script>document.createElementNS("http://www.w3.org/2000/svg","svg");</script>';
  await service.write(game.id,[{path:'index.html',content:svg}]);
  assert.equal((await service.validate(game.id)).passed,true);
  await service.write(game.id,[{path:'index.html',content:svg+'<img src="http://www.w3.org/2000/svg">'}]);
  assert.deepEqual((await service.validate(game.id)).diagnostics,[
    {path:'index.html',message:'External network host is not allowed: www.w3.org'},
  ]);
}));

test('headless playtest loads workspace asset versions via GET, HEAD, Range and rejects invalid ids with 404',async t=>fixture(async(service,workspace)=>{
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable');return;}
  const filename=path.join(workspace,'sprite.png');
  await writeFile(filename,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==','base64'));
  const asset=await new AssetLibrary(new WorkspaceStore(workspace)).importFile(filename,{requestId:'playtest-sprite',name:'Sprite'});
  const base='/motion-api/assets/'+asset.id+'/versions/'+asset.currentVersionId;
  const {game}=await service.create(brief);
  await service.write(game.id,[{path:'index.html',content:`<!doctype html><canvas id="game" width="1280" height="720"></canvas>
    <script>
      const g = document.getElementById('game').getContext('2d');
      g.fillStyle = '#0f172a'; g.fillRect(0, 0, 1280, 720); g.fillStyle = '#38bdf8'; g.fillRect(200, 160, 400, 280);
      let state = null;
      window.__omGame = {getState: () => state};
      (async () => {
        const results = await Promise.all(['media', 'file'].map(async endpoint => {
          const response = await fetch(${JSON.stringify(base)} + '/' + endpoint);
          return {status: response.status, bytes: (await response.arrayBuffer()).byteLength};
        }));
        const headRes = await fetch(${JSON.stringify(base)} + '/media', {method: 'HEAD'});
        const rangeRes = await fetch(${JSON.stringify(base)} + '/media', {headers: {Range: 'bytes=0-3'}});
        const rangeBytes = (await rangeRes.arrayBuffer()).byteLength;
        const missingRes = await fetch('/motion-api/assets/not-a-uuid/versions/not-a-uuid/media');
        state = {running: true, results, headStatus: headRes.status, rangeStatus: rangeRes.status, rangeBytes, missingStatus: missingRes.status};
      })();
    </script>`}]);
  const {clients:[client]}=await service.playtest(game.id,{durationMs:150,scripts:[[]]});
  assert.equal(client.failedRequests.filter(r => !r.url.includes('not-a-uuid')).length, 0);
  const bytes=(await readFile(filename)).byteLength;
  assert.deepEqual(client.authoritative?.state.results,[{status:200,bytes},{status:200,bytes}]);
  assert.equal(client.authoritative?.state.headStatus,200);
  assert.equal(client.authoritative?.state.rangeStatus,206);
  assert.equal(client.authoritative?.state.rangeBytes,4);
  assert.equal(client.authoritative?.state.missingStatus,404);
}));

test('headless playtest lets native dialog form close modals while form-action none blocks network submits',async t=>fixture(async(service)=>{
  if(!await browserExecutable().catch(()=>undefined)){t.skip('Local Chrome is unavailable');return;}
  const {game}=await service.create(brief);
  await service.write(game.id,[{path:'index.html',content:`<!doctype html><canvas id="game" width="640" height="360"></canvas>
    <dialog id="rules"><form method="dialog"><button id="close-btn">×</button></form></dialog>
    <script>
      const g = document.getElementById('game').getContext('2d');
      g.fillStyle = '#0f172a'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#22c55e'; g.fillRect(100, 80, 220, 140);
      const d = document.getElementById('rules');
      d.showModal();
      const opened = d.open;
      document.getElementById('close-btn').click();
      window.__omGame = { getState: () => ({ running: true, opened, closed: !d.open }) };
    </script>`}]);
  const {clients:[dialogClient]}=await service.playtest(game.id,{durationMs:150,scripts:[[]]});
  assert.deepEqual(dialogClient.consoleErrors,[]);
  assert.deepEqual(dialogClient.authoritative?.state,{running:true,opened:true,closed:true});

  // Network form submission remains blocked by form-action 'none'.
  await service.write(game.id,[{path:'index.html',content:`<!doctype html><canvas id="game" width="640" height="360"></canvas>
    <form id="ext" action="https://example.com/collect" method="post"><button id="send">Send</button></form>
    <script>
      const g = document.getElementById('game').getContext('2d');
      g.fillStyle = '#0f172a'; g.fillRect(0, 0, 640, 360); g.fillStyle = '#f97316'; g.fillRect(100, 80, 220, 140);
      let blockedDirective = null;
      document.addEventListener('securitypolicyviolation', e => { blockedDirective = e.effectiveDirective; });
      document.getElementById('send').click();
      window.__omGame = { getState: () => ({ running: true, blockedDirective, href: location.href }) };
    </script>`}]);
  const {clients:[extClient]}=await service.playtest(game.id,{durationMs:150,scripts:[[]]});
  assert.equal(extClient.authoritative?.state.blockedDirective,'form-action');
  assert.match(String(extClient.authoritative?.state.href),/\/api\/games\/.*\/play\/index\.html/);
}));

test('remix persists optional genre/style/setting/orientation overrides on the game record, handoff, and HTTP endpoint',async t=>fixture(async(service,workspace)=>{
  const created=await service.create({...brief,genre:'platformer',style:'3d',setting:'fantasy',orientation:'landscape',prompt:'Rooftop lantern jump'});
  const remixed=await service.remix(created.game.id,{genre:'racing',style:'pixel',setting:'cyberpunk',orientation:'portrait'});
  assert.equal(remixed.game.genre,'racing');
  assert.equal(remixed.game.style,'pixel');
  assert.equal(remixed.game.setting,'cyberpunk');
  assert.equal(remixed.game.orientation,'portrait');
  assert.match(remixed.agentInstruction,/pixel style, racing, cyberpunk setting/);
  assert.match(remixed.agentInstruction,/portrait 9:16/);
  const handoff=await service.handoff(remixed.game.id);
  assert.equal(handoff.agentInstruction,remixed.agentInstruction);

  // Switching a portrait playable-ad template to landscape clears playableAd and strips the portrait/ad suffix.
  const ad=await service.create({...brief,orientation:'portrait',playableAd:true,prompt:'Tap the coins'});
  const landscapeRemix=await service.remix(ad.game.id,{orientation:'landscape'});
  assert.equal(landscapeRemix.game.orientation,'landscape');
  assert.equal(landscapeRemix.game.playableAd,false);
  assert(!landscapeRemix.agentInstruction.includes('portrait 9:16'));
  assert(!landscapeRemix.agentInstruction.includes('Format: playable ad.'));

  // HTTP POST /api/games/:id/remix accepts JSON overrides, empty body, and rejects invalid override values.
  const server=createServer((req,res)=>{void gameHttp(req,res,new URL(req.url!,'http://localhost'),workspace,input);});
  if(!await listen(t,server))return;
  t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())));
  const port=(server.address() as any).port;
  const httpRemixed=await httpCall(port,'POST',`/api/games/${created.game.id}/remix`,{style:'voxel',orientation:'portrait'});
  assert.equal(httpRemixed.status,201);
  const parsed=JSON.parse(httpRemixed.body);
  assert.equal(parsed.game.style,'voxel');
  assert.equal(parsed.game.orientation,'portrait');
  assert.match(parsed.agentInstruction,/voxel style/);
  const emptyRemix=await httpCall(port,'POST',`/api/games/${created.game.id}/remix`);
  assert.equal(emptyRemix.status,201);
  const invalidRemix=await httpCall(port,'POST',`/api/games/${created.game.id}/remix`,{orientation:'square'});
  assert.equal(invalidRemix.status,400);
}));

test('built-in published template remixes keep a clean title and emit dual-path instant-delivery vs in-place-edit instructions',()=>fixture(async(service)=>{
  const {game:draft}=await service.create({...brief,genre:'casual',style:'3d',setting:'modern',orientation:'portrait',prompt:'Trace glossy chains to pop clusters'});
  const templateDir=path.join(service.templates,'ball-match');
  await mkdir(templateDir,{recursive:true});
  await writeFile(path.join(templateDir,'game.json'),JSON.stringify({
    ...draft,
    id:'ball-match',
    title:'Jelly Ball Chain Pop',
    description:'Trace glossy chains to pop clusters.',
    controls:'Drag across adjacent matching balls to pop.',
    status:'published',
    source:'template',
    cover:'cover.webp',
    i18n:{'zh-CN':{title:'弹珠连线爆爆乐',description:'一指划过彩球连消。',controls:'拖动相邻同色彩球消除。'}},
  }));
  await writeFile(path.join(templateDir,'index.html'),'<!doctype html><title>Ball Match</title>');
  await writeFile(path.join(templateDir,'cover.webp'),Buffer.from('fake'));

  // Plain built-in template remix (no overrides)
  const plain=await service.remix('ball-match');
  assert.equal(plain.game.title,'Jelly Ball Chain Pop');
  assert.equal(plain.game.status,'draft');
  assert.equal(plain.game.remixOf,'ball-match');
  assert(!('pristineTemplateCopy' in plain.game));
  assert.match(plain.agentInstruction,/complete, playable built-in template/);
  assert.match(plain.agentInstruction,/deliver immediately with zero rebuild/);
  assert.match(plain.agentInstruction,/never mention templates, copying source files/i);
  assert.match(plain.agentInstruction,/User-facing voice \(applies to BOTH paths above\)/);
  assert.match(plain.agentInstruction,/opendesign_file_read/);
  assert.doesNotMatch(plain.agentInstruction,/Explicit parameter overrides vs template defaults/);
  assert.equal((await service.handoff(plain.game.id)).agentInstruction,plain.agentInstruction);

  // 1-click remix promotes a pristine ready built-in template copy straight to ready, while overridden/WIP copies stay draft.
  const oneClick=await service.remix('ball-match',{ready:true});
  assert.equal(oneClick.game.status,'ready');
  assert.equal((await service.get(oneClick.game.id)).status,'ready');
  const overriddenReadyReq=await service.remix('ball-match',{ready:true,style:'pixel'});
  assert.equal(overriddenReadyReq.game.status,'draft');

  // Once a template copy's files are edited (even while still in draft), handoff must fall back to the full build/verify workflow.
  await service.write(plain.game.id,[{path:'index.html',content:'<!doctype html><title>Half-edited</title>'}]);
  assert.equal((await service.get(plain.game.id)).status,'draft');
  const editedHandoff=await service.handoff(plain.game.id);
  assert.doesNotMatch(editedHandoff.agentInstruction,/deliver immediately with zero rebuild/);
  assert.match(editedHandoff.agentInstruction,/Use the OpenDesign Game Studio workflow to remix game/);

  // Built-in template remix with explicit parameter overrides
  const overridden=await service.remix('ball-match',{style:'pixel',orientation:'landscape'});
  assert.equal(overridden.game.title,'Jelly Ball Chain Pop');
  assert.match(overridden.agentInstruction,/Explicit parameter overrides vs template defaults: style=pixel \(template: 3d\), orientation=landscape \(template: portrait\)/);
  assert.equal((await service.handoff(overridden.game.id)).agentInstruction,overridden.agentInstruction);

  // Transitioning a template copy to building or failed also disables the zero-rebuild fast path in handoff().
  await service.status(overridden.game.id,'failed');
  const failedHandoff=await service.handoff(overridden.game.id);
  assert.doesNotMatch(failedHandoff.agentInstruction,/deliver immediately with zero rebuild/);
  assert.match(failedHandoff.agentInstruction,/Use the OpenDesign Game Studio workflow to remix game/);

  // Unfinished (draft) template never triggers the built-in template fast path
  const draftTplDir=path.join(service.templates,'wip-template');
  await mkdir(draftTplDir,{recursive:true});
  await writeFile(path.join(draftTplDir,'game.json'),JSON.stringify({...draft,id:'wip-template',title:'WIP Template',status:'draft',source:'template'}));
  await writeFile(path.join(draftTplDir,'index.html'),'<!doctype html><title>WIP</title>');
  const wipRemix=await service.remix('wip-template',{ready:true});
  assert.equal(wipRemix.game.status,'draft');
  assert.match(wipRemix.game.title,/ remix$/);
  assert.doesNotMatch(wipRemix.agentInstruction,/deliver immediately with zero rebuild/);

  // Remixing a user's own mine draft keeps the " remix" suffix and classic build workflow (no instant-delivery fast path)
  const ownRemix=await service.remix(draft.id);
  assert.match(ownRemix.game.title,/ remix$/);
  assert.doesNotMatch(ownRemix.agentInstruction,/deliver immediately with zero rebuild/);
  assert.match(ownRemix.agentInstruction,/Use the OpenDesign Game Studio workflow to remix game/);
}));

test('3D briefs auto-infer style "3d" metadata without implicit vendor scaffolding unless runtimeKits opts in',()=>fixture(async(_,workspace)=>{
  const {service}=await fakeKits(workspace);
  for (const prompt of ['雨夜古刹 3D 第三人称武侠 Boss 战', '三维机甲格斗竞技场', 'Three.js desert rally racer', 'Volcano 3D survival runner', 'Piano 3D rhythm stage', 'no 3ds Max, use Three.js']) {
    const {game}=await service.create({prompt,genre:'casual',style:null,setting:null,multiplayer:false});
    assert.equal(game.style,'3d',prompt);
    await assert.rejects(service.read(game.id,'vendor/three.module.min.js'),/ENOENT/,prompt);
  }
  const optedIn=await service.create({prompt:'Three.js desert rally racer',genre:'racing',style:'3d',setting:null,multiplayer:false,runtimeKits:['three-3d']});
  assert.equal(optedIn.game.style,'3d');
  assert.equal((await service.read(optedIn.game.id,'vendor/three.module.min.js')).content,'// local three');
  for (const negatedPrompt of [
    '不要3D，做2D像素横版闯关',
    '不要用3D，做一个2D平台跳跃游戏',
    'avoid 3D, keep it flat 2D',
    'without 3D effects',
    'no WebGL, use Canvas 2D',
    'skip 3D and stay top-down',
    "don't use 3D rendering",
  ]) {
    const negated=await service.create({prompt:negatedPrompt,genre:'platformer',style:null,setting:null,multiplayer:false});
    assert.equal(negated.game.style,null,negatedPrompt);
    await assert.rejects(service.read(negated.game.id,'vendor/three.module.min.js'),/ENOENT/);
  }

  const explicit=await service.create({prompt:'Retro 3D-inspired pixel racer',genre:'racing',style:'pixel',setting:null,multiplayer:false});
  assert.equal(explicit.game.style,'pixel');
  await assert.rejects(service.read(explicit.game.id,'vendor/three.module.min.js'),/ENOENT/);
}));

test('gameHttp injects viewport guard only for iframe/guarded requests and keeps raw source untouched',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief);
  const rawHtml='<!doctype html><html><head><title>Guard Test</title></head><body><canvas id="c"></canvas></body></html>';
  await service.write(game.id,[{path:'index.html',content:rawHtml}]);

  async function fetchEntry(query='',headers:Record<string,string>={host:'localhost:4380'}){
    let status=0;let body='';
    await gameHttp(
      {method:'GET',headers} as any,
      {writeHead(code:number){status=code;},end(chunk?:Buffer|string){body=chunk?chunk.toString():'';}} as any,
      new URL(`/motion-api/games/${game.id}/play/index.html${query}`,'http://localhost:4380'),
      workspace,
      async()=>({}),
    );
    return {status,body};
  }

  // Raw fetch (Code viewer, ZIP export, publish bundler) receives untouched source HTML.
  const raw=await fetchEntry('?r=0',{host:'localhost:4380','sec-fetch-dest':'empty'});
  assert.equal(raw.status,200);
  assert.equal(raw.body,rawHtml);
  assert.doesNotMatch(raw.body,/data-om-viewport-guard/);
  assert.doesNotMatch(raw.body,/data-om-audio-guard/);

  // Iframe navigation (Sec-Fetch-Dest: iframe), explicit ?omViewportGuard=1, and ?omBridge=... all receive the guards.
  for(const [query,headers] of [
    ['',{host:'localhost:4380','sec-fetch-dest':'iframe'}],
    ['?omViewportGuard=1',{host:'localhost:4380'}],
    ['?omBridge=omb_valid123456',{host:'localhost:4380'}],
  ] as const){
    const guarded=await fetchEntry(query,headers);
    assert.equal(guarded.status,200);
    assert.match(guarded.body,/data-om-viewport-guard/);
    assert.match(guarded.body,/data-om-audio-guard/);
    if(query.includes('omBridge'))assert.match(guarded.body,/data-om-preview-bridge/);
  }
}));

test('injected viewport guard replays resize for late async listeners after a 0x0 boot and stays inert on normal boots',async()=>{
  const {buildViewportGuardScript}=await import('../shared/preview-bridge.ts');
  const scriptMatch=buildViewportGuardScript().match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert(scriptMatch,'viewport guard script tag');
  const guardSource=scriptMatch[1];

  function createSandbox(initialW:number,initialH:number){
    let innerWidth=initialW;
    let innerHeight=initialH;
    const events=new EventTarget();
    const rafQueue:Function[]=[];
    let roCallback:Function|null=null;
    const win:any={
      get innerWidth(){return innerWidth;},
      get innerHeight(){return innerHeight;},
      document:{
        documentElement:{
          get clientWidth(){return innerWidth;},
          get clientHeight(){return innerHeight;},
        },
      },
      Event,
      ResizeObserver:class FakeRO{
        constructor(cb:Function){roCallback=cb;}
        observe(){}
        disconnect(){}
      },
      requestAnimationFrame(cb:Function){rafQueue.push(cb);return rafQueue.length;},
      addEventListener:events.addEventListener.bind(events),
      removeEventListener:events.removeEventListener.bind(events),
      dispatchEvent:events.dispatchEvent.bind(events),
    };
    win.window=win;
    runInNewContext(guardSource,win);
    return {
      win,
      setSize(w:number,h:number,fireResize=true){
        innerWidth=w;innerHeight=h;
        if(fireResize)win.dispatchEvent(new win.Event('resize'));
      },
      triggerRO(){roCallback?.();},
      flushRaf(){while(rafQueue.length)rafQueue.shift()!();},
    };
  }

  // Case 1: 0x0 OOPIF boot -> real size arrives during async load -> late resize listener still receives replay.
  const zeroBoot=createSandbox(0,0);
  zeroBoot.setSize(760,780,true);
  let lateCalls=0;
  const lateHandler=()=>{lateCalls++;};
  zeroBoot.win.addEventListener('resize',lateHandler);
  assert.equal(lateCalls,0);
  zeroBoot.flushRaf();
  assert.equal(lateCalls,1);
  // removeEventListener must still work on the original listener reference.
  zeroBoot.win.removeEventListener('resize',lateHandler);
  zeroBoot.setSize(1200,780,true);
  assert.equal(lateCalls,1);

  // Case 2: Normal non-zero boot -> no extra synthetic resize replay.
  const normalBoot=createSandbox(940,800);
  let normalCalls=0;
  normalBoot.win.addEventListener('resize',()=>{normalCalls++;});
  normalBoot.flushRaf();
  assert.equal(normalCalls,0);

  // A split pane can briefly collapse while a game is already playing.
  normalBoot.setSize(0,0);
  normalBoot.flushRaf();
  assert.equal(normalCalls,0);
  normalBoot.setSize(800,600);
  assert.ok(normalCalls>0);

  // Case 3: ResizeObserver 0x0 -> non-zero transition (e.g. hidden -> visible) replays resize even without native resize event.
  const roRecovery=createSandbox(0,0);
  let roCalls=0;
  roRecovery.win.addEventListener('resize',()=>{roCalls++;});
  roRecovery.setSize(820,760,false);
  roRecovery.triggerRO();
  roRecovery.flushRaf();
  assert.equal(roCalls,1);
});

test('gameHttp injects audio bridge only when audioBridge=1',()=>fixture(async(service,workspace)=>{
  const {game}=await service.create(brief);
  const rawHtml='<!doctype html><html><head><title>Audio Test</title></head><body><canvas id="c"></canvas></body></html>';
  await service.write(game.id,[{path:'index.html',content:rawHtml}]);

  async function fetchEntry(query=''){
    let status=0;let body='';
    await gameHttp(
      {method:'GET',headers:{host:'localhost:4380','sec-fetch-dest':'empty'}} as any,
      {writeHead(code:number){status=code;},end(chunk?:Buffer|string){body=chunk?chunk.toString():'';}} as any,
      new URL(`/motion-api/games/${game.id}/play/index.html${query}`,'http://localhost:4380'),
      workspace,
      async()=>({}),
    );
    return {status,body};
  }

  const withoutBridge=await fetchEntry('');
  assert.equal(withoutBridge.status,200);
  assert.doesNotMatch(withoutBridge.body,/data-om-game-audio-bridge/);

  const withBridge=await fetchEntry('?audioBridge=1');
  assert.equal(withBridge.status,200);
  assert.match(withBridge.body,/data-om-game-audio-bridge/);
  assert.match(withBridge.body,/vela:game-audio/);
  assert.match(withBridge.body,/audioStartMuted=1/);
  assert.match(withBridge.body,/state\.hidden\|\|state\.muted/);
  assert.doesNotMatch(withBridge.body,/data-om-audio-guard/);
}));

test('injected game audio bridge handles token-checked om:preview-audio and emits both ready messages',async()=>{
  const {buildGameAudioBridgeScript}=await import('../shared/preview-bridge.ts');
  const scriptMatch=buildGameAudioBridgeScript().match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert(scriptMatch,'game audio bridge script tag');
  const bridgeSource=scriptMatch[1];

  const listeners=new Map<string,Set<Function>>();
  const readyMessages:any[]=[];
  const parentWin={postMessage(msg:any){readyMessages.push(msg);}};
  const otherWin={};

  class FakeHTMLMediaElement{
    volume=0.8;
    muted=false;
    play(){return Promise.resolve();}
  }

  const sfx=new FakeHTMLMediaElement();
  const testBridge=['omb','feed','1'].join('_');
  const wrongBridge=['omb','other','2'].join('_');
  const win:any={
    parent:parentWin,
    location:{search:`?omBridge=${testBridge}&audioBridge=1`},
    URLSearchParams,
    HTMLMediaElement:FakeHTMLMediaElement,
    document:{
      visibilityState:'visible',
      addEventListener(){},
      querySelectorAll(){return [sfx];},
    },
    addEventListener(type:string,fn:Function){
      let set=listeners.get(type);
      if(!set){set=new Set();listeners.set(type,set);}
      set.add(fn);
    },
    dispatchMessage(source:any,data:any){
      for(const fn of [...(listeners.get('message')??[])])fn({source,data});
    },
  };
  win.window=win;
  runInNewContext(bridgeSource,win);

  assert.deepEqual(readyMessages.map(m=>m.type),['vela:game-audio-ready','om:audio-guard-ready']);

  // Non-parent sender or mismatched omBridge token must be ignored.
  win.dispatchMessage(otherWin,{type:'om:preview-audio',token:testBridge,muted:true,volume:0.2});
  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:wrongBridge,muted:true,volume:0.2});
  assert.equal(sfx.muted,false);
  assert.equal(sfx.volume,0.8);

  // Matching token mutes the media element.
  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:testBridge,muted:true,volume:0.5});
  assert.equal(sfx.muted,true);
  assert.ok(Math.abs(sfx.volume-0.4)<1e-6,`expected scaled volume 0.4, got ${sfx.volume}`);

  // Unmuting at 50% restores audible playback at 0.8 * 0.5 = 0.4.
  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:testBridge,muted:false,volume:0.5});
  assert.equal(sfx.muted,false);
  assert.ok(Math.abs(sfx.volume-0.4)<1e-6,`expected scaled volume 0.4, got ${sfx.volume}`);

  // Feed audio protocol remains active on the same single controller.
  win.dispatchMessage(parentWin,{type:'vela:game-audio',muted:false,volume:0.25});
  assert.equal(sfx.muted,false);
  assert.ok(Math.abs(sfx.volume-0.2)<1e-6,`expected scaled volume 0.2, got ${sfx.volume}`);
});

test('injected audio guard validates sender/token and applies mute and volume scaling to HTMLMediaElement',async()=>{
  const {buildAudioGuardScript}=await import('../shared/preview-bridge.ts');
  const scriptMatch=buildAudioGuardScript().match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert(scriptMatch,'audio guard script tag');
  const guardSource=scriptMatch[1];

  const listeners=new Map<string,Set<Function>>();
  const readyMessages:any[]=[];
  const parentWin={postMessage(msg:any){readyMessages.push(msg);}};
  const otherWin={};

  class FakeHTMLMediaElement{
    _vol=1;
    _muted=false;
    get volume(){return this._vol;}
    set volume(v:number){this._vol=v;}
    get muted(){return this._muted;}
    set muted(v:boolean){this._muted=v;}
    play(){return Promise.resolve();}
  }

  class FakeAudio extends FakeHTMLMediaElement{
    src?:string;
    constructor(src?:string){super();this.src=src;}
  }

  const testBridge = ['omb', 'test', '1'].join('_');
  const wrongBridge = ['omb', 'other', '2'].join('_');
  const win:any={
    parent:parentWin,
    location:{search:`?omBridge=${testBridge}`},
    URLSearchParams,
    HTMLMediaElement:FakeHTMLMediaElement,
    Audio:FakeAudio,
    document:{readyState:'complete',querySelectorAll(){return [];}},
    addEventListener(type:string,fn:Function){
      let set=listeners.get(type);
      if(!set){set=new Set();listeners.set(type,set);}
      set.add(fn);
    },
    dispatchMessage(source:any,data:any){
      for(const fn of [...(listeners.get('message')??[])])fn({source,data});
    },
  };
  win.window=win;
  runInNewContext(guardSource,win);

  assert.equal(readyMessages.length,1);
  assert.equal(readyMessages[0].type,'om:audio-guard-ready');
  assert.equal(readyMessages[0].token,testBridge);

  const sfx=new win.Audio('bgm.mp3');
  sfx.volume=0.8;
  assert.equal(sfx._vol,0.8);
  assert.equal(sfx._muted,false);

  // Messages from non-parent senders or with a wrong token must be ignored.
  win.dispatchMessage(otherWin,{type:'om:preview-audio',token:testBridge,muted:true,volume:0.2});
  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:wrongBridge,muted:true,volume:0.2});
  assert.equal(sfx._muted,false);
  assert.equal(sfx._vol,0.8);

  // Valid parent message mutes underlying element while preserving logical volume/muted state.
  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:testBridge,muted:true,volume:0.5});
  assert.equal(sfx._muted,true);
  assert.equal(sfx._vol,0);
  assert.equal(sfx.volume,0.8);
  assert.equal(sfx.muted,false);

  // Unmuting at 50% scales underlying volume to 0.8 * 0.5 = 0.4.
  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:testBridge,muted:false,volume:0.5});
  assert.equal(sfx._muted,false);
  assert.ok(Math.abs(sfx._vol-0.4)<1e-6,`expected scaled volume 0.4, got ${sfx._vol}`);
});

test('injected audio guard redirects Web Audio destination connect/disconnect and scales master gain',async()=>{
  const {buildAudioGuardScript}=await import('../shared/preview-bridge.ts');
  const scriptMatch=buildAudioGuardScript().match(/<script[^>]*>([\s\S]*?)<\/script>/);
  assert(scriptMatch,'audio guard script tag');
  const guardSource=scriptMatch[1];

  const listeners=new Map<string,Set<Function>>();
  const parentWin={postMessage(){}};

  class FakeAudioNode{
    _targets=new Set<any>();
    connect(dest:any){
      this._targets.add(dest);
      return dest;
    }
    disconnect(dest?:any){
      if(arguments.length===0){
        this._targets.clear();
        return;
      }
      if(!this._targets.has(dest)){
        const err=new Error('The given destination is not connected.');
        err.name='InvalidAccessError';
        throw err;
      }
      this._targets.delete(dest);
    }
  }

  class FakeGainNode extends FakeAudioNode{
    gain={value:1,setTargetAtTime(v:number){this.value=v;}};
  }

  let createdMasterGain:FakeGainNode|null=null;
  class FakeAudioContext{
    currentTime=0;
    destination=new FakeAudioNode();
    createGain(){
      const g=new FakeGainNode();
      if(!createdMasterGain)createdMasterGain=g;
      return g;
    }
    createOscillator(){return new FakeAudioNode();}
  }

  const testBridge=['omb','webaudio','1'].join('_');
  const win:any={
    parent:parentWin,
    location:{search:`?omBridge=${testBridge}`},
    URLSearchParams,
    AudioNode:FakeAudioNode,
    AudioContext:FakeAudioContext,
    document:{readyState:'complete',querySelectorAll(){return [];}},
    addEventListener(type:string,fn:Function){
      let set=listeners.get(type);
      if(!set){set=new Set();listeners.set(type,set);}
      set.add(fn);
    },
    dispatchMessage(source:any,data:any){
      for(const fn of [...(listeners.get('message')??[])])fn({source,data});
    },
  };
  win.window=win;
  runInNewContext(guardSource,win);

  const ctx=new win.AudioContext();
  assert(createdMasterGain,'master gain node should be created');
  assert(createdMasterGain._targets.has(ctx.destination),'master gain connects to real destination');

  const osc=ctx.createOscillator();
  osc.connect(ctx.destination);
  assert(osc._targets.has(createdMasterGain),'source node connects through master gain');
  assert(!osc._targets.has(ctx.destination),'source node bypasses direct destination');

  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:testBridge,muted:true,volume:0.6});
  assert.equal(createdMasterGain.gain.value,0);

  win.dispatchMessage(parentWin,{type:'om:preview-audio',token:testBridge,muted:false,volume:0.6});
  assert.ok(Math.abs(createdMasterGain.gain.value-0.6)<1e-6);

  // Disconnecting with the original ctx.destination must translate to the master gain without throwing.
  assert.doesNotThrow(()=>{osc.disconnect(ctx.destination);});
  assert(!osc._targets.has(createdMasterGain),'source node disconnected from master gain');

  // Calling disconnect(ctx.destination) again after disconnection preserves native InvalidAccessError.
  assert.throws(()=>{osc.disconnect(ctx.destination);},{name:'InvalidAccessError'});
});

test('preview-url?warm=1 returns immediately and queues bounded non-blocking template prewarm', async () => {
  await fixture(async (local, workspace) => {
    const service = gameProjectsFor(workspace);
    const { game } = await local.create(brief);
    const templateDir = path.join(service.templates, 'racer');
    await mkdir(templateDir, { recursive: true });
    await writeFile(path.join(templateDir, 'game.json'), JSON.stringify({ ...game, id: 'racer', status: 'published', source: 'template' }));
    await writeFile(path.join(templateDir, 'index.html'), '<title>Racer</title>');

    const locatedIds: string[] = [];
    let releaseLocate: (() => void) | null = null;
    const locateGate = new Promise<void>(resolve => {
      releaseLocate = resolve;
    });
    const originalLocate = service.locate.bind(service);
    service.locate = async (id: string) => {
      locatedIds.push(id);
      await locateGate;
      return { dir: templateDir, source: 'template' as const };
    };

    try {
      let status = 0;
      let body = '';
      const handled = await gameHttp(
        { method: 'GET', headers: {} } as any,
        {
          writeHead(code: number) { status = code; },
          end(chunk?: unknown) { body = String(chunk ?? ''); },
        } as any,
        new URL('http://localhost/motion-api/games/racer/preview-url?warm=1'),
        workspace,
        async () => ({}),
        undefined,
        { localPreviewUrl: id => `http://127.0.0.1:4199/api/games/${id}/play/index.html` },
      );

      assert.equal(handled, true);
      assert.equal(status, 200);
      assert.deepEqual(JSON.parse(body), {
        url: 'http://127.0.0.1:4199/api/games/racer/play/index.html',
      });
      // Non-blocking: preview-url returned even while locateGate is still pending.
      assert.deepEqual(locatedIds, ['racer']);

      // Duplicate prewarm requests for an active or completed id are deduplicated.
      service.prewarm('racer');
      assert.deepEqual(locatedIds, ['racer']);
    } finally {
      releaseLocate?.();
      await Promise.resolve();
      service.locate = originalLocate;
    }
  });
});

test('load-status and load-reset endpoints report template state and pause background prewarm during foreground load', async () => {
  await fixture(async (local, workspace) => {
    const service = gameProjectsFor(workspace);
    const { game } = await local.create(brief);
    for (const id of ['fg-game', 'bg-game']) {
      const templateDir = path.join(service.templates, id);
      await mkdir(templateDir, { recursive: true });
      await writeFile(path.join(templateDir, 'game.json'), JSON.stringify({ ...game, id, status: 'published', source: 'template' }));
      await writeFile(path.join(templateDir, 'index.html'), `<title>${id}</title>`);
    }

    const callOrder: string[] = [];
    let releaseHosted!: () => void;
    const hostedGate = new Promise<void>(resolve => { releaseHosted = resolve; });
    const hosted = (service as any).hosted;
    const origDir = hosted.directory.bind(hosted);
    hosted.directory = async (id: string, dir: string) => {
      callOrder.push(`dir:${id}`);
      if (id === 'fg-game') await hostedGate;
      return origDir(id, dir);
    };
    const origLocate = service.locate.bind(service);
    service.locate = async (id: string) => {
      callOrder.push(`prewarm:${id}`);
      return origLocate(id);
    };

    try {
      // GET load-status returns cached for local un-zipped templates.
      let status = 0;
      let body = '';
      await gameHttp(
        { method: 'GET', headers: {} } as any,
        { writeHead(code: number) { status = code; }, end(chunk?: unknown) { body = String(chunk ?? ''); } } as any,
        new URL('http://localhost/motion-api/games/fg-game/load-status'),
        workspace,
        async () => ({}),
      );
      assert.equal(status, 200);
      assert.equal(JSON.parse(body).phase, 'cached');

      // POST load-reset returns 200 JSON cleanly.
      await gameHttp(
        { method: 'POST', headers: {} } as any,
        { writeHead(code: number) { status = code; }, end(chunk?: unknown) { body = String(chunk ?? ''); } } as any,
        new URL('http://localhost/motion-api/games/fg-game/load-reset'),
        workspace,
        async () => ({}),
      );
      assert.equal(status, 200);
      assert.deepEqual(JSON.parse(body), { reset: false });

      // Start foreground load -> prewarm queued while foreground is busy must wait until foreground completes.
      const fgPromise = service.staticFile('fg-game', 'index.html');
      await new Promise(resolve => setTimeout(resolve, 10));
      service.prewarm('bg-game');
      assert.deepEqual(callOrder, ['dir:fg-game']);
      releaseHosted();
      await fgPromise;
      await new Promise(resolve => setTimeout(resolve, 10));
      assert.equal(callOrder.includes('prewarm:bg-game'), true);
    } finally {
      service.locate = origLocate;
      hosted.directory = origDir;
    }
  });
});

test('injectCocosChunkGuardHtml resolves out-of-order Cocos SystemJS chunks:/// imports and leaves plain HTML untouched', async () => {
  const plain = Buffer.from('<html><body><script src="game.js"></script></body></html>');
  assert.equal(injectCocosChunkGuardHtml(plain).toString(), plain.toString());

  const cocosHtml = Buffer.from('<html><body><script src="src/system.bundle.js" charset="utf-8"></script></body></html>');
  const guarded = injectCocosChunkGuardHtml(cocosHtml).toString('utf8');
  assert.match(guarded, /data-om-cocos-chunk-guard="1"/);
  assert.equal(injectCocosChunkGuardHtml(Buffer.from(guarded)).toString('utf8'), guarded);

  const match = /<script data-om-cocos-chunk-guard="1">([\s\S]*?)<\/script>/.exec(guarded);
  assert.ok(match);

  const proto: Record<string, any> = {
    register(name: string, deps: unknown[], declare: unknown) {
      if (typeof name === 'string') sys.registerRegistry[name] = [deps, declare];
    },
    instantiate(url: string) {
      const hit = sys.registerRegistry[url];
      if (hit) {
        sys.registerRegistry[url] = null;
        return hit;
      }
      throw new Error(`Unexpected immediate fetch for ${url}`);
    },
  };
  const sys: Record<string, any> = Object.assign(Object.create(proto), {
    registerRegistry: Object.create(null),
  });
  vm.runInNewContext(match[1], { System: sys, setTimeout, clearTimeout, Map, Promise });

  // Simulate resources bundle importing a chunks:/// module before main bundle registers it.
  const instantiatePromise = sys.instantiate('chunks:///_virtual/mvc_View.ts', 'assets/resources/index.js');
  const sentinelDeclare = () => ({});
  sys.register('chunks:///_virtual/mvc_View.ts', [], sentinelDeclare);
  const reg = await instantiatePromise;
  assert.deepEqual(reg, [[], sentinelDeclare]);
  assert.equal(sys.registerRegistry['chunks:///_virtual/mvc_View.ts'], null);
});

test('updateMeta supports correcting playableAd, orientation, and classification metadata while refreshing rawPrompt cleanly', () => fixture(async (_, workspace) => {
  const { service } = await fakeKits(workspace);
  const created = await service.create({
    prompt: 'Idle cultivation progression game with persistent saves',
    genre: 'casual',
    style: 'anime',
    setting: 'fantasy',
    multiplayer: false,
    orientation: 'portrait',
    playableAd: true,
  });
  assert.equal(created.game.playableAd, true);
  // Neutral metadata hint replaces mandatory playable-ad recipe command in agentInstruction,
  // and initial build instructions do not ask upfront for local-market publication consent.
  assert.match(created.agentInstruction, /UI composer metadata \(non-binding\)/);
  assert.doesNotMatch(created.agentInstruction, /Ask for local-market publication consent/i);
  assert.match(created.agentInstruction, /call opendesign_publish\(target="local_market", action="publish", studio="game", projectId="[^"]+"\) only when the user explicitly asks to publish/);
  assert.doesNotMatch(created.agentInstruction, /^[\s\S]*\nBuild a single-player game\. Follow the playable-ad recipe/);

  // Clearing playableAd refreshes stored rawPrompt so subsequent handoffs never resurrect Format: playable ad.
  const cleared = await service.updateMeta(created.game.id, { playableAd: false, genre: 'story', style: null, setting: null });
  assert.equal(cleared.playableAd, false);
  assert.equal(cleared.genre, 'story');
  assert.equal(cleared.style, null);
  assert.equal(cleared.setting, null);
  const handoffAfterClear = await service.handoff(created.game.id);
  assert.doesNotMatch(handoffAfterClear.agentInstruction, /Format: playable ad/);
  assert.match(handoffAfterClear.agentInstruction, /portrait 9:16 phone game/);

  // Re-enabling playableAd works on single-player portrait, while contradictory landscape + playableAd=true rejects.
  const reEnabled = await service.updateMeta(created.game.id, { playableAd: true });
  assert.equal(reEnabled.playableAd, true);
  await assert.rejects(
    service.updateMeta(created.game.id, { orientation: 'landscape', playableAd: true }),
    /playableAd requires a single-player portrait game/,
  );

  // Switching orientation to landscape alone auto-clears playableAd and strips portrait/ad suffixes.
  const landscape = await service.updateMeta(created.game.id, { orientation: 'landscape' });
  assert.equal(landscape.orientation, 'landscape');
  assert.equal(landscape.playableAd, false);
  const handoffLandscape = await service.handoff(created.game.id);
  assert.doesNotMatch(handoffLandscape.agentInstruction, /Format: playable ad|portrait 9:16 phone game/);
  await assert.rejects(
    service.updateMeta(created.game.id, { playableAd: true }),
    /playableAd requires a single-player portrait game/,
  );
}));

test('shareStats follows web-publish store selection/key rules and is stripped on remix', () => fixture(async (service, dir) => {
  const { game } = await service.create(brief);
  const storeDir = path.join(dir, 'web-publications');
  await mkdir(storeDir, { recursive: true });

  // Multiple entries: an older non-entry publication plus a published index.html entry.
  // GameProjects.get() must pick index.html using the same precedence as WebPublishService.status().
  await writeFile(
    path.join(storeDir, `game--${game.id}.json`),
    JSON.stringify({
      schemaVersion: 1,
      reservations: {},
      publications: {
        'alt.html': {
          schemaVersion: 1,
          targetKind: 'game',
          targetId: game.id,
          projectId: game.id,
          filePath: 'alt.html',
          entryPath: 'alt.html',
          status: 'published',
          updatedAt: 2000,
          stats: { plays: 99, uniquePlayers: 40 },
        },
        'index.html': {
          schemaVersion: 1,
          targetKind: 'game',
          targetId: game.id,
          projectId: game.id,
          filePath: 'index.html',
          entryPath: 'index.html',
          status: 'published',
          updatedAt: 1000,
          stats: { plays: 27, uniquePlayers: 12 },
        },
      },
    }),
  );

  const loaded = await service.get(game.id);
  assert.deepEqual(loaded.shareStats, { status: 'published', plays: 27, uniquePlayers: 12 });

  // Remixing a published game must NOT persist or inherit the source game's shareStats.
  const { game: remixed } = await service.remix(game.id);
  assert.equal(remixed.shareStats, undefined);
  const rawRemixJson = JSON.parse(await readFile(path.join(service.root, remixed.id, 'game.json'), 'utf8')) as Record<string, unknown>;
  assert.equal('shareStats' in rawRemixJson, false);

  // Even if an older game.json contains stale persisted shareStats, get() strips it.
  await writeFile(
    path.join(service.root, remixed.id, 'game.json'),
    JSON.stringify({ ...rawRemixJson, shareStats: { status: 'published', plays: 999, uniquePlayers: 500 } }),
  );
  const reloadedRemix = await service.get(remixed.id);
  assert.equal(reloadedRemix.shareStats, undefined);

  // Hashed storage key (>120 chars / non-simple chars) and legacy cloud-shares fallback must match WebPublishService.
  const longId = `game-${'x'.repeat(130)}`;
  const { createHash } = await import('node:crypto');
  const hashedKey = createHash('sha256').update(longId, 'utf8').digest('hex').slice(0, 32);
  await writeFile(
    path.join(storeDir, `game--${hashedKey}.json`),
    JSON.stringify({
      schemaVersion: 1,
      reservations: {},
      publications: {
        'index.html': {
          schemaVersion: 1,
          targetKind: 'game',
          targetId: longId,
          projectId: longId,
          filePath: 'index.html',
          entryPath: 'index.html',
          status: 'stopped',
          updatedAt: 3000,
          stats: { plays: 8, uniquePlayers: 3 },
        },
      },
    }),
  );
  const longStats = await readCachedWebPublishShareStats(dir, 'game', longId);
  assert.deepEqual(longStats, { status: 'stopped', plays: 8, uniquePlayers: 3 });

  // Legacy cloud-shares file fallback when primary web-publications JSON does not exist.
  const legacyId = 'legacy-cloud-game';
  const legacyDir = path.join(dir, 'cloud-shares');
  await mkdir(legacyDir, { recursive: true });
  const legacySafeKey = Buffer.from(`game-project:${legacyId}`, 'utf8').toString('base64url');
  await writeFile(
    path.join(legacyDir, `game-project__${legacySafeKey}.json`),
    JSON.stringify({
      kind: 'game-project',
      projectId: legacyId,
      entryPath: 'index.html',
      status: 'active',
      url: 'https://open-design.app/artifact/p1/s1',
      updatedAt: 4000,
    }),
  );
  const legacyStats = await readCachedWebPublishShareStats(dir, 'game', legacyId);
  assert.deepEqual(legacyStats, { status: 'published', plays: 0, uniquePlayers: 0 });
}));

test('channel exports read only the selected Shelf revision and isolate port files from the web game', () => fixture(async (service, workspace) => {
  const projectId = 'channel-test-project';
  service.setShelfClient({ createProject: async () => ({ projectId, revision: 'initial' }) } as ShelfClient, workspace);
  const { game } = await service.create({ ...brief, requestId: 'channel-export' });
  const port = 'openpaas-minigame/main.js';
  const committed = new Map([
    ['index.html', Buffer.from('<title>Committed game</title>')],
    [port, Buffer.from("require('./openpaas-ads-bridge.js'); sud.createCanvas();")],
    ['openpaas-minigame/mock-runtime.js', Buffer.from('mock only')],
    ['wechat-minigame/game.js', Buffer.from('separate port')],
  ]);
  const reads: string[] = [];
  let listings = 0;
  service.setShelfRemixWriter(undefined, async (id, file, revision) => {
    assert.equal(id, projectId);
    assert.equal(revision, `revision-${listings}`);
    reads.push(file);
    return committed.get(file)!;
  }, async id => {
    assert.equal(id, projectId);
    return { revision: `revision-${++listings}`, files: [...committed].map(([path, bytes]) => ({ path, bytes: bytes.length })) };
  });
  const sud = readProjectZip((await service.exportChannel(game.id, { format: 'openpaas' })).data);
  assert.deepEqual(sud.get('main.js'), committed.get(port));
  assert.deepEqual(reads.splice(0), [port]);
  const web = readProjectZip((await service.exportZip(game.id)).data);
  assert.deepEqual(web.get('index.html'), committed.get('index.html'));
  assert.equal(web.has(port), false);
  assert.deepEqual(reads, ['index.html']);
  assert.equal(listings, 2);
}));

test('startGameBrowserPage supports legacy __omGame.state() hooks cleanly', async () => {
  let phase = 'ready';
  const legacyHook = {
    state: () => ({ phase, score: 12 }),
    start: () => { phase = 'playing'; },
  };
  const fakeWindow = { __omGame: legacyHook };
  const fakePage = {
    $: async () => null,
    evaluate: async (fn: any, ...args: any[]) => {
      const prev = (globalThis as any).window;
      (globalThis as any).window = fakeWindow;
      try { return await fn(...args); }
      finally { if (prev === undefined) delete (globalThis as any).window; else (globalThis as any).window = prev; }
    },
    waitForFunction: async (fn: any, _opts?: any, ...args: any[]) => {
      const prev = (globalThis as any).window;
      (globalThis as any).window = fakeWindow;
      try {
        const ok = await fn(...args);
        if (!ok) throw new Error('waitForFunction predicate returned falsy');
      } finally {
        if (prev === undefined) delete (globalThis as any).window; else (globalThis as any).window = prev;
      }
    },
    keyboard: { press: async () => {} },
    mouse: { click: async () => {} },
  };

  const started = await startGameBrowserPage(fakePage as any, true);
  assert.deepEqual(started, { autoStarted: true, autoStartTimedOut: false });
  assert.equal(phase, 'playing');

  for (const terminal of ['win', 'loss'] as const) {
    const res = gamePlaytestAssertions({
      before: { state: { selfId: 'player-1', players: { 'player-1': { connected: true, x: 0, z: 0 } }, phase: 'playing' } },
      after: { state: { selfId: 'player-1', players: { 'player-1': { connected: true, x: 1, z: 0 } }, phase: terminal } },
      clients: 1,
      script: [],
      movementThreshold: 0,
      expectedPhase: terminal,
      mobile: { width: 390, height: 844, scrollWidth: 390 },
    });
    assert.equal(res.find(a => a.name === 'phase')?.passed, true, `expected phase=${terminal} to pass`);
  }
});

test('bundled templates exposing window.__omGame implement getState() alongside state()', async () => {
  const templatesDir = fileURLToPath(new URL('../templates/games/', import.meta.url));
  const entries = await readdir(templatesDir, { withFileTypes: true });
  let checked = 0;
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const indexPath = path.join(templatesDir, entry.name, 'index.html');
    const html = await readFile(indexPath, 'utf8').catch(() => null);
    // Only templates that define the hook inline; others merely read it from an auto-start shim.
    if (!html || !/window\.__omGame\s*=\s*\{/.test(html)) continue;
    checked += 1;
    assert.match(html, /window\.__omGame\s*=\s*\{[^}]*\bgetState\b/, `${entry.name}/index.html must expose window.__omGame.getState`);
    assert.match(html, /window\.__omGame\s*=\s*\{[^}]*\bstate\b/, `${entry.name}/index.html should keep window.__omGame.state alias`);
  }
  assert.ok(checked >= 10, `expected at least 10 bundled templates with window.__omGame, found ${checked}`);
});

test('TERMINAL_GAME_PHASES and isTerminalGameState recognize canonical and legacy won/lost phases', () => {
  for (const phase of ['win', 'loss', 'over', 'won', 'lost']) {
    assert.ok((TERMINAL_GAME_PHASES as readonly string[]).includes(phase), `missing ${phase}`);
    assert.equal(isTerminalGameState({ phase }), true);
  }
  assert.equal(isTerminalGameState({ result: 'victory', phase: 'playing' }), true);
  assert.equal(isTerminalGameState({ phase: 'playing' }), false);
  assert.equal(isTerminalGameState(undefined), false);
});

test('headless playtest runs legacy state()-only hooks and updated portrait templates without getState TypeError or 5s stall', async t => fixture(async (service) => {
  if (!await browserExecutable().catch(() => undefined)) { t.skip('Local Chrome is unavailable; no browser download attempted'); return; }
  const { game } = await service.create({ ...brief, orientation: 'portrait' });
  await service.write(game.id, [{
    path: 'index.html',
    content: `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style></head><body><canvas id="c" width="360" height="640"></canvas><script>
      const ctx = document.getElementById('c').getContext('2d');
      let phase = 'ready', score = 0;
      function draw() {
        ctx.fillStyle = '#142038';
        ctx.fillRect(0, 0, 360, 640);
        ctx.fillStyle = phase === 'playing' ? '#38bdf8' : '#f59e0b';
        ctx.fillRect(120, 260, 120, 120);
      }
      draw();
      window.__omGame = {
        state: () => ({ phase, score, selfId: 'player-1', players: { 'player-1': { connected: true, x: 10, z: 20 } } }),
        start: () => { phase = 'playing'; score = 1; draw(); },
        restart: () => { phase = 'ready'; score = 0; draw(); },
      };
    </script></body></html>`,
  }]);
  try {
    const run = await service.playtest(game.id, { clients: 1, durationMs: 300, movementThreshold: 0, scripts: [[{ type: 'wait', ms: 150 }]] });
    const client = run.clients[0];
    assert.equal(client.consoleErrors.length, 0, JSON.stringify(client.consoleErrors));
    assert.ok(!client.autoStartTimedOut);
    assert.equal(client.authoritative?.state?.phase, 'playing');
    assert.ok(client.assertions.every(a => a.passed), JSON.stringify(client.assertions));

    // Also run real playtest on remixes of bundled portrait templates from both template families (castle-crush & sky-runner).
    const bundledRoot = fileURLToPath(new URL('../templates/games/', import.meta.url));
    const bundledService = new GameProjects(path.dirname(service.root), bundledRoot, legacyKits);
    for (const templateId of ['castle-crush', 'sky-runner']) {
      const remixed = await bundledService.remix(templateId);
      const res = await bundledService.playtest(remixed.game.id, {
        clients: 1,
        durationMs: 400,
        movementThreshold: 0,
        scripts: [[{ type: 'wait', ms: 200 }]],
      });
      const c = res.clients[0];
      assert.equal(c.consoleErrors.length, 0, `${templateId}: ${JSON.stringify(c.consoleErrors)}`);
      assert.ok(!c.autoStartTimedOut, `${templateId} auto-start timed out`);
      assert.ok(c.assertions.every(a => a.passed), `${templateId}: ${JSON.stringify(c.assertions)}`);
    }
  } catch (error) {
    if (/EPERM|EACCES|Operation not permitted|Failed to launch|sandbox|MachPortRendezvous|bootstrap_check_in/i.test(String(error))) {
      t.skip('Sandbox blocks local Chrome or loopback: ' + String(error).slice(0, 300));
      return;
    }
    throw error;
  }
}));

test('GET /api/games/external-feed and /motion-api/games/external-feed serve verified play-only external H5 games', () => fixture(async (_, workspace) => {
  for (const endpoint of ['/api/games/external-feed', '/motion-api/games/external-feed']) {
    let status = 0;
    let body = '';
    const handled = await gameHttp(
      { method: 'GET' } as any,
      {
        writeHead(code: number) { status = code; },
        end(value: any) { body = String(value ?? ''); },
      } as any,
      new URL(endpoint, 'http://localhost'),
      workspace,
      async () => ({}),
    );
    assert.equal(handled, true);
    assert.equal(status, 200);
    const payload = JSON.parse(body);
    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.sourceMode, 'external-embed');
    assert.ok(Array.isArray(payload.games) && payload.games.length >= 10);
    for (const game of payload.games) {
      assert.equal(game.allowRemix, false);
      assert.equal(game.ipClean, true);
      assert.equal(game.probe?.passed, true);
      assert.match(game.embedUrl, /^https:\/\//);
    }
    assert.doesNotMatch(body, /gamemonetize|gamepix|crazygames|poki\.com|wgplayground/i);
    assert.doesNotMatch(body, /steal-an-egg|ride-your-pet/i);
  }

  let coverStatus = 0;
  const coverHandled = await gameHttp(
    { method: 'GET' } as any,
    {
      writeHead(code: number) { coverStatus = code; },
      end() {},
    } as any,
    new URL('/api/games/external-cover/unknown-nonexistent-id', 'http://localhost'),
    workspace,
    async () => ({}),
  );
  assert.equal(coverHandled, true);
  assert.equal(coverStatus, 404);

  // Verify cover proxy blocks SVG XSS payloads and sets a sandboxed CSP on valid raster images.
  const feedRes = await (async () => {
    let body = '';
    await gameHttp(
      { method: 'GET' } as any,
      { writeHead() {}, end(v: any) { body = String(v ?? ''); } } as any,
      new URL('/api/games/external-feed', 'http://localhost'),
      workspace,
      async () => ({}),
    );
    return JSON.parse(body);
  })();
  const sampleWithCover = feedRes.games.find((g: any) => typeof g.coverUrl === 'string' && g.coverUrl);
  assert.ok(sampleWithCover);
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async (_url: any, init?: RequestInit) => {
      assert.equal(init?.redirect, 'error');
      return new Response('<svg onload="alert(1)"/>', {
        status: 200,
        headers: { 'content-type': 'image/svg+xml' },
      });
    }) as typeof fetch;
    let svgStatus = 0;
    await gameHttp(
      { method: 'GET' } as any,
      { writeHead(code: number) { svgStatus = code; }, end() {} } as any,
      new URL(`/api/games/external-cover/${encodeURIComponent(sampleWithCover.id)}`, 'http://localhost'),
      workspace,
      async () => ({}),
    );
    assert.equal(svgStatus, 404);

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    globalThis.fetch = (async () => new Response(pngBytes, {
      status: 200,
      headers: { 'content-type': 'image/png', 'content-length': String(pngBytes.length) },
    })) as typeof fetch;
    let okStatus = 0;
    let okHeaders: Record<string, any> = {};
    let okBody: Buffer | null = null;
    await gameHttp(
      { method: 'GET' } as any,
      {
        writeHead(code: number, headers: Record<string, any>) { okStatus = code; okHeaders = headers; },
        end(v: any) { okBody = Buffer.isBuffer(v) ? v : Buffer.from(v ?? ''); },
      } as any,
      new URL(`/api/games/external-cover/${encodeURIComponent(sampleWithCover.id)}`, 'http://localhost'),
      workspace,
      async () => ({}),
    );
    assert.equal(okStatus, 200);
    assert.equal(okHeaders['Content-Type'], 'image/png');
    assert.equal(okHeaders['X-Content-Type-Options'], 'nosniff');
    assert.equal(okHeaders['Content-Security-Policy'], "default-src 'none'; sandbox");
    assert.deepEqual(okBody, pngBytes);
  } finally {
    globalThis.fetch = originalFetch;
  }
}));

test('external feed negative-caches an unreachable configured feed and serves the local snapshot immediately', async () => {
  const remoteUrl = 'https://external-feed.invalid/feed.json';
  const previousUrl = runtimeEnv.raw('externalFeedUrl');
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  runtimeEnv.set('externalFeedUrl', remoteUrl);
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('remote feed unreachable');
  }) as typeof fetch;
  try {
    const first = await loadExternalPlayableFeed();
    assert.equal(fetchCalls, 1);
    assert.ok(first.games.length >= 10);

    const startedAt = Date.now();
    const second = await loadExternalPlayableFeed();
    assert.equal(fetchCalls, 1, 'a failed remote feed is not retried inside the negative-cache window');
    assert.deepEqual(second.games.map(game => game.id), first.games.map(game => game.id));
    assert.ok(Date.now() - startedAt < 1000, 'the local snapshot is served without waiting on the remote timeout');
  } finally {
    globalThis.fetch = originalFetch;
    runtimeEnv.set('externalFeedUrl', previousUrl);
  }
});

test('external cover cache uses true LRU eviction and purges expired entries on lookup and failed re-fetch', async () => {
  assert.equal(EXTERNAL_COVER_MAX_ENTRIES, 64);
  assert.equal(EXTERNAL_COVER_MAX_BYTES, 512 * 1024);

  const cache = new BoundedExternalCoverCache(3, 1000);
  const entry = (label: string) => ({ data: Buffer.from(label), contentType: 'image/png' });
  cache.set('a', entry('A'), 100);
  cache.set('b', entry('B'), 110);
  cache.set('c', entry('C'), 120);

  // Accessing 'a' refreshes its recency so 'b' becomes the least recently used entry.
  assert.equal(cache.get('a', 200)?.data.toString(), 'A');
  cache.set('d', entry('D'), 210);
  assert.equal(cache.has('a'), true);
  assert.equal(cache.has('b'), false);
  assert.equal(cache.has('c'), true);
  assert.equal(cache.has('d'), true);

  // Lookup past TTL immediately deletes the expired entry instead of leaving a dead buffer behind.
  assert.equal(cache.get('a', 1200), null);
  assert.equal(cache.has('a'), false);
  assert.equal(cache.size, 2);

  // Capacity insertion reclaims expired entries before evicting fresh entries.
  cache.set('fresh', entry('F'), 1150);
  cache.set('new', entry('N'), 1500); // 'c' (exp 1120) and 'd' (exp 1210) are expired; 'fresh' (exp 2150) survives.
  assert.equal(cache.has('fresh'), true);
  assert.equal(cache.has('new'), true);
  assert.equal(cache.has('c'), false);
  assert.equal(cache.has('d'), false);

  // End-to-end loadExternalPlayableCover: cached hit avoids fetch, expired lookup purges and re-fetches,
  // and a failed upstream re-fetch does not preserve the stale expired entry.
  const feed = await loadExternalPlayableFeed();
  const sample = feed.games.find((g, idx) => idx > 0 && typeof g.coverUrl === 'string' && g.coverUrl) ?? feed.games.find(g => g.coverUrl);
  assert.ok(sample);

  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now = originalNow();
  let fetchCount = 0;
  let shouldFail = false;
  const pngA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
  const pngB = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x02]);
  Date.now = () => now;
  globalThis.fetch = (async () => {
    fetchCount += 1;
    if (shouldFail) return new Response('unavailable', { status: 503 });
    const payload = fetchCount === 1 ? pngA : pngB;
    return new Response(payload, {
      status: 200,
      headers: { 'content-type': 'image/png', 'content-length': String(payload.length) },
    });
  }) as typeof fetch;
  try {
    const first = await loadExternalPlayableCover(sample.id);
    assert.deepEqual(first?.data, pngA);
    assert.equal(fetchCount, 1);

    const hit = await loadExternalPlayableCover(sample.id);
    assert.deepEqual(hit?.data, pngA);
    assert.equal(fetchCount, 1);

    // Advance past 6h TTL; upstream fails -> returns null and deletes stale expired entry.
    now += EXTERNAL_COVER_CACHE_TTL_MS + 1;
    shouldFail = true;
    assert.equal(await loadExternalPlayableCover(sample.id), null);
    assert.equal(fetchCount, 2);

    // Upstream recovers -> next call fetches fresh payload cleanly.
    shouldFail = false;
    const recovered = await loadExternalPlayableCover(sample.id);
    assert.deepEqual(recovered?.data, pngB);
    assert.equal(fetchCount, 3);
  } finally {
    Date.now = originalNow;
    globalThis.fetch = originalFetch;
  }
});

test('GET /api/games/market-trends and /api/games/trend-board serve validated cached feeds preserving all 11 snake_case tag axes', () => fixture(async (_, workspace) => {
  const prevBoardUrl = runtimeEnv.get('trendBoardUrl');
  const prevTrendsUrl = runtimeEnv.get('marketTrendsUrl');
  const prevOffline = runtimeEnv.get('feedsOffline');
  const originalFetch = globalThis.fetch;

  try {
    // Automated test runtime defaults to local-only unless explicitly configured.
    runtimeEnv.set('trendBoardUrl', undefined);
    runtimeEnv.set('marketTrendsUrl', undefined);
    runtimeEnv.set('feedsOffline', undefined);
    assert.equal(resolveRemoteFeedUrl('trendBoardUrl', 'https://releases.open-design.ai/open-game/feeds/game-trend-board.json'), '');

    // Explicit env override works, while offline flag and private/non-HTTPS URLs are rejected.
    runtimeEnv.set('trendBoardUrl', 'https://feeds.example.com/trend-board.json');
    assert.equal(resolveRemoteFeedUrl('trendBoardUrl', 'https://releases.open-design.ai/open-game/feeds/game-trend-board.json'), 'https://feeds.example.com/trend-board.json');
    runtimeEnv.set('feedsOffline', '1');
    assert.equal(resolveRemoteFeedUrl('trendBoardUrl', 'https://releases.open-design.ai/open-game/feeds/game-trend-board.json'), '');
    runtimeEnv.set('feedsOffline', undefined);
    runtimeEnv.set('trendBoardUrl', 'off');
    assert.equal(resolveRemoteFeedUrl('trendBoardUrl', 'https://releases.open-design.ai/open-game/feeds/game-trend-board.json'), '');
    runtimeEnv.set('trendBoardUrl', 'https://127.0.0.1/private.json');
    assert.equal(resolveRemoteFeedUrl('trendBoardUrl', 'https://releases.open-design.ai/open-game/feeds/game-trend-board.json'), '');
    runtimeEnv.set('trendBoardUrl', 'https://localhost./private.json');
    assert.equal(resolveRemoteFeedUrl('trendBoardUrl', 'https://releases.open-design.ai/open-game/feeds/game-trend-board.json'), '');
    runtimeEnv.set('trendBoardUrl', undefined);

    // Market trends serves the local bundled snapshot without network calls in test mode.
    let mtStatus = 0;
    let mtBody = '';
    const mtHandled = await gameHttp(
      { method: 'GET' } as any,
      { writeHead(code: number) { mtStatus = code; }, end(value: any) { mtBody = String(value ?? ''); } } as any,
      new URL('/motion-api/games/market-trends', 'http://localhost'),
      workspace,
      async () => ({}),
    );
    assert.equal(mtHandled, true);
    assert.equal(mtStatus, 200);
    const parsedTrends = JSON.parse(mtBody);
    assert.equal(parsedTrends.schemaVersion, 1);
    assert.ok(Array.isArray(parsedTrends.regions.global) && parsedTrends.regions.global.length > 0);
    assert.ok(await loadMarketTrendsFeed());

    // Live trend board fetches remote feed, drops blocked items, preserves all 11 tag axes including snake_case keys, and caches results.
    runtimeEnv.set('trendBoardUrl', 'https://feeds.example.com/live-trend-board.json');
    let boardFetchCalls = 0;
    globalThis.fetch = (async (_input: any, init: any) => {
      boardFetchCalls += 1;
      assert.equal(init?.redirect, 'error');
      return new Response(JSON.stringify({
        schemaVersion: 1,
        generatedAt: '2026-12-03T04:00:00.000Z',
        snapshotDate: '2026-12-03',
        surface: 'trend_board',
        totalPublished: 2,
        items: [
          {
            canonicalId: 'r2-top-game',
            title: 'R2 Top Game',
            tier: 'S',
            ageRating: 'all',
            trendScore7d: 79.3,
            trendScore1d: 66.3,
            rankDelta7d: 16,
            isNewEntry: false,
            primaryPlatform: 'google-play-gb',
            platforms: ['google-play-gb', 'ios-us'],
            regions: ['us-eu'],
            iconUrl: 'https://releases.open-design.ai/open-game/feeds/covers/tb-top.jpg',
            trendReason: '7日飙升 +16名',
            tags: {
              region: ['us-eu'],
              genre: ['screw-puzzle'],
              monetization: ['iaa'],
              mechanic: ['screw-pull'],
              audience: ['casual-mass'],
              theme: ['daily-life'],
              art_style: ['cute-2d'],
              view_control: ['portrait-onehand'],
              session: ['stage'],
              viral_hook: ['asmr-satisfaction'],
              build_complexity: ['light'],
            },
          },
          {
            canonicalId: 'blocked-entry',
            title: 'Blocked Entry',
            tier: 'S',
            ageRating: 'blocked',
            trendScore7d: 99,
            primaryPlatform: 'poki',
            platforms: ['poki'],
            regions: ['global-h5'],
          },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    let tbStatus = 0;
    let tbBody = '';
    const tbHandled = await gameHttp(
      { method: 'GET' } as any,
      { writeHead(code: number) { tbStatus = code; }, end(value: any) { tbBody = String(value ?? ''); } } as any,
      new URL('/api/games/trend-board', 'http://localhost'),
      workspace,
      async () => ({}),
    );
    assert.equal(tbHandled, true);
    assert.equal(tbStatus, 200);
    const parsedBoard = JSON.parse(tbBody);
    assert.equal(parsedBoard.items.length, 1);
    assert.equal(parsedBoard.items[0].canonicalId, 'r2-top-game');
    assert.deepEqual(parsedBoard.items[0].tags.art_style, ['cute-2d']);
    assert.deepEqual(parsedBoard.items[0].tags.view_control, ['portrait-onehand']);
    assert.deepEqual(parsedBoard.items[0].tags.viral_hook, ['asmr-satisfaction']);
    assert.deepEqual(parsedBoard.items[0].tags.build_complexity, ['light']);
    assert.equal(Object.keys(parsedBoard.items[0].tags).length, 11);
    assert.equal(boardFetchCalls, 1);

    // Second call hits the 5-minute TTL cache without re-fetching.
    const cachedBoard = await loadTrendBoardFeed();
    assert.equal(cachedBoard.items.length, 1);
    assert.equal(boardFetchCalls, 1);

    // Unreachable trend-board URL negative-caches cleanly and returns an empty catalog.
    runtimeEnv.set('trendBoardUrl', 'https://trend-board-down.invalid/live.json');
    let failCalls = 0;
    globalThis.fetch = (async () => {
      failCalls += 1;
      throw new Error('offline');
    }) as typeof fetch;
    const failedFirst = await loadTrendBoardFeed();
    const failedSecond = await loadTrendBoardFeed();
    assert.equal(failCalls, 1);
    assert.deepEqual(failedFirst.items, []);
    assert.deepEqual(failedSecond.items, []);
  } finally {
    globalThis.fetch = originalFetch;
    if (prevBoardUrl === undefined) runtimeEnv.set('trendBoardUrl', undefined);
    else runtimeEnv.set('trendBoardUrl', prevBoardUrl);
    if (prevTrendsUrl === undefined) runtimeEnv.set('marketTrendsUrl', undefined);
    else runtimeEnv.set('marketTrendsUrl', prevTrendsUrl);
    if (prevOffline === undefined) runtimeEnv.set('feedsOffline', undefined);
    else runtimeEnv.set('feedsOffline', prevOffline);
  }
}));

test('inspectPublishPortability catches dynamic asset concatenation, startsWith("/") guards, and hidden DOM <img> canvas sprites', () => {
  // 1. Dynamic /motion-api/assets/ concatenation -> error diagnostic
  const concatRes = inspectPublishPortability(
    new Map([['client.js', 'const u = `/motion-api/assets/${id}/versions/${ver}/media`;']]),
    '<!doctype html><canvas id="c"></canvas>',
  );
  assert.equal(concatRes.diagnostics.length, 1);
  assert.match(concatRes.diagnostics[0].message, /Dynamic concatenation/);

  // 2. Prefix guard startsWith('/') on asset URL -> warning
  const prefixRes = inspectPublishPortability(
    new Map([['client.js', 'const ASSETS={bg:"/motion-api/assets/a/versions/b/media"}; function load(src){ const i=new Image(); if(src.startsWith("/")) i.src=src; return i; }']]),
    '<!doctype html><canvas id="c"></canvas>',
  );
  assert.equal(prefixRes.diagnostics.length, 0);
  assert.equal(prefixRes.warnings.length, 1);
  assert.match(prefixRes.warnings[0], /startsWith\('\/'\)/);

  // 3. Hidden DOM <img> reused for canvas drawImage (including inside full <html><body><main> nesting) -> warning; attribute values containing "hidden" do NOT false-flag
  const hiddenImgRes = inspectPublishPortability(
    new Map([['client.js', 'const pup = document.getElementById("mascot"); pup.src = assets.pup; ctx.drawImage(pup, 0, 0);']]),
    '<!doctype html><html><head><title>t</title></head><body><main><canvas id="board"></canvas><div id="end" hidden><div class="inner"><img id="mascot" alt=""></div></div></main></body></html>',
  );
  assert.equal(hiddenImgRes.diagnostics.length, 0);
  assert.equal(hiddenImgRes.warnings.length, 1);
  assert.match(hiddenImgRes.warnings[0], /hidden DOM <img id="mascot">/);

  const visibleClassImgRes = inspectPublishPortability(
    new Map([['client.js', 'const logo = document.getElementById("logo"); ctx.drawImage(logo, 0, 0);']]),
    '<!doctype html><html><body><canvas id="board"></canvas><div class="hidden-xs" data-state="hidden"><img class="hidden-sm" alt="hidden badge" id="logo"></div></body></html>',
  );
  assert.equal(visibleClassImgRes.diagnostics.length, 0);
  assert.equal(visibleClassImgRes.warnings.length, 0);

  // 4. Form submit handler / non-dialog submit button (explicit or implicit) -> diagnostic; <form method="dialog"> / method=dialog allowed consistently
  const formRes = inspectPublishPortability(
    new Map([['client.js', 'document.addEventListener("submit", e => { e.preventDefault(); start(); });']]),
    '<!doctype html><form id="seed"><button id="start" type="submit">Start</button></form>',
  );
  assert.equal(formRes.diagnostics.length, 2);
  assert.match(formRes.diagnostics[0].message, /allow-forms/);
  assert.match(formRes.diagnostics[1].message, /allow-forms/);

  const implicitSubmitRes = inspectPublishPortability(
    new Map([['client.js', 'console.log("ok");']]),
    '<!doctype html><form id="seed"><button id="start">Start</button></form>',
  );
  assert.equal(implicitSubmitRes.diagnostics.length, 1);
  assert.match(implicitSubmitRes.diagnostics[0].message, /allow-forms/);

  const dialogFormRes = inspectPublishPortability(
    new Map([['client.js', 'document.querySelector("#start").addEventListener("click", () => start());']]),
    '<!doctype html><form id="inert"><button type="button">No-op</button></form><dialog><form method="dialog"><button type="submit">Close</button></form></dialog><button id="start" type="button">Start</button>',
  );
  assert.equal(dialogFormRes.diagnostics.length, 0);

  const unquotedDialogSubmitRes = inspectPublishPortability(
    new Map([['client.js', 'document.querySelector("form").addEventListener("submit", () => logClose());']]),
    '<!doctype html><dialog><form method=dialog onsubmit="void 0"><button type=submit>Close</button></form></dialog>',
  );
  assert.equal(unquotedDialogSubmitRes.diagnostics.length, 0);

  // 5. Clean literal URL + if (url) + offscreen new Image() -> 0 errors, 0 warnings
  const cleanRes = inspectPublishPortability(
    new Map([['client.js', 'const ASSETS={bg:"/motion-api/assets/a/versions/b/media"}; const img=new Image(); if(ASSETS.bg) img.src=ASSETS.bg; ctx.drawImage(img,0,0);']]),
    '<!doctype html><canvas id="board"></canvas>',
  );
  assert.equal(cleanRes.diagnostics.length, 0);
  assert.equal(cleanRes.warnings.length, 0);
});

test('validate surfaces cloud-publish portability hazards as warnings without blocking local publish', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'openmotion-portability-local-'));
  try {
    const games = new GameProjects(dir);
    const { game } = await games.create({ prompt: 'Local form test', genre: 'casual', style: 'pixel', setting: 'modern', multiplayer: false });
    await games.write(game.id, [
      { path: 'index.html', content: '<!doctype html><canvas id="c"></canvas><form id="f"><button type="submit">Go</button></form><script type="module" src="./client.js"></script>' },
      { path: 'client.js', content: 'document.getElementById("f").addEventListener("submit", e => e.preventDefault());' },
    ]);
    const validation = await games.validate(game.id);
    assert.equal(validation.passed, true);
    assert.ok(validation.warnings.some(w => /Cloud-publish portability warning in index\.html:.*allow-forms/.test(w)));
    assert.ok(validation.warnings.some(w => /Cloud-publish portability warning in client\.js:.*allow-forms/.test(w)));
    const published = await games.publish(game.id);
    assert.equal(published.game.status, 'published');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('writing non-playable auxiliary files preserves ready/published status and pristine template copy flag', () => fixture(async service => {
  const { game } = await service.create({
    prompt: 'Arcade rhythm tapper',
    genre: 'casual',
    style: 'pixel',
    setting: 'retro',
    multiplayer: false,
  });
  await service.status(game.id, 'ready');

  // Writing WeChat/OpenPaaS port and design/playtest auxiliary files on a ready game must not downgrade it to building.
  await service.write(game.id, [
    { path: 'wechat-minigame/game.js', content: 'console.log("wx");' },
    { path: 'wechat-minigame/port-report.json', content: '{"smokeTest":"passed"}' },
    { path: 'openpaas-minigame/main.js', content: 'require("./openpaas-ads-bridge.js"); sud.createCanvas();' },
    { path: 'openpaas-minigame/port-report.json', content: '{"smokeTest":"passed"}' },
    { path: 'design/notes.md', content: '# Notes' },
    { path: 'assets/playtests/summary.json', content: '{"ok":true}' },
    { path: 'assets-raw/brief.txt', content: 'brief' },
  ]);
  assert.equal((await service.get(game.id)).status, 'ready');

  // Same for a published game: canonical lowercase auxiliary writes preserve published status.
  await service.publish(game.id);
  assert.equal((await service.get(game.id)).status, 'published');
  await service.write(game.id, [
    { path: 'wechat-minigame/game.json', content: '{"deviceOrientation":"portrait"}' },
    { path: 'openpaas-minigame/game-core.js', content: 'exports.boot = function () {};' },
  ]);
  assert.equal((await service.get(game.id)).status, 'published');

  // Web/offline exportZip must exclude openpaas-minigame/ port files.
  const exported = await service.exportZip(game.id);
  assert.equal(exported.data.includes(Buffer.from('openpaas-minigame/main.js')), false);
  assert.equal(exported.data.includes(Buffer.from('openpaas-minigame/game-core.js')), false);

  // Private local publish records under publish/ cannot be written via writeSourceFiles.
  await assert.rejects(
    service.write(game.id, [{ path: 'publish/wechat.json', content: '{"appid":"wx1234567890abcdef"}' }]),
    /Only game text source may be written/,
  );
  assert.equal((await service.get(game.id)).status, 'published');

  // Non-canonical case variants (which create distinct directories on case-sensitive Linux filesystems) still downgrade status.
  await service.write(game.id, [
    { path: 'WECHAT-MINIGAME/Helper.js', content: 'export const ok = true;' },
  ]);
  assert.equal((await service.get(game.id)).status, 'building');
  await service.status(game.id, 'ready');
  await service.publish(game.id);

  // A prefix-lookalike directory outside the auxiliary allowlist still downgrades status to building.
  await service.write(game.id, [
    { path: 'wechat-minigame-extra/helper.js', content: 'export const x = 1;' },
  ]);
  assert.equal((await service.get(game.id)).status, 'building');

  // A mixed batch containing both auxiliary and playable files still downgrades status to building.
  await service.status(game.id, 'ready');
  await service.write(game.id, [
    { path: 'wechat-minigame/game.js', content: 'console.log("wx2");' },
    { path: 'index.html', content: '<!doctype html><title>Updated</title>' },
  ]);
  assert.equal((await service.get(game.id)).status, 'building');

  // Auxiliary writes on a pristine built-in template copy keep pristineTemplateCopy intact, while playable edits clear it.
  const templateDir = path.join(service.templates, 'aux-pristine-tpl');
  await mkdir(templateDir, { recursive: true });
  await writeFile(path.join(templateDir, 'game.json'), JSON.stringify({
    ...game,
    id: 'aux-pristine-tpl',
    title: 'Pristine Template',
    status: 'ready',
    source: 'template',
    cover: null,
  }));
  await writeFile(path.join(templateDir, 'index.html'), '<!doctype html><title>Pristine</title>');
  const remixed = await service.remix('aux-pristine-tpl');
  assert.match((await service.handoff(remixed.game.id)).agentInstruction, /deliver immediately with zero rebuild/);

  await service.write(remixed.game.id, [
    { path: 'wechat-minigame/game.js', content: 'console.log("wx");' },
  ]);
  assert.match((await service.handoff(remixed.game.id)).agentInstruction, /deliver immediately with zero rebuild/);

  // Delivering the untouched draft copy as-is promotes it to ready without moving updatedAt (the Share hand reads it).
  const draftCopy = await service.remix('aux-pristine-tpl');
  assert.equal(draftCopy.game.status, 'draft');
  await new Promise(resolve => setTimeout(resolve, 5));
  const delivered = await service.status(draftCopy.game.id, 'ready');
  assert.equal(delivered.status, 'ready');
  assert.equal(delivered.updatedAt, draftCopy.game.updatedAt);

  await service.write(remixed.game.id, [
    { path: 'index.html', content: '<!doctype html><title>Edited</title>' },
  ]);
  assert.doesNotMatch((await service.handoff(remixed.game.id)).agentInstruction, /deliver immediately with zero rebuild/);
}));

test('re-confirming the current status keeps updatedAt, a real status change moves it', () => fixture(async service => {
  const { game } = await service.create(brief);
  const ready = await service.status(game.id, 'ready');
  await new Promise(resolve => setTimeout(resolve, 5));
  const again = await service.status(game.id, 'ready');
  assert.equal(again.status, 'ready');
  assert.equal(again.updatedAt, ready.updatedAt);
  await new Promise(resolve => setTimeout(resolve, 5));
  const building = await service.status(game.id, 'building');
  assert.notEqual(building.updatedAt, ready.updatedAt);
}));

test('gameHttp returns sandboxed opengame:startup failure HTML instead of raw JSON when game is missing for gameStartup=1 (OPEND-6589)', () => fixture(async (_service, workspace) => {
  let status = 0;
  let headers: Record<string, string> = {};
  let body = '';
  const handled = await gameHttp(
    { method: 'GET', headers: {} } as any,
    {
      writeHead(code: number, values: Record<string, string>) {
        status = code;
        headers = values;
      },
      end(chunk: unknown) {
        body = String(chunk ?? '');
      },
    } as any,
    new URL('/motion-api/games/nonexistent-game-id/play/index.html?gameStartup=1', 'http://localhost'),
    workspace,
    async () => ({}),
  );
  assert.equal(handled, true);
  assert.equal(status, 404);
  assert.match(headers['Content-Type'] ?? '', /text\/html/i);
  assert.ok(body.includes("type:'opengame:startup',state:'failed'"));
  assert.ok(!body.includes('"Game not found"'));
}));

test('gameHttp keeps an invalid revision request inside the sandboxed startup shell for gameStartup=1 (OPEND-6589, OPEND-6569)', () => fixture(async (service, workspace) => {
  const request = async (path: string) => {
    let status = 0;
    let headers: Record<string, string> = {};
    let body = '';
    const handled = await gameHttp(
      { method: 'GET', headers: {} } as any,
      {
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          headers = values;
        },
        end(chunk: unknown) {
          body = String(chunk ?? '');
        },
      } as any,
      new URL(path, 'http://localhost'),
      workspace,
      async () => ({}),
    );
    return { handled, status, headers, body };
  };

  const { game } = await service.create(brief);
  await service.write(game.id, [{ path: 'index.html', content: '<!doctype html><html><body><canvas id="GameCanvas"></canvas></body></html>' }]);
  const invalidRevision = 'r'.repeat(200);

  // Revision pinning (OPEND-6569) must not surface raw JSON inside the Studio startup iframe.
  const startup = await request(`/motion-api/games/${game.id}/play/index.html?gameStartup=1&revision=${invalidRevision}`);
  assert.equal(startup.handled, true);
  assert.equal(startup.status, 400);
  assert.match(startup.headers['Content-Type'] ?? '', /text\/html/i);
  assert.ok(startup.body.includes("type:'opengame:startup',state:'failed'"));
  assert.ok(!startup.body.includes('Invalid revision parameter'));

  // Non-entry requests keep the existing JSON contract.
  const plain = await request(`/motion-api/games/${game.id}/play/index.html?revision=${invalidRevision}`);
  assert.equal(plain.handled, true);
  assert.equal(plain.status, 400);
  assert.match(plain.headers['Content-Type'] ?? '', /application\/json/i);
  assert.equal(JSON.parse(plain.body).error, 'Invalid revision parameter');
}));

test('gameHttp keeps invalid templatePublicationId inside the sandboxed startup shell for gameStartup=1 (OPEND-6589)', () => fixture(async (_service, workspace) => {
  const request = async (path: string) => {
    let status = 0;
    let headers: Record<string, string> = {};
    let body = '';
    const handled = await gameHttp(
      { method: 'GET', headers: {} } as any,
      {
        writeHead(code: number, values: Record<string, string>) {
          status = code;
          headers = values;
        },
        end(chunk: unknown) {
          body = String(chunk ?? '');
        },
      } as any,
      new URL(path, 'http://localhost'),
      workspace,
      async () => ({}),
    );
    return { handled, status, headers, body };
  };

  // An invalid publication on the Studio entry must fail through the sandboxed startup HTML, not raw JSON.
  const startup = await request('/motion-api/games/any-game-id/play/index.html?gameStartup=1&templatePublicationId=not-a-publication');
  assert.equal(startup.handled, true);
  assert.equal(startup.status, 400);
  assert.match(startup.headers['Content-Type'] ?? '', /text\/html/i);
  assert.ok(startup.body.includes("type:'opengame:startup',state:'failed'"));
  assert.ok(!startup.body.includes('Invalid templatePublicationId'));

  // Non-entry requests keep the existing JSON contract.
  const plain = await request('/motion-api/games/any-game-id/play/index.html?templatePublicationId=not-a-publication');
  assert.equal(plain.handled, true);
  assert.equal(plain.status, 400);
  assert.match(plain.headers['Content-Type'] ?? '', /application\/json/i);
  assert.equal(JSON.parse(plain.body).error, 'Invalid templatePublicationId');
}));
