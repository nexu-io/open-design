import * as THREE from '../vendor/three.module.min.js';
import { TUNING } from './config.js';
import { radialTexture, randomGenerator } from './scene-utils.js';

const SIDES = [-1, 1];
const SKID_CAPACITY = 1600;
const EMPTY = new THREE.Matrix4().makeScale(0, 0, 0);

export function createEffects(scene) {
  const random = randomGenerator(1127);
  const smokeMap = radialTexture([[0, '#fffdf7e6'], [0.37, '#fff3e8b5'], [0.70, '#f6e3dd57'], [1, '#f6e3dd00']]);
  const puffs = Array.from({ length: 96 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: smokeMap, color: '#fff3e9', opacity: 0, depthWrite: false,
    }));
    scene.add(sprite);
    return { item: sprite, life: 0, duration: 0, size: 0, velocity: new THREE.Vector3() };
  });
  const sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({
    color: '#ffd079', toneMapped: false,
  }), 92);
  const flecks = Array.from({ length: sparks.count }, () => ({
    life: 0, point: new THREE.Vector3(), velocity: new THREE.Vector3(),
  }));
  const skid = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.19, 1),
    new THREE.MeshBasicMaterial({ color: '#120e17', transparent: true, opacity: 0.74, depthWrite: false }), SKID_CAPACITY);
  sparks.frustumCulled = skid.frustumCulled = false;
  sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  skid.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(sparks, skid);
  const dummy = new THREE.Object3D();
  const tire = new THREE.Vector3();
  const previous = SIDES.map(() => new THREE.Vector3());
  const snapped = new THREE.Vector3();
  const target = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const normal = new THREE.Vector3();
  let linked = false;
  let puffIndex = 0;
  let sparkIndex = 0;
  let skidIndex = 0;
  let interval = 0;
  let crashAge = 0;

  function reset() {
    for (const puff of puffs) {
      puff.life = 0;
      puff.item.visible = false;
    }
    for (const fleck of flecks) fleck.life = 0;
    for (let i = 0; i < sparks.count; i += 1) sparks.setMatrixAt(i, EMPTY);
    sparks.instanceMatrix.needsUpdate = true;
    skid.count = 0;
    interval = crashAge = puffIndex = sparkIndex = skidIndex = 0;
    linked = false;
  }

  function emitPuff(point, heading) {
    for (let i = 0; i < 2; i += 1) {
      const puff = puffs[puffIndex++ % puffs.length];
      puff.life = puff.duration = 0.65 + random() * 0.42;
      puff.size = 0.55 + random() * 0.32;
      puff.item.material.rotation = random() * 6.28;
      puff.item.position.copy(point);
      puff.item.position.y += 0.16 + random() * 0.25;
      puff.item.position.x += (random() - 0.5) * 0.31;
      puff.velocity.set(-Math.sin(heading) * 3 + (random() - 0.5) * 2.2,
        0.79 + random() * 0.85, Math.cos(heading) * 3 + (random() - 0.5) * 2.2);
    }
  }

  function emitSparks(point, heading, count, force) {
    for (let i = 0; i < count; i += 1) {
      const fleck = flecks[sparkIndex++ % flecks.length];
      fleck.point.copy(point);
      fleck.life = 0.16 + random() * 0.39;
      fleck.velocity.set(-Math.sin(heading) * force + (random() - 0.5) * force,
        random() * force * 0.62, Math.cos(heading) * force + (random() - 0.5) * force);
    }
  }

  function laySkid(run, point, last) {
    const center = run.track.sample(run.distance);
    const dx = point.x - center.x;
    const dz = point.z - center.z;
    const lateral = dx * Math.cos(center.heading) + dz * Math.sin(center.heading);
    const distance = run.distance + dx * Math.sin(center.heading) - dz * Math.cos(center.heading);
    const ground = run.track.sample(distance, lateral);
    snapped.set(ground.x, ground.y + 0.025, ground.z);
    if (linked) {
      tangent.subVectors(last, snapped);
      const length = tangent.length();
      if (length > 0.04 && length < 3) {
        dummy.position.copy(snapped).lerp(last, 0.5);
        tangent.normalize();
        normal.set(-tangent.x * tangent.y, 1 - tangent.y * tangent.y, -tangent.z * tangent.y).normalize();
        dummy.up.copy(tangent);
        dummy.lookAt(target.copy(dummy.position).add(normal));
        dummy.scale.set(1, length + 0.04, 1);
        dummy.updateMatrix();
        skid.setMatrixAt(skidIndex++ % SKID_CAPACITY, dummy.matrix);
        skid.count = Math.min(skidIndex, SKID_CAPACITY);
        skid.instanceMatrix.needsUpdate = true;
      }
    }
    last.copy(snapped);
  }

  function update(dt, run, car, state) {
    interval -= dt;
    const drifting = state === 'playing' && run.drift > 0.39;
    const corner = run.track.corners[run.cornerIndex];
    const apex = corner && run.held && run.distance >= corner.start + corner.length * 0.30
      && run.distance < corner.end && run.offset * corner.direction >= TUNING.apexLine - 0.58;
    if (!drifting) linked = false;
    if (drifting && interval <= 0) {
      interval = 0.037;
      SIDES.forEach((side, i) => {
        car.localToWorld(tire.set(side * 0.94, 0.13, 1.27));
        emitPuff(tire, -car.rotation.y);
        laySkid(run, tire, previous[i]);
        if (apex && side === corner.direction) emitSparks(tire, -car.rotation.y, 3, 8);
      });
      linked = true;
    }
    if (state === 'gameover') {
      if (crashAge < 0.13) {
        car.localToWorld(tire.set(run.crashSide, 0.35, 0.45));
        emitSparks(tire, -car.rotation.y, crashAge === 0 ? 28 : 4, 15);
        if (crashAge === 0) for (let i = 0; i < 5; i += 1) emitPuff(tire, -car.rotation.y);
      }
      crashAge += dt;
    }
    for (const puff of puffs) {
      puff.life -= dt;
      puff.item.visible = puff.life > 0;
      if (!puff.item.visible) continue;
      const age = 1 - puff.life / puff.duration;
      puff.item.position.addScaledVector(puff.velocity, dt);
      puff.item.scale.set((puff.size + age * 1.22) * 1.28, puff.size + age * 1.22, 1);
      puff.item.material.opacity = (1 - age) ** 1.5 * Math.min(1, age * 9) * 0.67;
    }
    flecks.forEach((fleck, i) => {
      if (fleck.life <= 0) return;
      fleck.life -= dt;
      if (fleck.life <= 0) {
        sparks.setMatrixAt(i, EMPTY);
        return;
      }
      fleck.velocity.y -= dt * 20;
      fleck.point.addScaledVector(fleck.velocity, dt);
      dummy.position.copy(fleck.point);
      dummy.up.set(0, 1, 0);
      dummy.lookAt(tangent.copy(fleck.point).add(fleck.velocity));
      dummy.scale.set(0.047, 0.047, Math.max(0.05, fleck.life * fleck.velocity.length() * 0.12));
      dummy.updateMatrix();
      sparks.setMatrixAt(i, dummy.matrix);
    });
    sparks.instanceMatrix.needsUpdate = true;
  }

  reset();
  return { reset, update };
}
