import * as THREE from '../vendor/three.module.min.js';
import { RULES, deckX, hammerPose } from './config.js';

const GOLD = 0xeeb247;
const IVORY = 0xffdb90;
const BRONZE = 0x9b5a31;
const INK = 0x153633;
const TEAL = 0x3ee4bd;
const TAU = Math.PI * 2;
const random = seed => {
  const value = Math.sin(seed * 93.731 + 12.39) * 43758.5453;
  return value - Math.floor(value);
};

function bevelBox() {
  const shape = new THREE.Shape();
  shape.moveTo(-.45, -.45);
  shape.lineTo(.45, -.45);
  shape.lineTo(.45, .45);
  shape.lineTo(-.45, .45);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: .9, bevelEnabled: true, bevelThickness: .05, bevelSize: .05, bevelSegments: 1, steps: 1,
  });
  geometry.center();
  return geometry;
}

function radialTexture(stops) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d');
  const ramp = ctx.createRadialGradient(32, 32, 0, 32, 32, 31);
  stops.forEach(([offset, color]) => ramp.addColorStop(offset, color));
  ctx.fillStyle = ramp;
  ctx.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

export class TreasureRenderer {
  constructor(canvas, effects) {
    this.canvas = canvas;
    this.effects = effects;
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.gpu = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.gpu.outputColorSpace = THREE.SRGBColorSpace;
    this.gpu.toneMapping = THREE.ACESFilmicToneMapping;
    this.gpu.toneMappingExposure = 1.18;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x24483d);
    this.scene.backgroundIntensity = .69;
    this.camera = new THREE.PerspectiveCamera(52, 1, .1, 115);
    this.scene.add(new THREE.HemisphereLight(0xe0ffe9, 0x5275a4, 2.05));
    const sunlight = new THREE.DirectionalLight(0xffe1a2, 3.0);
    sunlight.position.set(-7, 11, 4);
    const rim = new THREE.DirectionalLight(0x73e7df, 1.25);
    rim.position.set(6, 4, -9);
    this.scene.add(sunlight, rim);
    this.geo = {
      box: bevelBox(),
      sphere: new THREE.SphereGeometry(.5, 16, 10),
      rock: new THREE.IcosahedronGeometry(.5, 0),
      leaf: new THREE.IcosahedronGeometry(.5, 1),
      cylinder: new THREE.CylinderGeometry(.5, .5, 1, 10),
      disk: new THREE.CylinderGeometry(.5, .5, 1, 22).rotateX(Math.PI / 2),
      ring: new THREE.TorusGeometry(.43, .07, 6, 24),
      jewel: new THREE.OctahedronGeometry(.5),
      plane: new THREE.PlaneGeometry(1, 1),
    };
    this.surfaces = {
      matte: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .85 }),
      coat: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .33, metalness: .08 }),
      metal: new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: .27, metalness: .49 }),
      lit: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    };
    this.materials = new Map();
    this.pose = new THREE.Object3D();
    this.point = new THREE.Vector3();
    this.tint = new THREE.Color();
    this.particles = [];
    this.popups = [];
    this.shake = 0;
    this.cameraZ = 0;
    this.cameraX = 0;
    this.dustClock = 0;
    this.scene.add(this.makeHero());
    this.shadowMaterial = new THREE.MeshBasicMaterial({
      color: 0x071815, map: radialTexture([[0, '#ffffffc7'], [.46, '#ffffff85'], [1, '#ffffff00']]),
      depthWrite: false, transparent: true, polygonOffset: true, polygonOffsetFactor: -4,
    });
    this.shadow = new THREE.Mesh(this.geo.plane, this.shadowMaterial);
    this.shadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.shadow);
    this.glowTexture = radialTexture([[0, '#fff4bcdd'], [.14, '#ffd76799'], [.40, '#f5a6293e'], [1, '#f3a62900']]);
    this.sparks = this.cloud('jewel', 'lit', 160);
    this.scene.add(this.sparks);
    this.sparks.count = 0;

    this.fireflies = this.cloud('jewel', 'lit', 65);
    this.fireflies.material = new THREE.MeshBasicMaterial({ color: 0xffce71, transparent: true, opacity: .7, depthWrite: false });
    this.scene.add(this.fireflies);

    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.backdrop = texture;
      this.scene.background = texture;
      this.fitBackdrop();
    });
    const observer = new ResizeObserver(() => this.resize());
    observer.observe(canvas);
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.fov = THREE.MathUtils.clamp(51 + (.48 - this.camera.aspect) * 19, 40, 61);
    this.camera.updateProjectionMatrix();
    this.gpu.setPixelRatio(Math.min(devicePixelRatio, 1.55));
    this.gpu.setSize(width, height, false);
    this.fitBackdrop();
  }

  fitBackdrop() {
    if (!this.backdrop) return;
    const aspect = this.camera.aspect / (this.backdrop.image.width / this.backdrop.image.height);
    this.backdrop.repeat.set(Math.min(1, aspect), Math.min(1, 1 / aspect));
    this.backdrop.offset.set((1 - this.backdrop.repeat.x) / 2, (1 - this.backdrop.repeat.y) / 2);
  }

  material(surface, color) {
    const id = surface + ':' + color;
    if (!this.materials.has(id)) {
      const material = this.surfaces[surface].clone();
      material.color.setHex(color);
      this.materials.set(id, material);
    }
    return this.materials.get(id);
  }

  part(root, name, surface, color, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    const mesh = new THREE.Mesh(this.geo[name], this.material(surface, color));
    mesh.position.set(x, y, z);
    mesh.scale.set(sx, sy, sz);
    mesh.rotation.set(rx, ry, rz);
    root.add(mesh);
    return mesh;
  }

  cloud(name, surface, count) {
    const batch = new THREE.InstancedMesh(this.geo[name], this.surfaces[surface], count);
    batch.frustumCulled = false;
    return batch;
  }

  setInstance(batch, index, x, y, z, sx, sy, sz, rx, ry, rz, color) {
    this.pose.position.set(x, y, z);
    this.pose.scale.set(sx, sy, sz);
    this.pose.rotation.set(rx, ry, rz);
    this.pose.updateMatrix();
    batch.setMatrixAt(index, this.pose.matrix);
    if (color !== undefined) batch.setColorAt(index, this.tint.setHex(color));
  }

  batch(root, draw) {
    const parts = new Map();
    draw((name, surface, color, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => {
      const id = name + ':' + surface;
      if (!parts.has(id)) parts.set(id, { name, surface, entries: [] });
      parts.get(id).entries.push([x, y, z, sx, sy, sz, rx, ry, rz, color]);
    });
    for (const { name, surface, entries } of parts.values()) {
      const batch = this.cloud(name, surface, entries.length);
      entries.forEach((entry, index) => this.setInstance(batch, index, ...entry));
      root.add(batch);
    }
  }

  makeHero() {
    this.hero = new THREE.Group();
    const body = new THREE.Group();
    this.hero.add(body);
    this.body = body;
    const put = (...args) => this.part(body, ...args);
    const jacket = 0x137b73, leather = 0x643c2b, scarf = 0xf35e34, hat = 0xdd963b;
    put('box', 'coat', jacket, 0, .88, 0, .69, .63, .48);
    put('box', 'matte', leather, 0, .62, .02, .66, .15, .49);
    put('box', 'metal', GOLD, 0, .62, .27, .15, .13, .06);
    put('sphere', 'coat', 0xcb8e5b, 0, 1.43, -.02, .53, .55, .49);
    put('box', 'coat', scarf, 0, 1.17, .02, .58, .16, .50);
    put('cylinder', 'coat', hat, 0, 1.63, -.04, .87, .075, .73);
    put('sphere', 'coat', hat, 0, 1.68, -.04, .62, .37, .59);
    put('cylinder', 'coat', leather, 0, 1.665, -.04, .635, .075, .61);
    put('box', 'coat', leather, 0, .89, .285, .55, .42, .23);
    put('box', 'coat', 0xa56135, 0, .98, .40, .55, .21, .12);
    put('jewel', 'metal', IVORY, 0, .91, .477, .205, .21, .10, 0, 0, .08);
    put('jewel', 'lit', TEAL, 0, .91, .535, .12, .12, .04);
    this.sash = put('box', 'coat', scarf, .33, 1.06, .35, .125, .13, .50, -.23, .28, -.08);
    this.legs = [];
    this.arms = [];
    for (const side of [-1, 1]) {
      const arm = new THREE.Group();
      arm.position.set(side * .40, 1.07, 0);
      body.add(arm);
      this.part(arm, 'sphere', 'coat', jacket, 0, -.08, 0, .26, .37, .27);
      this.part(arm, 'sphere', 'coat', 0xcd8e61, 0, -.29, .015, .20, .25, .20);
      this.arms.push(arm);
      const leg = new THREE.Group();
      leg.position.set(side * .18, .61, 0);
      body.add(leg);
      this.part(leg, 'box', 'matte', 0x294647, 0, -.15, 0, .27, .36, .26);
      this.part(leg, 'box', 'coat', leather, 0, -.41, -.045, .28, .25, .35);
      this.part(leg, 'box', 'matte', 0x182926, 0, -.545, -.06, .29, .085, .39);
      this.legs.push(leg);
    }
    return this.hero;
  }

  deckMesh(put, deck, palette, center, z) {
    const { width, length, gap, sway } = deck;
    const tileCount = Math.ceil(length / 2.15);
    const step = length / tileCount;
    const columns = width > 6 ? 5 : 3;
    const tileWidth = (width - .48) / columns;
    put('box', 'matte', palette.shadow, center, -.73, z, width, 1.44, length);
    put('box', 'matte', palette.trim, center, -.40, z, width + .13, .28, length);
    put('box', 'matte', palette.shadow, center, -.13, z, width - .10, .27, length - .04);
    for (let row = 0; row < tileCount; row += 1) {
      const tileZ = z + length / 2 - step * (row + .5);
      for (let col = 0; col < columns; col += 1) {
        const color = this.tint.setHex(palette.stone).multiplyScalar(.77 + random(row * 5 + col) * .50).getHex();
        put('box', 'coat', color, center + tileWidth * (col - (columns - 1) / 2), -.105, tileZ, tileWidth - .045, .21, step - .055);
      }
      for (const side of [-1, 1]) {
        const edge = center + side * (width / 2 - .115);
        put('box', 'coat', row % 3 === 0 ? GOLD : palette.trim, edge, .004, tileZ, .18, .06, step - .10);
        if (row % 3 === 1) {
          put('box', 'metal', BRONZE, edge, -.63, tileZ, .31, .63, .51);
          put('jewel', 'lit', sway ? TEAL : GOLD, edge + side * .19, -.57, tileZ, .13, .21, .20);
        }
      }
    }
    const front = z - length / 2 + .17;
    put('box', 'metal', GOLD, center, .024, front, width - .23, .065, .20);
    if (gap) {
      for (const x of [-1.10, 0, 1.10]) {
        put('box', 'lit', IVORY, center + x - .18, .024, front + .70, .41, .034, .082, 0, -.58);
        put('box', 'lit', IVORY, center + x + .18, .024, front + .70, .41, .034, .082, 0, .58);
      }
    }
    for (const side of [-1, 1]) {
      const x = center + width * side * .39;
      put('box', 'matte', palette.stone, x, -1.69, z, .88, 1.25, length * .69);
      put('box', 'metal', BRONZE, x, -2.17, z, .51, .34, length * .67);
    }
  }

  pillar(put, x, z, height, palette, lamp = true) {
    put('box', 'matte', palette.shadow, x, -.82, z, 1.48, 1.37, 1.62);
    put('box', 'matte', palette.trim, x, -.10, z, 1.42, .36, 1.34);
    put('box', 'matte', palette.stone, x, height * .5, z, .78, height, .83);
    put('box', 'matte', palette.trim, x, height - .23, z, 1.02, .32, .95);
    put('box', 'metal', BRONZE, x, height, z, 1.22, .24, 1.12);
    put('box', 'matte', palette.shadow, x, height * .5, z + .427, .40, height * .66, .050);
    put('box', 'metal', GOLD, x, height * .51, z + .463, .065, height * .48, .045);
    if (lamp) {
      put('cylinder', 'metal', GOLD, x, height + .17, z, .61, .19, .61);
      put('jewel', 'lit', 0xffce67, x, height + .45, z, .37, .69, .36, 0, z, .14);
    }
  }

  landscape(put, level, palette) {
    for (let i = 0; i < 28; i += 1) {
      const z = 3.5 - i * 4.35;
      for (const side of [-1, 1]) {
        const seed = i + side * 43;
        const x = side * (4.9 + random(seed) * 3.8);
        const base = -4.3 - random(seed + 4) * 3.8;
        put('rock', 'matte', palette.shadow, x, base, z, 4.2, 8, 4.4, .18, i, .18 * side);
        put('rock', 'matte', palette.stone, x + side, base - 1.4, z - 1.8, 4.3, 8, 4, .15, i + .5, 0);
        const crown = base + 2.6;
        for (let n = 0; n < 5; n += 1) {
          const sway = random(seed + n * 2.1) - .5;
          const dye = this.tint.setHex(palette.leaves).multiplyScalar(.60 + random(seed + n * 3.2) * .78).getHex();
          put('leaf', 'matte', dye, x + sway * 4, crown + n * .39, z + (random(seed + n) - .5) * 3, 2.6, 1.3, 1.85, .2, n * .8, sway);
        }
        if (i % 3 === 0) this.pillar(put, side * (5.05 + random(seed) * .35), z - .35, 2.1 + random(seed + 2) * 1.05, palette);
        if (i % 4 === 0) {
          for (let n = 0; n < 5; n += 1) {
            put('leaf', 'coat', n % 2 ? 0x49a662 : palette.leaves, side * (4.55 + n * .27), -.65 + n * .26, z + .7, .42, .35, 1.42, -.38, side * (.5 + n * .4), .12 * side);
          }
        }
      }
    }
    for (const side of [-1, 1]) {
      this.pillar(put, side * 4.38, -5.8, 2.38, palette);
      this.pillar(put, side * 4.05, -level.finish + 1.9, 4.4, palette);
      put('box', 'metal', BRONZE, side * 3.20, 4.26, -level.finish + 1.9, 1.42, .65, .77);
      put('box', 'matte', palette.trim, side * 2.55, 4.59, -level.finish + 1.9, 1.47, .55, .77);
    }
    put('box', 'metal', GOLD, 0, 4.86, -level.finish + 1.9, 4.8, .37, .64);
    put('jewel', 'lit', IVORY, 0, 4.91, -level.finish + 2.27, .85, .97, .45, 0, .1);
    put('cylinder', 'metal', BRONZE, 0, .09, -level.finish, 3.34, .20, 3.34);
    put('ring', 'lit', IVORY, 0, .20, -level.finish, 3.21, 3.21, .19, Math.PI / 2);

    for (let k = 0; k < 5; k += 1) {
      for (const side of [-1, 1]) {
        put('box', 'metal', GOLD, side * (1.15 + k * .35), .025, 1.75, .25, .073, .34);
      }
    }
  }

  makeHammer(hammer, palette) {
    const stand = new THREE.Group();
    stand.position.set(0, 0, -hammer.z);
    const put = (...args) => this.part(stand, ...args);
    const side = Math.sign(hammer.x) || 1;
    put('box', 'matte', palette.shadow, side * 3.65, .17, 0, .68, .35, 1.07);
    put('box', 'matte', palette.trim, side * 3.65, 1.83, 0, .40, 3.4, .41);
    put('box', 'metal', GOLD, side * 3.65, 3.55, 0, .68, .30, .63);
    put('box', 'metal', BRONZE, (side * 3.65 + hammer.x) / 2, 3.72, 0, Math.abs(side * 3.65 - hammer.x) + .58, .30, .35);
    put('disk', 'metal', GOLD, hammer.x, 3.72, .23, .52, .52, .21);
    put('jewel', 'lit', IVORY, hammer.x, 3.72, .37, .22, .22, .15);
    const pivot = new THREE.Group();
    pivot.position.set(hammer.x, 3.72, 0);
    stand.add(pivot);
    const span = RULES.hammerLength;
    const arm = (...args) => this.part(pivot, ...args);
    arm('cylinder', 'metal', BRONZE, 0, -span / 2, 0, .17, span, .17);
    arm('cylinder', 'metal', GOLD, 0, -.62, 0, .26, .41, .26);
    arm('box', 'coat', 0xc64e33, 0, -span, 0, 1.35, .79, .80);
    arm('box', 'matte', 0x6a3826, 0, -span, .41, .77, .52, .055);
    arm('jewel', 'metal', GOLD, 0, -span, .46, .29, .30, .14);
    for (const x of [-.62, .62]) {
      arm('box', 'metal', GOLD, x, -span, 0, .28, .96, .94);
      arm('box', 'matte', BRONZE, x + Math.sign(x) * .17, -span, 0, .10, .64, .64);
    }
    this.course.add(stand);
    return pivot;
  }

  makeChest(level) {
    const chest = new THREE.Group();
    chest.position.set(0, .22, -level.finish);
    this.course.add(chest);
    const put = (...args) => this.part(chest, ...args);
    put('box', 'coat', 0x9b4c28, 0, .42, 0, 1.90, .82, 1.17);
    for (const x of [-.70, .70]) {
      put('box', 'metal', GOLD, x, .38, 0, .24, .82, 1.21);
    }
    put('box', 'metal', GOLD, 0, .16, .598, 1.9, .10, .075);
    const lid = new THREE.Group();
    lid.position.set(0, .80, -.57);
    chest.add(lid);
    this.lid = lid;
    const cap = (...args) => this.part(lid, ...args);
    cap('box', 'metal', GOLD, 0, .06, .57, 1.96, .20, 1.22);
    cap('box', 'coat', 0xbe6230, 0, .26, .55, 1.85, .40, 1.05);
    cap('box', 'metal', GOLD, 0, .45, .55, 1.91, .09, .88);
    for (const x of [-.70, .70]) cap('box', 'metal', GOLD, x, .25, .55, .25, .51, 1.13);
    cap('box', 'metal', IVORY, 0, .08, 1.20, .38, .36, .12);
    cap('jewel', 'lit', TEAL, 0, .075, 1.28, .17, .19, .11);
    const glint = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glowTexture, color: 0xffd485, opacity: .6, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glint.position.set(0, 1.05, .57);
    glint.scale.set(4.4, 4.4, 1);
    chest.add(glint);
    this.glint = glint;
  }

  setLevel(level) {
    if (this.course) {
      this.course.traverse(node => { if (node.isInstancedMesh) node.dispose(); });
      this.glint.material.dispose();
      this.scene.remove(this.course);
    }
    this.course = new THREE.Group();
    this.scene.add(this.course);
    const palette = level.palette;
    this.scene.fog = new THREE.Fog(palette.fog, 16, 73);
    if (!this.backdrop) this.scene.background.setHex(palette.fog);
    this.batch(this.course, put => {
      for (const deck of level.decks) {
        if (!deck.sway) this.deckMesh(put, deck, palette, deck.x, -(deck.start + deck.end) / 2);
      }
      this.landscape(put, level, palette);
    });
    this.moving = level.decks.filter(deck => deck.sway).map(deck => {
      const group = new THREE.Group();
      group.position.z = -(deck.start + deck.end) / 2;
      this.batch(group, put => {
        this.deckMesh(put, deck, palette, 0, 0);
        for (const side of [-1, 1]) put('box', 'lit', TEAL, side * deck.width * .48, -.43, 0, .12, .09, deck.length - .3);
      });
      this.course.add(group);
      return { deck, group };
    });
    this.hammers = level.hammers.map(hammer => this.makeHammer(hammer, palette));
    this.coins = this.cloud('disk', 'metal', level.coins.length);
    this.coinRims = this.cloud('ring', 'coat', level.coins.length);
    this.coinMarks = this.cloud('jewel', 'lit', level.coins.length);
    this.course.add(this.coins, this.coinRims, this.coinMarks);
    this.makeChest(level);
    this.resetView();
  }

  resetView() {
    this.particles.length = 0;
    this.popups.length = 0;
    this.effects.replaceChildren();
    this.shake = 0;
    this.cameraZ = 0;
    this.cameraX = 0;
    this.dustClock = 0;
    this.lid.rotation.x = 0;
  }

  burst(type, x, y, z) {
    const color = type === 'hit' || type === 'fall' ? 0xff835c : type === 'land' ? 0x8bdbba : GOLD;
    const count = type === 'chest' ? 56 : type === 'coin' ? 13 : type === 'land' ? 7 : 19;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * TAU;
      const spread = (type === 'chest' ? 6 : 3.2) * (.3 + Math.random() * .7);
      const life = .28 + Math.random() * (type === 'chest' ? .93 : .46);
      this.particles.push({
        x, y, z, vx: Math.cos(angle) * spread, vy: Math.random() * spread + .4, vz: Math.sin(angle) * spread,
        life, total: life, size: .07 + Math.random() * .13, color,
      });
    }
    if (this.particles.length > 160) this.particles.splice(0, this.particles.length - 160);
  }

  event(event) {
    const { type, text, x, y, z } = event;
    if (type === 'start') return;
    if (type === 'respawn') {
      this.cameraZ = z;
      this.cameraX = x;
      this.burst('land', x, 0, -z);
      return;
    }
    if (type !== 'jump') this.burst(type, x, y + (type === 'land' ? .06 : .85), -z);
    if (type === 'hit' || type === 'fall' || type === 'chest') this.shake = this.reduce ? 0 : .30;
    if (!text) return;
    const node = document.createElement('span');
    node.className = type === 'hit' || type === 'fall' ? 'popup hit' : 'popup';
    node.textContent = text;
    this.effects.append(node);
    this.popups.push({ node, x, y: Math.max(0, y) + 1.86, z: -z, age: 0 });
  }

  drawCoins(game, time) {
    let count = 0;
    game.level.coins.forEach(({ deck, shift, z }, index) => {
      if (game.collected.has(index) || z < game.player.z - 13 || z > game.player.z + 55) return;
      const x = deckX(deck, time) + shift;
      const y = .78 + Math.sin(time * 4.1 + index) * .12;
      const angle = time * 2.8 + index * .55;
      this.setInstance(this.coins, count, x, y, -z, .55, .55, .13, 0, angle, 0, GOLD);
      this.setInstance(this.coinRims, count, x, y, -z, .58, .58, .98, 0, angle, 0, IVORY);
      this.setInstance(this.coinMarks, count, x, y, -z, .21, .31, .17, 0, angle, 0, 0xffdd75);
      count += 1;
    });
    for (const batch of [this.coins, this.coinRims, this.coinMarks]) {
      batch.count = count;
      batch.instanceMatrix.needsUpdate = true;
      if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    }
  }

  updateEffects(dt, clock, z) {
    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) this.particles.splice(i, 1);
      else {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z += p.vz * dt;
        p.vy -= dt * 6.5;
      }
    }
    this.particles.forEach((p, index) => {
      const scale = p.size * Math.min(1, p.life / p.total * 2.2);
      this.setInstance(this.sparks, index, p.x, p.y, p.z, scale, scale * 1.3, scale, clock * 4, index, 0, p.color);
    });
    this.sparks.count = this.particles.length;
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;
    this.fireflies.count = this.reduce ? 18 : 65;
    for (let i = 0; i < this.fireflies.count; i += 1) {
      const seed = i + 23;
      const x = (random(seed) - .5) * 22;
      const y = random(seed * 2.2) * 7 - 1.8;
      const loop = ((i * 1.71 - z * .42) % 47 + 47) % 47;
      const size = .028 + random(seed * .51) * .042;
      this.setInstance(this.fireflies, i, x + Math.sin(clock * .55 + i) * .55, y + Math.cos(clock + i) * .34, -z + 8 - loop, size, size, size, 0, clock, i);
    }
    this.fireflies.instanceMatrix.needsUpdate = true;
    for (let i = this.popups.length - 1; i >= 0; i -= 1) {
      const popup = this.popups[i];
      popup.age += dt;
      if (popup.age > .94) {
        popup.node.remove();
        this.popups.splice(i, 1);
        continue;
      }
      this.point.set(popup.x, popup.y + popup.age * 1.1, popup.z).project(this.camera);
      popup.node.style.left = `${(this.point.x + 1) * 50}%`;
      popup.node.style.top = `${(1 - this.point.y) * 50}%`;
      popup.node.style.opacity = String(Math.min(1, (1 - popup.age) * 3.4));
    }
  }

  render(game, dt, clock) {
    const title = game.phase === 'title';
    const time = title ? clock * .78 : game.time;
    const p = game.player;
    for (const { deck, group } of this.moving) group.position.x = deckX(deck, time);
    game.level.hammers.forEach((hammer, index) => {
      this.hammers[index].rotation.z = hammerPose(hammer, time).angle;
    });
    this.drawCoins(game, time);
    const stride = time * 16.4;
    const running = !title && game.phase !== 'victory' && p.grounded && p.z < game.level.finish;
    this.hero.position.set(p.x, p.y, -p.z);
    this.hero.rotation.y = -p.lean * .30 + (title ? -.40 + Math.sin(clock * .7) * .16 : 0);
    this.hero.rotation.z = -p.lean * .19;
    this.body.position.y = (title ? Math.sin(clock * 3) * .043 : running ? Math.abs(Math.sin(stride)) * .11 : .04);
    this.legs.forEach((leg, index) => {
      leg.rotation.x = running ? Math.sin(stride + index * Math.PI) * .83 : p.grounded ? index * .14 : index ? -.58 : .58;
      this.arms[index].rotation.x = -leg.rotation.x * .74 - .13;
      this.arms[index].rotation.z = index ? .15 : -.15;
    });
    this.sash.rotation.x = -.21 + Math.sin(clock * 9.5) * (title ? .15 : .38);
    this.hero.visible = game.shield <= 0 || this.reduce || Math.floor(clock * 19) % 3 !== 0;
    this.shadow.visible = Boolean(game.groundAt(p.x, p.z, time)) && p.y > -.18;
    this.shadow.position.set(p.x, .049, -p.z);
    const shadowSize = 1.35 + Math.max(0, p.y) * .37;
    this.shadow.scale.set(shadowSize, shadowSize * .76, 1);
    this.shadowMaterial.opacity = 1 - Math.max(0, Math.min(.68, p.y * .29));
    this.glint.material.opacity = .52 + Math.sin(clock * 3.4) * .15;
    if (game.phase === 'victory') this.lid.rotation.x += (-1.13 - this.lid.rotation.x) * Math.min(1, dt * 7);
    this.dustClock -= dt;
    if (game.phase === 'playing' && running && this.dustClock <= 0 && !this.reduce) {
      this.dustClock = .115;
      const x = p.x + (Math.random() - .5) * .45;
      this.particles.push({ x, y: .10, z: -p.z + .17, vx: .25, vy: .63, vz: 1.3, life: .26, total: .26, size: .077, color: 0xa8d8aa });
      if (this.particles.length > 160) this.particles.shift();
    }

    this.cameraZ += (p.z - this.cameraZ) * Math.min(1, dt * 15);
    this.cameraX += (p.x - this.cameraX) * Math.min(1, dt * 6.7);
    this.shake = Math.max(0, this.shake - dt * 1.45);
    const shake = Math.sin(clock * 96) * this.shake;
    const idle = title && !this.reduce ? Math.sin(clock * .50) * .31 : 0;
    this.camera.position.set(this.cameraX * .59 + idle + shake, 5.3 + shake * .35, -this.cameraZ + 9.05);
    this.camera.lookAt(this.cameraX * .38, .92, -this.cameraZ - (title ? 7.8 : 9.2));
    this.camera.updateMatrixWorld();
    this.updateEffects(dt, clock, p.z);
    this.gpu.render(this.scene, this.camera);
  }
}
