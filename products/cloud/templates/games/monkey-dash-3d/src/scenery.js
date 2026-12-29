import * as THREE from '../vendor/three.module.min.js';
import { RULES, PALETTES, gapWidth, laneX } from './config.js';

export const geo = {
  box: new THREE.BoxGeometry(),
  ball: new THREE.SphereGeometry(1, 20, 14),
  rock: new THREE.IcosahedronGeometry(1, 1),
  pole: new THREE.CylinderGeometry(0.39, 0.5, 1, 8),
  rod: new THREE.CylinderGeometry(0.5, 0.5, 1, 12),
  leaf: makeLeaf(),
};

function makeLeaf() {
  const shape = new THREE.BufferGeometry();
  shape.setAttribute('position', new THREE.Float32BufferAttribute([
    0,0,0, -0.35,0.15,0.35, -0.43,0.06,0.66, -0.19,-0.09,0.88,
    0,-0.34,1.14, 0.25,-0.09,0.84, 0.4,0.06,0.61, 0.31,0.15,0.3, 0,0.27,0.52,
  ], 3));
  shape.setIndex([0,1,8, 1,2,8, 2,3,8, 3,4,8, 4,5,8, 5,6,8, 6,7,8, 7,0,8]);
  shape.computeVertexNormals();
  return shape;
}

export const matte = (color, roughness = 0.58, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness, ...extra });

