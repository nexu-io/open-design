import * as THREE from '../vendor/three.module.min.js';
import { BLOCK_SIZE, AXES } from './block-art.js';
import { DIRECTIONS, SETTINGS } from './config.js';

const CORAL = new THREE.Color('#ff4e54');
const GOLD = new THREE.Color('#ffb135');
const smooth = THREE.MathUtils.smoothstep;

export class BlockEffects {
  constructor(scene, reduceMotion) {
    this.scene = scene;
    this.reduceMotion = reduceMotion;
    this.launches = new Map();
    this.sparks = [];
    this.sparkGeometry = new THREE.BoxGeometry(1, 1, 1);
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.72, 0.75, 64), new THREE.MeshBasicMaterial({
      color: '#ffbb3d', transparent: true, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.684, 0.785, 64), this.ring.material.clone());
    halo.material.opacity = 0.2;
    this.ring.add(halo);
    this.ring.visible = false;
    this.ring.renderOrder = 2;
    halo.renderOrder = 1;
    scene.add(this.ring);
  }

  reset() {
    this.clearHint();
    this.resetImpact();
    for (const { mesh } of this.launches.values()) this.remove(mesh);
    for (const { mesh } of this.sparks) this.remove(mesh);
    this.launches.clear();
    this.sparks.length = 0;
  }

  remove(mesh) {
    mesh.removeFromParent();
    mesh.material.dispose();
  }

  launch(block, mesh) {
    this.clearHint();
    this.resetImpact();
    this.launches.set(block.id, {
      mesh, start: mesh.position.clone(), direction: AXES[block.direction],
      color: DIRECTIONS[block.direction].light, age: 0, nextSpark: 0.13,
    });
  }

  cancelLaunch(id) {
    const launch = this.launches.get(id);
    if (launch) this.remove(launch.mesh);
    this.launches.delete(id);
  }

  resetImpact() {
    if (!this.impact) return;
    const { mesh, blocker, start } = this.impact;
    mesh.position.copy(start);
    mesh.scale.setScalar(1);
    blocker.material.emissive.setHex(0);
    this.impact = null;
  }

  bump(block, mesh, blocker) {
    this.clearHint();
    this.resetImpact();
    this.impact = {
      mesh, blocker, start: mesh.position.clone(), direction: AXES[block.direction],
      distance: mesh.position.distanceTo(blocker.position) - BLOCK_SIZE + 0.02,
      age: 0,
    };
  }

  get shake() {
    if (!this.impact || this.reduceMotion.matches) return 0;
    const time = this.impact.age - 0.08;
    return time > 0 ? Math.sin(time * 78) * Math.exp(-time * 20) * 0.045 : 0;
  }

  clearHint() {
    if (this.hint) this.hint.mesh.material.emissive.setHex(0);
    this.hint = null;
    this.ring.visible = false;
  }

  showHint(mesh) {
    this.clearHint();
    this.resetImpact();
    this.hint = { mesh, age: 0 };
    this.ring.visible = true;
  }

  moveHint(camera) {
    if (!this.hint) return;
    const { mesh, age } = this.hint;
    const pulse = this.reduceMotion.matches ? 0.55 : 0.5 + Math.sin(age * 8) * 0.5;
    this.ring.position.setFromMatrixPosition(mesh.matrixWorld);
    this.ring.quaternion.copy(camera.quaternion);
    this.ring.scale.setScalar(0.91 + pulse * 0.14);
    this.ring.material.opacity = 0.72 + pulse * 0.28;
    mesh.material.emissive.copy(GOLD).multiplyScalar(0.17 + pulse * 0.25);
  }

  spawnSpark({ mesh, direction, color }, glint) {
    const spark = new THREE.Mesh(this.sparkGeometry, new THREE.MeshBasicMaterial({
      color: glint ? '#fff2da' : color, transparent: true, depthWrite: false, toneMapped: false,
      blending: THREE.AdditiveBlending,
    }));
    const spread = () => Math.random() - 0.5;
    spark.position.copy(mesh.position).addScaledVector(direction, -0.43);
    spark.position.add(new THREE.Vector3(spread(), spread(), spread()).multiplyScalar(glint ? 0.53 : 0.26));
    spark.rotation.set(Math.random(), Math.random(), Math.random());
    mesh.parent.add(spark);
    const velocity = new THREE.Vector3(spread(), spread(), spread()).addScaledVector(direction, glint ? -0.8 : -0.34);
    this.sparks.push({ mesh: spark, velocity, size: glint ? 0.065 : 0.19, life: glint ? 0.33 : 0.24, age: 0 });
  }

  update(dt) {
    if (this.hint) {
      this.hint.age += dt;
      if (this.hint.age > 3.2) this.clearHint();
    }
    const still = this.reduceMotion.matches;
    if (this.impact) {
      const { mesh, blocker, start, direction, distance } = this.impact;
      const age = this.impact.age += dt;
      const rebound = Math.max(0, age - 0.08);
      const offset = age < 0.08 ? smooth(age, 0, 0.08) :
        Math.exp(-rebound * 18) * Math.cos(rebound * 27);
      if (!still) {
        // Clamp the visible rebound so long empty lanes never overshoot the starting cell.
        mesh.position.copy(start).addScaledVector(direction, Math.max(-0.085, distance * offset));
        mesh.scale.setScalar(1 - 0.055 * Math.exp(-rebound * 26) * smooth(age, 0.04, 0.08));
      }
      const flash = smooth(age, 0.042, 0.082) * Math.exp(-rebound * 9);
      blocker.material.emissive.copy(CORAL).multiplyScalar(flash * 1.35);
      if (age >= 0.37) this.resetImpact();
    }

    for (const [id, effect] of this.launches) {
      const { mesh, start, direction } = effect;
      const age = effect.age += dt;
      const duration = still ? 0.22 : SETTINGS.launchSeconds;
      const anticipation = still ? 0 : 0.095;
      const progress = THREE.MathUtils.clamp((age - anticipation) / (duration - anticipation), 0, 1);
      const press = Math.sin(Math.PI * smooth(age, 0, anticipation || 0.001));
      const shear = (1 - progress) * 0.12 * smooth(progress, 0, 0.18);
      const shrink = 1 - smooth(progress, 0.38, 1);
      const across = (1 + press * 0.12 - shear * 0.2) * shrink;
      const along = (1 - press * 0.24 + shear) * shrink;
      mesh.scale.set(
        THREE.MathUtils.lerp(across, along, Math.abs(direction.x)),
        THREE.MathUtils.lerp(across, along, Math.abs(direction.y)),
        THREE.MathUtils.lerp(across, along, Math.abs(direction.z)),
      );
      const travel = still ? progress * 1.3 : -press * 0.035 + progress * 0.85 + progress ** 2.2 * 9;
      mesh.position.copy(start).addScaledVector(direction, travel);
      if (!still && age >= effect.nextSpark && progress < 0.78) {
        this.spawnSpark(effect, false);
        this.spawnSpark(effect, true);
        effect.nextSpark = age + 0.027;
      }
      if (progress === 1) this.cancelLaunch(id);
    }

    this.sparks = this.sparks.filter(particle => {
      const { mesh, velocity, size, life } = particle;
      particle.age += dt;
      const left = 1 - particle.age / life;
      if (left <= 0) {
        this.remove(mesh);
        return false;
      }
      mesh.position.addScaledVector(velocity, dt);
      mesh.rotation.x += dt * 4;
      mesh.material.opacity = left * 0.8;
      mesh.scale.setScalar(size * left);
      return true;
    });
  }
}
