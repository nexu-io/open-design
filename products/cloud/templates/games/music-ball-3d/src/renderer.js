import * as THREE from '../vendor/three.module.min.js';
import { TRACK } from './config.js';

const TAU = Math.PI * 2;
const TILE_DEPTH = 1.74;
const AVAILABLE_TILES = 13;
const PARTICLE_COUNT = 96;
const Z_AXIS = new THREE.Vector3(0, 0, 1);

function radialTexture(stops) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([stop, color]) => gradient.addColorStop(stop, color));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function roundedTile(depth, bevel) {
  const x = 0.5 - bevel;
  const y = TILE_DEPTH / 2 - bevel;
  const radius = 0.13;
  const shape = new THREE.Shape();
  shape.moveTo(-x + radius, -y);
  shape.lineTo(x - radius, -y);
  shape.quadraticCurveTo(x, -y, x, -y + radius);
  shape.lineTo(x, y - radius);
  shape.quadraticCurveTo(x, y, x - radius, y);
  shape.lineTo(-x + radius, y);
  shape.quadraticCurveTo(-x, y, -x, y - radius);
  shape.lineTo(-x, -y + radius);
  shape.quadraticCurveTo(-x, -y, -x + radius, -y);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
    bevelSegments: 2, curveSegments: 5, steps: 1,
  });
  geometry.rotateX(-Math.PI / 2);
  return geometry;
}

export class TrackRenderer {
  constructor(canvas, popups) {
    this.canvas = canvas;
    this.popups = popups;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.webgl = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.webgl.setClearColor(0x0a1024);
    this.webgl.setPixelRatio(Math.min(devicePixelRatio || 1, 1.65));
    this.webgl.outputColorSpace = THREE.SRGBColorSpace;
    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x10132a, 0.043);
    this.camera = new THREE.PerspectiveCamera(47, 1, 0.1, 90);
    this.scene.add(new THREE.HemisphereLight(0xceddff, 0x4b297d, 2.05));

    const softbox = new THREE.DirectionalLight(0xf4f5ff, 3.1);
    softbox.position.set(-3, 6, 4);
    this.scene.add(softbox);
    this.rimLight = new THREE.DirectionalLight(0x916aff, 2.6);
    this.rimLight.position.set(2, 2, -4);
    this.scene.add(this.rimLight);

    this.glow = radialTexture([[0, '#fff'], [0.23, '#ffffffb0'], [0.55, '#ffffff36'], [1, '#ffffff00']]);
    this.shadowInk = radialTexture([[0, '#000d'], [0.52, '#0007'], [1, '#0000']]);
    this.createTrack();
    this.createOrb();
    this.createEffects();