export function createLandscape(game) {
  const group = new THREE.Group();
  const palette = PALETTES[game.stage.zone];
  const bands = new Map();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const fullLane = RULES.laneWidth * 1.5;
  let seed = 1824 + game.level * 117;
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const add = (shape, paint, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => {
    if (!bands.has(shape)) bands.set(shape, []);
    dummy.position.set(x, y, -z);
    dummy.rotation.set(rx, ry, rz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    bands.get(shape).push({ matrix: dummy.matrix.clone(), color: paint });
  };
  const deck = new THREE.Color(palette.deck);
  const stone = new THREE.Color(palette.stone);
  const gold = 0xc28c47;
  const darkWood = 0x513a26;
  const gaps = game.gaps;
  const halfGap = gapWidth(game.stage) / 2;

  for (let lane = -1; lane <= 1; lane++) {
    const x = laneX(lane);
    const spans = [];
    let start = -12;
    for (const gap of gaps.filter(gap => gap.lane === lane)) {
      spans.push([start, gap.z - halfGap]);
      start = gap.z + halfGap;
      for (const edge of [-1, 1]) {
        add('box', gold, x, 0.018, gap.z + edge * halfGap + edge * 0.09, 2.38, 0.08, 0.19);
        for (const side of [-1, 1]) {
          add('pole', gold, x + side * 1.04, 0.16, gap.z + edge * (halfGap + 0.23), 0.21, 0.39, 0.21);
        }
      }
    }
    spans.push([start, game.stage.length + 15]);
    for (const [from, to] of spans) {
      const count = Math.ceil((to - from) / 1.02);
      const size = (to - from) / count;
      const isStone = game.stage.zone === 'temple' || game.stage.zone === 'dusk';
      for (let i = 0; i < count; i++) {
        const z = from + (i + 0.5) * size;
        const paint = (isStone ? stone : deck).clone().multiplyScalar(0.74 + rand() * 0.41);
        add('box', paint, x, -0.14, z, RULES.laneWidth - 0.06, 0.28, size - 0.052);
        if (!isStone) {
          add('box', paint.clone().multiplyScalar(1.24), x - 0.3, 0.003, z + 0.12, 1.13, 0.008, 0.025);
          add('box', paint.clone().multiplyScalar(0.62), x + 0.58, 0.004, z - 0.15, 0.73, 0.009, 0.024);
        }
        if (lane < 1 && i % 3 === 1) add('box', gold, x + 1.2, -0.012, z, 0.07, 0.03, 0.33);
      }
      if (lane === 0) {
        for (let z = from + 2.5; z < to - 2; z += 8) {
          add('box', darkWood, 0, -0.43, z, 7.75, 0.34, 0.42);
          for (const side of [-1, 1]) {
            add('pole', darkWood, side * 3.25, -2.5, z, 0.48, 4.3, 0.59, 0, 0, side * 0.11);
          }
        }
      }
      if (lane === 0) continue;
      for (let z = from + 1.2; z < to - 1; z += 3.7) {
        add('pole', darkWood, lane * fullLane, 0.48, z, 0.27, 1.2, 0.26);
        add('pole', gold, lane * fullLane, 1.02, z, 0.27, 0.16, 0.27);
        if (z + 4.4 < to) {
          add('box', 0x8f6b46, lane * fullLane, 0.72, z + 1.85, 0.075, 0.075, 3.7);
          add('box', darkWood, lane * fullLane, 0.44, z + 1.85, 0.065, 0.065, 3.7);
        }
      }
    }
  }

  function plant(x, y, z, size) {
    const turn = rand() * 6.28;
    for (let i = 0; i < 6; i++) {
      const paint = palette.leaf[Math.floor(rand() * palette.leaf.length)];
      const spread = size * (0.63 + rand() * 0.73);
      add('leaf', paint, x, y + (i % 2) * size * 0.18, z, spread, spread, spread, -0.28 - rand() * 0.78, turn + i * 1.08);
    }
    if (rand() > 0.47) {
      const bloom = rand() > 0.5 ? 0xedaf53 : 0xe27854;
      for (let i = 0; i < 3; i++) {
        add('rock', bloom, x + (i - 1) * 0.15, y + 0.33 + i * 0.18, z, 0.1, 0.21, 0.14, 0, turn, 0.43);
      }
    }
  }

  for (let z = -14; z < game.stage.length + 65; z += 5.8) {
    for (const side of [-1, 1]) {
      const hillX = side * (8.9 + rand() * 8.5);
      const depth = z + rand() * 3;
      const hill = stone.clone().multiplyScalar(0.47 + rand() * 0.32);
      add('rock', hill, hillX, -4.2, depth, 3.7 + rand() * 2.6, 3 + rand() * 3.4, 4.7, rand(), rand());
      add('rock', 0x506e43, hillX, -0.65, depth + 0.5, 3.1, 0.98, 3.3, 0, rand());
      const trunk = side * (8 + rand() * 6.7);
      const height = 6.8 + rand() * 5.5;
      add('pole', 0x705944, trunk, height / 2 - 1.3, depth, 1.12, height, 1.12, 0.08, 0, -side * 0.115);
      add('pole', 0x493f31, trunk + 0.45, 0.34, depth + 0.45, 0.34, 4, 0.33, -0.42, 0, 0.23);
      add('pole', 0x62553c, trunk + side * 1.2, height * 0.66, depth + 0.1, 0.66, height * 0.43, 0.64, 0.29, 0, -side * 0.79);
      for (let tuft = 0; tuft < 5; tuft++) {
        const paint = palette.leaf[tuft % palette.leaf.length];
        add('rock', paint, trunk + (rand() - 0.52) * 6.3, height - 1 + rand() * 1.9, depth + (rand() - 0.5) * 5.8,
          2.2 + rand() * 1.5, 1.03 + rand() * 1.05, 2.05 + rand() * 1.27, rand() * 0.3, rand() * 3);
      }
      const nearX = side * (4.4 + rand() * 1.25);
      add('rock', hill, nearX, -1.72, z, 1.32, 1.26, 1.65, 0.1, rand() * 6);
      plant(nearX, -0.73, z, 0.85 + rand() * 0.6);
      plant(trunk - side * 0.7, 0.15, depth + 1, 1.25 + rand());
      if (Math.round((z + 14) / 5.8) % 3 === 0) {
        const cliffX = side * (21 + rand() * 12);
        add('rock', hill, cliffX, 0.2, depth + 8, 6.3, 8 + rand() * 13, 7.4, 0.19, rand());
        add('rock', palette.leaf[1], cliffX, 7.8, depth + 7, 5.4, 2.9, 5.1, 0, rand());
      }
    }
  }

  function arch(z, finish = false) {
    const column = finish ? 4.8 : 4.3;
    for (const side of [-1, 1]) {
      const x = side * 4.15;
      for (let layer = 0; layer < 5; layer++) {
        add('box', stone.clone().multiplyScalar(0.84 + layer * 0.065), x, layer * 0.78 + 0.02, z,
          layer === 0 ? 1.84 : 1.31, layer === 0 ? 0.67 : 0.75, layer === 0 ? 1.64 : 1.42, 0, side * 0.025 * layer);
      }
      add('box', stone, x, 3.9, z, 1.65, 0.31, 1.77);
      add('box', gold, x - side * 0.4, 2.1, z - 0.75, 0.28, 0.63, 0.19, 0, 0, 0.78);
      add('rock', 0xffcc65, x - side * 0.4, 2.51, z - 0.8, 0.21, 0.4, 0.22);
      plant(x + side * 0.36, 3.99, z + 0.25, 0.82);
    }
    add('box', stone, 0, column, z, 9.65, 0.68, 1.64);
    add('box', stone.clone().multiplyScalar(1.18), 0, column + 0.47, z, 10.1, 0.27, 1.88);
    for (let i = 0; i < 3; i++) {
      add('box', stone, 0, column + 0.66 + i * 0.36, z, 5.7 - i * 1.43, 0.39, 1.6);
    }
    add('box', gold, 0, column + 0.06, z - 0.88, 0.55, 0.55, 0.14, 0, 0, Math.PI / 4);
    if (finish) {
      for (let i = -2; i <= 2; i++) {
        add('box', i % 2 ? 0xe8b067 : 0x5d866e, i * 1.45, 0.013, z, 1.37, 0.04, 0.9);
      }
    }
  }
  arch(16);
  if (game.stage.length > 145) arch(Math.floor(game.stage.length * 0.62));
  arch(game.stage.length, true);

  for (const [shape, instances] of bands) {
    const material = matte(0xffffff, shape === 'leaf' ? 0.43 : 0.77, {
      side: shape === 'leaf' ? THREE.DoubleSide : THREE.FrontSide,
    });
    const mesh = new THREE.InstancedMesh(geo[shape], material, instances.length);
    instances.forEach((instance, index) => {
      mesh.setMatrixAt(index, instance.matrix);
      mesh.setColorAt(index, color.set(instance.color));
    });
    group.add(mesh);
  }
  const waterUniforms = {
    time: { value: 0 },
    tint: { value: new THREE.Color(palette.water) },
    haze: { value: new THREE.Color(palette.fog) },
  };
  const water = new THREE.Mesh(new THREE.PlaneGeometry(130, game.stage.length + 185), new THREE.ShaderMaterial({
    uniforms: waterUniforms,
    vertexShader: `
      varying vec3 point;
      void main() {
        point = (modelMatrix * vec4(position, 1.)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(point, 1.);
      }`,
    fragmentShader: `
      uniform float time;
      uniform vec3 tint;
      uniform vec3 haze;
      varying vec3 point;
      void main() {
        float v = sin(point.x * .54 + point.z * 1.3 - time * 2.);
        float w = sin(point.x * 1.8 - point.z * .66 + time * 1.4);
        float shine = pow(max(0., v * .5 + w * .5), 7.);
        float far = smoothstep(22., 83., distance(point, cameraPosition));
        gl_FragColor = vec4(mix(tint * (.74 + .18 * v) + vec3(.56,.71,.53) * shine, haze, far), 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  water.rotation.x = -Math.PI / 2;
  water.position.set(0, -4.05, -game.stage.length / 2);
  group.add(water);

  if (game.stage.zone === 'falls') {
    for (let z = 25; z < game.stage.length; z += 43) {
      const side = z % 2 === 0 ? 1 : -1;
      const falls = new THREE.Mesh(new THREE.PlaneGeometry(3.3, 12), new THREE.ShaderMaterial({
        uniforms: { time: waterUniforms.time, fogColor: waterUniforms.haze },
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: `
          varying vec2 coord;
          varying float depth;
          void main() {
            coord = uv;
            vec4 view = modelViewMatrix * vec4(position, 1.);
            depth = -view.z;
            gl_Position = projectionMatrix * view;
          }`,
        fragmentShader: `
          uniform float time;
          uniform vec3 fogColor;
          varying vec2 coord;
          varying float depth;
          void main() {
            float stripes = sin(coord.x * 158. + sin(coord.y * 10. + time * 4.) * 2.);
            float swirls = .55 + .45 * sin(coord.y * 31. + coord.x * 9. + time * 8.);
            float edge = smoothstep(0., .14, coord.x) * (1. - smoothstep(.86, 1., coord.x));
            vec3 water = mix(vec3(.35,.68,.66), vec3(.85,.96,.82), .44 + stripes * .24 + swirls * .22);
            gl_FragColor = vec4(mix(water, fogColor, smoothstep(18., 73., depth)), edge * (.60 + .34 * swirls));
            #include <colorspace_fragment>
          }`,
      }));
      falls.position.set(side * 12, 1.82, -z);
      falls.rotation.y = side * -0.24;
      group.add(falls);
    }
  }
  return { group, waterUniforms, palette };
}

export function release(group) {
  const materials = new Set();
  group.traverse((node) => {
    if (!node.isMesh) return;
    if (node.isInstancedMesh) node.dispose();
    if (!Object.values(geo).includes(node.geometry)) node.geometry.dispose();
    materials.add(node.material);
  });
  for (const material of materials) material.dispose();
}
