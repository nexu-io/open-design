import * as THREE from '../vendor/three.module.min.js';
import { PALETTE, SPECIES } from './config.js';

const sphere = new THREE.SphereGeometry(1, 24, 16);
const materials = new Map();

function material(color, roughness = .3) {
  const signature = color + ':' + roughness;
  if (!materials.has(signature)) materials.set(signature, new THREE.MeshPhysicalMaterial({
    color, roughness, clearcoat: .45, clearcoatRoughness: .25,
  }));
  return materials.get(signature);
}

function ball(parent, color, x, y, z, sx, sy, sz, angle = 0) {
  const mesh = new THREE.Mesh(sphere, material(color));
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.rotation.z = angle;
  parent.add(mesh);
  return mesh;
}

const shapes = new Map();
function sculpt(parent, name, color, outline, x, y, z, scale = 1, angle = 0) {
  if (!shapes.has(name)) {
    const shape = new THREE.Shape();
    outline(shape);
    shape.closePath();
    shapes.set(name, new THREE.ExtrudeGeometry(shape, {
      depth: .085, bevelThickness: .075, bevelSize: .055, bevelSegments: 3, curveSegments: 10,
    }));
  }
  const mesh = new THREE.Mesh(shapes.get(name), material(color));
  mesh.position.set(x, y, z);
  mesh.scale.setScalar(scale);
  mesh.rotation.z = angle;
  parent.add(mesh);
}

function eye(parent, x, y, z, size = .16) {
  ball(parent, 0xfffaf0, x, y, z, size, size * 1.12, size * .57);
  ball(parent, 0x142644, x + size * .17, y - size * .06, z + size * .47, size * .52, size * .61, size * .31);
  ball(parent, 0xffffff, x + size * .03, y + size * .22, z + size * .73, size * .2, size * .2, size * .11);
}

function fish(parent, kind, color, accent) {
  const clown = kind === 'clown';
  sculpt(parent, 'tail', accent, shape => {
    shape.moveTo(0, 0);
    shape.bezierCurveTo(-.25, .07, -.39, .33, -.67, .34);
    shape.bezierCurveTo(-.78, .08, -.72, -.22, -.65, -.34);
    shape.bezierCurveTo(-.4, -.38, -.21, -.09, 0, 0);
  }, -.55, 0, -.08, clown ? .88 : 1);
  ball(parent, accent, -.12, .38, -.08, .37, .22, .12, -.15);
  ball(parent, color, 0, 0, 0, .76, clown ? .49 : .59, .37);
  if (clown) {
    for (const x of [-.39, .10]) {
      const radius = Math.sqrt(1 - (x / .76) ** 2);
      ball(parent, 0x873726, x - .018, .002, 0, .14, .49 * radius + .012, .38 * radius + .015, -.2);
      ball(parent, 0xfff5d3, x, 0, .012, .095, .49 * radius + .025, .38 * radius + .025, -.2);
    }
  } else {
    ball(parent, 0x102c9e, -.22, .14, .19, .52, .25, .16, .02);
    ball(parent, 0x679bff, .02, -.18, .21, .54, .28, .14, .2);
  }
  ball(parent, accent, -.26, -.19, .36, .26, .12, .09, .45);
  ball(parent, color, .66, -.14, .09, .14, .11, .145, .15);
  eye(parent, .39, .1, .29, .18);
}

