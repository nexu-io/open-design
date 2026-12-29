import * as THREE from '../vendor/three.module.min.js';
import { PALETTES, PHYSICS } from './config.js';
import { bridgeLive, bumperX, surfaceAt } from './game.js';

const { radius } = PHYSICS;
const angle = Math.PI * 0.32;
const upY = Math.cos(angle);
const upZ = Math.sin(angle);
const effectColors = {
  gem: 0xffc66d, switch: 0x7fffe4, checkpoint: 0x9effba, launch: 0x9cecff,
  land: 0x9cecff, bump: 0xff8b61, respawn: 0x98d8ff, win: 0x92ffdc, loss: 0xff7969,
};

function textureFrom(draw, width, height = width) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  draw(canvas.getContext('2d'), width, height);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const standard = (color, roughness = 0.46, metalness = 0.24) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const glow = color => new THREE.MeshBasicMaterial({ color, toneMapped: false });

function mesh(parent, geometry, material, x = 0, y = 0, z = 0) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function block(parent, material, x, y, z, width, height, depth) {
  return mesh(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z);
}

function disk(parent, material, radius, depth, x, y, z, sides = 40) {
  return mesh(parent, new THREE.CylinderGeometry(radius, radius, depth, sides), material, x, y, z);
}

function ring(parent, material, radius, thickness, x, y, z, flat = true, arc = Math.PI * 2) {
  const result = mesh(parent, new THREE.TorusGeometry(radius, thickness, 8, 64, arc), material, x, y, z);
  if (flat) result.rotation.x = -Math.PI / 2;
  return result;
}

function makeShadowTexture() {
  return textureFrom((ctx, size) => {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, '#000919e8');
    gradient.addColorStop(0.45, '#00091992');
    gradient.addColorStop(1, '#00091900');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }, 64);
}

function makeMarbleTexture() {
  return textureFrom((ctx, w, h) => {
    ctx.fillStyle = '#ff9634';
    ctx.fillRect(0, 0, w, h);
    for (const [y, size, color] of [[0.16, 0.15, '#fdab4c'], [0.37, 0.26, '#fff3bc'], [0.405, 0.035, '#d55b32'], [0.55, 0.035, '#d55b32'], [0.75, 0.095, '#eb742e']]) {
      ctx.fillStyle = color;
      ctx.fillRect(0, h * y, w, h * size);
    }
    ctx.fillStyle = '#793827';
    for (const x of [0.16, 0.49, 0.82]) {
      ctx.beginPath();
      ctx.moveTo(w * x, h * 0.46);
      ctx.lineTo(w * (x + 0.03), h * 0.5);
      ctx.lineTo(w * x, h * 0.54);
      ctx.lineTo(w * (x - 0.03), h * 0.5);
      ctx.closePath();
      ctx.fill();
    }
  }, 256, 128);
}

function makePortal(parent, color, x, y, z) {
  disk(parent, standard(0x1c354a), 0.94, 0.14, x, y + 0.07, z);
  ring(parent, glow(color), 0.79, 0.032, x, y + 0.155, z);
  ring(parent, standard(0x50899c), 0.92, 0.027, x, y + 0.15, z);
  const arch = new THREE.Group();
  arch.position.set(x, y + 1.19, z - 0.28);
  parent.add(arch);
  for (const side of [-1, 1]) {
    block(arch, standard(0x314e64), side * 0.73, -0.79, 0, 0.23, 0.82, 0.36);
    block(arch, glow(color), side * 0.73, -0.75, 0.185, 0.065, 0.32, 0.024);
  }
  ring(arch, standard(0x36657c, 0.27, 0.5), 0.86, 0.17, 0, 0, 0, false);
  ring(arch, glow(color), 0.91, 0.034, 0, 0, 0.155, false);
  ring(arch, glow(0xeaffff), 0.73, 0.027, 0, 0, 0.07, false);
  const tracer = ring(arch, glow(0xffffff), 1.07, 0.035, 0, 0, 0.08, false, 1.1);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { time: { value: 0 }, hue: { value: new THREE.Color(color) } },
    vertexShader: `
      varying vec2 p;
      void main() {
        p = position.xy;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      varying vec2 p;
      uniform float time;
      uniform vec3 hue;
      void main() {
        float d = length(p);
        float a = atan(p.y, p.x + 0.0001);
        float waves = sin(a * 3.0 + d * 18.0 - time * 2.7);
        float spokes = pow(max(0.0, sin(a * 12.0 - time)), 6.0);
        float edge = smoothstep(0.43, 0.73, d);
        float core = 1.0 - smoothstep(0.0, 0.35, d);
        vec3 color = mix(hue, vec3(0.92, 1.0, 1.0), core * 0.68 + edge * 0.24);
        gl_FragColor = vec4(color * (0.77 + waves * 0.15 + spokes * 0.1), 0.48 + edge * 0.43 + core * 0.32);
      }`,
  });
  mesh(arch, new THREE.CircleGeometry(0.745, 64), material);
  const light = new THREE.PointLight(color, 12, 5, 2);
  light.position.set(x, y + 1.34, z + 0.2);
  parent.add(light);
  return { material, tracer };
}

