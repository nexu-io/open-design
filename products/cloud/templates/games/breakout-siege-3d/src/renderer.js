import { ARENA, ENEMIES, PALETTE, PICKUPS, WEAPONS, ZONES } from './config.js';

const BACKDROP = new URL('../assets/bg.jpg', import.meta.url);
const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const colorCSS = (color) => '#' + color.toString(16).padStart(6, '0');
const osc = (n) => ((Math.sin(n * 89.13) * 13927.61) % 1 + 1) % 1;

export class Battlefield {
  constructor(THREE, canvas, popupLayer) {
    this.T = THREE;
    this.canvas = canvas;
    this.popupLayer = popupLayer;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.24;
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera();
    this.scene.add(new THREE.HemisphereLight(0xc5e6ff, 0x525268, 2.5));
    const key = new THREE.DirectionalLight(0xffd9ae, 2.55);
    key.position.set(-7, 15, 6);
    const rim = new THREE.DirectionalLight(0x77c5ff, 1.75);
    rim.position.set(4, 9, -11);
    this.scene.add(key, rim);

    this.geometries = {
      box: new THREE.BoxGeometry(1, 1, 1),
      sphere: new THREE.SphereGeometry(1, 12, 8),
      cylinder: new THREE.CylinderGeometry(1, 1, 1, 12),
      cone: new THREE.ConeGeometry(1, 1, 7),
      crystal: new THREE.OctahedronGeometry(1),
      ring: new THREE.RingGeometry(0.86, 1, 36).rotateX(-Math.PI / 2),
      disc: new THREE.CircleGeometry(1, 30).rotateX(-Math.PI / 2),
      plane: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
    };
    this.materials = new Map();
    this.nodes = new Map();
    this.particles = [];
    this.popups = [];
    this.overlayMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.shake = 0;
    this.clock = 0;
    this.titleFire = 0;
    this.zone = -1;
    this.projected = new THREE.Vector3();

    this.shadowMaterial = this.radialMaterial(false);
    this.haloMaterial = this.radialMaterial(true);
    this.hero = this.makeHero();
    this.scene.add(this.hero);
    this.aim = new THREE.Line(
      new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3)),
      new THREE.LineBasicMaterial({ color: PALETTE.cyan, transparent: true, opacity: 0.45 }),
    );
    this.aim.frustumCulled = false;
    this.scene.add(this.aim);
    this.preview = new THREE.Group();
    this.previewBots = ['rusher', 'shield', 'heavy', 'rusher', 'shield'].map((type) => this.makeEnemy(type));
    this.preview.add(...this.previewBots);
    this.scene.add(this.preview);

    new THREE.TextureLoader().load(BACKDROP.href, (map) => {
      map.colorSpace = THREE.SRGBColorSpace;
      this.backdrop = map;
      this.resizeBackdrop();
      this.scene.background = map;
      this.canvas.animate([{ opacity: 0.84 }, { opacity: 1 }], { duration: this.overlayMotion ? 0 : 400 });
    }, undefined, () => {
      // The stage gradient stays visible through the transparent renderer.
    });
    this.resize();
  }

  radialMaterial(additive) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, additive ? '#ffffffd9' : '#000000d9');
    gradient.addColorStop(0.35, additive ? '#ffffff6a' : '#00000080');
    gradient.addColorStop(1, '#00000000');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    const map = new this.T.CanvasTexture(canvas);
    return new this.T.MeshBasicMaterial({
      map, transparent: true, depthWrite: false,
      blending: additive ? this.T.AdditiveBlending : this.T.NormalBlending,
    });
  }

  mat(color, glow = false) {
    const key = color + (glow ? 0x1000000 : 0);
    if (!this.materials.has(key)) {
      const material = glow
        ? new this.T.MeshBasicMaterial({ color, toneMapped: false })
        : new this.T.MeshStandardMaterial({ color, metalness: 0.36, roughness: 0.56 });
      this.materials.set(key, material);
    }
    return this.materials.get(key);
  }

  piece(group, shape, material, x, y, z, w, h, d) {
    const mesh = new this.T.Mesh(this.geometries[shape], material);
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    group.add(mesh);
    return mesh;
  }

  box(group, color, x, y, z, w, h, d, glow = false) {
    return this.piece(group, 'box', this.mat(color, glow), x, y, z, w, h, d);
  }

  shadow(group, x, z, w, d) {
    const mesh = this.piece(group, 'plane', this.shadowMaterial, x, 0.027, z, w, 1, d);
    mesh.renderOrder = 1;
    return mesh;
  }

  floorTexture(zone) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 1152;
    const ctx = canvas.getContext('2d');
    const { width: w, height: h } = canvas;
    const floor = this.T.Color;
    ctx.fillStyle = colorCSS(zone.floor);
    ctx.fillRect(0, 0, w, h);
    for (let y = 0; y < 12; y++) {
      for (let x = 0; x < 8; x++) {
        const px = x * 96;
        const py = y * 96;
        const tint = new floor(zone.floor).multiplyScalar(0.82 + osc(x * 37 + y * 17 + 1) * 0.32);
        ctx.fillStyle = '#' + tint.getHexString();
        ctx.fillRect(px + 2, py + 2, 93, 93);
        ctx.strokeStyle = '#91adc02e';
        ctx.beginPath();
        ctx.moveTo(px + 2, py + 94);
        ctx.lineTo(px + 2, py + 2);
        ctx.lineTo(px + 95, py + 2);
        ctx.stroke();
      }
    }
    for (let i = 0; i < 4000; i++) {
      ctx.fillStyle = i % 2 ? '#eff9ff13' : '#0713213f';
      ctx.fillRect(osc(i * 2.17) * w, osc(i * 5.13) * h, 1 + osc(i * 6) * 4, 1 + osc(i + 19) * 2);
    }
    ctx.strokeStyle = '#91c3d174';
    ctx.lineWidth = 3;
    ctx.strokeRect(34, 39, w - 68, h - 78);
    ctx.setLineDash([29, 19]);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#b5d4e865';
    for (const x of [w * 0.25, w * 0.75]) {
      ctx.beginPath();
      ctx.moveTo(x, 50);
      ctx.lineTo(x, h - 48);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.strokeStyle = '#a1c1d484';
    ctx.lineWidth = 3;
    for (const radius of [86, 101]) {
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, TAU);
      ctx.stroke();
    }
    ctx.beginPath();
    for (let i = 0; i < 4; i++) {
      ctx.rotate(Math.PI / 2);
      ctx.moveTo(109, 0);
      ctx.lineTo(127, 0);
    }
    ctx.stroke();
    ctx.textAlign = 'center';
    ctx.fillStyle = '#c9dce9a0';
    ctx.font = '800 68px system-ui';
    ctx.fillText(zone.code, 0, 24);
    ctx.font = '700 13px system-ui';
    ctx.fillText('SIEGE PROTOCOL', 0, 49);
    ctx.restore();
    for (const y of [48, h - 70]) {
      for (let i = 0; i < 11; i++) {
        const x = w / 2 - 105 + i * 18;
        ctx.fillStyle = i % 2 ? '#bda76aaf' : '#101d28c8';
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + 19, y);
        ctx.lineTo(x + 12, y + 19);
        ctx.lineTo(x - 7, y + 19);
        ctx.fill();
      }
    }
    const map = new this.T.CanvasTexture(canvas);
    map.colorSpace = this.T.SRGBColorSpace;
    map.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    return map;
  }

  makeCrate(group, zone, [x, z, w, d], index) {
    const height = 0.98 + index % 2 * 0.32;
    this.shadow(group, x + 0.21, z + 0.23, w + 1.05, d + 1.1);
    this.box(group, PALETTE.shadow, x, 0.14, z, w + 0.15, 0.28, d + 0.15);
    this.box(group, zone.trim, x, height / 2, z, w, height, d);
    this.box(group, PALETTE.metal, x, height + 0.04, z, w * 0.79, 0.11, d * 0.83);
    for (const side of [-1, 1]) {
      const cx = x + side * w * 0.43;
      this.box(group, 0x708392, cx, height * 0.58, z, 0.13, height * 0.86, d + 0.06);
      for (const edge of [-1, 1]) {
        this.box(group, 0x929eaa, cx, height * 0.58, z + edge * d * 0.46, 0.17, height * 0.91, 0.14);
      }
    }
    for (const edge of [-1, 1]) {
      this.box(group, 0x182530, x, height * 0.5, z + edge * d * 0.506, w * 0.54, 0.27, 0.04);
      this.box(group, zone.light, x, height * 0.58, z + edge * d * 0.526, w * 0.28, 0.055, 0.025, true);
    }
    for (let i = -1; i <= 1; i++) this.box(group, zone.trim, x + i * w * 0.19, height + 0.105, z, 0.06, 0.025, d * 0.6);
  }

  makeRail(group, zone, x, z, length, rotated = false) {
    const rail = new this.T.Group();
    rail.position.set(x, 0, z);
    rail.rotation.y = rotated ? Math.PI / 2 : 0;
    this.box(rail, 0x1a2834, 0, 0.19, 0, length, 0.38, 0.38);
    this.box(rail, zone.trim, 0, 0.33, 0, length, 0.11, 0.43);
    this.box(rail, zone.light, 0, 0.4, 0, length - 0.18, 0.037, 0.09, true);
    for (const side of [-1, 1]) {
      this.box(rail, PALETTE.shadow, side * length / 2, 0.44, 0, 0.34, 0.88, 0.44);
      this.box(rail, zone.light, side * length / 2, 0.88, 0, 0.21, 0.045, 0.27, true);
    }
    group.add(rail);
  }

  makeScenery(group, zone, index) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 5; i++) {
        const x = side * (9.2 + i % 2 * 0.75);
        const z = -10 + i * 5;
        const tall = i % 2 === 0;
        this.box(group, PALETTE.shadow, x, -0.63, z, 2.15, 0.76, 3.5);
        if (index === 1 && tall) {
          this.piece(group, 'cylinder', this.mat(zone.trim), x, 0.25, z, 0.8, 1.6, 0.8);
          this.piece(group, 'cylinder', this.mat(0x2d303b), x, 0.83, z, 0.84, 0.17, 0.84);
          this.piece(group, 'cylinder', this.mat(zone.light, true), x, 0.99, z, 0.18, 0.04, 0.18);
        } else {
          this.box(group, zone.trim, x, tall ? 0.39 : 0.02, z, 1.68, tall ? 1.54 : 0.65, 2.7);
          this.box(group, PALETTE.metal, x, tall ? 1.19 : 0.38, z, 1.81, 0.13, 2.82);
          for (let vent = -2; vent <= 2; vent++) {
            this.box(group, 0x192735, x, tall ? 1.27 : 0.46, z + vent * 0.41, 1.34, 0.027, 0.13);
          }
          this.box(group, zone.light, x - side * 0.87, tall ? 0.95 : 0.23, z, 0.044, 0.075, 1.85, true);
        }
      }
      const x = side * 7.95;
      for (const z of [-10.1, 9.6]) {
        this.box(group, PALETTE.shadow, x, 0.87, z, 0.48, 2.35, 0.44);
        this.box(group, zone.trim, x, 2.13, z, 0.84, 0.22, 0.54);
        this.box(group, zone.light, x - side * 0.25, 2.08, z, 0.4, 0.066, 0.4, true);
        this.box(group, 0x667b89, x, 2.58, z, 0.06, 0.83, 0.06);
        this.box(group, 0xff947c, x, 3.01, z, 0.094, 0.1, 0.094, true);
      }
    }
    if (index === 2) {
      const dish = this.piece(group, 'cone', this.mat(0x7c98a9), 0, 1.25, -13, 1.25, 0.72, 1.25);
      dish.rotation.z = -2.65;
      this.box(group, PALETTE.metal, 0, 0.35, -13, 0.53, 1.05, 0.5);
      this.box(group, zone.light, 0.52, 1.65, -13, 0.15, 0.15, 0.15, true);
    } else {
      this.box(group, PALETTE.shadow, 0, -0.34, -13, 6, 0.8, 1.8);
      for (const x of [-2.4, 2.4]) this.box(group, zone.trim, x, 0.66, -13, 0.48, 2, 1.1);
      this.box(group, 0x4e606f, 0, 1.61, -13, 5.3, 0.3, 0.65);
      for (const x of [-1.18, 0, 1.18]) this.box(group, zone.light, x, 1.47, -12.65, 0.73, 0.06, 0.07, true);
    }
  }

  setZone(index) {
    if (this.zone === index) return;
    if (this.stage) {
      this.scene.remove(this.stage);
      this.floorMaterial.map.dispose();
      this.floorMaterial.dispose();
    }
    this.zone = index;
    const zone = ZONES[index];
    const stage = new this.T.Group();
    this.stage = stage;
    this.scene.add(stage);
    const width = ARENA.x * 2;
    const depth = ARENA.z * 2;
    this.box(stage, 0x15212d, 0, -0.87, 0, width + 2.3, 1.36, depth + 2.3);
    this.box(stage, zone.trim, 0, -0.27, 0, width + 0.83, 0.46, depth + 0.83);
    this.floorMaterial = new this.T.MeshStandardMaterial({ map: this.floorTexture(zone), roughness: 0.86, metalness: 0.13 });
    this.piece(stage, 'plane', this.floorMaterial, 0, 0, 0, width, 1, depth);
    for (const x of [-1, 1]) {
      for (const z of [-7.5, 0, 7.5]) this.makeRail(stage, zone, x * 7.49, z, 6.6, true);
      for (const z of [-1, 1]) this.makeRail(stage, zone, x * 4.45, z * 11.06, 5.75);
      for (const z of [-11.75, 11.75]) {
        this.box(stage, 0x334655, x * 7.8, 0.03, z, 0.84, 0.24, 0.84);
        this.box(stage, zone.light, x * 7.8, 0.18, z, 0.31, 0.05, 0.31, true);
      }
    }
    for (const z of [-11.05, 11.05]) {
      this.piece(stage, 'plane', this.mat(0x3e5161), 0, -0.025, z * 1.075, 3.1, 1, 2.8);
      for (let i = -2; i <= 2; i++) this.box(stage, zone.light, i * 0.51, 0.014, z, 0.22, 0.02, 0.12, true);
    }
    zone.covers.forEach((cover, i) => this.makeCrate(stage, zone, cover, i));
    this.makeScenery(stage, zone, index);
  }

  makeHero() {
    const group = new this.T.Group();
    this.shadow(group, 0, 0, 1.8, 1.65);
    this.piece(group, 'ring', this.mat(PALETTE.cyan, true), 0, 0.035, 0, 0.68, 1, 0.68);
    const body = new this.T.Group();
    group.add(body);
    const legs = [];
    for (const side of [-1, 1]) {
      const leg = new this.T.Group();
      leg.position.x = side * 0.19;
      this.box(leg, 0x253b49, 0, 0.36, 0, 0.23, 0.62, 0.29);
      this.box(leg, 0x7495a4, 0, 0.35, 0.13, 0.22, 0.25, 0.09);
      this.box(leg, 0x192837, 0, 0.1, 0.08, 0.25, 0.19, 0.36);
      body.add(leg);
      legs.push(leg);
      this.box(body, PALETTE.hero, side * 0.385, 1.02, 0.02, 0.24, 0.31, 0.35);
      this.box(body, 0x3f5f71, side * 0.34, 0.87, 0.24, 0.19, 0.19, 0.49).rotation.y = -side * 0.2;
    }
    this.box(body, 0x243544, 0, 0.69, 0, 0.55, 0.2, 0.36);
    this.box(body, 0x6c97a9, 0, 0.99, 0, 0.61, 0.46, 0.43);
    this.box(body, PALETTE.hero, 0, 1.085, 0.226, 0.49, 0.245, 0.09);
    this.box(body, 0x283b4c, 0, 1, -0.249, 0.42, 0.44, 0.19);
    this.box(body, PALETTE.cyan, 0, 1.04, -0.355, 0.19, 0.075, 0.026, true);
    this.piece(body, 'sphere', this.mat(0x8aadc1), 0, 1.4, 0, 0.265, 0.24, 0.252);
    this.box(body, 0x14232f, 0, 1.4, 0.18, 0.39, 0.166, 0.17);
    this.box(body, PALETTE.cyan, 0, 1.422, 0.274, 0.282, 0.04, 0.026, true);
    const weapon = new this.T.Group();
    this.box(weapon, 0x182532, 0.17, 0.98, 0.44, 0.19, 0.22, 0.58);
    this.box(weapon, 0x7d97aa, 0.17, 1.014, 0.68, 0.12, 0.11, 0.41);
    const lamp = this.box(weapon, PALETTE.cyan, 0.17, 1.08, 0.56, 0.13, 0.048, 0.3, true);
    body.add(weapon);
    const armor = this.piece(group, 'ring', this.mat(0xa4c4ff, true), 0, 0.06, 0, 0.88, 1, 0.88);
    group.userData = { body, legs, armor, weapon, lamp };
    return group;
  }

  makeEnemy(type) {
    const group = new this.T.Group();
    const { color, radius } = ENEMIES[type];
    this.shadow(group, 0, 0, radius * 3, radius * 2.8);
    this.piece(group, 'ring', this.mat(color, true), 0, 0.033, 0, radius * 1.16, 1, radius * 1.16);
    const body = new this.T.Group();
    group.add(body);
    const legs = [];
    if (type === 'shield') {
      this.piece(body, 'sphere', this.mat(0x494461), 0, 0.92, 0, 0.64, 0.28, 0.53);
      const plate = this.piece(body, 'cylinder', this.mat(0x383754), 0, 0.91, 0.42, 0.52, 0.16, 0.52);
      plate.rotation.x = Math.PI / 2;
      const lens = this.piece(body, 'cylinder', this.mat(color, true), 0, 0.92, 0.52, 0.27, 0.05, 0.27);
      lens.rotation.x = Math.PI / 2;
      for (const side of [-1, 1]) {
        this.box(body, 0x7e7399, side * 0.65, 0.92, 0, 0.37, 0.24, 0.49);
        this.box(body, color, side * 0.65, 0.77, 0.06, 0.24, 0.055, 0.33, true);
      }
    } else {
      const rusher = type === 'rusher';
      const boss = type === 'boss';
      const size = rusher ? 0.83 : boss ? 1.75 : 1.16;
      const plating = rusher ? 0x7b454a : boss ? 0x71344b : 0x88704d;
      body.scale.setScalar(size);
      for (const side of [-1, 1]) {
        const leg = new this.T.Group();
        leg.position.x = side * (rusher ? 0.2 : 0.31);
        this.box(leg, 0x303141, 0, 0.34, -0.02, 0.23, 0.64, 0.28);
        this.box(leg, plating, 0, 0.49, 0.1, 0.27, 0.29, 0.21);
        this.box(leg, 0x2b2e3a, 0, 0.1, 0.085, 0.29, 0.2, 0.43);
        body.add(leg);
        legs.push(leg);
        this.box(body, plating, side * 0.45, 0.95, 0.04, 0.27, rusher ? 0.3 : 0.46, 0.37);
        this.box(body, 0x282a38, side * 0.43, 0.84, 0.32, 0.18, 0.19, rusher ? 0.45 : 0.67);
        this.box(body, color, side * 0.43, 0.85, rusher ? 0.54 : 0.66, 0.095, 0.085, 0.039, true);
        if (boss) this.box(body, 0x976278, side * 0.5, 1.24, -0.09, 0.21, 0.44, 0.31);
      }
      this.box(body, plating, 0, 0.94, 0, rusher ? 0.6 : 0.79, 0.5, 0.48);
      this.box(body, 0x3d3c49, 0, 1.29, 0.052, 0.4, 0.33, 0.39);
      this.box(body, color, 0, 1.32, 0.261, 0.28, 0.062, 0.035, true);
      this.box(body, color, 0, 0.94, 0.251, rusher ? 0.10 : 0.27, 0.14, 0.04, true);
    }
    const health = new this.T.Group();
    const y = type === 'boss' ? 2.92 : type === 'heavy' ? 1.94 : 1.54;
    this.box(health, 0x141d2a, 0, y, 0, radius * 1.6, 0.071, 0.082, true);
    const fill = this.box(health, color, 0, y + 0.01, 0, 1, 0.071, 0.103, true);
    group.add(health);
    const flare = this.piece(group, 'plane', this.haloMaterial, 0, 0.041, 0, radius * 3.4, 1, radius * 3.4);
    flare.visible = false;
    group.userData = { type, radius, body, legs, health, fill, flare };
    return group;
  }

  makePickup(kind) {
    const group = new this.T.Group();
    const color = PICKUPS[kind].color;
    this.piece(group, 'ring', this.mat(color, true), 0, 0.045, 0, kind === 'xp' ? 0.29 : 0.49, 1, kind === 'xp' ? 0.29 : 0.49);
    const halo = this.haloMaterial.clone();
    halo.color.setHex(color);
    this.piece(group, 'plane', halo, 0, 0.04, 0, 1.5, 1, 1.5);
    const cargo = new this.T.Group();
    cargo.position.y = 0.47;
    group.add(cargo);
    if (kind === 'xp') {
      this.piece(cargo, 'crystal', this.mat(color, true), 0, 0, 0, 0.13, 0.27, 0.13);
      this.piece(cargo, 'crystal', this.mat(0xd3fffc, true), 0.16, -0.06, 0, 0.049, 0.11, 0.049);
    } else {
      this.box(cargo, 0x1d3242, 0, 0, 0, 0.56, 0.28, 0.45);
      this.box(cargo, color, 0, 0.15, 0, 0.52, 0.035, 0.42, true);
      if (kind === 'medkit') {
        this.box(cargo, 0x0f3430, 0, 0.174, 0, 0.29, 0.025, 0.08);
        this.box(cargo, 0x0f3430, 0, 0.174, 0, 0.08, 0.025, 0.29);
      } else {
        this.box(cargo, 0x20344a, 0, 0.174, 0, 0.32, 0.025, 0.11);
      }
    }
    group.userData = { cargo, dispose: [halo] };
    return group;
  }

  makeShot(shot) {
    const group = new this.T.Group();
    const puff = this.haloMaterial.clone();
    puff.color.setHex(shot.color);
    const halo = this.piece(group, 'plane', puff, 0, 0, -0.2, shot.hostile ? 1.06 : 0.64, 1, 1.25);
    halo.renderOrder = 2;
    const length = shot.hostile ? 0.47 : 0.79;
    this.piece(group, 'sphere', this.mat(shot.color, true), 0, 0, -length * 0.26, shot.hostile ? 0.115 : 0.047, 0.064, length * 0.64);
    this.piece(group, 'sphere', this.mat(0xe9fbff, true), 0, 0.014, 0.045, 0.037, 0.04, 0.13);
    group.userData.dispose = [puff];
    return group;
  }

  makeSupport(drone) {
    const group = new this.T.Group();
    const y = drone ? 0.93 : 0.44;
    if (!drone) {
      this.shadow(group, 0, 0, 1.5, 1.5);
      this.piece(group, 'cylinder', this.mat(0x364f61), 0, 0.12, 0, 0.4, 0.24, 0.4);
      this.piece(group, 'ring', this.mat(PALETTE.cyan, true), 0, 0.035, 0, 0.53, 1, 0.53);
    }
    this.box(group, 0x769fad, 0, y, 0, 0.44, 0.26, 0.42);
    this.box(group, PALETTE.cyan, 0, y + 0.01, 0.212, 0.22, 0.06, 0.026, true);
    this.box(group, 0x293e51, 0, y + 0.16, 0.22, 0.12, 0.11, 0.51);
    if (drone) {
      for (const x of [-0.31, 0.31]) this.box(group, PALETTE.cyan, x, y, 0, 0.22, 0.09, 0.3, true);
    }
    return group;
  }

  animateHero(actor, dt, title = false) {
    const { body, legs, armor, weapon, lamp } = this.hero.userData;
    this.hero.position.set(actor.x, 0, actor.z);
    this.face(this.hero, actor.yaw, dt);
    const walking = actor.moving || 0;
    body.position.y = Math.sin(this.clock * (walking ? 15 : 2.4)) * (walking ? 0.046 : 0.025);
    legs.forEach((leg, i) => { leg.position.z = Math.sin(this.clock * 13 + i * Math.PI) * walking * 0.15; });
    body.rotation.x = actor.dashing > 0 ? 0.22 : 0;
    body.visible = title || actor.hp > 0;
    armor.visible = actor.shield > 0 || actor.dashing > 0;
    weapon.position.z = this.recoil || 0;
    this.recoil = lerp(this.recoil || 0, 0, Math.min(1, dt * 16));
    lamp.material = this.mat(WEAPONS[actor.weapon || 'rifle'].color, true);
  }

  face(node, yaw, dt) {
    const turn = yaw - node.rotation.y;
    node.rotation.y += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, dt * 18);
  }

  animateEnemy(node, enemy, dt, preview = false) {
    const { type, radius, body, legs, health, fill, flare } = node.userData;
    node.position.set(enemy.x, 0, enemy.z);
    this.face(node, enemy.yaw, dt);
    const phase = this.clock * 10 + enemy.id;
    body.position.y = type === 'shield' ? 0.11 + Math.sin(phase * 0.29) * 0.12 : Math.sin(phase) * enemy.moving * 0.04;
    legs.forEach((leg, i) => { leg.position.z = Math.sin(phase + i * Math.PI) * enemy.moving * 0.16; });
    const arrival = Math.max(0, enemy.arrival || 0);
    flare.visible = arrival > 0 || enemy.flash > 0;
    if (flare.visible) flare.scale.setScalar(radius * (arrival > 0 ? 4.7 : 2.9));
    body.visible = arrival < 0.22;
    health.visible = !preview && arrival === 0 && (enemy.hp < enemy.maxHp || type === 'boss');
    if (health.visible) {
      fill.scale.x = Math.max(0, enemy.hp / enemy.maxHp) * radius * 1.6;
      fill.position.x = (fill.scale.x - radius * 1.6) / 2;
      health.rotation.y = -node.rotation.y;
    }
  }

  resizeBackdrop() {
    if (!this.backdrop) return;
    const imageAspect = this.backdrop.image.width / this.backdrop.image.height;
    const x = Math.min(1, this.aspect / imageAspect);
    const y = Math.min(1, imageAspect / this.aspect);
    this.backdrop.repeat.set(x, y);
    this.backdrop.offset.set((1 - x) / 2, (1 - y) / 2);
  }

  resize() {
    this.width = this.canvas.clientWidth || 1;
    this.height = this.canvas.clientHeight || 1;
    this.aspect = this.width / this.height;
    const pixelBudget = Math.sqrt(1700000 / (this.width * this.height));
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 1.55, pixelBudget));
    this.renderer.setSize(this.width, this.height, false);
    this.resizeBackdrop();
  }

  positionCamera(title, dt) {
    const desktop = this.width >= 740 && this.height >= 480;
    const frame = Math.max(title ? 19.7 : 18, (title ? 24.4 : 24) * this.aspect);
    const zoom = title && !desktop ? 1.08 : 1;
    const width = frame / zoom;
    const height = width / this.aspect;
    const x = title && desktop ? -width * 0.205 : 0;
    const z = title && !desktop ? height * 0.14 : 0.5;
    const shake = this.overlayMotion ? 0 : this.shake;
    const dx = Math.sin(this.clock * 86) * shake;
    const dz = Math.cos(this.clock * 64) * shake;
    this.camera.left = -width / 2;
    this.camera.right = width / 2;
    this.camera.top = height / 2;
    this.camera.bottom = -height / 2;
    this.camera.near = 0.1;
    this.camera.far = 120;
    this.camera.position.set(x + dx, 23, z + 13.8 + dz);
    this.camera.lookAt(x + dx, 0, z + dz);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
    this.shake = Math.max(0, this.shake - dt * 1.3);
  }

  setAim(actor, target) {
    this.aim.visible = Boolean(target);
    if (!target) return;
    const pos = this.aim.geometry.attributes.position;
    const x = actor.x + Math.sin(actor.yaw) * 0.83;
    const z = actor.z + Math.cos(actor.yaw) * 0.83;
    pos.setXYZ(0, x, 1, z);
    pos.setXYZ(1, target.x, 0.66, target.z);
    pos.needsUpdate = true;
  }

  titleScene(dt) {
    const stage = [[-5.5, -6], [1.8, -5.2], [4.9, -6.7], [4.2, 4], [-4.9, 3]];
    const bots = this.previewBots.map((node, i) => {
      const [x, z] = stage[i];
      const offset = Math.sin(this.clock * 0.9 + i * 2);
      const enemy = { id: i, x: x + offset * 0.45, z: z + offset * 0.35, yaw: Math.atan2(-x, 5.6 - z), moving: 0.4 };
      this.animateEnemy(node, enemy, dt, true);
      return enemy;
    });
    const target = bots[Math.floor(this.clock / 1.6) % bots.length];
    const actor = { x: 0.45, z: 5.6 };
    actor.yaw = Math.atan2(target.x - actor.x, target.z - actor.z);
    this.animateHero(actor, dt, true);
    this.setAim(actor, target);
    this.titleFire -= dt;
    if (this.titleFire <= 0) {
      this.titleFire = 0.31;
      const x = actor.x + Math.sin(actor.yaw) * 0.82;
      const z = actor.z + Math.cos(actor.yaw) * 0.82;
      this.recoil = -0.14;
      this.burst(x, 1.06, z, PALETTE.cyan, 4, 0.11, 0.12, actor.yaw);
      this.tracer({ x, z }, target, PALETTE.cyan, 0.15);
    }
    if (Math.random() < dt * 1.5) {
      const bot = bots[Math.floor(Math.random() * bots.length)];
      this.tracer(bot, actor, 0xff796c, 0.31);
      this.burst(bot.x, 0.89, bot.z, 0xff796c, 4, 0.15, 0.09);
    }
  }

  sync(list, seen, create, update) {
    for (const actor of list) {
      seen.add(actor.id);
      if (!this.nodes.has(actor.id)) {
        const node = create(actor);
        this.nodes.set(actor.id, node);
        this.scene.add(node);
      }
      update(this.nodes.get(actor.id), actor);
    }
  }

  removeNode(node) {
    this.scene.remove(node);
    for (const material of node.userData.dispose || []) material.dispose();
  }

  clearTransient() {
    for (const node of this.nodes.values()) this.removeNode(node);
    this.nodes.clear();
    for (const item of this.particles) this.removeNode(item.node);
    this.particles = [];
    for (const popup of this.popups) popup.el.remove();
    this.popups = [];
    this.shake = 0;
    this.recoil = 0;
  }

  addParticle(node, life, velocity, extra = {}) {
    this.scene.add(node);
    this.particles.push({ node, life, total: life, velocity, ...extra });
  }

  burst(x, y, z, color, count, life, size, yaw) {
    for (let i = 0; i < count; i++) {
      const direction = yaw === undefined ? Math.random() * TAU : yaw + (Math.random() - 0.5) * 0.95;
      const speed = 1.3 + Math.random() * 6;
      const time = life * (0.55 + Math.random() * 0.75);
      const scale = size * (0.45 + Math.random() * 0.7);
      const node = new this.T.Mesh(this.geometries.crystal, this.mat(i % 4 ? color : 0xeafcff, true));
      node.position.set(x, y, z);
      node.scale.set(scale, scale, scale * 2);
      node.rotation.y = direction;
      this.addParticle(node, time, [Math.sin(direction) * speed, 0.7 + Math.random() * 3.6, Math.cos(direction) * speed], { gravity: 7, scale });
    }
  }

  pulse(x, z, color, radius, life) {
    const material = new this.T.MeshBasicMaterial({ color, transparent: true, depthWrite: false, toneMapped: false });
    const node = new this.T.Mesh(this.geometries.ring, material);
    node.position.set(x, 0.067, z);
    node.userData.dispose = [material];
    this.addParticle(node, life, [0, 0, 0], { radius });
  }

  tracer(from, to, color, life) {
    const node = new this.T.Mesh(this.geometries.box, this.mat(color, true));
    node.position.set(from.x, 1.0, from.z);
    node.rotation.y = Math.atan2(to.x - from.x, to.z - from.z);
    node.scale.set(0.045, 0.04, 0.66);
    this.addParticle(node, life, [(to.x - from.x) / life, 0, (to.z - from.z) / life]);
  }

  floating(event, label, color, life = 0.57) {
    const el = document.createElement('span');
    el.className = 'popup';
    el.textContent = label;
    el.style.color = color;
    this.popupLayer.append(el);
    this.popups.push({ el, x: event.x, z: event.z, life, total: life });
  }

  process(events) {
    for (const event of events) {
      const { type, x, z, color } = event;
      if (type === 'fire') {
        this.recoil = -0.18;
        this.burst(x, 1.05, z, color, 6, 0.15, 0.13, event.yaw);
      } else if (type === 'enemyFire' || type === 'support') {
        this.burst(x, 0.92, z, color, 4, 0.15, 0.10, event.yaw);
      } else if (type === 'kill' || type === 'blast') {
        const large = event.boss || type === 'blast';
        this.burst(x, 0.64, z, color, large ? 14 : 9, 0.36, large ? 0.15 : 0.1);
        this.pulse(x, z, color, event.radius || (event.boss ? 2.9 : 1.25), 0.37);
        if (event.boss) this.shake = 0.4;
      } else if (type === 'spark' || type === 'hit') {
        this.burst(x, 0.8, z, color, type === 'hit' ? 4 : 3, 0.21, 0.07);
        if (type === 'hit' && this.popups.length < 18) this.floating(event, event.amount, event.shielded ? '#d4b6ff' : '#f0f9ff');
      } else if (type === 'spawn') {
        this.pulse(x, z, color, 1.4, 0.52);
      } else if (type === 'damage') {
        const tint = event.absorbed ? 0x9bbcff : PALETTE.damage;
        this.shake = 0.24;
        this.pulse(x, z, tint, 1.35, 0.32);
        this.floating(event, '-' + event.amount, colorCSS(tint));
      } else if (type === 'pickup') {
        this.pulse(x, z, color, 1.3, 0.37);
        this.floating(event, event.label, colorCSS(color), 0.78);
      } else if (type === 'dash') {
        this.pulse(x, z, PALETTE.cyan, 1.55, 0.3);
        this.burst(x, 0.3, z, PALETTE.cyan, 8, 0.3, 0.105, event.yaw + Math.PI);
      }
    }
  }

  updateEffects(dt) {
    this.particles = this.particles.filter((item) => {
      item.life -= dt;
      if (item.life <= 0) {
        this.removeNode(item.node);
        return false;
      }
      const { node, velocity } = item;
      node.position.x += velocity[0] * dt;
      node.position.y = Math.max(0.045, node.position.y + velocity[1] * dt);
      node.position.z += velocity[2] * dt;
      const remaining = item.life / item.total;
      if (item.gravity) {
        velocity[1] -= item.gravity * dt;
        const scale = item.scale * (0.3 + remaining * 0.7);
        node.scale.set(scale, scale, scale * 2);
      }
      if (item.radius) {
        const size = item.radius * (1 - remaining * 0.75);
        node.scale.set(size, 1, size);
        node.material.opacity = remaining * 0.8;
      }
      return true;
    });
    this.popups = this.popups.filter((popup) => {
      popup.life -= dt;
      if (popup.life <= 0) {
        popup.el.remove();
        return false;
      }
      const progress = 1 - popup.life / popup.total;
      this.projected.set(popup.x, 1.36 + progress * 0.85, popup.z).project(this.camera);
      const x = (this.projected.x * 0.5 + 0.5) * this.width;
      const y = (0.5 - this.projected.y * 0.5) * this.height;
      popup.el.style.transform = 'translate(' + x + 'px,' + y + 'px) translateX(-50%)';
      popup.el.style.opacity = Math.min(1, (1 - progress) * 2.6);
      return true;
    });
  }

  draw(game, dt, events) {
    this.clock += dt;
    this.setZone(game.zone);
    const title = game.state === 'title';
    this.preview.visible = title;
    this.positionCamera(title, dt);
    if (title) this.titleScene(dt);
    else {
      this.animateHero(game.player, dt);
      this.setAim(game.player, game.state === 'playing' ? game.target : null);
      const seen = new Set();
      this.sync(game.enemies, seen, (enemy) => this.makeEnemy(enemy.type), (node, enemy) => this.animateEnemy(node, enemy, dt));
      this.sync(game.shots, seen, (shot) => this.makeShot(shot), (node, shot) => {
        node.position.set(shot.x, shot.hostile ? 0.8 : 0.94, shot.z);
        node.rotation.y = shot.yaw;
      });
      this.sync(game.pickups, seen, (item) => this.makePickup(item.kind), (node, item) => {
        node.position.set(item.x, 0, item.z);
        const { cargo } = node.userData;
        cargo.position.y = 0.42 + Math.sin(this.clock * 4 + item.id) * 0.13;
        cargo.rotation.y = this.clock * 2.2 + item.id;
      });
      for (const [list, drone] of [[game.drones, true], [game.turrets, false]]) {
        this.sync(list, seen, () => this.makeSupport(drone), (node, actor) => {
          node.position.set(actor.x, drone ? Math.sin(this.clock * 5 + actor.id) * 0.12 : 0, actor.z);
          this.face(node, actor.yaw, dt);
        });
      }
      for (const [id, node] of this.nodes) {
        if (seen.has(id)) continue;
        this.removeNode(node);
        this.nodes.delete(id);
      }
      this.process(events);
    }
    this.updateEffects(dt);
    this.renderer.render(this.scene, this.camera);
  }
}
