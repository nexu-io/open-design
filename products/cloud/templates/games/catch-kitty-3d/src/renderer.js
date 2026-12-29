import * as THREE from '../vendor/three.module.min.js';
import { TYPES } from './config.js';

const sphere = new THREE.SphereGeometry(1, 24, 16);
const ink = 0x462039;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = THREE.MathUtils.clamp;
const materials = new Map();

function lacquer(color, roughness = .33, metalness = 0) {
  const signature = [color, roughness, metalness].join('/');
  if (!materials.has(signature)) {
    materials.set(signature, new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  }
  return materials.get(signature);
}

function oval(parent, color, size, at, turn = 0) {
  const mesh = new THREE.Mesh(sphere, lacquer(color));
  mesh.scale.set(...size);
  mesh.position.set(...at);
  mesh.rotation.z = turn;
  parent.add(mesh);
  return mesh;
}

function line(parent, points, radius, color) {
  const path = new THREE.CatmullRomCurve3(points.map(point => new THREE.Vector3(...point)));
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(path, Math.max(8, points.length * 3), radius, 7, false), lacquer(color));
  parent.add(mesh);
  return mesh;
}

function ear(parent, side, color, inset) {
  const outline = new THREE.Shape();
  outline.moveTo(-.17, 0);
  outline.quadraticCurveTo(-.20, .22, -.17, .39);
  outline.quadraticCurveTo(-.14, .46, -.07, .43);
  outline.quadraticCurveTo(.12, .32, .23, .03);
  outline.quadraticCurveTo(.10, -.05, -.17, 0);
  const geometry = new THREE.ExtrudeGeometry(outline, {
    depth: .11, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: .045, bevelThickness: .05, curveSegments: 8,
  });
  const mesh = new THREE.Mesh(geometry, lacquer(color));
  mesh.position.set(side * .31, .24, -.045);
  mesh.scale.x = -side;
  parent.add(mesh);
  const inner = new THREE.Mesh(geometry, lacquer(inset));
  inner.position.set(side * .32, .30, .105);
  inner.scale.set(-side * .60, .62, .24);
  parent.add(inner);
}

function kitten(group, type, color, light) {
  for (const side of [-1, 1]) ear(group, side, color, type === 'P' ? 0xf57591 : 0xffa0a9);
  oval(group, color, [.53, .405, .405], [0, 0, 0]);
  oval(group, light, [.35, .18, .16], [0, -.17, .29]);
  for (const side of [-1, 1]) {
    oval(group, ink, [.056, .073, .029], [side * .19, .015, .38]);
    oval(group, 0xffffff, [.018, .020, .012], [side * .19 - .013, .041, .404]);
    oval(group, 0xff98a2, [.072, .033, .018], [side * .30, -.088, .342], side * .12);
    oval(group, light, [.115, .087, .086], [side * .25, -.282, .304], side * -.12);
    line(group, [[side * .115, -.128, .455], [side * .060, -.155, .46], [0, -.113, .465]], .010, ink);
  }
  oval(group, 0x963851, [.052, .031, .026], [0, -.091, .46]);
  if (type === 'O' || type === 'M') {
    for (const x of [-.10, 0, .10]) {
      oval(group, type === 'O' ? 0xee742c : 0x3fb69a, [.023, .073, .018], [x, .277 - Math.abs(x) * .32, .306], -x * 3);
    }
  } else {
    oval(group, light, [.085, .061, .025], [-.085, .251, .322], -.6);
    oval(group, light, [.086, .062, .025], [.063, .251, .324], .55);
  }
}