export class GameRenderer {
  constructor(canvas, popups, frameArea) {
    this.width = this.height = 1;
    this.canvas = canvas;
    this.popups = popups;
    this.frameArea = frameArea;
    this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.24;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a1426);
    new THREE.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = THREE.SRGBColorSpace;
      this.scene.background = texture;
    });
    this.camera = new THREE.OrthographicCamera(-4, 4, 8, -8, 0.1, 100);
    this.scene.add(new THREE.HemisphereLight(0xbce8ff, 0x3d336a, 2.15));
    for (const [color, power, x, y, z] of [[0xffe0bb, 3.0, -4, 9, 5], [0x85b4ff, 2.0, 4, 5, -8]]) {
      const light = new THREE.DirectionalLight(color, power);
      light.position.set(x, y, z);
      this.scene.add(light);
    }

    const marble = new THREE.MeshPhysicalMaterial({
      map: makeMarbleTexture(), roughness: 0.26, metalness: 0.13, clearcoat: 0.7, clearcoatRoughness: 0.19,
    });
    this.ball = mesh(this.scene, new THREE.SphereGeometry(radius, 36, 24), marble);
    this.shadow = mesh(this.scene, new THREE.PlaneGeometry(1.75, 1.42), new THREE.MeshBasicMaterial({
      map: makeShadowTexture(), transparent: true, depthWrite: false, opacity: 0.86,
    }));
    this.shadow.rotation.x = -Math.PI / 2;

    this.makeMotes();
    this.effects = [];
    this.particles = Array.from({ length: 78 }, () => {
      const object = mesh(this.scene, new THREE.BoxGeometry(1, 1, 1), glow(0xffffff));
      object.visible = false;
      return { object, life: 0 };
    });
    this.axis = new THREE.Vector3();
    this.projected = new THREE.Vector3();
    this.clock = 0;
    this.shake = 0;
    this.view = null;
  }

  makeMotes() {
    const positions = [];
    for (let i = 0; i < 200; i++) {
      const value = n => ((Math.sin(i * 91.7 + n * 54.3) * 42893.6) % 1 + 1) % 1;
      positions.push((value(1) - 0.5) * 27, value(2) * 8 - 3.3, (value(3) - 0.69) * 34);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.motes = new THREE.Points(geometry, new THREE.PointsMaterial({
      color: 0x82c8ef, size: 0.036, opacity: 0.48, transparent: true, depthWrite: false,
    }));
    this.scene.add(this.motes);
  }

  clearTrack() {
    if (!this.track) return;
    const materials = new Set([this.plateOn, this.plateOff].filter(Boolean));
    this.track.traverse(object => {
      object.geometry?.dispose();
      if (object.material) materials.add(object.material);
    });
    materials.forEach(material => material.dispose());
    this.track.removeFromParent();
  }

  setLevel(game) {
    this.clearTrack();
    this.track = new THREE.Group();
    this.scene.add(this.track);
    this.palette = PALETTES[Math.floor(game.index / 4)];
    this.buildTrack(game);
    this.buildFeatures(game);
    this.ball.rotation.set(0, 0, -0.3);
    this.lastPosition = { x: game.ball.x, z: game.ball.z };
    this.effects.forEach(effect => effect.node.remove());
    this.effects.length = 0;
    this.particles.forEach(particle => {
      particle.life = 0;
      particle.object.visible = false;
    });
    this.shake = 0;
    this.view = null;
  }

  buildTrack(game) {
    const palette = this.palette;
    const deck = standard(palette.deck);
    const face = standard(palette.face);
    const bevel = standard(palette.trim, 0.34, 0.48);
    const inset = standard(0x253e56);
    const edge = glow(palette.trim);
    const inactive = new THREE.MeshBasicMaterial({ color: 0xffb166, transparent: true, opacity: 0.38, depthWrite: false });
    this.bridges = [];
    game.level.track.forEach(piece => {
      const group = new THREE.Group();
      group.position.set(piece.x, (piece.low + piece.high) / 2, -(piece.from + piece.to) / 2);
      group.rotation.x = Math.atan2(piece.high - piece.low, piece.to - piece.from);
      this.track.add(group);
      const depth = Math.hypot(piece.to - piece.from, piece.high - piece.low);
      const width = piece.width;
      block(group, face, 0, -0.23, 0, width, 0.45, depth - 0.012);
      block(group, inset, 0, -0.47, 0, width - 0.23, 0.16, depth - 0.12);
      block(group, deck, 0, -0.05, 0, width, 0.1, depth);
      for (const side of [-1, 1]) {
        block(group, bevel, side * (width / 2 - 0.063), -0.022, 0, 0.126, 0.085, depth);
        block(group, edge, side * (width / 2 - 0.028), -0.15, 0, 0.05, 0.027, depth * 0.92);
      }
      const tiles = Math.max(2, Math.round(depth / 0.72));
      for (let row = 1; row < tiles; row++) {
        block(group, face, 0, 0.004, depth * (row / tiles - 0.5), width - 0.24, 0.012, 0.021);
      }
      const bulbs = glow(piece.launch ? 0xffcb72 : palette.lamp);
      for (const side of [-1, 1]) {
        for (let row = 0; row < Math.min(tiles, 5); row++) {
          const z = depth * ((row + 0.5) / Math.min(tiles, 5) - 0.5);
          block(group, bulbs, side * (width / 2 - 0.21), 0.012, z, 0.07, 0.018, piece.launch ? 0.24 : 0.11);
        }
      }
      if (piece.type === 'ramp' || piece.switchId) {
        const arrows = piece.launch ? 4 : 2;
        for (let i = 0; i < arrows; i++) {
          for (const side of [-1, 1]) {
            const stripe = block(group, bulbs, side * 0.16, 0.013, depth * ((i + 0.55) / arrows - 0.5), 0.36, 0.016, 0.065);
            stripe.rotation.y = -side * 0.55;
          }
        }
      }
      if (piece.switchId) {
        const outline = new THREE.Group();
        outline.position.copy(group.position);
        for (const side of [-1, 1]) {
          for (let step = 0; step < 7; step++) {
            block(outline, inactive, side * (width / 2 - 0.09), -0.015, depth * ((step + 0.5) / 7 - 0.5), 0.048, 0.035, depth / 14);
          }
        }
        this.track.add(outline);
        this.bridges.push({ piece, group, outline });
      }
    });
  }

  buildFeatures(game) {
    const { start, goal, gems, switches = [], bumpers = [], checkpoint } = game.level;
    const powered = Object.fromEntries(switches.map(plate => [plate.id, Infinity]));
    const ground = point => surfaceAt(game.level, point.x, point.z, powered).height;
    const paint = glow(this.palette.lamp);
    const startY = ground(start);
    disk(this.track, standard(0x284e63), 0.78, 0.07, start.x, startY + 0.033, start.z, 8);
    ring(this.track, paint, 0.64, 0.018, start.x, startY + 0.07, start.z);
    this.portal = makePortal(this.track, this.palette.lamp, goal.x, ground(goal), goal.z);

    const gemMaterial = new THREE.MeshPhysicalMaterial({
      color: 0xffb833, roughness: 0.24, metalness: 0.3, emissive: 0xe77512, emissiveIntensity: 0.23, clearcoat: 0.65, flatShading: true,
    });
    this.gems = gems.map(point => {
      const y = ground(point);
      const support = surfaceAt(game.level, point.x, point.z, powered).surface;
      const marker = ring(this.track, glow(0xf7ba5b), 0.165, 0.014, point.x, y + 0.025, point.z);
      const object = mesh(this.track, new THREE.OctahedronGeometry(0.205), gemMaterial, point.x, y + 0.56, point.z);
      return { object, marker, support, y };
    });

    this.plateOn = glow(0xa7ffe3);
    this.plateOff = glow(0xffb76b);
    this.plates = switches.map(point => {
      const y = ground(point);
      disk(this.track, standard(0x794f42), 0.51, 0.095, point.x, y + 0.047, point.z, 8);
      const core = disk(this.track, this.plateOff, 0.36, 0.045, point.x, y + 0.108, point.z, 8);
      ring(this.track, glow(0xffe3a0), 0.46, 0.025, point.x, y + 0.11, point.z);
      return { point, core };
    });

    this.checkpoint = null;
    if (checkpoint) {
      const y = ground(checkpoint);
      disk(this.track, standard(0x244c4b), 0.53, 0.05, checkpoint.x, y + 0.035, checkpoint.z, 6);
      this.checkpoint = ring(this.track, paint, 0.43, 0.023, checkpoint.x, y + 0.073, checkpoint.z);
    }

    this.bumpers = bumpers.map(point => {
      const y = ground(point);
      block(this.track, standard(0x453745), point.x, y + 0.011, point.z, point.range * 2 + 0.76, 0.018, 0.19);
      const group = new THREE.Group();
      group.position.set(point.x, y, point.z);
      this.track.add(group);
      const red = standard(0xc74436, 0.29);
      disk(group, red, 0.49, 0.24, 0, 0.15, 0);
      disk(group, red, 0.35, 0.19, 0, 0.34, 0);
      ring(group, glow(0xff8f61), 0.455, 0.052, 0, 0.23, 0);
      ring(group, glow(0xffdbab), 0.24, 0.028, 0, 0.445, 0);
      return { point, group };
    });
  }

  resize() {
    const { clientWidth, clientHeight } = this.canvas;
    const ratio = Math.min(devicePixelRatio || 1, 1.55);
    if (clientWidth === this.width && clientHeight === this.height && ratio === this.ratio) return;
    this.width = Math.max(1, clientWidth);
    this.height = Math.max(1, clientHeight);
    this.ratio = ratio;
    this.renderer.setPixelRatio(ratio);
    this.renderer.setSize(this.width, this.height, false);
    this.view = null;
  }

  frame(game, dt) {
    const title = game.phase === 'title';
    const rect = this.frameArea.getBoundingClientRect();
    const canvasRect = this.canvas.getBoundingClientRect();
    const track = game.level.track;
    const left = Math.min(...track.map(piece => piece.x - piece.width / 2));
    const right = Math.max(...track.map(piece => piece.x + piece.width / 2));
    const bottom = Math.min(...track.map(piece => piece.from * upZ + Math.min(piece.low, piece.high) * upY)) - 0.72;
    const top = Math.max(...track.map(piece => piece.to * upZ + Math.max(piece.low, piece.high) * upY)) + 1.12;
    const scale = Math.min(rect.width / (right - left + 1.25), rect.height / (top - bottom + 0.68), title ? 92 : 94);
    const desiredX = (left + right) / 2 - (rect.left - canvasRect.left + rect.width / 2 - this.width / 2) / scale;
    const desiredY = (top + bottom) / 2 - (this.height / 2 - rect.top + canvasRect.top - rect.height / 2) / scale;
    if (!this.view) this.view = { x: desiredX, y: desiredY, scale };
    const smooth = this.reducedMotion.matches ? 1 : 1 - Math.exp(-dt * 11);
    this.view.x += (desiredX - this.view.x) * smooth;
    this.view.y += (desiredY - this.view.y) * smooth;
    this.view.scale += (scale - this.view.scale) * smooth;
    const shake = this.reducedMotion.matches ? 0 : this.shake;
    const x = this.view.x + Math.sin(this.clock * 84) * shake;
    const z = -this.view.y / upZ + Math.sin(this.clock * 67) * shake * 0.6;
    this.camera.position.set(x, 24 * upZ, z + 24 * upY);
    this.camera.lookAt(x, 0, z);
    this.camera.left = -this.width / (2 * this.view.scale);
    this.camera.right = -this.camera.left;
    this.camera.top = this.height / (2 * this.view.scale);
    this.camera.bottom = -this.camera.top;
    this.camera.updateProjectionMatrix();
  }

  event(event) {
    const color = effectColors[event.type];
    if (!color) return;
    if (event.type === 'bump' || event.type === 'loss') this.shake = 0.19;
    if (event.type === 'land') this.shake = 0.075;
    const count = this.reducedMotion.matches ? 0 : event.type === 'win' ? 45 : event.type === 'gem' ? 15 : 10;
    for (let i = 0; i < count; i++) {
      const particle = this.particles.find(item => item.life <= 0);
      if (!particle) break;
      const direction = i * 2.4;
      particle.life = particle.total = 0.34 + Math.random() * 0.48;
      particle.vx = Math.cos(direction) * (0.65 + Math.random() * 2.9);
      particle.vz = Math.sin(direction) * (0.65 + Math.random() * 2.9);
      particle.vy = 0.7 + Math.random() * 2.9;
      particle.object.position.set(event.x, event.y + 0.07, event.z);
      particle.object.material.color.setHex(i % 4 === 0 ? 0xffffff : color);
      particle.object.visible = true;
    }
    const labels = { switch: 'Bridge online', checkpoint: 'Checkpoint', respawn: 'Try again' };
    const label = event.type === 'gem' ? `+${event.points}${event.combo > 1 ? `  ×${event.combo}` : ''}` : labels[event.type];
    if (!label) return;
    const node = document.createElement('span');
    node.className = 'score-pop';
    node.dataset.effect = event.type;
    node.textContent = label;
    this.popups.append(node);
    this.effects.push({ node, life: 1.12, ...event });
  }

  animateEffects(dt) {
    for (const particle of this.particles) {
      if (particle.life <= 0) continue;
      particle.life -= dt;
      particle.object.visible = particle.life > 0;
      particle.vy -= dt * 5.4;
      particle.object.position.x += particle.vx * dt;
      particle.object.position.y += particle.vy * dt;
      particle.object.position.z += particle.vz * dt;
      particle.object.rotation.x += dt * 6;
      particle.object.rotation.z += dt * 3;
      particle.object.scale.setScalar(Math.max(0, particle.life / particle.total) * 0.11);
    }
    this.effects = this.effects.filter(effect => {
      effect.life -= dt;
      if (effect.life <= 0) {
        effect.node.remove();
        return false;
      }
      this.projected.set(effect.x, effect.y + 0.48, effect.z).project(this.camera);
      const x = (this.projected.x + 1) * this.width / 2;
      const lift = this.reducedMotion.matches ? 0 : (1.12 - effect.life) * 26;
      const y = (1 - this.projected.y) * this.height / 2 - lift;
      effect.node.style.transform = `translate(${x}px, ${y}px) translate(-50%, -100%)`;
      effect.node.style.opacity = Math.min(1, effect.life * 4);
      return true;
    });
  }

  draw(game, dt) {
    this.resize();
    if (game.phase !== 'paused') this.clock += dt;
    const time = this.reducedMotion.matches ? 0 : this.clock;
    this.frame(game, dt);
    this.shake *= Math.exp(-dt * 14);
    const { ball } = game;
    const preview = game.phase === 'title' ? Math.sin(time * 2.2) * 0.06 + 0.07 : 0;
    const dx = ball.x - this.lastPosition.x;
    const dz = ball.z - this.lastPosition.z;
    const distance = Math.hypot(dx, dz);
    if (distance > 0.0001 && distance < 0.5) {
      this.axis.set(dz, 0, -dx).normalize();
      this.ball.rotateOnWorldAxis(this.axis, distance / radius);
    }
    if (preview) this.ball.rotation.y = time * 0.62;
    this.lastPosition.x = ball.x;
    this.lastPosition.z = ball.z;
    this.ball.position.set(ball.x, ball.y + preview, ball.z);
    const floor = surfaceAt(game.level, ball.x, ball.z, game.switches, game.time);
    this.shadow.visible = Boolean(floor.surface) && ball.y > floor.height;
    if (this.shadow.visible) {
      this.shadow.position.set(ball.x, floor.height + 0.033, ball.z);
      this.shadow.rotation.set(-Math.PI / 2 + Math.atan2(floor.surface.high - floor.surface.low, floor.surface.to - floor.surface.from), 0, 0);
      this.shadow.material.opacity = 0.83 / (1 + Math.max(0, ball.y - floor.height - radius) * 1.8);
    }

    this.bridges.forEach(({ piece, group, outline }) => {
      group.visible = bridgeLive(piece, game.switches, game.time);
      outline.visible = !group.visible;
    });
    this.plates.forEach(({ point, core }) => {
      core.material = game.switches[point.id] > game.time ? this.plateOn : this.plateOff;
    });
    if (this.checkpoint) this.checkpoint.scale.setScalar(game.checkpoint ? 1 + Math.sin(time * 4) * 0.1 : 1);
    this.bumpers.forEach(({ point, group }) => {
      group.position.x = bumperX(point, game.phase === 'title' ? time : game.time);
    });
    this.gems.forEach(({ object, marker, support, y }, i) => {
      object.visible = marker.visible = !game.gems.has(i) && bridgeLive(support, game.switches, game.time);
      object.rotation.set(0.18, time * 1.8 + i, 0.15);
      object.position.y = y + 0.55 + Math.sin(time * 3 + i * 1.8) * 0.11;
    });
    this.portal.material.uniforms.time.value = time;
    this.portal.tracer.rotation.z = -time * 1.7;
    this.motes.position.x = Math.sin(time * 0.18) * 0.55;
    this.camera.updateMatrixWorld();
    this.animateEffects(game.phase === 'paused' ? 0 : dt);
    this.renderer.render(this.scene, this.camera);
  }
}
