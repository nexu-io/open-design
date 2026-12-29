import * as THREE from '../vendor/three.module.min.js';
import { BOARD, COINS } from './config.js';

const TAU = Math.PI * 2;
const { columns, spacing, coinRadius, chipHeight } = BOARD;
const eased = t => 1 - (1 - t) ** 3;
const unitScale = new THREE.Vector3(1, 1, 1);

function painted(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'));
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function coinFace(coin) {
  return painted(256, 256, ctx => {
    const gradient = ctx.createLinearGradient(40, 10, 220, 235);
    gradient.addColorStop(0, coin.shine);
    gradient.addColorStop(.44, coin.color);
    gradient.addColorStop(1, coin.edge);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
    const ring = (radius, color, width) => {
      ctx.beginPath();
      ctx.arc(128, 128, radius, 0, TAU);
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    };
    ring(117, coin.shine, 4);
    ring(104, coin.edge, 3);
    ring(95, coin.shine, 1.5);
    for (let mark = 0; mark < 32; mark++) {
      const angle = mark * TAU / 32;
      ctx.fillStyle = coin.ink;
      ctx.beginPath();
      ctx.arc(128 + Math.cos(angle) * 110, 128 + Math.sin(angle) * 110, 1.6, 0, TAU);
      ctx.fill();
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `900 ${coin.value > 99 ? 78 : 103}px system-ui`;
    ctx.lineWidth = 3;
    ctx.strokeStyle = coin.shine;
    ctx.strokeText(coin.value, 128, 128);
    ctx.fillStyle = coin.ink;
    ctx.fillText(coin.value, 128, 125);
    ctx.fillRect(110, 183, 36, 2);
  });
}

function surface(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: .44, metalness: .13, ...options });
}

function mesh(geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  return object;
}

