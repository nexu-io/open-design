import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { GameProjects } from '../game-projects.ts';

async function withWorkspace(fn: (workspace: string, service: GameProjects) => Promise<void>) {
  const workspace = await mkdtemp(path.join(os.tmpdir(), 'openmotion-3d-vendor-kits-'));
  try {
    const service = new GameProjects(workspace);
    await fn(workspace, service);
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
}

test('VfxKit runs pooled particles, beams, and trail ribbons headlessly against vendored Three.js', async () => {
  const THREE = await import('../templates/game-kits/vendor/three.module.min.js');
  const {
    createVfxDirector,
    VfxPreset,
    BeamEffect,
    TrailRibbon,
  } = await import('../templates/game-kits/vendor/VfxKit.js');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
  camera.position.set(0, 2, 6);
  camera.updateMatrixWorld(true);

  const director = createVfxDirector({ presets: VfxPreset });
  scene.add(director.container);
  assert.equal(director.container.parent, scene, 'VfxDirector container must be attached to the scene graph');
  assert.ok(director.container.children.length > 0, 'Registered VFX systems must be mounted inside director.container');
  director.play('BLOCK_SPARK', { position: [0, 1, 0], count: 16 });
  director.play('SMOKE_PLUME', { position: [1, 0.5, 0], count: 8 });
  director.update(0.05, camera);

  const state = director.getState();
  const sparks = state.systems.find((s: { name: string }) => s.name === 'BLOCK_SPARK');
  const smoke = state.systems.find((s: { name: string }) => s.name === 'SMOKE_PLUME');
  assert.ok(sparks && sparks.activeCount > 0, 'BLOCK_SPARK preset should emit live particles');
  assert.ok(smoke && smoke.activeCount > 0, 'SMOKE_PLUME preset should emit live particles');
  assert.ok(state.activeParticles > 0);

  // Step beyond particle lifetimes and verify particles expire cleanly without leaking.
  for (let i = 0; i < 60; i += 1) director.update(0.1, camera);
  assert.equal(director.getState().activeParticles, 0);

  const beam = new BeamEffect({ capacity: 4 });
  scene.add(beam.object3D);
  beam.fire(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 1, -10), { lifetime: 0.2 });
  beam.update(0.05);
  assert.equal(beam.getState().activeCount, 1);
  beam.update(0.25);
  assert.equal(beam.getState().activeCount, 0);
  beam.dispose();

  const trail = new TrailRibbon({ segments: 12, width: 0.25 });
  assert.equal(trail.segments, 12, 'TrailRibbon must apply the segments option');
  scene.add(trail.object3D);
  trail.reset(new THREE.Vector3(0, 1, 0));
  trail.push(new THREE.Vector3(0.5, 1.1, -0.5), camera);
  trail.push(new THREE.Vector3(1.0, 1.2, -1.0), camera);
  assert.equal(trail.object3D.visible, true);
  trail.dispose();

  director.dispose();

  const source = await readFile(path.resolve('templates/game-kits/vendor/VfxKit.js'), 'utf8');
  assert.doesNotMatch(source, /pow\(clamp\(1\.0 - radius, 0\.0/, 'GLSL pow() base must be guarded against zero');
});

test('CollisionProbe resolves ground sampling, sphere-sweep blocking, wall sliding, and entity IDs', async () => {
  const THREE = await import('../templates/game-kits/vendor/three.module.min.js');
  const { CollisionProbe, resolveEntityId } = await import('../templates/game-kits/vendor/CollisionProbe.js');

  const floor = new THREE.Mesh(new THREE.BoxGeometry(20, 1, 20), new THREE.MeshBasicMaterial());
  floor.position.set(0, -0.5, 0);
  floor.userData = { entityId: 'arena_floor' };
  floor.updateMatrixWorld(true);

  const wall = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 1), new THREE.MeshBasicMaterial());
  wall.position.set(0, 2, -2.5);
  wall.userData = { game: { entityId: 'north_wall' } };
  wall.updateMatrixWorld(true);

  const child = new THREE.Object3D();
  wall.add(child);
  assert.equal(resolveEntityId(floor), 'arena_floor');
  assert.equal(resolveEntityId(child), 'north_wall');

  const probe = new CollisionProbe({ targets: [floor, wall], radius: 0.4 });
  const ground = probe.sampleGround(new THREE.Vector3(0, 1.5, 0));
  assert.equal(ground.hit, true, 'Expected ground hit beneath character');
  assert.ok(Math.abs(ground.height - 0) < 1e-3, `Expected ground at y=0, got ${ground.height}`);

  // Diagonal push into the north wall should block Z penetration while sliding along X.
  const startPos = new THREE.Vector3(0, 0.5, -1.2);
  const moved = probe.resolveMove(startPos, new THREE.Vector3(1.0, 0, -2.0));
  const endPos = startPos.clone().add(moved.move);
  assert.equal(moved.blocked, true, 'Expected wall collision to block full Z displacement');
  assert.ok(endPos.z >= -1.65, `Character penetrated wall: z=${endPos.z}`);
  assert.ok(endPos.x > 0.5, `Expected tangential slide along +X, got x=${endPos.x}`);

  const hit = probe.hitscan(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
  assert.ok(hit && hit.entityId === 'north_wall', 'Hitscan should resolve north_wall entityId');
});

test('GameFeel FeedbackController and CameraRig handle impulses, reduced motion, pause clear, and occlusion', async () => {
  const THREE = await import('../templates/game-kits/vendor/three.module.min.js');
  const { FeedbackController, CameraRig } = await import('../templates/game-kits/vendor/GameFeel.js');

  const feedback = new FeedbackController({
    window: undefined,
    document: undefined,
    navigator: undefined,
    media: undefined,
    reducedMotion: false,
  });
  assert.equal(feedback.trigger({ strength: 0.2, duration: 0.2, fovKick: 3 }), true);
  const active = feedback.update(0.05);
  assert.ok(active.offset.length() > 0 && active.fovKick > 0, 'Active impulse should produce non-zero offset and FOV kick');

  // Suspending/pausing clears impulse immediately so no residual camera offset freezes on screen.
  feedback.setSuspended(true);
  const paused = feedback.update(0.016);
  assert.equal(paused.offset.length(), 0);
  assert.equal(paused.fovKick, 0);

  // Reduced motion suppresses camera shake and FOV kick.
  feedback.setSuspended(false);
  feedback.setPreferences({ reducedMotion: true });
  feedback.trigger({ strength: 0.25, duration: 0.2, fovKick: 4 });
  const reduced = feedback.update(0.05);
  assert.equal(reduced.offset.length(), 0);
  assert.equal(reduced.fovKick, 0);
  feedback.dispose();

  const camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 100);
  const blocker = new THREE.Mesh(new THREE.BoxGeometry(6, 4, 0.5), new THREE.MeshBasicMaterial());
  blocker.position.set(0, 2, 3);
  blocker.updateMatrixWorld(true);

  const rig = new CameraRig(camera, {
    offset: new THREE.Vector3(0, 2, 7),
    focusOffset: new THREE.Vector3(0, 1.5, 0),
    occlusionTargets: [blocker],
    clearance: 0.3,
  });
  rig.update(0.016, new THREE.Vector3(0, 0, 0), { cut: true });
  assert.ok(camera.position.z < 3.0, `Expected occlusion pull-in before z=3 wall, got z=${camera.position.z}`);

  // Clearing transient impulse resets FOV back to base framing.
  rig.update(0.016, new THREE.Vector3(0, 0, 0), { cut: true, fovKick: 4 });
  assert.ok(camera.fov > 55);
  rig.clear();
  assert.ok(Math.abs(camera.fov - 55) < 1e-6);
});

