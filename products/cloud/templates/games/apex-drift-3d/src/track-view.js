import * as THREE from '../vendor/three.module.min.js';
import { TUNING } from './config.js';
import { clamp } from './game.js';
import { geometryFrom, instanceBatch, mesh, place, randomGenerator, standard, strip } from './scene-utils.js';

const HALF = TUNING.roadWidth / 2;
const SIDES = [-1, 1];

function makeRoad(world, track, roadMap) {
  const { level, corners } = track;
  const from = -44;
  const to = level.length + 23;
  const asphalt = new THREE.MeshStandardMaterial({ color: level.road, map: roadMap, roughness: 0.89 });
  const neon = new THREE.MeshBasicMaterial({ color: level.rail, toneMapped: false });
  const posts = standard(level.terrain[3]);
  const rail = standard(level.terrain[1], 0.46, 0.42);
  const ground = standard(level.terrain[0]);
  const sign = new THREE.MeshBasicMaterial({ color: level.accent, side: THREE.DoubleSide, toneMapped: false });
  const unit = new THREE.BoxGeometry();
  const guardPosts = [];
  const guideLights = [];
  const supports = [];

  strip(world, track, asphalt, from, to, -HALF, HALF, 0, TUNING.roadRepeat);
  strip(world, track, ground, from, to, -HALF - 0.7, HALF + 0.7, -0.34);
  for (const side of SIDES) {
    const edge = side * (HALF + 0.58);
    strip(world, track, rail, from, to, edge - 0.11, edge + 0.11, 0.49);
    if (level.scenery === 'ridge') {
      strip(world, track, neon, from, to, edge - 0.085, edge + 0.085, 0.54);
      strip(world, track, neon, from, to, edge - 0.052, edge + 0.052, 0.28);
    }
    for (let distance = from; distance < to; distance += 4) {
      guardPosts.push(place(track, distance, edge, 0.23, [0.18, 0.65, 0.21]));
      guideLights.push(place(track, distance, edge, 0.53, [0.27, 0.07, 0.54]));
    }
    for (let distance = -19; distance < to; distance += 28) {
      supports.push(place(track, distance, side * 4.5, -9, [1.05, 18, 1.55]));
    }
  }
  instanceBatch(world, unit, posts, guardPosts);
  instanceBatch(world, unit, neon, guideLights);
  instanceBatch(world, unit, ground, supports);

  const chevron = new THREE.Shape();
  chevron.moveTo(-0.25, -0.24);
  chevron.lineTo(-0.02, -0.24);
  chevron.lineTo(0.26, 0);
  chevron.lineTo(-0.02, 0.24);
  chevron.lineTo(-0.25, 0.24);
  chevron.lineTo(0.02, 0);
  chevron.closePath();
  const arrowGeometry = new THREE.ShapeGeometry(chevron);
  const boards = [];
  const arrows = [[], [], []];
  const zones = [];
  for (const corner of corners) {
    const { direction, start, length } = corner;
    const from = start + length * TUNING.exitOpen;
    const to = start + length * TUNING.exitClose;
    const inside = direction * TUNING.apexLine;
    const edge = direction * (HALF - 0.56);
    const left = Math.min(inside - direction * 0.85, edge);
    const right = Math.max(inside - direction * 0.85, edge);
    const wash = new THREE.MeshBasicMaterial({
      color: level.accent, transparent: true, opacity: 0.13, depthWrite: false,
      blending: THREE.AdditiveBlending, toneMapped: false,
    });
    const line = sign.clone();
    const glow = strip(world, track, wash, from, to, left, right, 0.031);
    glow.renderOrder = 1;
    strip(world, track, line, from, to, left, left + 0.085, 0.041);
    strip(world, track, line, from, to, right - 0.085, right, 0.041);
    for (const distance of [from + 0.06, to - 0.19]) {
      strip(world, track, line, distance, distance + 0.13, left, right, 0.041);
    }
    zones.push({ wash, line });
    for (const progress of [-0.17, 0.14, 0.43]) {
      const distance = start + length * progress;
      const offset = -direction * (HALF + 1.20);
      const board = place(track, distance, offset, 2.13, [2.9, 0.84, 0.16]);
      board.yaw += direction * 0.34;
      boards.push(board, place(track, distance, offset, 0.74, [0.20, 2.85, 0.22]));
      for (let i = 0; i < arrows.length; i += 1) {
        const x = direction * (i - 1) * 0.72;
        arrows[i].push({
          p: [board.p[0] + Math.cos(board.yaw) * x + Math.sin(board.yaw) * 0.09,
            board.p[1], board.p[2] - Math.sin(board.yaw) * x + Math.cos(board.yaw) * 0.09],
          yaw: board.yaw + (direction < 0 ? Math.PI : 0),
          scale: [1, 1, 1],
        });
      }
    }
  }
  instanceBatch(world, unit, posts, boards);
  const chaseLights = arrows.map(items => {
    const material = sign.clone();
    instanceBatch(world, arrowGeometry, material, items);
    return material;
  });

  const tiles = [];
  const width = (HALF - 0.35) / 5;
  const finish = level.length - 0.2;
  for (const distance of [1.5, finish]) {
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 10; column += 1) {
        tiles.push(place(track, distance + row * 0.46, (column - 4.5) * width, 0.05,
          [width, 0.015, 0.46], (row + column) % 2 ? '#211d30' : '#e4d7c3'));
      }
    }
  }
  instanceBatch(world, unit, new THREE.MeshBasicMaterial(), tiles);
  instanceBatch(world, unit, posts, SIDES.map(side => place(track, finish, side * (HALF + 0.62), 2.35, [0.42, 4.7, 0.45])));
  instanceBatch(world, unit, posts, [place(track, finish, 0, 4.54, [13.3, 0.75, 0.45])]);
  instanceBatch(world, unit, neon, [place(track, finish, 0, 4.54, [12.8, 0.17, 0.47])]);

  const pylonCore = [];
  const pylonStem = [];
  for (let distance = 9, index = 0; distance < finish - 10; distance += 18, index += 1) {
    const side = SIDES[index % SIDES.length];
    const offset = side * (HALF + 1.1);
    const height = level.scenery === 'ridge' ? 4.4 : 3.2;
    pylonStem.push(place(track, distance, offset, height / 2, [0.30, height, 0.34]));
    pylonCore.push(place(track, distance, offset, height - 0.61, [0.33, 1.12, 0.38]));
  }
  instanceBatch(world, unit, posts, pylonStem);
  instanceBatch(world, unit, neon, pylonCore);
  return { zones, chaseLights };
}