function toy(type) {
  const { color, light, shape } = TYPES[type];
  const group = new THREE.Group();
  if (shape === 'cat') kitten(group, type, color, light);
  if (shape === 'yarn') {
    oval(group, color, [.415, .398, .36], [0, 0, 0]);
    for (let i = 0; i < 11; i++) {
      const points = Array.from({ length: 29 }, (_, j) => {
        const a = j / 28 * Math.PI * 2;
        const x = (i - 5) * .069;
        const r = Math.sqrt(1 - (x / .43) ** 2);
        return [x * .78 + Math.cos(a) * .235 * r, x * -.58 + Math.cos(a) * .305 * r, Math.sin(a) * .364 * r];
      });
      line(group, points, .013, i % 3 === 0 ? light : 0xd93661);
    }
    line(group, [[.13, .15, .35], [.285, .21, .30], [.46, .20, .21], [.50, .02, .12], [.37, -.10, .19]], .024, light);
  }
  if (shape === 'fish') {
    oval(group, color, [.43, .26, .225], [.052, 0, 0]);
    oval(group, light, [.32, .125, .103], [.07, -.084, .14]);
    for (const side of [-1, 1]) oval(group, color, [.20, .099, .10], [-.385, side * .10, 0], -side * .58);
    oval(group, 0x328ac7, [.135, .068, .06], [-.045, -.018, .223], .4);
    oval(group, ink, [.045, .055, .025], [.269, .046, .190]);
    oval(group, 0xffffff, [.015, .016, .013], [.277, .063, .212]);
  }
  if (shape === 'cookie') {
    oval(group, color, [.42, .37, .21], [0, 0, 0]);
    oval(group, light, [.375, .328, .15], [0, .025, .085]);
    for (const [x, y] of [[-.20, .11], [.04, .19], [.19, .05], [.13, -.145], [-.14, -.13]]) {
      oval(group, 0x9d502d, [.055, .046, .022], [x, y, .208], x * 2);
    }
  }
  if (shape === 'bell') {
    oval(group, color, [.385, .385, .32], [0, 0, 0]).material = lacquer(color, .23, .21);
    oval(group, light, [.12, .07, .052], [-.10, .165, .275], .3);
    const loop = new THREE.Mesh(new THREE.TorusGeometry(.104, .043, 8, 21), lacquer(color, .23, .21));
    loop.position.y = .38;
    group.add(loop);
    line(group, [[-.23, -.14, .232], [0, -.19, .279], [.23, -.14, .232]], .026, 0x9b541e);
    oval(group, 0x9b541e, [.066, .060, .03], [0, -.18, .268]);
  }
  if (shape === 'mouse') {
    oval(group, color, [.39, .29, .29], [-.04, -.02, 0]);
    oval(group, light, [.21, .165, .24], [.225, -.07, .073]);
    for (const x of [-.11, .17]) {
      oval(group, color, [.145, .158, .085], [x, .242, .03]);
      oval(group, light, [.085, .09, .035], [x, .249, .10]);
    }
    oval(group, ink, [.048, .050, .028], [.18, .051, .294]);
    oval(group, 0xf58191, [.062, .053, .045], [.374, -.086, .221]);
    line(group, [[-.28, -.11, .035], [-.43, -.14, .06], [-.52, -.055, .11], [-.47, .033, .145]], .029, color);
  }
  return group;
}

function lightScene(scene) {
  scene.add(new THREE.HemisphereLight(0xfff0e2, 0x9d78c8, 2.15));
  for (const [color, intensity, location] of [
    [0xffe9d4, 3.25, [-3, 7, 5]], [0xffa6b4, 2.15, [4, 4, -4]], [0xcac7ff, .85, [5, 1, 2]],
  ]) {
    const light = new THREE.DirectionalLight(color, intensity);
    light.position.set(...location);
    scene.add(light);
  }
}

function basket() {
  const group = new THREE.Group();
  const profile = [[0, -.20], [2.15, -.20], [2.43, -.16], [2.62, -.07], [2.78, .12], [3.03, .53],
    [3.06, .68], [2.96, .72], [2.83, .50], [2.68, .23], [2.52, .02], [0, .02]];
  group.add(new THREE.Mesh(new THREE.LatheGeometry(profile.map(p => new THREE.Vector2(...p)), 84), lacquer(0x843b72, .55)));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(2.66, 64), lacquer(0xa45183, .64));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = .028;
  group.add(floor);
  const rings = [[2.53, -.09], [2.66, .01], [2.75, .13], [2.83, .25], [2.91, .37], [2.98, .49], [3.05, .64]];
  rings.forEach(([radius, y], index) => {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(radius, index === 6 ? .133 : .067, 9, 104),
      lacquer(index === 6 ? 0xf4a17f : index % 2 ? 0xdb7992 : 0xc56c8d, .48));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = y;
    group.add(rim);
  });
  const strand = line(group, rings.map(([radius, y], row) => {
    const a = row * .007;
    const r = radius + (row % 2 ? .056 : .009);
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  }), .036, 0xe8939d);
  group.remove(strand);
  const rotation = new THREE.Matrix4();
  for (const [offset, color] of [0xbd5d85, 0xe8939d].entries()) {
    const weaving = new THREE.InstancedMesh(strand.geometry, lacquer(color), 30);
    for (let i = 0; i < weaving.count; i++) {
      weaving.setMatrixAt(i, rotation.makeRotationY((i * 2 + offset) * Math.PI / 30));
    }
    group.add(weaving);
  }
  for (const side of [-1, 1]) {
    line(group, Array.from({ length: 15 }, (_, i) => {
      const a = i / 14 * Math.PI;
      return [side * (2.77 + .63 * Math.sin(a)), .66 + .23 * Math.sin(a), .68 * Math.cos(a)];
    }), .132, 0xed977c);
  }
  const label = new THREE.Group();
  const plaque = oval(label, 0xffcf98, [.42, .30, .105], [0, 0, 0]);
  plaque.material = lacquer(0xffcf98, .42);
  oval(label, 0xa45263, [.12, .089, .025], [0, -.055, .101]);
  for (const [x, y] of [[-.115, .06], [0, .102], [.115, .06]]) {
    oval(label, 0xa45263, [.040, .05, .020], [x, y, .099], -x * 2);
  }
  label.position.set(0, .34, 3.02);
  label.rotation.x = -.38;
  group.add(label);
  group.scale.z = .90;
  return group;
}