test('VisualKit provides zero-addon PBR presets, rounded boxes, GLB orientation, sky, and analytic water', async () => {
  const THREE = await import('../templates/game-kits/vendor/three.module.min.js');
  const {
    MaterialPreset,
    ForwardAxis,
    createMaterial,
    createRoundedBox,
    fitToHeight,
    groundObject,
    orientModel,
    prepareModel,
    createSkyGradient,
    createWaterSurface,
    createDistantRange,
    createCloudLayer,
  } = await import('../templates/game-kits/vendor/VisualKit.js');

  const metal = createMaterial(MaterialPreset.METAL, { color: 0xd0d8e0 });
  assert.equal(metal.metalness, 1);
  const painted = createMaterial(MaterialPreset.PAINTED_METAL, { color: 0xc03020 });
  assert.equal(painted.metalness, 0);
  assert.equal(painted.clearcoat, 1);

  // Rounded box works with zero external addon imports and produces valid beveled vertices/normals.
  const crate = createRoundedBox({ width: 2, height: 1, depth: 1.5, radius: 0.12, segments: 2 });
  const pos = crate.geometry.attributes.position;
  assert.ok(pos.count > 24, 'Beveled box should be tessellated');
  for (let i = 0; i < pos.count; i += 1) {
    assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)));
  }

  // Normalization & orientation helpers scale, ground, and rotate +Z models to -Z forward.
  const prop = new THREE.Mesh(new THREE.BoxGeometry(2, 4, 2), metal);
  prop.position.set(0, 3, 0);
  fitToHeight(prop, 1.8);
  groundObject(prop);
  const box = new THREE.Box3().setFromObject(prop);
  assert.ok(Math.abs(box.min.y) < 1e-4, `Expected grounded minY=0, got ${box.min.y}`);
  assert.ok(Math.abs((box.max.y - box.min.y) - 1.8) < 1e-4);

  const actor = new THREE.Group();
  actor.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), metal));
  orientModel(actor, { forwardAxis: ForwardAxis.POSITIVE_Z });
  assert.ok(Math.abs(Math.abs(actor.rotation.y) - Math.PI) < 1e-5);

  const prepared = prepareModel(new THREE.Mesh(new THREE.BoxGeometry(1, 3, 1), metal), {
    height: 2.0,
    ground: true,
    forwardAxis: ForwardAxis.POSITIVE_X,
  });
  const pBox = new THREE.Box3().setFromObject(prepared);
  assert.ok(Math.abs((pBox.max.y - pBox.min.y) - 2.0) < 1e-4);
  assert.ok(Math.abs(pBox.min.y) < 1e-4);

  const sky = createSkyGradient();
  assert.ok(sky.isMesh);
  const water = createWaterSurface({ size: [40, 40], quality: 'low', reflection: true });
  water.userData.addRipple(0, 0, 0.3);
  water.userData.update(0.05);
  assert.ok(Number.isFinite(water.userData.sampleHeight(0, 0)));
  const buoyancy = water.userData.computeBuoyancy({ centerOfMass: [0, -0.5, 0], velocity: [0, 0, 0] });
  assert.ok(buoyancy.force.y > 0, 'Submerged body should experience upward buoyancy force');
  water.userData.dispose();

  const horizon = createDistantRange();
  assert.ok(horizon.isMesh);
  const clouds = createCloudLayer({ count: 6 });
  assert.ok(clouds.isGroup);

  const source = await readFile(path.resolve('templates/game-kits/vendor/VisualKit.js'), 'utf8');
  assert.doesNotMatch(source, /^\s*import\b.*three\/addons\//m, 'VisualKit must not import external three/addons paths');
  assert.doesNotMatch(source, /pow\(clamp\(height, 0\.0,/, 'GLSL pow() bases in VisualKit must be guarded against zero');
});

test('VisualKit applySemanticPalette and prepareModel(palette) restyle semantic slots without mutating shared materials', async () => {
  const THREE = await import('../templates/game-kits/vendor/three.module.min.js');
  const { prepareModel, applySemanticPalette } = await import('../templates/game-kits/vendor/VisualKit.js');

  const sharedPrimary = new THREE.MeshStandardMaterial({ name: 'primary', color: 0xffffff, roughness: 0.5, metalness: 0.1 });
  const sharedEmissive = new THREE.MeshStandardMaterial({ name: 'emissive', color: 0x00ffff, roughness: 0.2 });
  const untouched = new THREE.MeshStandardMaterial({ name: 'trim', color: 0xd4af37, metalness: 0.85 });

  const makeProp = () => {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), sharedPrimary));
    group.add(new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.4, 0.4), sharedEmissive));
    group.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), untouched));
    return group;
  };

  const propA = prepareModel(makeProp(), {
    height: 2,
    ground: true,
    palette: {
      primary: { color: 0x1e293b, roughness: 0.25, metalness: 0.7 },
      emissive: 0xf43f5e,
    },
  });
  const propB = applySemanticPalette(makeProp(), {
    primary: 0x10b981,
    emissive: { color: 0x38bdf8, emissiveIntensity: 1.8 },
  });

  const aPrimary = (propA.children[0] as any).material;
  const aEmissive = (propA.children[1] as any).material;
  const aTrim = (propA.children[2] as any).material;
  const bPrimary = (propB.children[0] as any).material;
  const bEmissive = (propB.children[1] as any).material;

  assert.notEqual(aPrimary, sharedPrimary, 'Matched materials must be cloned');
  assert.notEqual(aPrimary, bPrimary, 'Separate instances must not share cloned materials');
  assert.equal(aTrim, untouched, 'Unmentioned slots keep their original material');
  assert.equal(aPrimary.color.getHex(), 0x1e293b);
  assert.equal(aPrimary.roughness, 0.25);
  assert.equal(aPrimary.metalness, 0.7);
  assert.equal(aEmissive.color.getHex(), 0xf43f5e);
  assert.equal(aEmissive.emissive.getHex(), 0xf43f5e);
  assert.equal(aEmissive.emissiveIntensity, 1.2);
  assert.equal(bPrimary.color.getHex(), 0x10b981);
  assert.equal(bEmissive.emissiveIntensity, 1.8);
  assert.equal(sharedPrimary.color.getHex(), 0xffffff, 'Original shared material must remain unmutated');
});

