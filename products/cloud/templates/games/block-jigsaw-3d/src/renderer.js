import * as THREE from '../vendor/three.module.min.js';
import { makeLevel, bounds, cellId } from './game.js';

const clamp = THREE.MathUtils.clamp;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

function bevel(w, d, height, edge) {
  const shape = new THREE.Shape();
  const x = w / 2 - edge;
  const z = d / 2 - edge;
  const r = Math.min(edge * .8, x, z);
  shape.moveTo(-x + r, -z);
  shape.lineTo(x - r, -z);
  shape.quadraticCurveTo(x, -z, x, -z + r);
  shape.lineTo(x, z - r);
  shape.quadraticCurveTo(x, z, x - r, z);
  shape.lineTo(-x + r, z);
  shape.quadraticCurveTo(-x, z, -x, z - r);
  shape.lineTo(-x, -z + r);
  shape.quadraticCurveTo(-x, -z, -x + r, -z);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: height - edge * 2, bevelEnabled: true, bevelThickness: edge, bevelSize: edge, bevelSegments: 3, curveSegments: 3,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, edge, 0);
  return geo;
}

const tile = bevel(.94, .94, .36, .082);
const cushion = bevel(.99, .99, .24, .09);
const floor = bevel(.955, .955, .065, .023);
const slotBase = bevel(1, 1, .085, .036);
const rim = bevel(.24, 1.12, .21, .065);
const shard = new THREE.IcosahedronGeometry(.07, 0);
const glint = new THREE.CircleGeometry(.045, 12);
const finish = (color, roughness = .36) => new THREE.MeshPhysicalMaterial({ color, roughness, clearcoat: .82, clearcoatRoughness: .23 });
const base = finish(0x6e58a4, .43);
const socket = finish(0xc6b5e8, .68);
const edge = finish(0xe7d9ff);
const slotMaterial = finish(0xd9cdea, .78);
const materialCache = new Map();
function blockMaterial(color) {
  if (!materialCache.has(color)) materialCache.set(color, finish(color, .28));
  return materialCache.get(color);
}

function mesh(parent, geo, material, x, y, z, shadow = false) {
  const item = new THREE.Mesh(geo, material);
  item.position.set(x, y, z);
  item.castShadow = shadow;
  item.receiveShadow = shadow;
  parent.add(item);
  return item;
}

function makeBlock(parent, shape, material) {
  const group = new THREE.Group();
  parent.add(group);
  for (const [x, z] of shape) mesh(group, tile, material, x, 0, z, true);
  return group;
}

function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, '#3120567a');
  gradient.addColorStop(.58, '#46326e35');
  gradient.addColorStop(1, '#46326e00');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false });
}

