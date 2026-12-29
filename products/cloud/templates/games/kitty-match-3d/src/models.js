import * as THREE from '../vendor/three.module.min.js';
import { PIECES } from './config.js';

const sphere = new THREE.SphereGeometry(1, 24, 16);
const ring = new THREE.TorusGeometry(1, .075, 9, 40);
const earShape = new THREE.Shape()
  .moveTo(-.24, -.16).quadraticCurveTo(-.25, .17, -.12, .37)
  .quadraticCurveTo(-.05, .47, .02, .39).quadraticCurveTo(.22, .2, .27, -.14)
  .quadraticCurveTo(0, -.22, -.24, -.16);
const ear = new THREE.ExtrudeGeometry(earShape, {
  depth: .15, bevelEnabled: true, bevelSize: .07, bevelThickness: .065,
  bevelSegments: 4, curveSegments: 12, steps: 1,
});
const finShape = new THREE.Shape()
  .moveTo(-.27, 0).quadraticCurveTo(.22, .43, .37, .33)
  .quadraticCurveTo(.4, .22, .27, 0).quadraticCurveTo(.42, -.26, .34, -.33)
  .quadraticCurveTo(.18, -.39, -.27, 0);
const fin = new THREE.ExtrudeGeometry(finShape, {
  depth: .08, bevelEnabled: true, bevelSize: .08, bevelThickness: .07,
  bevelSegments: 3, curveSegments: 10, steps: 1,
});
const ink = 0x392840;
const milk = 0xfff6ed;
const brass = 0xffca5d;

function figure() {
  const batches = new Map();
  const pose = new THREE.Object3D();

  function part(geometry, color, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    if (!batches.has(color)) batches.set(color, []);
    pose.position.set(x, y, z);
    pose.scale.set(sx, sy, sz);
    pose.rotation.set(rx, ry, rz);
    pose.updateMatrix();
    const shape = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    batches.get(color).push(shape.applyMatrix4(pose.matrix));
  }

  function ball(color, x, y, z, sx, sy, sz, rz = 0) {
    part(sphere, color, x, y, z, sx, sy, sz, 0, 0, rz);
  }

  function tube(color, points, size) {
    const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)));
    const shape = new THREE.TubeGeometry(path, 24, size, 8);
    part(shape, color, 0, 0, 0, 1, 1, 1);
    shape.dispose();
  }

  function finish() {
    const group = new THREE.Group();
    // One draw per material keeps the stacked boards lightweight.
    for (const [color, shapes] of batches) {
      const length = shapes.reduce((sum, shape) => sum + shape.attributes.position.array.length, 0);
      const position = new Float32Array(length);
      const normal = new Float32Array(length);
      let offset = 0;
      for (const shape of shapes) {
        position.set(shape.attributes.position.array, offset);
        normal.set(shape.attributes.normal.array, offset);
        offset += shape.attributes.position.array.length;
        shape.dispose();
      }
      const mesh = new THREE.BufferGeometry();
      mesh.setAttribute('position', new THREE.BufferAttribute(position, 3));
      mesh.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
      const material = new THREE.MeshPhongMaterial({ color, specular: 0x888088, shininess: 38 });
      group.add(new THREE.Mesh(mesh, material));
    }
    return group;
  }
  return { part, ball, tube, finish };
}

