import * as THREE from '../vendor/three.module.min.js';
import { COLORS } from './config.js';

const materials = new Map();

function glaze(color, roughness = .43, metalness = 0) {
  const key = [color, roughness, metalness].join('/');
  if (!materials.has(key)) materials.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness }));
  return materials.get(key);
}

function part(group, geometry, color, position, rotation = [0, 0, 0], scale = [1, 1, 1]) {
  const mesh = new THREE.Mesh(geometry, color instanceof THREE.Material ? color : glaze(color));
  mesh.position.set(...position);
  mesh.rotation.set(...rotation);
  mesh.scale.set(...scale);
  group.add(mesh);
  return mesh;
}

function sphere(group, color, position, scale, rotation) {
  return part(group, new THREE.SphereGeometry(1, 14, 10), color, position, rotation, scale);
}

function box(group, color, position, size, rotation) {
  return part(group, new THREE.BoxGeometry(...size), color, position, rotation);
}

function cylinder(group, color, position, top, bottom, height, rotation, segments = 16) {
  return part(group, new THREE.CylinderGeometry(top, bottom, height, segments), color, position, rotation);
}

function ring(group, color, position, radius, tube, rotation) {
  return part(group, new THREE.TorusGeometry(radius, tube, 8, 22), color, position, rotation);
}

function profile(group, color, points, position) {
  return part(group, new THREE.LatheGeometry(points.map(point => new THREE.Vector2(...point)), 24), color, position);
}

function extrude(group, color, shape, depth, position, rotation, bevel = .035) {
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, steps: 1, curveSegments: 10,
  });
  return part(group, geometry, color, position, rotation);
}

function leaf(group, position, scale, rotation, color = COLORS.leaf) {
  return sphere(group, color, position, scale, rotation);
}

function cartonLabel() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff5d7';
  ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#216eae';
  ctx.fillRect(0, 71, 128, 57);
  ctx.beginPath();
  ctx.ellipse(64, 75, 39, 31, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#fff4d3';
  ctx.font = '900 25px system-ui';
  ctx.textAlign = 'center';
  ctx.fillText('MILK', 64, 94);
  ctx.fillStyle = '#2f7ab7';
  ctx.beginPath();
  ctx.moveTo(64, 12);
  ctx.quadraticCurveTo(90, 46, 64, 47);
  ctx.quadraticCurveTo(38, 46, 64, 12);
  ctx.fill();
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, roughness: .66 });
}

