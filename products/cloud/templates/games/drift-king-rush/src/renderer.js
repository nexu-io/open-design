import { PALETTE, RIDES } from './config.js';

export class RaceView {
  constructor(T, canvas) {
    this.T = T;
    this.canvas = canvas;
    this.renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setClearColor(0x30223a);
    this.renderer.outputColorSpace = T.SRGBColorSpace;
    this.renderer.toneMapping = T.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;
    this.scene = new T.Scene();
    this.scene.fog = new T.FogExp2(PALETTE.fog, 0.0085);
    this.camera = new T.PerspectiveCamera(54, 1, 0.2, 470);
    this.look = new T.Vector3();
    this.cameraTarget = new T.Vector3();
    new T.TextureLoader().load('./assets/bg.jpg', texture => {
      texture.colorSpace = T.SRGBColorSpace;
      this.scene.background = texture;
    });
    const sun = new T.DirectionalLight(PALETTE.sun, 3.5);
    sun.position.set(-30, 27, -35);
    const rim = new T.DirectionalLight(0xffa275, 1.25);
    rim.position.set(24, 8, 28);
    this.scene.add(sun, rim, new T.HemisphereLight(PALETTE.sky, 0x885047, 2.15));

    this.map = new T.Group();
    this.scene.add(this.map);
    this.roadTexture = this.makeTexture('road');
    this.shadowTexture = this.makeTexture('shadow');
    this.car = this.makeCar();
    this.scene.add(this.car);
    this.shadow = new T.Mesh(new T.PlaneGeometry(4.8, 7),
      new T.MeshBasicMaterial({ map: this.shadowTexture, transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2;
    this.scene.add(this.shadow);

    const mountPool = (count, geometry, color) => Array.from({ length: count }, () => {
      const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ color, transparent: true, depthWrite: false }));
      mesh.visible = false;
      this.scene.add(mesh);
      return { mesh, life: 0 };
    });
    this.smoke = mountPool(32, new T.IcosahedronGeometry(0.45, 0), PALETTE.smoke);
    this.sparks = mountPool(20, new T.BoxGeometry(0.055, 0.055, 0.36), 0xffb44e);
    const skidGeometry = new T.PlaneGeometry(0.21, 0.86).rotateX(-Math.PI / 2);
    this.skids = mountPool(76, skidGeometry, 0x211b25);
    this.particles = [...this.smoke, ...this.sparks, ...this.skids];
    this.effectClock = 0;
    this.shake = 0;
    this.clock = 0;
    this.resize();
  }

  resize() {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
    this.renderer.setSize(width, height, false);
    this.camera.updateProjectionMatrix();
  }