function slab(width, depth, radius, thickness) {
  const x = width / 2;
  const y = depth / 2;
  const s = new THREE.Shape();
  s.moveTo(-x + radius, -y);
  s.lineTo(x - radius, -y);
  s.quadraticCurveTo(x, -y, x, -y + radius);
  s.lineTo(x, y - radius);
  s.quadraticCurveTo(x, y, x - radius, y);
  s.lineTo(-x + radius, y);
  s.quadraticCurveTo(-x, y, -x, y - radius);
  s.lineTo(-x, -y + radius);
  s.quadraticCurveTo(-x, -y, -x + radius, -y);
  const geometry = new THREE.ExtrudeGeometry(s, { depth: thickness, bevelSize: .045, bevelThickness: .04, bevelSegments: 3, steps: 1, curveSegments: 8 });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    const backgroundUrl = new URL('../assets/bg.jpg', import.meta.url);
    new THREE.TextureLoader().load(backgroundUrl.href, texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      // Composite the backdrop under WebGL so SwiftShader never links BackgroundMaterial.
      canvas.style.backgroundImage = `url("${this.scene.background.image.src}")`;
    });
    this.view = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.view.setClearColor(0x000000, 0);
    this.view.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.view.outputColorSpace = THREE.SRGBColorSpace;
    this.view.toneMapping = THREE.ACESFilmicToneMapping;
    this.view.toneMappingExposure = 1.06;
    this.camera = new THREE.OrthographicCamera();
    this.camera.near = .1;
    this.camera.far = 60;
    this.scene.add(new THREE.HemisphereLight('#f8fff1', '#698b88', 1.95));
    for (const [color, strength, x, y, z] of [['#fff4d5', 2.85, -4, 7, 4], ['#bbffed', 1.8, 3, 4, -5], ['#d5e7ff', .8, 4, 2, 3]]) {
      const light = new THREE.DirectionalLight(color, strength);
      light.position.set(x, y, z);
      this.scene.add(light);
    }

    this.root = new THREE.Group();
    this.board = new THREE.Group();
    this.hero = new THREE.Group();
    this.root.add(this.board, this.hero);
    this.scene.add(this.root);
    this.coinGeometry = new THREE.CylinderGeometry(coinRadius, coinRadius, .145, 64);
    this.coinGeometry.rotateY(Math.PI / 2);
    this.rimGeometry = new THREE.TorusGeometry(coinRadius - .033, .027, 7, 64);
    this.rimGeometry.rotateX(-Math.PI / 2);
    this.reedGeometry = new THREE.BoxGeometry(.023, .089, .035);
    this.coins = COINS.map(coin => {
      const edge = surface(coin.edge, { metalness: .28, roughness: .3 });
      const face = surface('#ffffff', { map: coinFace(coin), roughness: .46 });
      return { body: [edge, face, edge], reed: surface(coin.color), rim: surface(coin.shine, { metalness: .25, roughness: .27 }) };
    });
    this.chips = COINS.map(() => []);
    this.flights = [];
    this.particles = [];
    this.particleGeometry = new THREE.OctahedronGeometry(.047);
    this.particleMaterials = COINS.map(coin => new THREE.MeshBasicMaterial({ color: coin.shine }));
    this.shadowMap = painted(64, 64, ctx => {
      const gradient = ctx.createRadialGradient(32, 32, 5, 32, 32, 32);
      gradient.addColorStop(0, '#112d26a6');
      gradient.addColorStop(.52, '#112d2677');
      gradient.addColorStop(1, '#112d2600');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 64, 64);
    });
    this.shadowMaterial = new THREE.MeshBasicMaterial({ map: this.shadowMap, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    this.plane = new THREE.PlaneGeometry(1, 1);
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.makeHero();
    this.isTitle = true;
    this.time = 0;
    this.shake = 0;
    this.resize();
  }

  makeChip(tier) {
    const group = new THREE.Group();
    const material = this.coins[tier];
    group.add(mesh(this.coinGeometry, material.body), mesh(this.rimGeometry, material.rim, 0, .069), mesh(this.rimGeometry, material.reed, 0, -.064));
    const reeds = new THREE.InstancedMesh(this.reedGeometry, material.reed, 28);
    const transform = new THREE.Object3D();
    for (let i = 0; i < reeds.count; i++) {
      const angle = i / reeds.count * TAU;
      transform.position.set(Math.cos(angle) * .486, 0, Math.sin(angle) * .486);
      transform.rotation.y = -angle;
      transform.updateMatrix();
      reeds.setMatrixAt(i, transform.matrix);
    }
    group.add(reeds);
    return group;
  }

  shadow(x, y, z, size, depth = size) {
    const shadow = mesh(this.plane, this.shadowMaterial, x, y, z);
    shadow.rotation.x = -Math.PI / 2;
    shadow.scale.set(size, depth, 1);
    return shadow;
  }

  makeHero() {
    const jade = surface('#357766', { roughness: .33 });
    const light = surface('#8bc5ad', { roughness: .34 });
    this.hero.add(this.shadow(0, -.39, .18, 7, 5));
    this.hero.add(mesh(slab(4.53, 2.74, .57, .17), jade, 0, -.34));
    this.hero.add(mesh(slab(4.35, 2.56, .53, .09), light, 0, -.13));
    this.hero.add(mesh(slab(4.08, 2.30, .46, .025), surface('#426b62'), 0, -.028));
    this.towers = [];
    for (const [x, z, tier, count, scale] of [[-1.22,.17,0,3,1.05],[0,-.32,5,5,1.36],[1.24,.23,2,4,1.03]]) {
      this.hero.add(this.shadow(x, .012, z, 1.72, 1.45));
      const tower = new THREE.Group();
      tower.position.set(x, .11, z);
      tower.scale.setScalar(scale);
      for (let i = 0; i < count; i++) {
        const chip = this.makeChip(tier);
        chip.position.set(Math.sin(i * 2) * .019, i * chipHeight, 0);
        tower.add(chip);
      }
      this.hero.add(tower);
      this.towers.push(tower);
    }
    this.medal = this.makeChip(5);
    this.medal.scale.setScalar(1.45);
    this.medal.position.set(0, 1.86, -.32);
    this.hero.add(this.medal);
    const pin = new THREE.SphereGeometry(.035, 10, 7);
    for (const x of [-1.78, 1.78]) for (const z of [-.88, .88]) this.hero.add(mesh(pin, surface('#ecd18b'), x, .016, z));
    this.sparkles = Array.from({ length: 11 }, (_, i) => {
      const dot = mesh(this.particleGeometry, this.particleMaterials[i % 2 ? 5 : 0]);
      this.hero.add(dot);
      return dot;
    });
  }

  build(game) {
    for (const object of this.flights) this.stash(object.chip, object.tier);
    for (const dot of this.particles) dot.mesh.removeFromParent();
    this.flights.length = 0;
    this.particles.length = 0;
    this.shake = 0;
    if (this.trays) {
      for (const tray of this.trays) this.clearStack(tray);
      this.board.traverse(object => {
        if (!object.isMesh || object.geometry === this.plane) return;
        object.geometry.dispose();
        if (!Array.isArray(object.material)) object.material.dispose();
      });
    }
    this.board.clear();
    const rows = Math.ceil(game.stacks.length / columns);
    const depth = rows * spacing + .21;
    this.board.add(this.shadow(0, -.38, .23, 7.1, depth + 1.5));
    this.board.add(mesh(slab(5.2, depth, .44, .18), surface('#27574b'), 0, -.31));
    this.board.add(mesh(slab(5.12, depth - .08, .41, .082), surface('#739c88'), 0, -.086));
    this.trays = game.stacks.map((_, index) => {
      const group = new THREE.Group();
      group.position.set((index % columns - 1) * spacing, .014, (Math.floor(index / columns) - (rows - 1) / 2) * spacing);
      const base = mesh(slab(1.38, 1.38, .27, .065), surface('#b5d2b7'));
      const well = mesh(new THREE.CylinderGeometry(.56, .56, .027, 64), surface('#4c7366'), 0, .104);
      const ringGeo = new THREE.TorusGeometry(.55, .04, 8, 64);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = mesh(ringGeo, surface('#dae8bd'), 0, .12);
      const stack = new THREE.Group();
      const lock = new THREE.Group();
      lock.add(mesh(new THREE.BoxGeometry(.24,.026,.17), surface('#a2b5a4'), 0,.14,.045));
      const shackle = new THREE.TorusGeometry(.073,.021,6,24,Math.PI);
      shackle.rotateX(-Math.PI / 2);
      lock.add(mesh(shackle, surface('#a2b5a4'),0,.14,-.03));
      const pips = Array.from({ length: game.rules.capacity }, (_, pip) => mesh(
        new THREE.BoxGeometry(.085, .018, .033), surface('#7eaa95'),
        (pip - (game.rules.capacity - 1) / 2) * .11, .12, .63,
      ));
      group.add(base, well, ring, stack, lock, ...pips);
      this.board.add(group);
      return { group, base, well, ring, stack, lock, pips };
    });
    this.sync(game);
  }

  stash(chip, tier) {
    chip.removeFromParent();
    this.chips[tier].push(chip);
  }

  spawn(tier) {
    const chip = this.chips[tier].pop() || this.makeChip(tier);
    chip.rotation.set(0, 0, 0);
    chip.scale.setScalar(1);
    chip.userData.tier = tier;
    return chip;
  }

  clearStack(tray) {
    for (const chip of [...tray.stack.children]) this.stash(chip, chip.userData.tier);
  }

  sync(game) {
    this.trays.forEach((tray, index) => {
      const locked = index >= game.open;
      const selected = game.selected === index;
      const full = game.canMerge(index);
      const valid = game.transferable(game.selected, index) > 0;
      tray.lock.visible = locked;
      tray.base.material.color.set(locked ? '#77938a' : selected ? '#d4edab' : '#adcab2');
      tray.well.material.color.set(locked ? '#618178' : '#426c5d');
      tray.ring.material.color.set(locked ? '#829e8c' : full ? '#ffe37a' : valid || selected ? '#eaffab' : '#c3deae');
      tray.ring.material.emissive.set(full ? '#8b5e13' : valid || selected ? '#365c23' : '#000000');
      const stack = game.stacks[index];
      tray.pips.forEach((pip, height) => {
        pip.visible = !locked;
        pip.material.color.set(height < stack.length ? COINS[stack[height]].edge : '#87ad99');
      });
      this.clearStack(tray);
      game.stacks[index].forEach((tier, height) => {
        const chip = this.spawn(tier);
        chip.position.set(0, .2 + height * chipHeight, 0);
        tray.stack.add(chip);
      });
    });
  }

  act(event, game) {
    const { type, index } = event;
    if (type === 'move' || type === 'deal' || type === 'merge') {
      for (const flight of this.flights) this.stash(flight.chip, flight.tier);
      this.flights.length = 0;
    }
    this.sync(game);
    if (this.reducedMotion || !this.trays[index]) return;
    if (type === 'move' || type === 'deal') {
      const dest = this.trays[index];
      const first = event.height ?? 0;
      for (let i = 0; i < event.coins.length; i++) {
        const arrival = dest.stack.children[first + i];
        const chip = this.spawn(event.coins[i]);
        const end = dest.group.position.clone().add(arrival.position);
        const start = type === 'move' ? this.trays[event.from].group.position.clone()
          .add(new THREE.Vector3(0, .28 + (event.start + i) * chipHeight, 0)) : end.clone().add(new THREE.Vector3(-1.25, 1.2, 1.5));
        chip.position.copy(start);
        this.board.add(chip);
        this.flights.push({ chip, tier: event.coins[i], start, end, time: -.035 * i, duration: .32 });
      }
    }
    if (type === 'merge') {
      this.burst(index, event.coin, 23);
      if (event.unlocked >= 0) this.burst(event.unlocked, 0, 11);
      this.shake = .17;
      const coin = this.trays[index].stack.children[0];
      if (coin) coin.scale.setScalar(1.35);
    }
  }

  burst(index, tier, count) {
    const origin = this.trays[index].group.position;
    for (let i = 0; i < count; i++) {
      const angle = i / count * TAU;
      const spark = mesh(this.particleGeometry, this.particleMaterials[i % 3 === 0 ? 5 : tier], origin.x, .43, origin.z);
      const speed = .7 + Math.random() * 1.65;
      this.board.add(spark);
      this.particles.push({ mesh: spark, vx: Math.cos(angle) * speed, vy: 1.1 + Math.random() * 2, vz: Math.sin(angle) * speed, life: .45 + Math.random() * .32 });
    }
  }

  setTitle(title) {
    this.isTitle = title;
    this.board.visible = !title;
    this.hero.visible = title;
    this.frame();
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    this.view.setSize(this.width, this.height, false);
    this.frame();
  }

  frame() {
    const aspect = this.width / Math.max(1, this.height);
    const wide = Math.max(5.92, aspect * (this.isTitle ? 11.2 : 9.6));
    const high = wide / Math.max(.1, aspect);
    const camera = this.camera;
    Object.assign(camera, { left: -wide / 2, right: wide / 2, top: high / 2, bottom: -high / 2 });
    camera.position.set(0, 10.9, this.isTitle ? 9 : 6.6);
    camera.lookAt(0, 0, 0);
    const focus = high * (this.isTitle ? .119 : -.017);
    camera.position.add(new THREE.Vector3(0, focus, 0).applyQuaternion(camera.quaternion));
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.scale = this.width / wide;
  }

  project(index, lift = 0) {
    const position = this.trays[index].group.position.clone();
    position.y += lift;
    position.project(this.camera);
    return { x: (position.x + 1) * this.width / 2, y: (1 - position.y) * this.height / 2 };
  }

  render(dt, game) {
    this.time += dt;
    if (this.isTitle) {
      const t = this.reducedMotion ? 0 : this.time;
      this.hero.rotation.y = -.16 + Math.sin(t * .72) * .13;
      this.medal.position.y = 1.83 + Math.sin(t * 2) * .12;
      this.medal.rotation.set(.57, t * .58, -.25 + Math.sin(t * 1.5) * .13);
      this.sparkles.forEach((spark, i) => {
        const angle = i * 2.4 + t * .35;
        spark.position.set(Math.cos(angle) * (1.34 + i % 3 * .37), .75 + i % 4 * .41 + Math.sin(t + i) * .18, Math.sin(angle) * .81);
        spark.scale.setScalar(.42 + .6 * (1 + Math.sin(t * 3 + i)) / 2);
      });
    } else if (this.trays && game.phase !== 'paused') {
      for (const flight of this.flights) {
        flight.time += dt;
        const progress = THREE.MathUtils.clamp(flight.time / flight.duration, 0, 1);
        flight.chip.position.lerpVectors(flight.start, flight.end, eased(progress));
        flight.chip.position.y += Math.sin(progress * Math.PI) * .64;
        flight.chip.rotation.z = Math.sin(progress * Math.PI) * .3;
        if (progress === 1) this.stash(flight.chip, flight.tier);
      }
      this.flights = this.flights.filter(flight => flight.time < flight.duration);
      for (const spark of this.particles) {
        spark.life -= dt;
        spark.vy -= dt * 6;
        spark.mesh.position.x += spark.vx * dt;
        spark.mesh.position.y += spark.vy * dt;
        spark.mesh.position.z += spark.vz * dt;
        spark.mesh.rotation.x += dt * 5;
        spark.mesh.scale.setScalar(Math.max(0, Math.min(1, spark.life * 4)));
        if (spark.life <= 0) spark.mesh.removeFromParent();
      }
      this.particles = this.particles.filter(spark => spark.life > 0);
      this.shake = Math.max(0, this.shake - dt);
      this.root.position.x = Math.sin(this.time * 83) * this.shake * .42;
      this.trays.forEach((tray, index) => {
        const selected = index === game.selected;
        const count = tray.stack.children.length;
        tray.stack.children.forEach((chip, height) => {
          const airborne = this.flights.some(flight => flight.end.x === tray.group.position.x && flight.end.z === tray.group.position.z
            && Math.abs(flight.end.y - tray.group.position.y - (.2 + height * chipHeight)) < .01);
          chip.visible = !airborne;
          chip.scale.lerp(unitScale, Math.min(1, dt * 14));
          const lift = selected && height === count - 1 ? .11 : 0;
          chip.position.y += (.2 + height * chipHeight + lift - chip.position.y) * Math.min(1, dt * 15);
        });
      });
    }
    const background = this.scene.background;
    this.scene.background = null;
    try {
      this.view.render(this.scene, this.camera);
    } finally {
      this.scene.background = background;
    }
  }
}