const builders = {
  corn(group) {
    const axis = Math.PI / 2;
    sphere(group, 0xf3aa26, [0, .26, 0], [.28, .28, .55]);
    for (let row = 0; row < 7; row++) {
      const z = -.44 + row * .145;
      const radius = .245 * Math.sqrt(1 - (z / .58) ** 2);
      for (let kernel = 0; kernel < 8; kernel++) {
        const phase = (kernel + row * .12) * axis / 2;
        sphere(group, (row + kernel) % 3 ? 0xffcc4e : 0xffb728,
          [Math.cos(phase) * radius, .25 + Math.sin(phase) * radius, z], [.074, .073, .088]);
      }
    }
    leaf(group, [-.14, .20, .26], [.13, .11, .36], [0, -.35, -.4], 0x709930);
    leaf(group, [.19, .20, .27], [.12, .11, .36], [0, .32, .4], COLORS.darkLeaf);
  },
  apple(group) {
    sphere(group, glaze(0xdb3024, .27), [0, .39, 0], [.38, .38, .37]);
    sphere(group, glaze(0xf34e2d, .29), [-.13, .48, .02], [.27, .26, .28]);
    cylinder(group, 0x79502b, [.01, .77, -.02], .036, .044, .20, [0, 0, -.2]);
    leaf(group, [.16, .80, -.02], [.20, .036, .084], [.24, -.35, .30]);
  },
  carrot(group) {
    cylinder(group, 0xff761f, [0, .20, -.10], .235, .053, .93, [-Math.PI / 2, 0, 0], 14);
    sphere(group, 0xfa831d, [0, .20, -.56], [.23, .24, .13]);
    for (let i = 0; i < 3; i++) {
      sphere(group, 0xd85921, [.03 + .03 * i, .397 - i * .045, -.34 + .18 * i], [.11 - .02 * i, .013, .027], [0, .18 * i, 0]);
      leaf(group, [(i - 1) * .14, .27 + .03 * i, -.68], [.073, .045, .23], [-.36, (i - 1) * .56, 0], i === 1 ? 0x6aa538 : COLORS.darkLeaf);
    }
  },
  milk(group) {
    const blue = 0x2582c3;
    box(group, blue, [0, .38, 0], [.61, .76, .60]);
    const fold = new THREE.Shape().moveTo(-.305, 0).lineTo(.305, 0).lineTo(.04, .24).lineTo(-.04, .24).closePath();
    extrude(group, 0xffedca, fold, .59, [0, .75, -.295], undefined, .006);
    box(group, blue, [0, 1.02, 0], [.10, .09, .60]);
    const label = cartonLabel();
    part(group, new THREE.PlaneGeometry(.61, .76), label, [0, .38, .301]);
    part(group, new THREE.PlaneGeometry(.60, .76), label, [.306, .38, 0], [0, Math.PI / 2, 0]);
  },
  pan(group) {
    const iron = glaze(0x34383b, .35, .24);
    profile(group, iron, [[0, .08], [.33, .08], [.43, .16], [.45, .26], [.43, .28], [.38, .22], [.32, .15], [0, .15]], [0, 0, -.18]);
    ring(group, glaze(0x68645f, .38, .25), [0, .265, -.18], .424, .023, [-Math.PI / 2, 0, 0]);
    box(group, 0x74503a, [0, .20, .52], [.18, .12, .57], [-.14, 0, 0]);
    sphere(group, 0x81543b, [0, .23, .78], [.092, .064, .091]);
    sphere(group, iron, [0, .292, .72], [.031, .013, .031]);
  },
  duck(group) {
    const yellow = glaze(0xffcf2e, .27);
    sphere(group, yellow, [0, .28, -.03], [.37, .27, .46]);
    sphere(group, yellow, [0, .58, .20], [.26, .27, .25]);
    sphere(group, 0xfab821, [0, .31, -.35], [.23, .17, .29], [-.30, 0, 0]);
    sphere(group, 0xf58224, [0, .53, .43], [.16, .080, .14]);
    for (const side of [-1, 1]) {
      sphere(group, 0x37251b, [.170 * side, .65, .352], [.038, .039, .034]);
      sphere(group, 0xfff3ca, [.179 * side, .665, .376], [.013, .013, .009]);
      sphere(group, 0xf7b632, [.26 * side, .30, -.05], [.13, .13, .25], [.20, 0, side * .20]);
    }
  },
  melon(group) {
    const shape = radius => new THREE.Shape().moveTo(-radius, radius * .77)
      .quadraticCurveTo(-radius * .75, 0, 0, 0).quadraticCurveTo(radius * .75, 0, radius, radius * .77).closePath();
    extrude(group, 0x3d8237, shape(.59), .42, [0, .06, -.20]);
    extrude(group, 0xaacc62, shape(.53), .43, [0, .109, -.207], undefined, .01);
    extrude(group, 0xf35047, shape(.48), .45, [0, .138, -.216], undefined, .01);
    box(group, 0xf15d52, [0, .496, .01], [.99, .016, .445]);
    for (let index = 0; index < 6; index++) {
      const x = (index % 3 - 1) * .252 + (index > 2 ? .07 : 0);
      sphere(group, 0x593033, [x, .509, index > 2 ? .105 : -.103], [.024, .009, .050], [0, index * .67, 0]);
    }
    for (const x of [-.28, -.09, .12, .29]) sphere(group, 0x593033, [x, .40, .244], [.023, .039, .013], [0, 0, 3 * x]);
  },
  bread(group) {
    const shape = new THREE.Shape().moveTo(-.365, .04).lineTo(.365, .04).lineTo(.368, .30)
      .bezierCurveTo(.56, .69, -.57, .69, -.368, .30).closePath();
    extrude(group, glaze(0xbf6b29, .57), shape, .73, [0, 0, -.365], undefined, .063);
    const crumb = new THREE.Shape().moveTo(-.31, .08).lineTo(.31, .08).lineTo(.32, .31)
      .bezierCurveTo(.48, .61, -.48, .61, -.32, .31).closePath();
    extrude(group, 0xf5d18e, crumb, .01, [0, 0, .422], undefined, .02);
    for (const z of [-.23, 0, .23]) sphere(group, 0xefaa59, [0, .562, z], [.22, .022, .045], [0, -.32, 0]);
    for (const [x, y] of [[-.18, .25], [.04, .32], [.17, .18], [-.05, .16]]) sphere(group, 0xe1ad6a, [x, y, .451], [.023, .027, .007]);
  },
  cheese(group) {
    const wedge = new THREE.Shape().moveTo(-.49, .05).lineTo(.48, .05).lineTo(.48, .49).closePath();
    extrude(group, 0xffbc31, wedge, .72, [0, 0, -.36], undefined, .043);
    for (const [x, z, r] of [[.24, -.22, .09], [.28, .12, .11], [-.12, .16, .065], [.09, -.04, .055], [-.30, -.16, .047]]) {
      const hole = [x, .315 + x * .45, z];
      sphere(group, 0xffdc65, hole, [r * 1.09, .018, r * 1.09], [0, 0, .425]);
      sphere(group, 0xdd871d, [x, hole[1] + .014, z], [r * .75, .01, r * .79], [0, 0, .425]);
    }
    for (const [x, y, r] of [[.31, .15, .071], [.13, .17, .047], [-.08, .09, .041]]) {
      sphere(group, 0xd98522, [x, y, .403], [r, r, .012]);
    }
  },
  mushroom(group) {
    const ivory = glaze(0xffdfb0, .57);
    profile(group, ivory, [[0, .03], [.19, .03], [.23, .15], [.14, .49], [0, .52]], [0, 0, 0]);
    profile(group, 0xde4432, [[0, .33], [.35, .33], [.44, .39], [.43, .49], [.32, .68], [.16, .77], [0, .78]], [0, 0, 0]);
    for (const [x, y, z, r] of [[-.215, .675, .13, .11], [.17, .702, -.1, .084], [.04, .75, .12, .092], [-.15, .702, -.2, .081], [.31, .583, .12, .075]]) {
      sphere(group, ivory, [x, y, z], [r, .035, r * .83], [z * 1.7, 0, -x * 2]);
    }
  },
  bell(group) {
    const brass = glaze(0xe5a31e, .27, .42);
    profile(group, brass, [[0, .11], [.29, .11], [.40, .17], [.39, .22], [.29, .32], [.23, .59], [.17, .68], [0, .705]], [0, 0, 0]);
    ring(group, glaze(0xffd657, .26, .32), [0, .19, 0], .379, .041, [-Math.PI / 2, 0, 0]);
    ring(group, brass, [0, .77, 0], .106, .034, [0, 0, 0]);
    sphere(group, 0x81531d, [0, .085, 0], [.11, .09, .11]);
    sphere(group, 0xba5036, [.12, .72, .031], [.19, .049, .076], [0, -.24, -.31]);
    sphere(group, 0xe77146, [-.12, .72, .031], [.19, .049, .076], [0, .24, .31]);
  },
};