function makeOrbs(world, track, glowMap) {
  const gold = new THREE.MeshBasicMaterial({ color: '#ffcf52', toneMapped: false });
  const pearl = new THREE.MeshBasicMaterial({ color: '#fff2b0', toneMapped: false });
  const halo = new THREE.SpriteMaterial({
    map: glowMap, color: '#ffb138', blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const gem = new THREE.OctahedronGeometry(0.21);
  const ring = new THREE.TorusGeometry(0.31, 0.052, 6, 14);
  return track.orbs.map(({ id, distance, offset }) => {
    const p = track.sample(distance, offset);
    const item = new THREE.Group();
    item.position.set(p.x, p.y + 0.72, p.z);
    const bob = new THREE.Group();
    item.add(bob);
    mesh(bob, gem, pearl);
    mesh(bob, ring, gold);
    const sprite = new THREE.Sprite(halo);
    sprite.scale.setScalar(1.43);
    bob.add(sprite);
    world.add(item);
    return { id, item, bob };
  });
}

export function makeTrackView(world, track, roadMap, glowMap) {
  const { zones, chaseLights } = makeRoad(world, track, roadMap);
  makeScenery(world, track);
  const orbs = makeOrbs(world, track, glowMap);
  const accent = new THREE.Color(track.level.accent);
  return (game, elapsed) => {
    const run = game.getRun();
    const { phase } = game.timing();
    for (let i = 0; i < zones.length; i += 1) {
      const active = i === run.cornerIndex;
      const release = active && phase === 'release';
      zones[i].wash.opacity = release ? 0.36 + Math.sin(elapsed * 17) * 0.09 : active ? 0.19 : 0.10;
      zones[i].line.color.copy(accent).multiplyScalar(release ? 1.5 : active ? 0.95 : 0.50);
    }
    chaseLights.forEach((light, i) => {
      light.color.copy(accent).multiplyScalar(0.44 + 0.70 * Math.max(0, Math.cos(elapsed * 8 - i * 2.1)));
    });
    for (const { id, item, bob } of orbs) {
      item.visible = !run.orbs.has(id);
      if (!item.visible) continue;
      bob.position.y = Math.sin(elapsed * 4.6 + id * 0.75) * 0.16;
      bob.rotation.y = elapsed * 2.7 + id * 0.7;
    }
  };
}
function makeScenery(world, track) {
  const { level } = track;
  const random = randomGenerator(3327 + level.length);
  const coast = level.scenery === 'coast';
  const ridge = level.scenery === 'ridge';
  const color = () => level.terrain[Math.floor(random() * level.terrain.length)];
  const points = [];
  for (let d = -44; d <= level.length + 23; d += 6) points.push(track.sample(d));
  function clearance(x, z) {
    let nearest = Infinity;
    for (const p of points) nearest = Math.min(nearest, (p.x - x) ** 2 + (p.z - z) ** 2);
    return Math.sqrt(nearest);
  }

  const vertices = [];
  const colors = [];
  const indices = [];
  const grid = 42;
  const spacing = 19;
  for (let row = 0; row <= grid; row += 1) {
    for (let col = 0; col <= grid; col += 1) {
      const x = (col - grid / 2) * spacing + (random() - 0.5) * 9;
      const z = (row - grid / 2) * spacing - 146 + (random() - 0.5) * 9;
      const gap = clearance(x, z);
      const noise = Math.sin(x * 0.028 + z * 0.014) * Math.cos(z * 0.023) * 0.5 + 0.5;
      const mountain = clamp((gap - 17) / 68, 0, 1);
      const y = coast
        ? -24 + (1 - mountain) * (7 + noise * 11)
        : -18 + mountain * (noise * (ridge ? 66 : 46) + random() * 9 - 3) + random() * 3;
      vertices.push(x, y, z);
      const rock = new THREE.Color(color());
      colors.push(rock.r, rock.g, rock.b);
      if (row < grid && col < grid) {
        const a = row * (grid + 1) + col;
        const b = a + grid + 1;
        indices.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  }
  mesh(world, geometryFrom(vertices, indices, colors),
    new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }));

  if (coast) {
    const water = mesh(world, new THREE.PlaneGeometry(950, 950),
      new THREE.MeshPhongMaterial({ color: '#317b91', specular: '#f7a3aa', shininess: 25 }), 0, -19.5, -120);
    water.rotation.x = -Math.PI / 2;
    const ripple = new THREE.MeshBasicMaterial({ color: '#94d8df', transparent: true, opacity: 0.28, depthWrite: false });
    const glints = Array.from({ length: 160 }, () => ({
      p: [(random() - 0.5) * 440, -19.45, -260 + random() * 380],
      scale: [1.3 + random() * 13, 0.01, 0.14 + random() * 0.40],
    }));
    instanceBatch(world, new THREE.BoxGeometry(), ripple, glints);
  }

  const rocks = [];
  const palms = [];
  const trunks = [];
  const firs = [];
  for (let distance = -18; distance < level.length; distance += 5.2) {
    for (const side of SIDES) {
      const offset = side * (12 + random() * 29);
      const pos = track.sample(distance, offset);
      const gap = clearance(pos.x, pos.z);
      if (gap < 10) continue;
      const height = 11 + random() * (coast ? 9 : 18);
      const width = Math.min(height * (0.19 + random() * 0.25), gap - 8);
      const top = -17 + height;
      rocks.push({ p: [pos.x, top - height / 2, pos.z], scale: [width, height, width], yaw: random() * 6.28, color: color() });
      if (coast && top > -2 && random() > 0.40) palms.push([pos.x, top - 0.7, pos.z]);
      if (ridge && top > -2 && random() > 0.58) {
        firs.push({ p: [pos.x, top + 1.5, pos.z], scale: [1.1, 4.6, 1.1], yaw: random() });
        firs.push({ p: [pos.x, top + 3.05, pos.z], scale: [0.8, 3.2, 0.8], yaw: random() });
      }
    }
  }
  if (coast) {
    for (const [distance, side] of [[12, -1], [61, 1], [134, -1], [218, 1], [312, 1], [404, -1], [472, 1]]) {
      const p = track.sample(distance, side * 8.9);
      rocks.push({ p: [p.x, -8, p.z], scale: [2.2, 17, 2.3], yaw: random(), color: color() });
      palms.push([p.x, 0.4, p.z]);
    }
  }
  const leaves = [];
  for (const [x, y, z] of palms) {
    const height = 3.5 + random() * 3;
    trunks.push({ p: [x, y + height * 0.5, z], scale: [0.18, height, 0.16], roll: -0.10 });
    for (let i = 0; i < 7; i += 1) {
      leaves.push({
        p: [x + height * 0.05, y + height * 0.98, z],
        scale: [0.77 + random() * 0.36, 0.82 + random() * 0.43, 0.77 + random() * 0.42],
        yaw: i * Math.PI * 2 / 7 + y, pitch: (random() - 0.5) * 0.37,
      });
    }
  }
  const stone = new THREE.CylinderGeometry(0.66, 1, 1, 7, 3);
  const stonePositions = stone.attributes.position;
  for (let i = 0; i < stonePositions.count; i += 1) {
    const x = stonePositions.getX(i);
    const y = stonePositions.getY(i);
    const z = stonePositions.getZ(i);
    const shelf = Math.sin(x * 2.4 + z * 4 + y * 14) * 0.14;
    stonePositions.setX(i, x * (1 + shelf) + y * 0.13);
    stonePositions.setZ(i, z * (1 + shelf) - y * 0.16);
  }
  stone.computeVertexNormals();
  const rockMaterial = standard('#ffffff');
  rockMaterial.flatShading = true;
  instanceBatch(world, stone, rockMaterial, rocks);
  instanceBatch(world, new THREE.CylinderGeometry(0.76, 1.2, 1, 6), standard('#2b2939'), trunks);
  const frond = geometryFrom([
    0, 0, 0, -0.35, 0.09, 0.75, 0, 0.42, 0.95, 0.35, 0.09, 0.75,
    -0.24, -0.03, 1.47, 0, 0.20, 1.55, 0.24, -0.03, 1.47, 0, -0.50, 2.18,
  ], [0, 1, 2, 0, 2, 3, 1, 4, 2, 4, 5, 2, 2, 5, 6, 2, 6, 3, 4, 7, 5, 5, 7, 6]);
  const foliage = standard('#27374b');
  foliage.side = THREE.DoubleSide;
  instanceBatch(world, frond, foliage, leaves);
  instanceBatch(world, new THREE.ConeGeometry(1, 1, 5), standard('#24233e'), firs);

  if (!ridge && !coast) makeArches(world, track, stone);
}


function makeArches(world, track, stone) {
  const piers = [];
  const vertices = [];
  const colors = [];
  const indices = [];
  const palette = ['#ac6257', '#a05350', '#a65b50', '#91464b', '#b16b5d'];
  const segments = 10;
  for (const distance of [22, 195, 353, 522]) {
    const base = vertices.length / 3;
    for (const side of SIDES) {
      piers.push(place(track, distance, side * 9.6, -5, [2.8, 17, 2.7], '#914750'));
    }
    for (let i = 0; i <= segments; i += 1) {
      const angle = (i / segments - 0.5) * Math.PI;
      for (let j = 0; j < 4; j += 1) {
        const outer = j === 1 || j === 2;
        const front = j < 2;
        const offset = Math.sin(angle) * (outer ? 11.6 + Math.sin(i * 3.1) * 0.48 : 8.25);
        const floor = 1.2 + Math.cos(angle) * (outer ? 9.8 + Math.sin(i * 1.7) * 0.58 : 5.65);
        const p = track.sample(distance + (front ? -1.8 : 1.8) + Math.sin(i * 4 + j) * 0.35, offset);
        vertices.push(p.x, p.y + floor, p.z);
        const hue = new THREE.Color(palette[(i + j) % palette.length]);
        colors.push(hue.r, hue.g, hue.b);
        if (i < segments) {
          const a = base + i * 4 + j;
          const b = base + i * 4 + (j + 1) % 4;
          indices.push(a, b, a + 4, b, b + 4, a + 4);
        }
      }
    }
  }
  instanceBatch(world, stone, standard('#ffffff'), piers);
  mesh(world, geometryFrom(vertices, indices, colors), new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, flatShading: true, side: THREE.DoubleSide,
  }));
}