test('style: "3d" game scaffolding copies all 3D vendor kits and validate accepts their imports', () =>
  withWorkspace(async (_workspace, service) => {
    const { game } = await service.create({
      prompt: '3D arena boss action game with particles and terrain collision',
      genre: 'shooter',
      style: '3d',
      setting: null,
      multiplayer: false,
    });

    for (const rel of [
      'vendor/VfxKit.js',
      'vendor/CollisionProbe.js',
      'vendor/GameFeel.js',
      'vendor/VisualKit.js',
      'vendor/LICENSE-GameFactory-3A.txt',
      'vendor/NOTICE-GameFactory-3A.md',
    ]) {
      const content = await readFile(path.join(service.root, game.id, rel), 'utf8');
      assert.ok(content.length > 0, `Expected scaffolded ${rel}`);
    }

    await service.write(game.id, [
      { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./client.js"></script>' },
      {
        path: 'client.js',
        content: `
import { createVfxDirector, VfxPreset } from './vendor/VfxKit.js';
import { CollisionProbe } from './vendor/CollisionProbe.js';
import { FeedbackController, CameraRig } from './vendor/GameFeel.js';
import { createMaterial, MaterialPreset, prepareModel } from './vendor/VisualKit.js';
export { createVfxDirector, VfxPreset, CollisionProbe, FeedbackController, CameraRig, createMaterial, MaterialPreset, prepareModel };`,
      },
    ]);

    const validation = await service.validate(game.id);
    assert.equal(validation.passed, true, JSON.stringify(validation.diagnostics));
    assert.equal(validation.diagnostics.length, 0);
  }));

test('validate triggers 3D kinematics advisories when a non-3d game imports any vendor/*.js kit', () =>
  withWorkspace(async (_workspace, service) => {
    const visualKitSource = await readFile(path.resolve('templates/game-kits/vendor/VisualKit.js'), 'utf8');
    const createClientWithSnap = (vendorImport: string) => `
import * as kit from '${vendorImport}';
export function updateBones(sk, rest) {
  sk['mixamorig:RightArm'].quaternion.copy(rest['mixamorig:RightArm']);
  return kit;
}`;

    const visualOnly = await service.create({
      prompt: 'Minimal arena prototype',
      genre: 'shooter',
      style: null,
      setting: null,
      multiplayer: false,
    });
    assert.notEqual(visualOnly.game.style, '3d');
    await service.write(visualOnly.game.id, [
      { path: 'vendor/VisualKit.js', content: visualKitSource },
      { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./client.js"></script>' },
      { path: 'client.js', content: createClientWithSnap('./vendor/VisualKit.js') },
    ]);
    const visualValidation = await service.validate(visualOnly.game.id);
    assert.equal(visualValidation.passed, true, JSON.stringify(visualValidation.diagnostics));
    assert.ok(
      visualValidation.warnings.some((warning) => /3D kinematics risk in client\.js:.*quaternion\.copy/i.test(warning)),
      `Expected 3D kinematics warning when importing only vendor/VisualKit.js, got: ${JSON.stringify(visualValidation.warnings)}`,
    );

    const customKit = await service.create({
      prompt: 'Minimal arena prototype with future vendor helper',
      genre: 'shooter',
      style: null,
      setting: null,
      multiplayer: false,
    });
    assert.notEqual(customKit.game.style, '3d');
    await service.write(customKit.game.id, [
      { path: 'vendor/FutureKit.js', content: 'export const version = 1;\n' },
      { path: 'index.html', content: '<!doctype html><canvas id="game"></canvas><script type="module" src="./client.js"></script>' },
      { path: 'client.js', content: createClientWithSnap('./vendor/FutureKit.js') },
    ]);
    const customValidation = await service.validate(customKit.game.id);
    assert.equal(customValidation.passed, true, JSON.stringify(customValidation.diagnostics));
    assert.ok(
      customValidation.warnings.some((warning) => /3D kinematics risk in client\.js:.*quaternion\.copy/i.test(warning)),
      `Expected 3D kinematics warning when importing a generic vendor/*.js kit, got: ${JSON.stringify(customValidation.warnings)}`,
    );
  }));