    this.point = new THREE.Vector3();
    this.elapsed = this.drum = this.impact = this.shake = 0;
    new THREE.TextureLoader().load('./assets/bg.jpg', (texture) => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
      this.cropBackground();
    });
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.webgl.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.fov = Math.max(44, THREE.MathUtils.radToDeg(2 * Math.atan(0.365 / this.camera.aspect)));
    this.camera.updateProjectionMatrix();
    this.cropBackground();
  }

  cropBackground() {
    const texture = this.scene.background;
    if (!texture?.image) return;
    const fit = this.camera.aspect / (texture.image.width / texture.image.height);
    texture.repeat.set(Math.min(fit, 1), Math.min(1 / fit, 1));
    texture.offset.copy(texture.repeat).multiplyScalar(-0.5).addScalar(0.5);
  }

  createTrack() {
    const chassis = roundedTile(0.19, 0.045);
    const edge = roundedTile(0.027, 0.02);
    const deck = roundedTile(0.032, 0.032);
    const body = new THREE.MeshPhysicalMaterial({ color: 0x252754, metalness: 0.51, roughness: 0.31, clearcoat: 0.8 });
    const stripe = new THREE.BoxGeometry(0.42, 0.008, 0.035);
    const target = new THREE.RingGeometry(0.13, 0.151, 40).rotateX(-Math.PI / 2);
    const core = new THREE.CircleGeometry(0.043, 20).rotateX(-Math.PI / 2);
    const shadow = new THREE.PlaneGeometry(1.86, 2.48).rotateX(-Math.PI / 2);
    const shadowMaterial = new THREE.MeshBasicMaterial({ map: this.shadowInk, transparent: true, depthWrite: false, opacity: 0.64 });
    this.tiles = Array.from({ length: AVAILABLE_TILES }, () => {
      const group = new THREE.Group();
      const surface = new THREE.MeshPhysicalMaterial({
        roughness: 0.22, metalness: 0.26, clearcoat: 1, clearcoatRoughness: 0.17, emissiveIntensity: 0.35,
      });
      const trim = new THREE.MeshBasicMaterial();
      const marks = new THREE.MeshBasicMaterial();
      const base = new THREE.Mesh(chassis, body);
      const band = new THREE.Mesh(edge, trim);
      const top = new THREE.Mesh(deck, surface);
      const ring = new THREE.Mesh(target, marks);
      const dot = new THREE.Mesh(core, marks);
      const bar = new THREE.Mesh(stripe, marks);
      const drop = new THREE.Mesh(shadow, shadowMaterial);
      base.position.y = -0.31;
      band.position.y = -0.14;
      top.position.y = -0.066;
      ring.position.y = dot.position.y = bar.position.y = 0.013;
      bar.position.z = 0.63;
      drop.position.set(0.14, -0.68, 0.21);
      group.add(drop, base, band, top, ring, dot, bar);
      this.scene.add(group);
      return { group, surface, trim, marks, ring, dot, bar };
    });

    const railMaterial = new THREE.MeshBasicMaterial({ color: 0x3f5fa2, transparent: true, opacity: 0.35 });
    const railDash = new THREE.BoxGeometry(0.025, 0.025, 0.92);
    const railMark = new THREE.BoxGeometry(0.32, 0.015, 0.025);
    this.rails = Array.from({ length: 15 }, (_, index) => {
      const group = new THREE.Group();
      for (const side of [-1, 1]) {
        const dash = new THREE.Mesh(railDash, railMaterial);
        const mark = new THREE.Mesh(railMark, railMaterial);
        dash.position.x = side * 3.0;
        mark.position.x = side * 3.12;
        group.add(dash, mark);
      }
      group.position.set(0, -0.8, -index * TRACK.spacing);
      this.scene.add(group);
      return group;
    });
    const dust = new Float32Array(180 * 3);
    for (let i = 0; i < dust.length; i += 3) {
      dust[i] = Math.sin(i * 12.9898) * 8;
      dust[i + 1] = Math.sin(i * 2.717) * 2.75;
      dust[i + 2] = -((i * 7.193) % 50);
    }
    const dustGeometry = new THREE.BufferGeometry();
    dustGeometry.setAttribute('position', new THREE.BufferAttribute(dust, 3));
    this.dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
      color: 0x979bff, map: this.glow, size: 0.10, transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    this.scene.add(this.dust);

    this.previewRings = new THREE.Group();
    for (const radius of [1.55, 1.7, 2.2]) {
      const geometry = new THREE.RingGeometry(radius, radius + 0.014, 72).rotateX(-Math.PI / 2);
      const material = new THREE.MeshBasicMaterial({
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.27,
      });
      this.previewRings.add(new THREE.Mesh(geometry, material));
    }
    this.previewRings.position.set(0, -0.56, 0.25);
    this.scene.add(this.previewRings);
  }

  createOrb() {
    this.orb = new THREE.Group();
    const finish = new THREE.MeshPhysicalMaterial({
      color: 0xd8f9ff, emissive: 0x49b9ff, emissiveIntensity: 0.44, metalness: 0.24,
      roughness: 0.17, clearcoat: 1, clearcoatRoughness: 0.09,
    });
    this.ball = new THREE.Mesh(new THREE.SphereGeometry(TRACK.orbRadius, 40, 28), finish);
    const trim = new THREE.MeshBasicMaterial({ color: 0xf1fbff, transparent: true, opacity: 0.82 });
    this.orbit = new THREE.Mesh(new THREE.TorusGeometry(0.349, 0.011, 6, 64), trim);
    this.halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: this.glow, color: 0x46ddff, depthWrite: false, transparent: true,
      blending: THREE.AdditiveBlending, opacity: 0.66,
    }));
    this.halo.scale.setScalar(2.2);
    this.orb.add(this.halo, this.ball, this.orbit);
    this.scene.add(this.orb);

    this.contactShadow = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.92).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ map: this.shadowInk, transparent: true, opacity: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }),
    );
    this.scene.add(this.contactShadow);
    this.trail = Array.from({ length: 7 }, (_, index) => {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
        map: this.glow, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        opacity: 0.3 * (1 - index / 8),
      }));
      sprite.scale.setScalar(0.66 - index * 0.062);
      this.scene.add(sprite);
      return sprite;
    });
  }

  createEffects() {
    const geometry = new THREE.OctahedronGeometry(0.052);
    const material = new THREE.MeshBasicMaterial();
    this.sparkMesh = new THREE.InstancedMesh(geometry, material, PARTICLE_COUNT);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.count = 0;
    this.scene.add(this.sparkMesh);
    this.sparkTransform = new THREE.Object3D();
    this.sparks = [];
    this.waves = Array.from({ length: 4 }, () => {
      const mesh = new THREE.Mesh(new THREE.RingGeometry(0.78, 0.85, 56).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      mesh.visible = false;
      this.scene.add(mesh);
      return { mesh, life: 0 };
    });
    this.labels = [];
  }

  setPalette(colors) {
    this.accent = new THREE.Color(colors.accent);
    this.secondary = new THREE.Color(colors.secondary);
    this.ink = new THREE.Color(colors.sky);
    this.scene.fog.color.copy(this.ink);
    this.rimLight.color.copy(this.secondary);
    this.ball.material.emissive.copy(this.accent);
    this.halo.material.color.copy(this.accent);
    this.trail.forEach((sprite) => sprite.material.color.copy(this.accent));
    this.previewRings.children.forEach((ring, index) => {
      ring.material.color.copy(index === 1 ? this.secondary : this.accent);
    });
  }

  clear() {
    this.shake = this.impact = this.drum = 0;
    this.sparks.length = this.labels.length = 0;
    this.popups.replaceChildren();
    this.waves.forEach((wave) => { wave.life = 0; wave.mesh.visible = false; });
  }

  cue(event) {
    if (event.type === 'beat') this.drum = 1;
    if (event.type !== 'land') return;
    const { tile, points, combo } = event;
    const perfect = tile.hit === 'perfect';
    const color = tile.hit === 'miss' ? new THREE.Color(0xff638f) : perfect ? this.accent : this.secondary;
    const count = this.reducedMotion ? 0 : perfect ? 22 : 12;
    const wave = this.waves.find((item) => item.life <= 0) || this.waves[0];
    wave.life = 0.46;
    wave.mesh.position.set(tile.x, 0.035, tile.z);
    wave.mesh.material.color.copy(color);
    wave.mesh.visible = true;
    this.impact = 1;
    this.shake = this.reducedMotion ? 0 : perfect ? 0.052 : tile.hit === 'miss' ? 0.12 : 0.023;
    for (let i = 0; i < count; i += 1) {
      const angle = (i / count + Math.random() * 0.08) * TAU;
      const speed = 0.65 + Math.random() * 2.6;
      this.sparks.push({
        x: tile.x, y: 0.18, z: tile.z, vx: Math.cos(angle) * speed, vz: Math.sin(angle) * speed,
        vy: 0.75 + Math.random() * 2.2, life: 0.34 + Math.random() * 0.37, color,
      });
    }

    const label = document.createElement('div');
    label.className = 'landing ' + tile.hit;
    const headline = document.createElement('strong');
    const line = document.createElement('span');
    headline.textContent = points ? (perfect ? 'PERFECT' : 'GOOD') : 'MISS';
    line.textContent = points ? '+' + points + (combo > 1 ? ' / ' + combo + '×' : '') : 'STREAK RESET';
    label.append(headline, line);
    this.popups.append(label);
    this.labels.push({ node: label, x: tile.x, z: tile.z, age: 0 });
  }

  draw(game, dt) {
    if (this.palette !== game.stage.colors) {
      this.palette = game.stage.colors;
      this.setPalette(this.palette);
    }
    this.elapsed += dt;
    this.drum *= Math.exp(-dt * 9);
    this.impact *= Math.exp(-dt * 11);
    this.shake *= Math.exp(-dt * 12);

    const preview = game.phase === 'title';
    const lost = game.phase === 'gameover';
    const time = this.elapsed;
    const z = preview ? 0 : game.z;
    const x = preview ? Math.sin(time * 1.4) * 0.25 : game.x;
    const y = preview ? 0.82 + Math.sin(time * 3.5) * 0.25 : lost ? game.y - 0.9 : game.y;
    const cameraX = x * 0.13;
    const shake = Math.sin(time * 101) * this.shake;
    this.camera.position.set(cameraX + shake, preview ? 4.1 : 4.9, z + 6.65);
    this.camera.lookAt(cameraX, preview ? -0.12 : 0.25, z - (preview ? 0.35 : 3.0));
    this.orb.position.set(x, y, z);
    this.orb.scale.setScalar(preview ? 1.27 : 1);
    this.ball.scale.set(1 + this.impact * 0.11, 1 - this.impact * 0.18, 1 + this.impact * 0.11);
    this.orbit.rotation.set(0.62, time * 1.6, 0.52 + x * 0.21);
    this.halo.material.opacity = 0.58 + this.drum * 0.24;
    this.previewRings.visible = preview;
    if (preview) {
      this.previewRings.children[2].material.opacity = 0.14 + Math.sin(time * 3.5) * 0.07;
    }

    const start = preview ? 0 : Math.max(0, game.beat - 3);
    const next = Math.min(game.beat, game.tiles.length - 1);
    const trailAnchor = Math.floor(-z / TRACK.spacing);
    this.rails.forEach((group, index) => { group.position.z = (trailAnchor - 2 + index) * -TRACK.spacing; });
    this.dust.position.z = z + 5;
    this.tiles.forEach((visual, i) => {
      const index = start + i;
      const tile = game.tiles[index];
      visual.group.visible = Boolean(tile);
      if (!tile) return;
      const lead = preview ? index === 0 : index === next && !tile.hit;
      const even = index % 4 === 0;
      const hue = even || lead ? this.accent : this.secondary;
      const missed = tile.hit === 'miss';
      visual.group.position.set(preview ? tile.x * 0.79 : tile.x, missed ? -0.19 : 0, tile.z);
      visual.group.scale.x = preview ? (i === 0 ? 2.07 : 1.56) : game.width;
      visual.surface.color.copy(this.ink).lerp(hue, lead ? 0.54 : 0.25);
      visual.surface.emissive.copy(hue);
      visual.surface.emissiveIntensity = missed ? 0.015 : lead ? 0.29 + this.drum * 0.22 : tile.hit ? 0.045 : 0.10;
      visual.trim.color.copy(hue).multiplyScalar(missed ? 0.1 : lead ? 1.65 : tile.hit ? 0.32 : 0.69);
      visual.marks.color.copy(hue).multiplyScalar(lead ? 2.0 : 0.72);
      visual.ring.visible = visual.dot.visible = !missed;
      visual.bar.visible = even;
      const targetPulse = lead ? 1 + (preview ? (0.5 + Math.sin(time * 3.5) * 0.5) : this.drum) * 0.24 : 1;
      visual.ring.scale.setScalar(targetPulse);
    });
    const closest = game.tiles[Math.round(-z / TRACK.spacing)];
    this.contactShadow.visible = preview || (closest && Math.abs(closest.x - x) < game.width / 2 && Math.abs(z - closest.z) < 0.75);
    this.contactShadow.position.set(x, 0.014, z);
    this.contactShadow.scale.setScalar(0.78 + y * 0.35);
    this.contactShadow.material.opacity = Math.max(0, 0.82 - y * 0.37);
    this.trail.forEach((sprite, i) => {
      sprite.visible = !this.reducedMotion && (preview || game.phase === 'playing');
      sprite.position.set(x, y - (i + 1) * 0.1, z + (i + 1) * 0.23);
      sprite.position.x -= Math.sin(i * 0.35 + time * 4) * i * 0.021;
    });

    this.drawEffects(dt);
    this.webgl.render(this.scene, this.camera);
  }

  drawEffects(dt) {
    this.sparks = this.sparks.filter((spark) => spark.life > 0).slice(-PARTICLE_COUNT);
    this.sparks.forEach((spark, i) => {
      spark.life -= dt;
      spark.vy -= 4.2 * dt;
      spark.x += spark.vx * dt;
      spark.y += spark.vy * dt;
      spark.z += spark.vz * dt;
      const shape = this.sparkTransform;
      shape.position.set(spark.x, spark.y, spark.z);
      shape.quaternion.setFromAxisAngle(Z_AXIS, spark.life * 15);
      shape.scale.setScalar(Math.max(0.01, spark.life * 2.2));
      shape.updateMatrix();
      this.sparkMesh.setMatrixAt(i, shape.matrix);
      this.sparkMesh.setColorAt(i, spark.color);
    });
    this.sparkMesh.count = this.sparks.length;
    this.sparkMesh.instanceMatrix.needsUpdate = true;
    if (this.sparkMesh.instanceColor) this.sparkMesh.instanceColor.needsUpdate = true;

    for (const wave of this.waves) {
      if (wave.life <= 0) continue;
      wave.life -= dt;
      wave.mesh.visible = wave.life > 0;
      wave.mesh.scale.setScalar(0.3 + (0.46 - wave.life) * 4.2);
      wave.mesh.material.opacity = Math.max(0, wave.life * 1.65);
    }

    this.camera.updateMatrixWorld();
    this.labels = this.labels.filter((label) => {
      label.age += dt;
      if (label.age > 0.96) {
        label.node.remove();
        return false;
      }
      this.point.set(label.x, 0.86 + label.age * (this.reducedMotion ? 0 : 1.35), label.z).project(this.camera);
      label.node.style.left = 'clamp(62px, ' + ((this.point.x + 1) * 50) + '%, calc(100% - 62px))';
      label.node.style.top = ((1 - this.point.y) * 50) + '%';
      label.node.style.opacity = Math.min(1, (0.96 - label.age) * 3);
      return true;
    });
  }
}
