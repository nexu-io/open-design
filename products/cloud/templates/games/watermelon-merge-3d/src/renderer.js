import * as THREE from '../vendor/three.module.min.js';
import { BOARD, FRUITS, PHYSICS } from './config.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const proj = new THREE.Vector3();

function makeTexture(size, paint) {
  const surface = document.createElement('canvas');
  surface.width = size;
  surface.height = size;
  paint(surface.getContext('2d'), size);
  const texture = new THREE.CanvasTexture(surface);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function fruitSkin(spec, tier) {
  return makeTexture(256, (ctx, s) => {
    const shade = ctx.createLinearGradient(0, 0, 0, s);
    shade.addColorStop(0, spec.accent);
    shade.addColorStop(.42, spec.color);
    shade.addColorStop(1, spec.color);
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, s, s);
    let seed = 610 + tier;
    const roll = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
    if (spec.shape === 'melon') {
      for (let stripe = -1; stripe < 9; stripe++) {
        ctx.beginPath();
        for (let row = 0; row <= s; row += 2) {
          const x = stripe * 32 + Math.sin(row * .046 + stripe) * 3 + Math.sin(row * .117) * 1.6;
          ctx.lineTo(x, row);
        }
        ctx.lineWidth = 11;
        ctx.strokeStyle = '#176642';
        ctx.stroke();
        ctx.lineWidth = 3;
        ctx.strokeStyle = '#478b39';
        ctx.stroke();
      }
    }
    if (spec.shape === 'pineapple') {
      for (let y = -12; y < s + 18; y += 22) {
        for (let x = -16; x < s + 20; x += 25) {
          const a = x + (Math.round(y / 22) % 2) * 12.5;
          ctx.beginPath();
          ctx.moveTo(a, y - 10); ctx.lineTo(a + 12, y); ctx.lineTo(a, y + 10); ctx.lineTo(a - 12, y);
          ctx.closePath();
          ctx.fillStyle = roll() > .5 ? '#edaf3c' : '#fbd36b';
          ctx.fill(); ctx.strokeStyle = '#cf903e'; ctx.stroke();
          ctx.fillStyle = '#f9e097'; ctx.fillRect(a - 1, y - 3, 2, 4);
        }
      }
    }
    const density = ['citrus', 'lime', 'honeydew'].includes(spec.shape) ? 1150 : 330;
    for (let dot = 0; dot < density; dot++) {
      const x = roll() * s, y = roll() * s;
      ctx.globalAlpha = .07 + roll() * .15;
      ctx.fillStyle = roll() > .4 ? '#fff4c6' : '#763142';
      ctx.beginPath(); ctx.arc(x, y, .35 + roll() * 1.2, 0, Math.PI * 2); ctx.fill();
    }
  });
}

function leafGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.quadraticCurveTo(.07, .24, .48, .26);
  shape.quadraticCurveTo(.36, -.06, 0, 0);
  return new THREE.ShapeGeometry(shape, 10);
}

function ellipsoid(rx, ry, rz) {
  const geo = new THREE.SphereGeometry(1, 36, 24);
  geo.scale(rx, ry, rz);
  return geo;
}