function makeToy(kind) {
  const { color, accent } = SPECIES[kind];
  const toy = new THREE.Group();
  switch (kind) {
    case 'clown':
    case 'tang':
      fish(toy, kind, color, accent);
      break;
    case 'puffer':
      for (let index = 0; index < 12; index++) {
        const angle = index * Math.PI / 6;
        ball(toy, color, Math.cos(angle) * .55, Math.sin(angle) * .55, 0, .22, .095, .1, angle);
      }
      ball(toy, color, 0, 0, 0, .63, .59, .46);
      ball(toy, accent, 0, -.19, .24, .52, .34, .29);
      eye(toy, -.23, .12, .41);
      eye(toy, .23, .12, .41);
      ball(toy, 0xa7572e, 0, -.12, .51, .11, .075, .04);
      ball(toy, 0xff9c50, 0, -.145, .53, .07, .033, .026);
      break;
    case 'octo':
      for (let index = 0; index < 6; index++) {
        const angle = (index - 2.5) * .53;
        const x = Math.sin(angle), y = -Math.cos(angle);
        ball(toy, color, x * .51, y * .44, .01, .16, .36, .16, angle);
        ball(toy, accent, x * .70, y * .62 + .03, .10, .15, .16, .13, angle);
        ball(toy, 0xffc0ec, x * .64, y * .54, .224, .053, .053, .026);
      }
      ball(toy, color, 0, .19, .03, .56, .54, .44);
      ball(toy, accent, -.32, -.02, .34, .12, .065, .055);
      ball(toy, accent, .32, -.02, .34, .12, .065, .055);
      eye(toy, -.20, .19, .42);
      eye(toy, .20, .19, .42);
      break;
    case 'turtle':
      for (const side of [-1, 1]) {
        ball(toy, color, side * .42, .25, -.035, .32, .15, .13, side * .55);
        ball(toy, color, side * .47, -.29, -.035, .28, .13, .13, -side * .54);
      }
      ball(toy, color, 0, -.54, -.03, .12, .21, .11);
      ball(toy, 0x267f62, 0, -.03, .055, .53, .55, .29);
      ball(toy, 0x46a751, 0, -.035, .17, .47, .48, .28);
      for (let index = 0; index < 5; index++) {
        const angle = (index + .5) * Math.PI * 2 / 5;
        ball(toy, color, Math.cos(angle) * .28, -.04 + Math.sin(angle) * .28, .35, .125, .12, .065);
      }
      ball(toy, accent, 0, -.04, .43, .155, .143, .057);
      ball(toy, accent, 0, .51, .08, .285, .26, .27);
      eye(toy, -.115, .53, .28, .104);
      eye(toy, .115, .53, .28, .104);
      break;
    case 'ray':
      sculpt(toy, 'manta', color, shape => {
        shape.moveTo(0, .46);
        shape.bezierCurveTo(.29, .56, .44, .28, .96, .22);
        shape.bezierCurveTo(.79, -.1, .47, -.54, .18, -.36);
        shape.quadraticCurveTo(.08, -.32, .1, -.61);
        shape.quadraticCurveTo(.18, -.85, .34, -.96);
        shape.quadraticCurveTo(-.15, -.81, -.16, -.40);
        shape.bezierCurveTo(-.58, -.58, -.81, -.12, -.96, .22);
        shape.bezierCurveTo(-.44, .28, -.29, .56, 0, .46);
      }, 0, .07, -.045);
      ball(toy, accent, 0, .07, .085, .39, .39, .18);
      eye(toy, -.18, .28, .21, .127);
      eye(toy, .18, .28, .21, .127);
      for (const side of [-1, 1]) {
        ball(toy, accent, side * .48, .06, .10, .058, .047, .021);
        ball(toy, accent, side * .62, .13, .10, .043, .036, .021);
      }
      break;
    case 'star': {
      const point = index => {
        const angle = Math.PI / 2 + index * Math.PI / 5;
        const radius = index % 2 ? .40 : .82;
        return [Math.cos(angle) * radius, Math.sin(angle) * radius];
      };
      sculpt(toy, 'seastar', color, shape => {
        shape.moveTo(...point(0));
        for (let index = 0; index < 10; index++) {
          const next = point((index + 1) % 10);
          const current = point(index);
          shape.quadraticCurveTo(current[0], current[1], (current[0] + next[0]) / 2, (current[1] + next[1]) / 2);
        }
      }, 0, .02, 0);
      ball(toy, color, 0, 0, .1, .34, .33, .19);
      for (let index = 0; index < 5; index++) {
        const [x, y] = point(index * 2);
        ball(toy, accent, x * .53, y * .53, .14, .065, .065, .045);
      }
      eye(toy, -.13, .03, .26, .116);
      eye(toy, .13, .03, .26, .116);
      break;
    }
    case 'shell':
      ball(toy, 0x21958e, 0, -.25, 0, .54, .33, .26);
      for (let index = -2; index <= 2; index++) {
        const angle = index * .32;
        ball(toy, index % 2 ? color : 0x65e1c4, index * .17, .12, .08, .235, .54 - Math.abs(index) * .078, .245, -angle);
      }
      ball(toy, 0xfff2c0, 0, -.16, .28, .23, .23, .18);
      ball(toy, 0xfffdf2, -.067, -.10, .425, .066, .076, .033);
      break;
  }
  return toy;
}