function kitten({ coat, cream, mark, ears, collar }) {
  const { ball, tube, part, finish } = figure();
  tube(coat, [[.36, -.50, -.14], [.67, -.54, -.06], [.94, -.39, .05],
    [1, -.14, .15], [.87, -.10, .23]], .13);
  ball(coat, .87, -.10, .23, .13, .13, .13);
  ball(coat, 0, -.32, 0, .61, .52, .46);
  ball(cream, 0, -.44, .34, .36, .33, .16);
  for (const side of [-1, 1]) {
    part(ear, coat, side * .49, .63, .02, 1, 1, 1, 0, 0, -side * .30);
    part(ear, ears, side * .50, .73, .19, .62, .69, .25, 0, 0, -side * .30);
    ball(coat, side * .37, -.64, .38, .24, .16, .25, side * .1);
    for (const toe of [-1, 1]) ball(cream, side * .37 + toe * .059, -.68, .594, .033, .041, .023);
  }
  part(ring, collar, 0, -.235, .08, .457, .365, .82, 1.28);
  ball(brass, 0, -.39, .518, .121, .125, .08);
  ball(0xb67638, 0, -.422, .591, .044, .022, .015);
  ball(coat, 0, .24, .045, .708, .57, .49);
  for (const side of [-1, 1]) {
    ball(mark, side * .18, .704, .284, .045, .13, .039, -side * .34);
    ball(cream, side * .13, .065, .475, .19, .143, .096);
    ball(ink, side * .275, .242, .492, .078, .101, .045);
    ball(milk, side * .275 - .018, .276, .532, .025, .030, .015);
    ball(ears, side * .419, .105, .448, .10, .042, .025, side * .11);
    for (const slope of [-1, 1]) {
      tube(mark, [[side * .46, .075 + slope * .031, .417],
        [side * .524, .073 + slope * .051, .381], [side * .574, .073 + slope * .069, .333]], .012);
    }
    tube(ink, [[0, .111, .569], [side * .044, .050, .572], [side * .088, .062, .568]], .014);
  }
  ball(mark, 0, .727, .285, .046, .132, .045);
  ball(0x86475a, 0, .139, .561, .069, .044, .028);
  return finish();
}

function toy(type, { coat, cream, mark }) {
  const { part, ball, tube, finish } = figure();
  if (type === 'D') {
    part(fin, coat, .47, .03, 0, 1, 1, 1);
    part(fin, mark, .06, -.27, -.05, .52, .50, .65, 0, 0, -1.4);
    ball(coat, -.10, .02, .06, .63, .38, .31);
    ball(cream, -.164, -.088, .259, .45, .22, .123);
    ball(ink, -.425, .114, .294, .055, .057, .025);
    ball(milk, -.44, .132, .312, .018, .019, .012);
    for (let i = 0; i < 3; i++) {
      const x = -.18 + i * .16;
      tube(mark, [[x, .147, .358], [x + .037, .071, .382], [x, -.009, .386]], .018);
    }
  }
  if (type === 'E') {
    ball(mark, 0, 0, 0, .58, .55, .53);
    for (let i = 0; i < 12; i++) {
      const angle = i * Math.PI / 6;
      part(ring, i % 4 === 0 ? cream : coat, 0, 0, 0, .543, .51, .51, .27 * Math.sin(angle), angle, .45);
    }
    tube(cream, [[.47, -.17, .24], [.67, -.27, .28], [.81, -.15, .32], [.75, .02, .36]], .043);
  }
  if (type === 'F') {
    part(ring, coat, 0, .53, 0, .19, .21, .78);
    ball(coat, 0, -.025, 0, .52, .53, .44);
    ball(mark, 0, -.242, .033, .561, .114, .45);
    ball(cream, 0, -.20, .053, .567, .080, .451);
    ball(mark, 0, -.397, .128, .18, .15, .29);
    ball(ink, 0, -.199, .495, .121, .037, .012);
    ball(cream, -.22, .18, .366, .072, .16, .023, -.35);
  }
  if (type === 'H') {
    tube(mark, [[.32, -.22, -.05], [.58, -.36, .02], [.81, -.27, .06], [.86, -.073, .10], [.71, .01, .15]], .045);
    ball(coat, 0, -.10, 0, .63, .39, .34, -.08);
    ball(coat, -.26, .14, -.01, .23, .25, .13, -.25);
    ball(coat, .18, .18, .15, .22, .24, .14, .22);
    ball(cream, .183, .203, .272, .14, .16, .044, .22);
    ball(cream, -.43, -.13, .218, .22, .18, .177);
    ball(mark, -.604, -.153, .32, .077, .061, .048);
    ball(ink, -.31, -.018, .311, .049, .065, .027);
    ball(milk, -.324, .004, .333, .016, .02, .012);
  }
  return finish();
}

export function buildModels() {
  return Object.fromEntries(Object.entries(PIECES).map(([type, colors]) =>
    [type, colors.ears ? kitten(colors) : toy(type, colors)]));
}