function batch(group) {
  const buckets = new Map();
  group.updateMatrixWorld(true);
  group.traverse(mesh => {
    if (!mesh.isMesh) return;
    const geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
    geometry.applyMatrix4(mesh.matrixWorld);
    if (!buckets.has(mesh.material)) buckets.set(mesh.material, []);
    buckets.get(mesh.material).push(geometry);
    mesh.geometry.dispose();
  });
  const result = new THREE.Group();
  for (const [material, pieces] of buckets) {
    const geometry = new THREE.BufferGeometry();
    for (const attribute of ['position', 'normal', 'uv']) {
      const size = pieces[0].attributes[attribute].itemSize;
      const data = new Float32Array(pieces.reduce((sum, piece) => sum + piece.attributes[attribute].array.length, 0));
      let offset = 0;
      for (const piece of pieces) {
        const source = piece.attributes[attribute].array;
        data.set(source, offset);
        offset += source.length;
      }
      geometry.setAttribute(attribute, new THREE.BufferAttribute(data, size));
    }
    pieces.forEach(piece => piece.dispose());
    result.add(new THREE.Mesh(geometry, material));
  }
  return result;
}

export function makeModels() {
  return Object.fromEntries(Object.entries(builders).map(([type, build]) => {
    const group = new THREE.Group();
    build(group);
    return [type, batch(group)];
  }));
}

export function makeGoose() {
  const bird = new THREE.Group();
  const white = glaze(0xfff5de, .46);
  const shade = glaze(0xf0e0ba, .53);
  const orange = glaze(0xf5912d, .36);
  sphere(bird, white, [0, .66, -.04], [.70, .58, .91]);
  sphere(bird, shade, [0, .85, -.66], [.42, .31, .51], [-.48, 0, 0]);
  const neck = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, .79, .42), new THREE.Vector3(0, 1.23, .38),
    new THREE.Vector3(0, 1.76, .28), new THREE.Vector3(0, 2.14, .45),
  ]);
  part(bird, new THREE.TubeGeometry(neck, 15, .237, 14), white, [0, 0, 0]);
  sphere(bird, white, [0, 2.13, .53], [.32, .33, .36]);
  sphere(bird, orange, [0, 2.04, .86], [.235, .11, .28]);
  sphere(bird, 0xd57322, [0, 1.97, .87], [.19, .055, .235]);
  for (const side of [-1, 1]) {
    sphere(bird, orange, [side * .27, .096, .18], [.20, .081, .31], [0, side * .32, 0]);
    sphere(bird, shade, [side * .50, .67, -.06], [.258, .29, .66], [-.18, 0, side * .15]);
    sphere(bird, white, [side * .633, .74, -.11], [.15, .264, .55], [-.30, 0, side * .15]);
    sphere(bird, 0x39271e, [side * .204, 2.21, .76], [.071, .075, .062]);
    sphere(bird, 0xffffff, [side * .217, 2.24, .802], [.022, .023, .019]);
    sphere(bird, 0xf5bb94, [side * .271, 2.09, .696], [.031, .054, .075]);
  }
  const scarf = glaze(0xc95135, .64);
  ring(bird, scarf, [0, 1.42, .32], .234, .060, [Math.PI / 2, 0, 0]);
  sphere(bird, scarf, [.18, 1.39, .51], [.11, .079, .073]);
  box(bird, scarf, [.25, 1.29, .52], [.13, .27, .047], [.24, 0, .39]);
  return batch(bird);
}