function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(32, 32, 1, 32, 32, 31);
  gradient.addColorStop(0, 'rgba(1, 25, 43, 0.85)');
  gradient.addColorStop(.46, 'rgba(1, 25, 43, 0.45)');
  gradient.addColorStop(1, 'rgba(1, 25, 43, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

const constellation = [
  [0, .05, 1.56, 'clown', -.14], [-.31, -.5, .88, 'octo', -.35],
  [.31, -.46, .91, 'turtle', .32], [-.31, .56, .67, 'star', .39],
  [.33, .61, .76, 'tang', -.27], [.03, .98, .53, 'shell', .22],
];

export class OceanRenderer {
  constructor(canvas, stage, effects) {
    this.canvas = canvas;
    this.stage = stage;
    this.effects = effects;
    this.view = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.view.outputColorSpace = THREE.SRGBColorSpace;
    this.view.toneMapping = THREE.ACESFilmicToneMapping;
    this.view.toneMappingExposure = 1.34;
    this.camera = new THREE.OrthographicCamera(-3, 3, 6, -6, .1, 40);
    this.camera.position.z = 16;
    this.scene = new THREE.Scene();
    this.scene.add(new THREE.HemisphereLight(0xeaffff, 0x657bac, 1.85));
    for (const [color, power, x, y, z] of [[0xfff0da, 3.12, -4, 7, 8], [0x8affed, 2.55, 5, 3, -3]]) {
      const lamp = new THREE.DirectionalLight(color, power);
      lamp.position.set(x, y, z);
      this.scene.add(lamp);
    }
    this.background = new THREE.TextureLoader().load('./assets/bg.jpg', () => {
      this.scene.background = this.background;
      this.fitBackground();
    });
    this.background.colorSpace = THREE.SRGBColorSpace;
    this.board = new THREE.Group();
    this.scene.add(this.board);
    this.hero = new THREE.Group();
    this.scene.add(this.hero);
    this.shadow = shadowTexture();
    this.raycaster = new THREE.Raycaster();
    this.cursor = new THREE.Vector2();
    this.point = new THREE.Vector3();
    this.clock = 0;
    this.avatars = constellation.map(([x, y, scale, kind, angle]) => ({ x, y, scale, angle, toy: makeToy(kind) }));
    this.avatars.forEach(({ toy }) => this.hero.add(toy));
    for (let index = 0; index < 24; index++) {
      const bubble = document.createElement('i');
      bubble.className = 'bubble';
      bubble.style.cssText = '--x:' + ((index * 41 + 7) % 100) + '%;--size:' + (3 + index % 8) + 'px;--duration:' +
        (7 + index % 8) + 's;--delay:-' + (index * 1.7 % 13) + 's';
      effects.append(bubble);
    }
    this.thumbnails = this.makeThumbnails();
    this.resize();
  }

  makeThumbnails() {
    const images = {};
    const lens = new THREE.OrthographicCamera(-1.34, 1.34, 1.34, -1.34, .1, 20);
    lens.position.z = 8;
    this.view.setSize(96, 96, false);
    const output = document.createElement('canvas');
    output.width = output.height = 96;
    const context = output.getContext('2d');
    this.hero.visible = false;
    for (const kind of Object.keys(SPECIES)) {
      const toy = makeToy(kind);
      toy.rotation.set(-.18, -.16, -.1);
      this.scene.add(toy);
      this.view.render(this.scene, lens);
      context.clearRect(0, 0, 96, 96);
      context.drawImage(this.canvas, 0, 0);
      images[kind] = output.toDataURL();
      this.scene.remove(toy);
    }
    this.hero.visible = true;
    return images;
  }

  fitBackground() {
    if (!this.background.image) return;
    const imageAspect = this.background.image.width / this.background.image.height;
    const x = Math.min(1, this.aspect / imageAspect);
    const y = Math.min(1, imageAspect / this.aspect);
    this.background.repeat.set(x, y);
    this.background.offset.set((1 - x) / 2, (1 - y) / 2);
  }

  resize() {
    const { clientWidth, clientHeight } = this.stage;
    if (!clientWidth || !clientHeight) return;
    this.aspect = clientWidth / clientHeight;
    this.halfWidth = 6 * this.aspect;
    this.camera.left = -this.halfWidth;
    this.camera.right = this.halfWidth;
    this.camera.updateProjectionMatrix();
    this.view.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.view.setSize(clientWidth, clientHeight, false);
    this.fitBackground();
  }

  load(game) {
    for (const group of this.board.children) {
      group.userData.shadow.material.dispose();
    }
    this.board.clear();
    this.targets = [];
    this.shake = 0;
    this.models = game.pieces.map(piece => {
      const group = new THREE.Group();
      group.userData.id = piece.id;
      const shadow = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.shadow, depthWrite: false }));
      shadow.position.set(.13, -.26, -.55);
      shadow.scale.set(2.3, 1.49, 1);
      group.userData.shadow = shadow;
      const toy = makeToy(piece.kind);
      group.userData.toy = toy;
      group.add(shadow, toy);
      this.board.add(group);
      return group;
    });
    this.spawned = new Set();
  }

  sync(game, dt, reduced) {
    this.clock += dt;
    const title = game.phase === 'title';
    this.hero.visible = title;
    this.board.visible = !title;
    const motion = reduced ? 0 : 1;
    if (title) {
      const scale = Math.min(this.halfWidth * .75, 2.6);
      this.avatars.forEach(({ toy, x, y, scale: size, angle }, index) => {
        toy.position.set(x * this.halfWidth * 1.95, 1.96 + y * 1.95 + Math.sin(this.clock * 1.7 + index) * .10 * motion, index === 0 ? 1 : .1);
        toy.scale.setScalar(size * scale * .55);
        toy.rotation.set(-.16, -.25 + Math.sin(this.clock + index) * .15 * motion, angle);
      });
      return;
    }

    const elapsed = game.elapsed;
    const spacing = this.halfWidth * .51;
    const baseScale = Math.min(spacing * (game.piles.length > 9 ? .46 : .5), .91);
    this.targets.length = 0;
    for (const [cell, pile] of game.piles.entries()) {
      const columns = 3;
      const row = Math.floor(cell / columns);
      const col = cell % columns - 1;
      const rowCount = game.piles.length / columns;
      const top = game.top(pile);
      for (const piece of pile) {
        const group = this.models[piece.id - 1];
        const under = top ? piece.depth - top.depth : 0;
        group.visible = !piece.taken && under < 2;
        if (!group.visible) continue;
        const x = col * spacing + Math.sin(cell * 18.7) * spacing * .115 + under * (cell % 2 ? -.18 : .18);
        const y = .26 + (rowCount / 2 - .5 - row) * (rowCount === 3 ? 1.63 : 1.37)
          + Math.cos(cell * 10.1) * .17 - under * .23;
        const z = (row * .12) - under * .75;
        const fresh = !this.spawned.has(piece.id);
        if (fresh) {
          group.position.set(x, y + (.7 + cell % 4 * .22) * motion, z);
          group.rotation.z = piece.lean + 1.2 * motion;
          this.spawned.add(piece.id);
        }
        const fade = game.phase === 'paused' ? 0 : 1 - Math.exp(-dt * 13);
        const idle = Math.sin(elapsed * 2.8 + cell * 1.35) * .042 * motion;
        group.position.x += (x - group.position.x) * fade;
        group.position.y += (y + idle - group.position.y) * fade;
        group.position.z += (z - group.position.z) * fade;
        group.rotation.x = -.16 + motion * Math.sin(elapsed * 1.5 + cell) * .09;
        group.rotation.y = piece.turn * .45;
        group.rotation.z += (piece.lean + idle - group.rotation.z) * fade;
        group.scale.setScalar(baseScale * (under ? .83 : 1));
        group.userData.shadow.material.opacity = under ? .27 : .77;
        if (!under) this.targets.push(group.userData.toy);
      }
    }
  }

  render(game, dt, reduced) {
    this.sync(game, dt, reduced);
    this.shake *= Math.exp(-dt * 14);
    this.camera.position.x = reduced ? 0 : Math.sin(this.clock * 95) * this.shake;
    this.camera.position.y = reduced ? 0 : Math.cos(this.clock * 78) * this.shake * .55;
    this.view.render(this.scene, this.camera);
  }

  pick(x, y) {
    const rect = this.canvas.getBoundingClientRect();
    this.cursor.set((x - rect.left) / rect.width * 2 - 1, 1 - (y - rect.top) / rect.height * 2);
    this.raycaster.setFromCamera(this.cursor, this.camera);
    const hit = this.raycaster.intersectObjects(this.targets)[0];
    return hit?.object.parent.parent.userData.id;
  }

  screenPoint(id) {
    const model = this.models[id - 1];
    if (!model) return null;
    model.getWorldPosition(this.point).project(this.camera);
    return { x: (this.point.x + 1) * this.stage.clientWidth / 2, y: (1 - this.point.y) * this.stage.clientHeight / 2 };
  }

  burst(x, y, kind, combo, label, reduced) {
    const color = '#' + (SPECIES[kind]?.accent ?? PALETTE.gold).toString(16).padStart(6, '0');
    if (!reduced) {
      this.shake = combo > 1 ? .075 : .036;
      const fragment = document.createDocumentFragment();
      for (let index = 0; index < 12; index++) {
        const particle = document.createElement('i');
        const angle = index * Math.PI / 6;
        const radius = 24 + index % 4 * 11;
        particle.className = index % 3 ? 'spark' : 'spark diamond';
        particle.style.cssText = '--x:' + x + 'px;--y:' + y + 'px;--dx:' + Math.cos(angle) * radius +
          'px;--dy:' + Math.sin(angle) * radius + 'px;--spark:' + color;
        particle.addEventListener('animationend', () => particle.remove(), { once: true });
        fragment.append(particle);
      }
      this.effects.append(fragment);
    }
    const popup = document.createElement('span');
    popup.className = 'popup';
    popup.style.cssText = '--x:' + x + 'px;--y:' + y + 'px;--spark:' + color;
    popup.textContent = label;
    popup.addEventListener('animationend', () => popup.remove(), { once: true });
    this.effects.append(popup);
  }
}