export class Renderer {
  constructor(canvas, effects, scoreboard, dock) {
    this.canvas = canvas;
    this.effects = effects;
    this.scoreboard = scoreboard;
    this.dock = dock;
    this.scene = new THREE.Scene();
    this.foreground = new THREE.Group();
    this.scene.add(this.foreground);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      // Composite the scene's backdrop below WebGL to avoid the fullscreen shader on SwiftShader.
      const backdrop = this.scene.background.image;
      backdrop.className = 'scene-backdrop';
      backdrop.alt = '';
      canvas.before(backdrop);
    });
    this.engine = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
    this.engine.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    this.engine.outputColorSpace = THREE.SRGBColorSpace;
    this.engine.toneMapping = THREE.ACESFilmicToneMapping;
    this.engine.toneMappingExposure = 1.16;
    this.camera = new THREE.OrthographicCamera();
    this.world = new THREE.Group();
    this.foreground.add(this.world, new THREE.HemisphereLight('#fff5dc', '#8391a4', 2.15));
    const light = new THREE.DirectionalLight('#fff1dc', 3);
    light.position.set(-5, 9, 7);
    const rim = new THREE.DirectionalLight('#d3f8ff', 2.25);
    rim.position.set(5, 6, -3);
    this.foreground.add(light, rim);
    this.leaf = leafGeometry();
    this.green = new THREE.MeshStandardMaterial({ color: '#287249', side: THREE.DoubleSide, roughness: .54 });
    this.stem = new THREE.MeshStandardMaterial({ color: '#78413d', roughness: .85 });
    this.calyx = new THREE.MeshStandardMaterial({ color: '#554197', roughness: .7 });
    this.stemGeo = new THREE.CylinderGeometry(.033, .049, .27, 8);
    this.capGeo = new THREE.CylinderGeometry(.22, .13, .11, 5);
    this.skins = FRUITS.map((spec, tier) => new THREE.MeshPhysicalMaterial({
      map: fruitSkin(spec, tier), roughness: .32, clearcoat: .62, clearcoatRoughness: .23,
    }));
    const shapes = [[1,.94,1], [1,.94,1], [1,.97,.98], [1,.92,.97], [1,.97,1],
      [1,.91,.97], [.94,1.05,.9], [.88,1.02,.88], [1,.98,.99], [1,.94,.98]];
    this.geometries = shapes.map((axes, tier) => {
      const geo = ellipsoid(...axes);
      const position = geo.getAttribute('position');
      if ([0, 4, 5, 6, 7].includes(tier)) {
        for (let i = 0; i < position.count; i++) {
          const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
          const upper = Math.max(0, y);
          if (tier === 6) {
            const taper = 1.09 - y * .32;
            position.setXYZ(i, x * taper, y + .08, z * taper);
          } else if (tier === 7) {
            const broad = 1 + .13 * Math.cos(y * 2.8);
            position.setXYZ(i, x * broad, y, z * broad);
          } else if (tier === 4) {
            position.setZ(i, z * (1 - .085 * Math.exp(-x * x * 95) * upper));
          } else {
            position.setY(i, y - .14 * upper ** 9);
          }
        }
        geo.computeVertexNormals();
      }
      return geo;
    });
    this.shadowMap = makeTexture(64, (ctx, size) => {
      const gradient = ctx.createRadialGradient(32, 32, 2, 32, 32, 32);
      gradient.addColorStop(0, 'rgba(23,24,58,.48)');
      gradient.addColorStop(.45, 'rgba(23,24,58,.27)');
      gradient.addColorStop(1, 'rgba(23,24,58,0)');
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, size, size);
    });
    this.shadowGeo = new THREE.PlaneGeometry(2.5, 2.5);
    this.shadowMat = new THREE.MeshBasicMaterial({ map: this.shadowMap, transparent: true, depthWrite: false });
    this.orbs = new Map();
    this.board = new THREE.Group();
    this.showcase = new THREE.Group();
    this.world.add(this.board, this.showcase);
    this.displayFruits = [[9, .02, 2.12, .42, 2.05], [7, 2.27, .9, -.07, 1.04],
      [5, -2.16, 1.04, .8, .95], [3, -1.51, .57, 1.92, .71], [1, 1.33, .38, 2.18, .47]]
      .map(([tier, x, y, z, scale]) => {
        const node = this.makeFruit(tier);
        node.scale.setScalar(scale);
        node.position.set(x, y, z);
        this.showcase.add(node);
        return { node, y, x };
      });
    const pedestalShadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
    pedestalShadow.position.set(0, -.48, .6);
    pedestalShadow.rotation.x = -Math.PI / 2;
    pedestalShadow.scale.set(3.1, 1.24, 1);
    this.showcase.add(pedestalShadow);
    this.guideGeometry = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 1, 0)]);
    this.guide = new THREE.Line(this.guideGeometry, new THREE.LineDashedMaterial({
      color: '#316d65', dashSize: .105, gapSize: .12, transparent: true, opacity: .61, depthWrite: false,
    }));
    this.world.add(this.guide);
    this.previewTier = -1;
    this.clock = 0;
    this.kick = 0;
    this.bursts = [];
    this.labels = [];
    this.particlePositions = new Float32Array(480 * 3);
    this.particleColors = new Float32Array(480 * 3);
    this.particleGeo = new THREE.BufferGeometry();
    this.particleGeo.setAttribute('position', new THREE.BufferAttribute(this.particlePositions, 3));
    this.particleGeo.setAttribute('color', new THREE.BufferAttribute(this.particleColors, 3));
    this.particleGeo.setDrawRange(0, 0);
    const particle = makeTexture(32, (ctx, s) => {
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.moveTo(s / 2, 0); ctx.lineTo(s, s / 2);
      ctx.lineTo(s / 2, s); ctx.lineTo(0, s / 2); ctx.fill();
    });
    const points = new THREE.Points(this.particleGeo, new THREE.PointsMaterial({
      map: particle, vertexColors: true, size: .105, transparent: true, alphaTest: .28, depthWrite: false,
    }));
    points.frustumCulled = false;
    this.world.add(points);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas);
  }

  makeFruit(tier) {
    const group = new THREE.Group();
    group.add(new THREE.Mesh(this.geometries[tier], this.skins[tier]));
    if (tier === 1) {
      const cap = new THREE.Mesh(this.capGeo, this.calyx);
      cap.position.y = .92; cap.rotation.y = .4; group.add(cap);
    } else if (tier === 7) {
      for (let i = 0; i < 8; i++) {
        const pivot = new THREE.Group();
        const leaf = new THREE.Mesh(this.leaf, this.green);
        pivot.position.y = .87; pivot.rotation.y = i * Math.PI / 4;
        leaf.rotation.z = .78 + (i % 2) * .43;
        leaf.scale.setScalar(1.48 - (i % 2) * .3);
        pivot.add(leaf); group.add(pivot);
      }
    } else if (tier < 7) {
      const stem = new THREE.Mesh(this.stemGeo, this.stem);
      stem.position.y = tier === 6 ? 1.16 : .94;
      stem.rotation.z = -.31;
      const leaf = new THREE.Mesh(this.leaf, this.green);
      leaf.position.set(.015, stem.position.y + .06, .015);
      leaf.rotation.set(-.36, -.38, .14);
      group.add(stem, leaf);
    }
    return group;
  }

  resize() {
    this.w = this.canvas.clientWidth || 390;
    this.h = this.canvas.clientHeight || 844;
    this.engine.setSize(this.w, this.h, false);
    this.positionCamera(this.inTitle ?? true);
  }

  positionCamera(title) {
    let span = Math.max(12.75, 7.35 * this.h / this.w);
    let y = 2.52;
    if (!title) {
      const canvasTop = this.canvas.getBoundingClientRect().top;
      const top = this.scoreboard.getBoundingClientRect().bottom - canvasTop + 10;
      const bottom = this.dock.getBoundingClientRect().top - canvasTop - 15;
      span = Math.max(span, 9.05 * this.h / Math.max(1, bottom - top));
      y = 4.01 + ((top + bottom) / 2 - this.h / 2) * span / this.h / .98;
    }
    const halfW = span * this.w / this.h / 2;
    this.camera.left = -halfW; this.camera.right = halfW;
    this.camera.top = span / 2; this.camera.bottom = -span / 2;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(0, y + 3, 15);
    this.camera.lookAt(0, y, 0);
    this.camera.updateMatrixWorld();
  }

  buildBoard(width, rim) {
    this.board.traverse(node => {
      if (node.isMesh || node.isLine) {
        node.geometry.dispose();
        node.material.dispose();
      }
    });
    this.board.clear();
    const mesh = (w, h, d, color, x, y, z, opacity = 1) => {
      const material = new THREE.MeshStandardMaterial({
        color, roughness: .38, metalness: .08, transparent: opacity < 1, opacity, depthWrite: opacity === 1,
      });
      const object = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
      object.position.set(x, y, z);
      this.board.add(object);
    };
    mesh(width + .35, .29, 2.35, '#235b51', 0, -.23, .14);
    mesh(width + .37, .08, 2.4, '#87d3ab', 0, -.075, .14);
    mesh(width + .12, .06, 2.11, '#6eaf99', 0, -.02, .14);
    mesh(width + .37, .055, .045, '#e7f0cc', 0, -.134, 1.35);
    mesh(width, rim, .035, '#d6f5ce', 0, rim / 2, -.98, .17);
    for (const side of [-1, 1]) {
      const x = side * (width / 2 + .065);
      mesh(.11, rim, 2.08, '#b9f0d5', x, rim / 2, .06, .24);
      mesh(.065, rim + .02, .06, '#508d7b', x, rim / 2, 1.08);
      mesh(.045, rim + .02, .045, '#91c7ae', x, rim / 2, -.98);
      mesh(.17, .095, 2.13, '#589b84', x, rim, .06);
      mesh(.2, .31, .13, '#306b61', x, .04, 1.09);
      for (let mark = 1; mark < rim; mark++) {
        mesh(.14, .022, .031, '#689f8c', x - side * .035, mark, 1.12);
      }
    }
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-width / 2, rim, .9), new THREE.Vector3(width / 2, rim, .9),
    ]), new THREE.LineDashedMaterial({ color: '#ba596c', dashSize: .12, gapSize: .09, transparent: true, opacity: .68 }));
    line.computeLineDistances();
    this.board.add(line);
    this.fillLine = line;
  }

  aimAt(clientX) {
    const offset = (clientX - this.canvas.getBoundingClientRect().left) / this.w;
    return this.camera.left + (this.camera.right - this.camera.left) * offset;
  }

  resetEffects() {
    this.bursts = [];
    for (const { element } of this.labels) element.remove();
    this.labels = [];
    this.kick = 0;
  }

  react(event) {
    if (event.type === 'land') {
      this.kick = Math.max(this.kick, event.strength * .075);
      return;
    }
    if (event.type !== 'merge') return;
    this.kick = Math.max(this.kick, .14 + .055 * event.combo);
    const color = new THREE.Color(FRUITS[event.tier].accent);
    for (let i = 0; i < (reducedMotion ? 8 : 37); i++) {
      const angle = i * 2.39996;
      const speed = 1.3 + Math.random() * 3.3;
      this.bursts.push({ x: event.x, y: event.y, z: .52 + Math.random(), vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed + 1.9, life: .35 + Math.random() * .43, color });
    }
    this.bursts.splice(0, Math.max(0, this.bursts.length - 480));
    const element = document.createElement('span');
    element.className = 'score-pop';
    element.textContent = event.combo > 1 ? `+${event.points} · ×${event.combo} COMBO` : `+${event.points}`;
    this.effects.append(element);
    this.labels.push({ x: event.x, y: event.y + .25, life: 1.03, element });
  }

  draw(game, dt) {
    this.clock += dt;
    const title = game.phase === 'title';
    if (title !== this.inTitle) {
      this.inTitle = title;
      this.positionCamera(title);
    }
    this.board.visible = !title;
    this.showcase.visible = title;
    if (title) {
      for (const [i, { node, y, x }] of this.displayFruits.entries()) {
        const t = reducedMotion ? 0 : this.clock;
        node.position.y = y + Math.sin(t * 1.55 + i * 1.29) * (.09 + i * .024);
        node.position.x = x + Math.sin(t * 1.03 + i) * .085;
        node.rotation.set(.07 * i, t * (.22 + i * .025) + i, Math.sin(t * 1.26 + i) * .19);
      }
    } else if (this.boardWidth !== game.width || this.boardRim !== game.rim) {
      this.boardWidth = game.width; this.boardRim = game.rim;
      this.buildBoard(game.width, game.rim);
    }
    const active = new Set(title ? [] : game.fruits);
    for (const [fruit, display] of this.orbs) {
      if (active.has(fruit)) continue;
      this.world.remove(display.mesh, display.shadow);
      this.orbs.delete(fruit);
    }
    for (const fruit of active) {
      if (!this.orbs.has(fruit)) {
        const mesh = this.makeFruit(fruit.tier);
        const shadow = new THREE.Mesh(this.shadowGeo, this.shadowMat);
        shadow.rotation.x = -Math.PI / 2;
        this.world.add(mesh, shadow);
        this.orbs.set(fruit, { mesh, shadow });
      }
      const { mesh, shadow } = this.orbs.get(fruit);
      const r = fruit.r * (.83 + .17 * Math.min(1, fruit.age * 9));
      mesh.scale.setScalar(r);
      mesh.position.set(fruit.x, fruit.y, 0);
      mesh.rotation.set(.09, fruit.tier * 1.1, fruit.angle);
      shadow.position.set(fruit.x, .018 + fruit.tier * .0005, .19);
      shadow.scale.setScalar(fruit.r * Math.max(.46, 1 - (fruit.y - fruit.r) * .14));
    }
    const dropping = game.phase === 'playing' && game.remaining > 0;
    if (dropping && this.previewTier !== game.current) {
      if (this.preview) this.world.remove(this.preview);
      this.preview = this.makeFruit(game.current);
      this.previewTier = game.current;
      this.world.add(this.preview);
    }
    if (this.preview) {
      this.preview.visible = dropping;
      this.preview.scale.setScalar(FRUITS[game.current].radius * (game.canDrop ? 1 : .82));
      this.preview.position.set(game.aimX, BOARD.drop, 0);
      this.preview.rotation.y = reducedMotion ? 0 : this.clock * .8;
    }
    this.guide.visible = dropping;
    if (dropping) {
      const position = this.guideGeometry.getAttribute('position');
      position.setXYZ(0, game.aimX, .1, .2);
      position.setXYZ(1, game.aimX, BOARD.drop - FRUITS[game.current].radius - .1, .2);
      position.needsUpdate = true;
      this.guideGeometry.computeBoundingSphere();
      this.guide.computeLineDistances();
      this.guide.material.opacity = game.canDrop ? .54 : .2;
    }
    if (this.fillLine) this.fillLine.material.opacity = .55 + .4 * game.overflow / PHYSICS.overflowTime;
    this.kick *= Math.exp(-dt * 15);
    this.world.position.x = reducedMotion ? 0 : Math.sin(this.clock * 91) * this.kick;
    this.drawEffects(game.phase === 'paused' ? 0 : dt);
    this.engine.render(this.foreground, this.camera);
  }

  drawEffects(dt) {
    this.bursts = this.bursts.filter(particle => particle.life > 0);
    for (const [i, p] of this.bursts.entries()) {
      p.life -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy -= dt * 6;
      this.particlePositions.set([p.x, p.y, p.z], i * 3);
      this.particleColors.set([p.color.r, p.color.g, p.color.b], i * 3);
    }
    this.particleGeo.attributes.position.needsUpdate = true;
    this.particleGeo.attributes.color.needsUpdate = true;
    this.particleGeo.setDrawRange(0, this.bursts.length);
    this.labels = this.labels.filter(label => {
      label.life -= dt;
      if (label.life <= 0) {
        label.element.remove();
        return false;
      }
      proj.set(label.x, label.y + (reducedMotion ? 0 : 1.03 - label.life) * .88, 1.5).project(this.camera);
      label.element.style.left = `${(proj.x * .5 + .5) * this.w}px`;
      label.element.style.top = `${(.5 - proj.y * .5) * this.h}px`;
      label.element.style.opacity = Math.min(1, label.life * 4);
      return true;
    });
  }
}