function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(48, 48, 0, 48, 48, 47);
  gradient.addColorStop(0, '#2e123bcb');
  gradient.addColorStop(.44, '#35154082');
  gradient.addColorStop(1, '#35154000');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 96, 96);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.output = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
    this.output.toneMapping = THREE.ACESFilmicToneMapping;
    this.output.toneMappingExposure = 1.15;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe5d7e4);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    lightScene(this.scene);
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 60);
    this.stage = new THREE.Group();
    this.scene.add(this.stage);
    this.stage.add(basket());
    this.shadow = shadowTexture();
    this.stage.add(this.makeShadow(8.0, 6.55, -.211, .52));
    this.world = new THREE.Group();
    this.stage.add(this.world);
    this.models = Object.fromEntries(Object.keys(TYPES).map(type => [type, toy(type)]));
    this.icons = this.makeIcons();
    this.views = new Map();
    this.raycaster = new THREE.Raycaster();
    this.effects = [];
    this.time = 0;
    this.shake = 0;
    this.round = null;
    this.geometry = new THREE.OctahedronGeometry(.085);
    this.effectMaterials = Object.fromEntries(Object.entries(TYPES).map(([type, item]) => [type, new THREE.MeshBasicMaterial({ color: item.light })]));
    this.size();
  }

  makeShadow(width, depth, y, opacity) {
    const material = new THREE.MeshBasicMaterial({ map: this.shadow, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 });
    const shadow = new THREE.Mesh(new THREE.PlaneGeometry(width, depth), material);
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.y = y;
    return shadow;
  }

  makeIcons() {
    const scene = new THREE.Scene();
    lightScene(scene);
    const camera = new THREE.OrthographicCamera(-.68, .68, .69, -.67, .1, 15);
    camera.position.set(0, .08, 4);
    camera.lookAt(0, .08, 0);
    this.output.setSize(96, 96, false);
    this.output.setClearColor(0x000000, 0);
    const icons = {};
    for (const [type, model] of Object.entries(this.models)) {
      scene.add(model);
      this.output.render(scene, camera);
      icons[type] = this.canvas.toDataURL();
      scene.remove(model);
    }
    return icons;
  }

  size() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    const pixels = Math.min(width / 7.45, height / 13.35);
    this.camera.left = -width / pixels / 2;
    this.camera.right = width / pixels / 2;
    this.camera.top = height / pixels / 2;
    this.camera.bottom = -height / pixels / 2;
    this.camera.updateProjectionMatrix();
    this.output.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.output.setSize(width, height, false);
  }

  point(position) {
    const projected = position.clone().project(this.camera);
    return { x: (projected.x + 1) * this.width / 2, y: (1 - projected.y) * this.height / 2 };
  }

  anchor(piece) {
    const view = this.views.get(piece.id);
    return view ? this.point(view.root.getWorldPosition(new THREE.Vector3())) : null;
  }

  hit(clientX, clientY, exposed) {
    const rect = this.canvas.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(
      2 * (clientX - rect.left) / rect.width - 1, 1 - 2 * (clientY - rect.top) / rect.height,
    ), this.camera);
    const models = [...this.views.values()].map(view => view.root);
    const hit = this.raycaster.intersectObjects(models, true)[0];
    if (!hit) return null;
    let object = hit.object;
    while (object.userData.piece === undefined) object = object.parent;
    return exposed.some(piece => piece.id === object.userData.piece) ? object.userData.piece : null;
  }

  burst(type, point, large = false) {
    if (reduced) return;
    const target = new THREE.Vector3((point.x / this.width) * 2 - 1, 1 - (point.y / this.height) * 2, -.45).unproject(this.camera);
    for (let i = 0; i < (large ? 25 : 8); i++) {
      const mesh = new THREE.Mesh(this.geometry, this.effectMaterials[type]);
      mesh.position.copy(target);
      this.scene.add(mesh);
      const angle = i * 2.399;
      const speed = .5 + (i % 5) * .38;
      this.effects.push({ mesh, life: 0, duration: .35 + (i % 5) * .065, vx: Math.cos(angle) * speed, vy: .8 + Math.sin(angle) * speed });
    }
    this.shake = large ? .11 : Math.max(this.shake, .026);
  }

  sync(game) {
    if (this.round !== game.round) {
      for (const view of this.views.values()) this.remove(view);
      this.views.clear();
      this.round = game.round;
      for (const effect of this.effects) this.scene.remove(effect.mesh);
      this.effects = [];
      this.shake = 0;
    }
    if (this.pileReference === game.pile) return;
    this.pileReference = game.pile;
    const ids = new Set(game.pile.map(piece => piece.id));
    for (const [id, view] of this.views) {
      if (ids.has(id)) continue;
      this.remove(view);
      this.views.delete(id);
    }
    const heights = new Map();
    for (const piece of game.pile) {
      const height = heights.get(piece.slot) ?? 0;
      heights.set(piece.slot, height + 1);
      let view = this.views.get(piece.id);
      if (!view || view.type !== piece.type) {
        if (view) this.remove(view);
        const root = this.models[piece.type].clone();
        root.userData.piece = piece.id;
        const shadow = this.makeShadow(1.15, .91, .064, .48);
        this.world.add(root, shadow);
        const fresh = game.phase === 'playing' && game.tick === 0 && !reduced;
        view = { root, shadow, type: piece.type, y: height * .52 + (fresh ? 1 + piece.id % 7 * .10 : 0), velocity: 0 };
        this.views.set(piece.id, view);
      }
      view.piece = piece;
      view.height = height * .52;
    }
  }

  remove(view) {
    this.world.remove(view.root, view.shadow);
    view.shadow.geometry.dispose();
    view.shadow.material.dispose();
  }

  draw(dt, game) {
    this.size();
    this.sync(game);
    if (!reduced && (game.phase === 'title' || game.phase === 'playing')) this.time += dt;
    this.shake *= Math.exp(-dt * 13);
    const title = game.phase === 'title';
    const center = title ? .48 : .465;
    const cameraLift = (center - .5) * (this.camera.top - this.camera.bottom);
    const cameraUp = new THREE.Vector3(0, .62, -.78).multiplyScalar(cameraLift);
    this.camera.position.set(0, 12, 9.5).add(cameraUp);
    this.camera.lookAt(cameraUp.x, cameraUp.y, cameraUp.z);
    this.stage.position.x = Math.sin(this.time * 85) * this.shake;
    this.stage.rotation.y = Math.sin(this.time * .8) * (title && !reduced ? .065 : .012);
    for (const view of this.views.values()) {
      const { piece } = view;
      if (game.phase !== 'paused') {
        if (reduced) view.y = view.height;
        else if (view.y !== view.height) {
          view.velocity -= 14 * dt;
          view.y += view.velocity * dt;
          if (view.y <= view.height) {
            view.y = view.height;
            view.velocity = view.velocity < -1.4 ? -view.velocity * .28 : 0;
            if (view.velocity) view.y += .002;
          }
        }
      }
      const wave = Math.sin(this.time * 2.75 + piece.id * .81);
      const rise = Math.max(0, view.y - view.height);
      view.root.position.set(piece.x + rise * .15 * Math.sin(piece.id), .38 + view.y + wave * .023, piece.z * .98 + view.height * .13);
      view.root.rotation.set(-.895 + wave * .08 - rise * .33, piece.angle * .53, piece.angle + wave * .08 + rise * .42);
      const scale = 1.04 + (piece.id % 4) * .029;
      view.root.scale.setScalar(scale);
      view.shadow.position.x = piece.x;
      view.shadow.position.z = piece.z * .98;
      view.shadow.visible = view.height === 0;
    }
    this.effects = this.effects.filter(effect => {
      effect.life += dt;
      if (effect.life >= effect.duration) {
        this.scene.remove(effect.mesh);
        return false;
      }
      effect.mesh.position.x += effect.vx * dt;
      effect.mesh.position.y += effect.vy * dt;
      effect.vy -= dt * 3;
      effect.mesh.rotation.y += dt * 7;
      effect.mesh.rotation.x += dt * 5;
      effect.mesh.scale.setScalar(1 - effect.life / effect.duration);
      return true;
    });
    this.output.render(this.scene, this.camera);
  }
}