  makeTexture(kind) {
    const T = this.T;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (kind === 'shadow') {
      const gradient = ctx.createRadialGradient(64, 64, 8, 64, 64, 63);
      gradient.addColorStop(0, '#1d111eee');
      gradient.addColorStop(1, '#1d111e00');
      ctx.fillStyle = gradient;
      ctx.fillRect(0, 0, 128, 128);
    } else {
      const data = ctx.createImageData(128, 128);
      let seed = 912;
      for (let i = 0; i < data.data.length; i += 4) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const shade = 185 + (seed >>> 26);
        data.data.set([shade, shade, shade, 255], i);
      }
      ctx.putImageData(data, 0, 0);
    }
    const texture = new T.CanvasTexture(canvas);
    texture.colorSpace = T.SRGBColorSpace;
    texture.wrapT = T.RepeatWrapping;
    texture.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    return texture;
  }

  makeCar() {
    const T = this.T;
    const car = new T.Group();
    this.paint = new T.MeshPhysicalMaterial({ color: RIDES[0].paint, roughness: 0.29, metalness: 0.27, clearcoat: 1 });
    const dark = new T.MeshStandardMaterial({ color: 0x25202e, metalness: 0.25, roughness: 0.48 });
    const glass = new T.MeshPhysicalMaterial({ color: 0x243b50, metalness: 0.5, roughness: 0.16, clearcoat: 1 });
    const rim = new T.MeshStandardMaterial({ color: 0xa9a1aa, metalness: 0.65, roughness: 0.22 });
    const light = new T.MeshBasicMaterial({ color: 0xffeec3 });
    const tail = new T.MeshBasicMaterial({ color: 0xff4250, toneMapped: false });
    const aluminum = new T.MeshStandardMaterial({ color: 0xabb2bd, metalness: 0.61, roughness: 0.27 });
    const stripe = new T.MeshStandardMaterial({ color: 0x322834, roughness: 0.35 });
    const box = (w, h, l, x, y, z, material) => {
      const mesh = new T.Mesh(new T.BoxGeometry(w, h, l), material);
      mesh.position.set(x, y, z);
      car.add(mesh);
      return mesh;
    };
    const shell = (sections, material) => {
      const vertices = sections.flatMap(([z, base, roof, width, topWidth]) =>
        [-width, base, z, width, base, z, topWidth, roof, z, -topWidth, roof, z]);
      const indices = [0, 1, 2, 0, 2, 3];
      for (let i = 0; i < sections.length - 1; i++) {
        for (let side = 0; side < 4; side++) {
          const a = i * 4 + side, b = i * 4 + (side + 1) % 4;
          indices.push(a, a + 4, b + 4, a, b + 4, b);
        }
      }
      const end = vertices.length / 3 - 4;
      indices.push(end, end + 2, end + 1, end, end + 3, end + 2);
      const mesh = new T.Mesh(this.geometry(vertices, indices), material);
      mesh.material.side = T.DoubleSide;
      car.add(mesh);
    };
    shell([[-2.08,0.36,0.79,1.09,1.02],[-1.56,0.34,0.97,1.23,1.13],
      [0.77,0.33,0.92,1.17,1.06],[1.65,0.35,0.76,1.16,1.05],[2.1,0.35,0.59,0.93,0.88]], this.paint);
    shell([[-1.27,0.89,0.98,0.91,0.74],[-0.72,0.91,1.5,0.89,0.74],
      [0.34,0.89,1.46,0.83,0.69],[1.07,0.87,0.92,0.82,0.73]], glass);
    box(1.47, 0.055, 1.03, 0, 1.49, -0.19, this.paint).rotation.x = 0.037;
    box(2.0, 0.16, 3.94, 0, 0.34, 0, dark);
    box(2.27, 0.11, 0.43, 0, 1.25, -1.83, dark).rotation.x = -0.11;
    box(2.02, 0.1, 0.25, 0, 0.32, 2.01, dark);
    box(1.87, 0.15, 0.065, 0, 0.52, -2.09, dark);
    box(0.31, 0.13, 0.045, 0, 0.66, -2.11, aluminum);
    box(0.245, 0.05, 0.049, 0, 0.66, -2.113, dark);
    box(0.39, 0.025, 0.96, 0, 1.52, -0.18, stripe).rotation.x = 0.036;
    box(0.43, 0.031, 0.37, 0, 0.957, -1.45, stripe).rotation.x = -0.043;
    box(0.31, 0.025, 0.93, 0, 0.79, 1.42, stripe).rotation.x = 0.17;
    for (const side of [-1, 1]) {
      box(0.11, 0.43, 0.16, side * 0.62, 1.05, -1.79, dark);
      box(0.50, 0.135, 0.06, side * 0.72, 0.711, -2.085, dark);
      box(0.44, 0.052, 0.065, side * 0.72, 0.726, -2.105, tail);
      box(0.29, 0.038, 0.066, side * 0.78, 0.667, -2.105, tail);
      box(0.22, 0.09, 0.14, side * 0.78, 0.374, -2.08, aluminum);
      box(0.45, 0.1, 0.07, side * 0.66, 0.565, 2.04, light);
      box(0.29, 0.14, 0.21, side * 1.0, 1.04, 0.55, this.paint);
      box(0.15, 0.10, 2.3, side * 1.15, 0.39, -0.12, dark);
      box(0.067, 0.11, 0.38, side * 1.19, 0.65, -0.53, dark);
      for (const z of [-1.28, 1.26]) {
        for (const [radius, depth, x, material] of [[0.455, 0.37, 1.08, dark], [0.29, 0.038, 1.28, rim]]) {
          const wheel = new T.Mesh(new T.CylinderGeometry(radius, radius, depth, 18), material);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(side * x, 0.46, z);
          car.add(wheel);
        }
      }
    }
    return car;
  }

  geometry(vertices, indices, uv) {
    const T = this.T;
    const geometry = new T.BufferGeometry();
    geometry.setAttribute('position', new T.Float32BufferAttribute(vertices, 3));
    if (uv) geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    return geometry;
  }

  roadStrip(track, from, to, left, right, y, material) {
    const vertices = [], uv = [], indices = [];
    const count = Math.ceil((to - from) / 1.65);
    for (let i = 0; i <= count; i++) {
      const at = from + (to - from) * i / count;
      const p = track.sample(at);
      vertices.push(p.x - p.dz * left, y, p.z + p.dx * left, p.x - p.dz * right, y, p.z + p.dx * right);
      uv.push(0, at / 8, 1, at / 8);
      if (i) {
        const n = (i - 1) * 2;
        indices.push(n, n + 2, n + 1, n + 1, n + 2, n + 3);
      }
    }
    const mesh = new this.T.Mesh(this.geometry(vertices, indices, uv), material);
    this.map.add(mesh);
    return mesh;
  }

  print(track, markings, material, y) {
    const vertices = [], indices = [];
    for (const marking of markings) {
      const start = vertices.length / 3;
      for (const [s, across] of marking) {
        const p = track.sample(s);
        vertices.push(p.x - p.dz * across, y, p.z + p.dx * across);
      }
      for (let j = 1; j < marking.length - 1; j++) indices.push(start, start + j, start + j + 1);
    }
    this.map.add(new this.T.Mesh(this.geometry(vertices, indices), material));
  }

  setStage(race) {
    const T = this.T;
    const { track, stage } = race;
    const oldMaterials = new Set();
    this.map.traverse(object => {
      if (object.isInstancedMesh) object.dispose();
      if (object.geometry) object.geometry.dispose();
      if (object.material) oldMaterials.add(object.material);
    });
    for (const material of oldMaterials) material.dispose();
    this.map.clear();
    this.resetCamera();

    const surface = (color, options = {}) => new T.MeshStandardMaterial({
      color, side: T.DoubleSide, roughness: 0.87, ...options,
    });
    const ground = new T.Mesh(new T.PlaneGeometry(960, 960), surface(PALETTE.sand));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = -0.24;
    this.map.add(ground);
    const edge = stage.width / 2;
    this.roadStrip(track, 0, track.length, -edge - 0.9, edge + 0.9, -0.09, surface(PALETTE.shoulder));
    this.roadStrip(track, 0, track.length, -edge, edge, 0, surface(PALETTE.asphalt, { map: this.roadTexture }));
    const white = surface(PALETTE.paint), red = surface(PALETTE.curb);
    const lines = [], blocks = [], checkers = [[], []], arrows = [];
    const rect = (a, b, l, r) => [[a,l],[b,l],[b,r],[a,r]];
    const spacing = track.length / Math.round(track.length / 2.1);
    for (let i = 0; i * spacing < track.length - spacing / 2; i++) {
      const at = i * spacing;
      for (const side of [-1, 1]) {
        const line = side * (edge - 0.7);
        lines.push(rect(at, at + spacing, line - 0.065, line + 0.065));
        blocks.push({ side, at, red: i % 2 === 0 });
      }
      if (i % 4 === 2) lines.push(rect(at, at + 2.5, -0.055, 0.055));
    }
    for (let i = 0; i < 12; i++) {
      for (let j = 0; j < 2; j++) {
        const width = stage.width / 12;
        checkers[(i + j) % 2].push(rect(j * 0.72, (j + 1) * 0.72, -edge + i * width, -edge + (i + 1) * width));
      }
    }
    for (const bend of track.corners) {
      for (const delta of [11, 8, 5]) {
        const s = bend.start - delta;
        const c = bend.turn * 0.32;
        arrows.push([[s - 0.85,-1.65],[s + 0.95,c],[s + 0.28,c],[s - 1.55,-1.65]],
          [[s - 0.85,1.65],[s + 0.95,c],[s + 0.28,c],[s - 1.55,1.65]]);
      }
    }
    this.print(track, [...lines, ...checkers[0]], white, 0.024);
    this.print(track, checkers[1], surface(0x26202d), 0.024);
    this.print(track, arrows, surface(0xfbaf49, { emissive: 0x88500a, emissiveIntensity: 0.4 }), 0.025);

    const dummy = new T.Object3D();
    const instance = (geometry, material, items, pose) => {
      const mesh = new T.InstancedMesh(geometry, material, items.length);
      items.forEach((item, i) => {
        dummy.position.set(0, 0, 0);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        pose(item, i, mesh);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
      });
      this.map.add(mesh);
    };
    const curbPose = ({ side, at }) => {
      const p = track.sample(at + spacing / 2);
      dummy.position.set(p.x - p.dz * side * edge, 0.01, p.z + p.dx * side * edge);
      dummy.rotation.y = Math.atan2(p.dx, p.dz);
    };
    instance(new T.BoxGeometry(0.77, 0.18, spacing), red, blocks.filter(block => block.red), curbPose);
    instance(new T.BoxGeometry(0.77, 0.18, spacing), white, blocks.filter(block => !block.red), curbPose);

    const posts = blocks.filter((_, i) => Math.floor(i / 2) % 4 === 0);
    instance(new T.BoxGeometry(0.26, 1.15, 0.26), surface(0x382e37), posts, ({ side, at }) => {
      const p = track.sample(at);
      dummy.position.set(p.x - p.dz * side * (edge + 1.1), 0.4, p.z + p.dx * side * (edge + 1.1));
    });
    instance(new T.BoxGeometry(0.33, 0.18, 0.33), surface(0xffba49, { emissive: 0xd75308, emissiveIntensity: 0.8 }),
      posts, ({ side, at }) => {
        const p = track.sample(at);
        dummy.position.set(p.x - p.dz * side * (edge + 1.1), 0.97, p.z + p.dx * side * (edge + 1.1));
      });
    this.scenery(race, surface, instance, dummy);
  }

  scenery(race, surface, instance, dummy) {
    const T = this.T;
    let seed = 6038 + race.level * 103;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const rocks = [], plants = [], buttes = [], shadows = [];
    for (const [radius, height, tint] of [[257, 31, 0x9f707c], [218, 24, 0x9b6d71], [179, 16, 0x976967]]) {
      const vertices = [], indices = [];
      const count = 75;
      const offset = rand() * 2 * Math.PI;
      for (let i = 0; i <= count; i++) {
        const angle = (i % count) / count * 2 * Math.PI;
        const x = Math.sin(angle) * radius, z = Math.cos(angle) * radius;
        const wave = (1 + Math.sin(angle * 7 + offset)) * 0.21 + 0.28;
        const summit = height * (wave + rand() * 0.31);
        vertices.push(x, -4, z, x, i === count ? vertices[4] : summit, z);
        if (i) {
          const start = (i - 1) * 2;
          indices.push(start, start + 1, start + 2, start + 1, start + 3, start + 2);
        }
      }
      const material = new T.MeshBasicMaterial({ color: tint, side: T.DoubleSide, fog: false });
      this.map.add(new T.Mesh(this.geometry(vertices, indices), material));
    }
    const points = race.track.samples.filter((_, i) => i % 5 === 0);
    for (let i = 0; i < 340; i++) {
      const x = (rand() - 0.5) * 345, z = (rand() - 0.5) * 345;
      const near = points.reduce((d, p) => Math.min(d, Math.hypot(x - p.x, z - p.z)), Infinity);
      if (near < race.stage.width / 2 + 5) continue;
      const size = 0.5 + rand() ** 2 * 4;
      const record = { x, z, size, angle: rand() * Math.PI * 2, shade: Math.floor(rand() * 4) };
      if (near > 29 && rand() < 0.18) buttes.push(record);
      else if (rand() < 0.29) plants.push(record);
      else rocks.push(record);
      shadows.push(record);
    }
    instance(new T.PlaneGeometry(6, 4).rotateX(-Math.PI / 2),
      new T.MeshBasicMaterial({ map: this.shadowTexture, opacity: 0.48, transparent: true, depthWrite: false }),
      shadows, o => {
        dummy.position.set(o.x + o.size * 0.36, -0.227, o.z + o.size * 0.2);
        dummy.scale.set(o.size, 1, o.size);
      });
    const color = new T.Color();
    instance(new T.IcosahedronGeometry(1, 0), surface(0xffffff), rocks, (o, i, mesh) => {
      dummy.position.set(o.x, o.size * 0.22 - 0.22, o.z);
      dummy.rotation.set(0.15, o.angle, 0.24);
      dummy.scale.set(o.size * 1.5, o.size * 0.72, o.size);
      mesh.setColorAt(i, color.setHex(PALETTE.rock[o.shade]));
    });
    for (let layer = 0; layer < 3; layer++) {
      instance(new T.CylinderGeometry(0.88, 1.12, 1, 6), surface(PALETTE.rock[layer]), buttes, o => {
        const taper = 1.23 - layer * 0.23;
        const size = o.size + 2;
        dummy.position.set(o.x + layer * 0.6, size * (layer + 0.45) * 1.2 - 0.24, o.z);
        dummy.scale.set(size * 1.8 * taper, size * 1.3, size * 1.32 * taper);
        dummy.rotation.y = o.angle;
      });
    }
    const cactus = surface(0x517564);
    instance(new T.CylinderGeometry(0.18, 0.25, 2.6, 7), cactus, plants, o => {
      const size = 0.6 + o.size / 3;
      dummy.position.set(o.x, size * 1.27 - 0.24, o.z);
      dummy.scale.setScalar(size);
    });
    for (const side of [-1, 1]) {
      instance(new T.CylinderGeometry(0.13, 0.17, 1.05, 7), cactus, plants, o => {
        const size = 0.6 + o.size / 3;
        dummy.position.set(o.x + side * Math.cos(o.angle) * 0.34 * size,
          size * (side > 0 ? 1.46 : 1.2), o.z + side * Math.sin(o.angle) * 0.34 * size);
        dummy.rotation.set(Math.sin(o.angle) * side * 0.64, 0, -Math.cos(o.angle) * side * 0.64);
        dummy.scale.setScalar(size);
      });
    }
  }

  resetCamera() {
    this.fresh = true;
    this.shake = 0;
    this.effectClock = 0;
    this.clock = 0;
    for (const particle of this.particles) {
      particle.life = 0;
      particle.mesh.visible = false;
    }
  }

  effects(race, dt, pose, slip) {
    const tick = this.clock;
    const release = (pool, x, y, z, life, dx = 0, dy = 0, dz = 0) => {
      const particle = pool.find(p => p.life <= 0) ?? pool.reduce((a, b) => a.life < b.life ? a : b);
      const { mesh } = particle;
      particle.life = particle.duration = life;
      particle.dx = dx;
      particle.dy = dy;
      particle.dz = dz;
      mesh.position.set(x, y, z);
      mesh.rotation.y = this.car.rotation.y;
      mesh.visible = true;
    };
    this.effectClock -= dt;
    if (this.effectClock < 0 && (race.drifting || race.scraping || race.boost > 0.85)) {
      this.effectClock = 0.048;
      for (const side of [-1, 1]) {
        const x = pose.x - pose.dx * 1.5 - pose.dz * side * 0.93;
        const z = pose.z - pose.dz * 1.5 + pose.dx * side * 0.93;
        if (race.drifting || race.scraping) {
          release(this.smoke, x, 0.28, z, 0.58 + Math.random() * 0.28,
            -pose.dx * 4 + pose.dz * slip * 5, 1.4, -pose.dz * 4 - pose.dx * slip * 5);
          release(this.skids, x, 0.029, z, 2.65);
        }
        if (race.scraping || race.boost > 0.85) {
          release(this.sparks, x, 0.26, z, 0.34, -pose.dx * 12, 2.0 + Math.random() * 4, -pose.dz * 12);
        }
      }
    }
    for (const p of this.particles) {
      if (p.life <= 0) continue;
      p.life -= dt;
      const { mesh } = p;
      mesh.visible = p.life > 0;
      if (!mesh.visible) continue;
      mesh.position.x += p.dx * dt;
      mesh.position.y += p.dy * dt;
      mesh.position.z += p.dz * dt;
      const age = Math.max(0, p.life / p.duration);
      if (p.duration > 2) mesh.material.opacity = age * 0.52;
      else if (p.duration > 0.5) {
        mesh.material.opacity = age * 0.4;
        mesh.scale.setScalar(0.65 + 2 * (1 - age));
        mesh.rotation.x = tick;
      } else mesh.material.opacity = age;
    }
  }

  draw(race, dt, reducedMotion) {
    this.clock += dt;
    const ready = race.phase === 'ready';
    const portrait = this.camera.aspect < 1;
    const pose = ready ? race.track.sample(8 + Math.sin(this.clock * 0.42) * 4) : race;
    const angle = Math.atan2(pose.dx, pose.dz);
    const slip = race.drifting ? race.turn * 0.38 : ready ? 0.26 : 0;
    this.yaw = this.fresh ? slip : this.yaw + (slip - this.yaw) * (1 - Math.exp(-dt * 13));
    this.car.rotation.set(0, angle + this.yaw, -this.yaw * 0.09, 'YXZ');
    this.car.position.set(pose.x, 0.04 + (ready ? Math.sin(this.clock * 2) * 0.035 : 0), pose.z);
    this.paint.color.setHex(RIDES[race.profile.ride].paint);
    this.shadow.position.set(pose.x + 0.34, 0.038, pose.z + 0.28);
    this.shadow.rotation.z = angle + this.yaw;
    this.effects(race, dt, pose, this.yaw);
    const shakeTarget = race.scraping ? 0.39 : race.boost > 0.82 ? 0.12 : 0;
    this.shake += (shakeTarget - this.shake) * (1 - Math.exp(-dt * 12));
    const shake = reducedMotion ? 0 : this.shake;
    const curve = ready ? 4.2 + Math.sin(this.clock * 0.43) * 1.7 : 0;
    const behind = ready ? 11.5 : 13.7 + race.speed / 15;
    const high = ready ? (portrait ? 6.1 : 6.9) : 15.5;
    const groundX = pose.x - pose.dx * behind - pose.dz * curve;
    const groundZ = pose.z - pose.dz * behind + pose.dx * curve;
    const ahead = ready ? (portrait ? 1.3 : 3.6) : 14;
    const shift = ready && !portrait ? -4.9 : 0;
    const smoothing = this.fresh ? 1 : 1 - Math.exp(-dt * 10);
    this.camera.position.lerp(this.cameraTarget.set(groundX + Math.sin(this.clock * 119) * shake,
      high + Math.cos(this.clock * 99) * shake, groundZ), smoothing);
    this.look.lerp(this.cameraTarget.set(pose.x + pose.dx * ahead - pose.dz * shift, ready ? 2.65 : 0,
      pose.z + pose.dz * ahead + pose.dx * shift), smoothing);
    this.camera.lookAt(this.look);
    this.fresh = false;
    this.renderer.render(this.scene, this.camera);
  }
}