export class PuzzleRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xe8e3f1);
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 90);
    this.camera.position.set(0, 13, 8);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8e77bc, 2.05));
    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.15);
    keyLight.position.set(-4, 9, 5);
    keyLight.castShadow = true;
    Object.assign(keyLight.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: .1, far: 28 });
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.normalBias = .023;
    this.scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xd9cdff, 1.9);
    rimLight.position.set(5, 4, -6);
    this.scene.add(rimLight);
    this.pointer = new THREE.Vector2();
    this.ray = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
    this.board = new THREE.Group();
    this.dock = new THREE.Group();
    this.fx = new THREE.Group();
    this.scene.add(this.board, this.dock, this.fx);
    this.blob = shadowTexture();
    this.shadowGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.good = new THREE.MeshBasicMaterial({ color: 0x75ffd2, transparent: true, opacity: .52, depthWrite: false });
    this.bad = new THREE.MeshBasicMaterial({ color: 0xff577b, transparent: true, opacity: .58, depthWrite: false });
    this.ghost = new THREE.Group();
    this.board.add(this.ghost);
    this.particles = [];
    this.shake = 0;
    this.clock = 0;
    this.demo = makeLevel(4);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.background = texture;
      this.scene.background = texture;
      this.cropBackground();
    });
  }

  cropBackground() {
    if (!this.background || !this.width) return;
    const image = this.background.image;
    const ratio = (this.width / this.height) / (image.width / image.height);
    const texture = this.background;
    texture.repeat.set(Math.min(1, ratio), Math.min(1, 1 / ratio));
    texture.offset.set((1 - texture.repeat.x) / 2, (1 - texture.repeat.y) / 2);
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    const w = this.width / 96;
    const h = this.height / 96;
    Object.assign(this.camera, { left: -w / 2, right: w / 2, top: h / 2, bottom: -h / 2 });
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(this.width, this.height, false);
    this.cropBackground();
  }

  point(x, y, height = 0) {
    this.pointer.set(x / this.width * 2 - 1, 1 - y / this.height * 2);
    this.ray.setFromCamera(this.pointer, this.camera);
    this.plane.constant = -height;
    return this.ray.ray.intersectPlane(this.plane, new THREE.Vector3());
  }

  screen(point) {
    const p = point.clone().project(this.camera);
    return { x: (p.x + 1) * this.width / 2, y: (1 - p.y) * this.height / 2 };
  }

  anchor(x, y, piece, offset = { x: 0, z: 0 }) {
    const p = this.point(x, y, this.scale * .26);
    const { w, h } = bounds(piece.shape);
    return {
      x: Math.round((p.x - this.origin.x) / this.scale - (w - 1) / 2 - offset.x),
      z: Math.round((p.z - this.origin.z) / this.scale - (h - 1) / 2 - offset.z),
    };
  }

  localPoint(x, y) {
    const p = this.point(x, y, this.scale * .26);
    return { x: (p.x - this.origin.x) / this.scale, z: (p.z - this.origin.z) / this.scale };
  }

  layout(level, rect, slots, isTitle) {
    this.isTitle = isTitle;
    this.level = isTitle ? this.demo : level;
    const { w, h, cells, holes } = this.level;
    const px = Math.max(6, Math.min((rect.width - 12) / (w + .6), (rect.height - 12) / (h * .852 + 1.05), isTitle ? 65 : 72));
    this.scale = px / 96;
    const center = this.point(rect.left + rect.width / 2, rect.top + rect.height * (isTitle ? .56 : .51));
    this.origin = center.add(new THREE.Vector3(-(w - 1) * this.scale / 2, 0, -(h - 1) * this.scale / 2));
    this.board.position.copy(this.origin);
    this.board.scale.setScalar(this.scale);
    this.board.clear();
    this.ghost.clear();
    this.board.add(this.ghost);
    mesh(this.board, this.shadowGeometry, this.blob, (w - 1) / 2, -.32, (h - 1) / 2 + .45).scale.set(w + 2.3, 1, h + 2.4);
    for (const [x, z] of cells) {
      mesh(this.board, cushion, base, x, -.25, z, true);
      mesh(this.board, floor, socket, x, -.025, z, true);
      for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (holes.has(cellId(x + dx, z + dz))) continue;
        const side = mesh(this.board, rim, edge, x + dx * .51, -.035, z + dz * .51, true);
        if (dz) side.rotation.y = Math.PI / 2;
      }
    }
    this.dock.clear();
    this.slots = slots;
    this.slotPositions = slots.map(slot => {
      const q = this.point(slot.left + slot.width / 2, slot.top + slot.height / 2);
      mesh(this.dock, this.shadowGeometry, this.blob, q.x, -.16, q.z + .08).scale.set(slot.width / 89, 1, slot.height / 70);
      mesh(this.dock, slotBase, slotMaterial, q.x, -.115, q.z).scale.set((slot.width - 8) / 96, 1, (slot.height - 10) / 82);
      return q;
    });
    this.blocks = new THREE.Group();
    this.board.add(this.blocks);
    this.draggable = new THREE.Group();
    this.scene.add(this.draggable);
    if (this.previousDraggable) this.previousDraggable.removeFromParent();
    this.previousDraggable = this.draggable;
    this.dockBlocks = new THREE.Group();
    this.dock.add(this.dockBlocks);
    this.drawPieces();
  }

  drawPieces(dragged) {
    this.blocks.clear();
    this.dockBlocks.clear();
    this.floating = [];
    this.level.pieces.forEach((piece, i) => {
      const mat = blockMaterial(piece.color);
      if (this.isTitle) {
        const group = makeBlock(this.blocks, piece.solution, mat);
        group.position.y = i === 1 || i === 4 ? .52 : .055;
        if (group.position.y > .1) this.floating.push(group);
      } else if (piece !== dragged && piece.at) {
        const group = makeBlock(this.blocks, piece.shape, mat);
        group.position.set(piece.at.x, .05, piece.at.z);
      } else if (piece !== dragged) {
        const slot = this.slots[i];
        const { w, h } = bounds(piece.shape);
        const size = Math.min((slot.width - 16) / (w * 96), (slot.height - 11) / ((h * .852 + .24) * 96), .42);
        const group = makeBlock(this.dockBlocks, piece.shape, mat);
        group.scale.setScalar(size);
        group.position.copy(this.slotPositions[i]).add(new THREE.Vector3(-(w - 1) * size / 2, 0, -(h - 1) * size / 2));
      }
    });
  }

  preview(piece, anchor, valid, pointer, offset) {
    if (!piece) {
      this.ghost.clear();
      this.draggable.clear();
      this.previewShape = null;
      return;
    }
    const { w, h } = bounds(piece.shape);
    if (this.previewShape !== piece.shape || !this.ghost.children.length) {
      this.ghost.clear();
      this.draggable.clear();
      makeBlock(this.ghost, piece.shape, this.good);
      if (pointer) makeBlock(this.draggable, piece.shape, blockMaterial(piece.color));
      this.previewShape = piece.shape;
    }
    for (const child of this.ghost.children[0].children) child.material = valid ? this.good : this.bad;
    this.ghost.position.set(anchor.x, .07, anchor.z);
    this.ghost.scale.setY(.35);
    this.ghost.visible = anchor.x >= -w + 1 && anchor.z >= -h + 1 && anchor.x < this.level.w && anchor.z < this.level.h;
    if (pointer) {
      if (!this.draggable.children.length) makeBlock(this.draggable, piece.shape, blockMaterial(piece.color));
      const p = this.point(pointer.x, pointer.y, this.scale * .62);
      this.draggable.position.set(p.x - ((w - 1) / 2 + offset.x) * this.scale, this.scale * .52, p.z - ((h - 1) / 2 + offset.z) * this.scale);
      this.draggable.scale.setScalar(this.scale);
    } else {
      this.draggable.clear();
    }
  }

  burst(piece, victory) {
    if (reduced) return;
    const cells = victory ? this.level.cells : piece.shape.map(([x, z]) => [x + piece.at.x, z + piece.at.z]);
    for (const [x, z] of cells) {
      for (let i = 0; i < (victory ? 3 : 5); i++) {
        const material = new THREE.MeshBasicMaterial({ color: i % 3 ? piece.color : 0xfff6cf, transparent: true, depthWrite: false });
        const dot = mesh(this.fx, i % 3 ? shard : glint, material, 0, 0, 0);
        dot.position.set(x, .45, z).multiplyScalar(this.scale).add(this.origin);
        dot.scale.setScalar(this.scale * (1 + Math.random()));
        this.particles.push({ dot, life: .45 + Math.random() * .45, v: new THREE.Vector3(Math.random() - .5, .7 + Math.random(), Math.random() - .5).multiplyScalar(victory ? 2.6 : 1.5) });
      }
    }
    this.shake = victory ? .28 : .10;
  }

  clearEffects() {
    for (const { dot } of this.particles) dot.material.dispose();
    this.fx.clear();
    this.particles.length = 0;
    this.shake = 0;
  }

  draw(dt) {
    if (!this.origin) return;
    this.clock += dt;
    this.board.position.copy(this.origin);
    if (this.isTitle && !reduced) this.floating.forEach((group, i) => {
      group.position.y = .66 + Math.sin(this.clock * 2.1 + i * 2) * .27;
    });
    this.shake = Math.max(0, this.shake - dt);
    this.board.position.x += Math.sin(this.clock * 105) * this.shake * .25;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.fx.remove(p.dot);
        p.dot.material.dispose();
        this.particles.splice(i, 1);
        continue;
      }
      p.v.y -= 3.5 * dt;
      p.dot.position.addScaledVector(p.v, dt);
      p.dot.rotation.x += dt * 8;
      p.dot.rotation.z += dt * 5;
      p.dot.material.opacity = Math.min(1, p.life * 4);
    }
    this.renderer.render(this.scene, this.camera);
  }
}
