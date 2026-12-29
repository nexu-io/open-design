import * as THREE from '../vendor/three.module.min.js';
import { COLORS } from './config.js';

const geometries = new Map();
const materials = new Map();

function geometry(id, build) {
  if (!geometries.has(id)) geometries.set(id, build());
  return geometries.get(id);
}

function surface(tone) {
  if (!materials.has(tone)) {
    materials.set(tone, new THREE.MeshPhysicalMaterial({
      color: COLORS[tone] || tone, roughness: .43, clearcoat: .28, clearcoatRoughness: .4,
    }));
  }
  return materials.get(tone);
}

function mesh(parent, form, tone, x, y, z) {
  const item = new THREE.Mesh(form, surface(tone));
  item.position.set(x, y, z);
  item.castShadow = item.receiveShadow = true;
  parent.add(item);
  return item;
}

function roundedShape(w, h, r) {
  const shape = new THREE.Shape();
  const left = -w / 2, right = w / 2, bottom = -h / 2, top = h / 2;
  shape.moveTo(left + r, bottom);
  shape.lineTo(right - r, bottom);
  shape.quadraticCurveTo(right, bottom, right, bottom + r);
  shape.lineTo(right, top - r);
  shape.quadraticCurveTo(right, top, right - r, top);
  shape.lineTo(left + r, top);
  shape.quadraticCurveTo(left, top, left, top - r);
  shape.lineTo(left, bottom + r);
  shape.quadraticCurveTo(left, bottom, left + r, bottom);
  return shape;
}

function box(parent, tone, x, y, z, w, h, d, radius = .045) {
  const bevel = Math.min(radius, w / 4, h / 4, d / 4);
  const form = geometry(['b', w, h, d, bevel].join(), () => {
    const shape = roundedShape(w - bevel * 2, h - bevel * 2, bevel);
    return new THREE.ExtrudeGeometry(shape, {
      depth: d - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel,
      bevelSegments: 2, curveSegments: 4, steps: 1,
    }).translate(0, 0, -(d - bevel * 2) / 2);
  });
  return mesh(parent, form, tone, x, y, z);
}

function tile(parent, tone, x, y, z, w, d, h, radius = .09) {
  const slab = box(parent, tone, x, y, z, w, d, h, radius);
  slab.rotation.x = -Math.PI / 2;
  return slab;
}

function ball(parent, tone, x, y, z, w, h = w, d = w) {
  const item = mesh(parent, geometry('sphere', () => new THREE.SphereGeometry(1, 20, 14)), tone, x, y, z);
  item.scale.set(w, h, d);
  return item;
}

function drum(parent, tone, x, y, z, top, bottom, h, sides = 24) {
  const form = geometry(['c',top,bottom,h,sides].join(), () => new THREE.CylinderGeometry(top, bottom, h, sides));
  return mesh(parent, form, tone, x, y, z);
}

function stem(parent, tone, x, y, z, height, angle) {
  drum(parent, tone, x, y, z, .028, .035, height, 10).rotation.z = angle;
}

function flower(parent, x, y, z, tone, size = 1) {
  for (let index = 0; index < 5; index++) {
    const turn = index * Math.PI * 2 / 5;
    ball(parent, tone, x + Math.cos(turn) * .079 * size, y, z + Math.sin(turn) * .079 * size, .056 * size, .035 * size);
  }
  ball(parent, 'custard', x, y + .024 * size, z, .05 * size);
}

function windowFrame(parent, x, y, z, w = .34, h = .35) {
  box(parent, 'ivory', x, y, z, w + .09, h + .08, .075);
  box(parent, 'navy', x, y, z + .045, w, h, .04);
  box(parent, 'aqua', x - w * .21, y + h * .16, z + .07, w * .36, h * .5, .019);
  box(parent, 'ivory', x, y, z + .072, .028, h, .021);
  box(parent, 'ivory', x, y - h * .09, z + .074, w, .027, .023);
  box(parent, 'gold', x, y - h / 2 - .045, z + .045, w + .13, .07, .13);
}

function makeHouse(g, bakery = false) {
  const w = bakery ? 1.8 : 1.43;
  const h = bakery ? 1.61 : 1.16;
  const d = bakery ? 1.47 : 1.18;
  box(g, 'terracotta', 0, .125, 0, w + .1, .25, d + .07);
  box(g, bakery ? 'gold' : 'ivory', 0, h / 2 + .08, 0, w, h - .12, d, .1);
  box(g, 'ivory', 0, h - .08, 0, w + .06, .09, d + .07);
  const doorway = bakery ? -.39 : -.28;
  box(g, 'cocoa', doorway, .45, d / 2 + .04, .45, .79, .08, .09);
  box(g, 'forest', doorway, .46, d / 2 + .09, .34, .68, .045, .06);
  box(g, 'aqua', doorway, .61, d / 2 + .119, .19, .24, .02);
  ball(g, 'custard', doorway + .105, .41, d / 2 + .13, .027);
  windowFrame(g, bakery ? .36 : .31, bakery ? .69 : .64, d / 2, bakery ? .55 : .31, .39);
  const sideWindow = new THREE.Group();
  sideWindow.rotation.y = Math.PI / 2;
  sideWindow.position.x = w / 2;
  g.add(sideWindow);
  windowFrame(sideWindow, 0, .73, 0);
  tile(g, 'ivory', -.38, .06, d / 2 + .18, .66, .35, .12);
  if (bakery) {
    box(g, 'forest', 0, 1.37, d / 2 + .02, .81, .19, .075);
    for (let index = 0; index < 3; index++) {
      ball(g, 'gold', (index - 1) * .13, 1.37, d / 2 + .069, .042, .052, .018);
    }
  }
}

const sculpt = {
  house: g => makeHouse(g),
  roof(g) {
    const gable = geometry('gable', () => {
      const shape = new THREE.Shape();
      shape.moveTo(-.86, .015);
      shape.lineTo(0, .63);
      shape.lineTo(.86, .015);
      shape.closePath();
      return new THREE.ExtrudeGeometry(shape, { depth: 1.48, bevelSize: .03, bevelThickness: .03, bevelSegments: 2 })
        .translate(0, 0, -.74);
    });
    mesh(g, gable, 'terracotta', 0, 0, 0);
    for (const side of [-1, 1]) {
      for (let row = 0; row < 4; row++) {
        for (let col = 0; col < 6; col++) {
          box(g, ['coral', 'terracotta', '#ed795d', '#e86a52'][(row + col * 3) % 4],
            side * (.12 + row * .226), .62 - row * .163, (col - 2.5) * .302, .3, .115, .332, .037)
            .rotation.z = -side * .63;
        }
      }
    }
    for (let index = 0; index < 7; index++) {
      box(g, 'terracotta', 0, .65, (index - 3) * .267, .21, .14, .286);
    }
    box(g, 'ivory', .44, .49, -.35, .29, .46, .32);
    box(g, 'terracotta', .44, .75, -.35, .39, .12, .41);
    box(g, 'cocoa', .44, .816, -.35, .19, .025, .2);
  },
  awning(g) {
    for (let index = 0; index < 9; index++) {
      const x = (index - 4) * .165;
      const tone = index % 2 ? 'ivory' : 'coral';
      box(g, tone, x, .09, .17, .175, .077, .53, .025).rotation.x = .22;
      box(g, tone, x, .014, .436, .173, .137, .07, .029);
    }
    box(g, 'cocoa', 0, .135, -.076, 1.49, .065, .073);
  },
  oven(g) {
    box(g, 'cocoa', 0, .23, 0, .86, .39, .63, .082);
    box(g, 'terracotta', 0, .415, 0, .92, .1, .7);
    for (let index = 0; index < 3; index++) {
      const x = (index - 1) * .23;
      ball(g, 'custard', x, .52, -.025, .14, .146, .24).rotation.y = -.26;
      for (let slash = 0; slash < 3; slash++) {
        box(g, 'ivory', x - .026, .654 - Math.abs(slash - 1) * .015, (slash - 1) * .103, .12, .02, .028).rotation.y = .38;
      }
    }
    box(g, 'gold', 0, .27, .335, .54, .14, .041);
  },
  tree(g) {
    drum(g, 'terracotta', 0, .12, 0, .26, .2, .24);
    drum(g, 'coral', 0, .23, 0, .28, .28, .09);
    drum(g, 'cocoa', 0, .46, 0, .057, .079, .5);
    ball(g, 'moss', 0, .98, 0, .43, .46, .4);
    ball(g, 'mint', -.23, .91, .05, .28, .31, .27);
    ball(g, '#a6c965', .18, 1.1, .05, .28, .33, .26);
    for (const [x,y,z] of [[-.19,1.13,.29],[.18,.94,.35],[.34,1.17,.13],[-.35,.88,.19],[.03,1.36,.11],[.22,1.1,-.32]]) {
      ball(g, 'custard', x, y, z, .08);
    }
  },
  bridge(g) {
    for (let index = -3; index <= 3; index++) {
      box(g, index % 2 ? 'custard' : 'gold', index * .19, .17 + .14 * Math.cos(index * .43), 0, .21, .11, .68);
    }
    for (const side of [-1, 1]) {
      for (const x of [-.54, .54]) box(g, 'terracotta', x, .27, side * .352, .1, .52, .1);
      box(g, 'coral', 0, .53, side * .352, 1.24, .083, .095);
    }
  },
  lotus(g) {
    ball(g, 'forest', 0, .059, 0, .43, .056, .36);
    for (let index = 0; index < 8; index++) {
      const angle = index * Math.PI / 4;
      const petal = ball(g, index % 2 ? 'rose' : 'berry', Math.cos(angle) * .18, .15, Math.sin(angle) * .18, .17, .076, .088);
      petal.rotation.y = -angle;
      petal.rotation.z = .37;
    }
    ball(g, 'custard', 0, .23, 0, .12, .086, .12);
  },
  duck(g) {
    ball(g, 'custard', 0, .25, 0, .34, .22, .45);
    ball(g, 'gold', 0, .52, .21, .235);
    ball(g, 'coral', 0, .47, .434, .125, .062, .125);
    for (const side of [-1, 1]) {
      ball(g, 'cocoa', side * .17, .56, .348, .035);
      ball(g, 'custard', side * .25, .29, -.03, .13, .1, .23).rotation.x = -.28;
    }
    ball(g, 'gold', 0, .33, -.31, .17, .11, .23).rotation.x = .6;
  },
  reeds(g) {
    ball(g, 'moss', 0, .05, 0, .38, .06, .25);
    for (let index = 0; index < 5; index++) {
      const x = (index - 2) * .135;
      const h = .54 + Math.sin(index * 1.7) * .16;
      stem(g, 'forest', x, h / 2, 0, h, -x * .65);
      ball(g, 'cocoa', x * 1.38, h, 0, .052, .124, .054);
      ball(g, 'mint', x * .79, .21, .07, .06, .22, .03).rotation.z = .62 - index * .18;
    }
  },
  stone(g) {
    for (let index = 0; index < 4; index++) {
      const size = .36 - index * .06;
      ball(g, ['navy','stone','aqua','ivory'][index], .05 * Math.sin(index * 3), .094 + index * .149, 0, size, .12, size * .78);
    }
  },
  sign(g) {
    drum(g, 'cocoa', 0, .4, 0, .06, .071, .8, 12);
    box(g, 'terracotta', 0, .68, 0, .63, .36, .13, .06);
    box(g, 'gold', 0, .68, .078, .53, .265, .037);
    box(g, 'cocoa', -.045, .68, .102, .25, .039, .025);
    for (const side of [-1, 1]) {
      box(g, 'cocoa', .084, .68 + side * .046, .103, .124, .037, .024).rotation.z = side * -.65;
    }
    ball(g, 'moss', 0, .05, 0, .19, .055, .17);
  },
  stool(g) {
    for (const x of [-.18,.18]) for (const z of [-.16,.16]) {
      drum(g, 'cocoa', x, .19, z, .045, .055, .38, 12).rotation.z = -x * .6;
    }
    drum(g, 'coral', 0, .4, 0, .31, .31, .11);
    drum(g, 'rose', 0, .46, 0, .28, .3, .038);
  },
  plant(g) {
    drum(g, 'terracotta', 0, .14, 0, .235, .17, .28);
    drum(g, 'coral', 0, .267, 0, .25, .25, .084);
    drum(g, 'cocoa', 0, .311, 0, .2, .2, .035);
    ball(g, 'forest', 0, .54, 0, .12, .26, .1);
    ball(g, 'moss', -.13, .49, 0, .076, .14, .069).rotation.z = .45;
    ball(g, 'mint', .126, .53, 0, .071, .13, .065).rotation.z = -.54;
    flower(g, .012, .78, 0, 'rose', .72);
  },
  camper(g) {
    box(g, 'mint', 0, .52, 0, 1.84, .88, .95, .21);
    box(g, 'ivory', 0, .89, 0, 1.67, .19, .9, .08);
    box(g, 'coral', 0, .34, .475, 1.74, .15, .05);
    box(g, 'forest', .39, .59, .481, .38, .63, .052, .09);
    windowFrame(g, -.38, .65, .46, .49, .26);
    box(g, 'stone', 1.07, .19, 0, .52, .11, .17);
    for (const z of [-.45,.45]) {
      drum(g, 'navy', -.26, .22, z, .21, .21, .117).rotation.x = Math.PI / 2;
      drum(g, 'ivory', -.26, .22, z * 1.16, .105, .105, .047).rotation.x = Math.PI / 2;
    }
  },
  tower(g) {
    drum(g, 'navy', 0, .07, 0, .48, .5, .14);
    drum(g, 'ivory', 0, .71, 0, .315, .436, 1.26);
    drum(g, 'coral', 0, .49, 0, .385, .409, .21);
    drum(g, 'coral', 0, 1.01, 0, .337, .357, .2);
    drum(g, 'gold', 0, 1.3, 0, .39, .36, .11);
    windowFrame(g, 0, .79, .353, .16, .18);
    box(g, 'teal', 0, .245, .405, .25, .41, .11, .075);
  },
  dome(g) {
    drum(g, 'navy', 0, .08, 0, .45, .44, .16);
    ball(g, 'lavender', 0, .15, 0, .43, .4, .43);
    box(g, 'navy', 0, .31, .326, .185, .44, .14).rotation.x = -.48;
    box(g, 'gold', 0, .35, .369, .072, .35, .081).rotation.x = -.53;
    ball(g, 'custard', 0, .59, 0, .066);
  },
  telescope(g) {
    for (let index = 0; index < 3; index++) {
      const angle = index * Math.PI * 2 / 3;
      const leg = drum(g, 'cocoa', .17 * Math.cos(angle), .28, .17 * Math.sin(angle), .043, .054, .6, 12);
      leg.rotation.set(Math.sin(angle) * -.37, 0, Math.cos(angle) * .37);
    }
    const barrel = new THREE.Group();
    barrel.position.y = .63;
    barrel.rotation.z = -.91;
    g.add(barrel);
    drum(barrel, 'navy', 0, 0, 0, .133, .1, .63);
    drum(barrel, 'gold', 0, .28, 0, .168, .168, .11);
    drum(barrel, 'aqua', 0, .344, 0, .116, .116, .024);
    drum(barrel, 'ivory', 0, -.26, 0, .11, .11, .084);
  },
  crystal(g) {
    ball(g, 'navy', 0, .078, 0, .34, .09, .28);
    for (let index = 0; index < 4; index++) {
      const x = (index - 1.45) * .16;
      const h = [.34,.61,.44,.25][index];
      const tone = index % 2 ? 'lavender' : 'rose';
      drum(g, tone, x, h / 2, 0, .088, .115, h, 5).rotation.z = -x * 1.1;
      drum(g, tone, x + x * .32, h + .038, 0, 0, .092, .15, 5).rotation.z = -x * 1.1;
    }
  },
  mushroom(g) {
    for (const [x,z,h,r] of [[-.19,0,.33,.23],[.15,.08,.49,.29],[.24,-.13,.25,.17]]) {
      drum(g, 'ivory', x, h / 2, z, .052, .088, h);
      ball(g, 'berry', x, h, z, r, r * .45, r);
      for (let index = 0; index < 4; index++) {
        const a = index * 1.62;
        ball(g, 'ivory', x + Math.cos(a) * r * .52, h + r * .36, z + Math.sin(a) * r * .51, .039, .022, .037);
      }
    }
  },
  lamp(g) {
    drum(g, 'forest', 0, .055, 0, .175, .19, .11);
    drum(g, 'forest', 0, .36, 0, .049, .066, .65);
    box(g, 'gold', 0, .73, 0, .24, .26, .24);
    for (const x of [-.105,.105]) for (const z of [-.105,.105]) {
      box(g, 'forest', x, .735, z, .041, .291, .041);
    }
    box(g, 'forest', 0, .607, 0, .276, .071, .276);
    drum(g, 'terracotta', 0, .889, 0, .029, .222, .148, 4).rotation.y = Math.PI / 4;
    ball(g, 'custard', 0, .974, 0, .052);
  },
  stall(g) {
    box(g, 'cocoa', 0, .31, 0, 1.32, .56, .69, .065);
    for (let index = -3; index <= 3; index++) {
      box(g, index % 2 ? 'terracotta' : 'coral', index * .17, .31, .346, .14, .49, .065);
    }
    box(g, 'gold', 0, .63, 0, 1.45, .12, .86);
    for (const x of [-.53,.53]) for (const z of [-.29,.29]) {
      box(g, 'cocoa', x, .93, z, .082, .65, .082);
    }
    for (let index = -2; index <= 2; index++) ball(g, 'custard', index * .137, .744, -.08, .082);
  },
  flowers(g) {
    drum(g, 'teal', 0, .12, 0, .24, .16, .25);
    drum(g, 'mint', 0, .23, 0, .25, .25, .075);
    for (let index = 0; index < 5; index++) {
      const a = index * 2.39;
      const x = .195 * Math.cos(a), z = .18 * Math.sin(a), y = .48 + .09 * Math.sin(index * 1.7);
      stem(g, 'forest', x * .65, .28 + (y - .28) / 2, z, y - .24, -x * 1.3);
      flower(g, x, y, z, index % 2 ? 'coral' : 'custard');
    }
  },
  cart(g) {
    box(g, 'teal', 0, .26, 0, .88, .23, .55);
    box(g, 'mint', 0, .386, 0, .88, .084, .55);
    for (const x of [-.27,.27]) for (const z of [-.28,.28]) {
      drum(g, 'navy', x, .138, z, .145, .145, .09).rotation.x = Math.PI / 2;
      drum(g, 'gold', x, .138, z * 1.19, .065, .065, .033).rotation.x = Math.PI / 2;
    }
    for (let index = -1; index <= 1; index++) ball(g, 'coral', index * .22, .461, 0, .12);
    box(g, 'cocoa', .54, .25, 0, .33, .062, .062).rotation.z = .37;
  },
  mail(g) {
    box(g, 'navy', 0, .22, 0, .15, .43, .16);
    box(g, 'coral', 0, .63, 0, .57, .5, .46, .12);
    box(g, 'terracotta', 0, .85, 0, .6, .135, .48, .066);
    box(g, 'cocoa', 0, .698, .244, .31, .062, .035);
    box(g, 'ivory', 0, .513, .244, .19, .12, .034);
    for (const side of [-1, 1]) {
      box(g, 'terracotta', side * .038, .526, .265, .11, .023, .021).rotation.z = side * .55;
    }
  },
  beacon(g) {
    drum(g, 'navy', 0, .07, 0, .44, .44, .14);
    drum(g, 'gold', 0, .28, 0, .29, .29, .31);
    for (let index = 0; index < 8; index++) {
      const a = index * Math.PI / 4;
      box(g, 'ivory', Math.cos(a) * .291, .279, Math.sin(a) * .291, .057, .36, .057);
    }
    drum(g, 'coral', 0, .51, 0, .061, .38, .21);
    ball(g, 'custard', 0, .645, 0, .06);
  },
  boat(g) {
    ball(g, 'coral', 0, .105, 0, .62, .15, .29);
    ball(g, 'ivory', 0, .19, 0, .53, .09, .23);
    drum(g, 'cocoa', -.07, .51, 0, .03, .035, .71);
    const sail = geometry('sail', () => {
      const shape = new THREE.Shape();
      shape.moveTo(0, .026);
      shape.quadraticCurveTo(.26, -.03, .48, .035);
      shape.quadraticCurveTo(.21, .42, 0, .57);
      shape.closePath();
      return new THREE.ExtrudeGeometry(shape, { depth: .025, bevelSize: .018, bevelThickness: .016, bevelSegments: 2 });
    });
    mesh(g, sail, 'gold', -.018, .239, 0);
    mesh(g, sail, 'ivory', -.12, .255, 0).scale.set(-.61,.64,1);
  },
  crate(g) {
    box(g, 'terracotta', 0, .236, 0, .53, .47, .49);
    for (const z of [-.247,.247]) {
      for (const x of [-.204,.204]) box(g, 'gold', x, .233, z, .071, .462, .045);
      box(g, 'custard', 0, .233, z, .07, .529, .047).rotation.z = .83;
    }
    box(g, 'gold', 0, .467, 0, .53, .068, .49);
  },
  train(g) {
    box(g, 'cocoa', 0, .23, 0, 1.42, .18, .62);
    box(g, 'coral', -.34, .585, 0, .6, .67, .57, .064);
    box(g, 'terracotta', -.34, .96, 0, .69, .124, .66);
    windowFrame(g, -.34, .674, .287, .25, .245);
    drum(g, 'custard', .23, .525, 0, .24, .24, .62).rotation.z = Math.PI / 2;
    drum(g, 'navy', .535, .525, 0, .205, .205, .082).rotation.z = Math.PI / 2;
    drum(g, 'navy', .34, .855, 0, .115, .072, .26);
    for (const x of [-.43, .33]) for (const z of [-.295,.295]) {
      drum(g, 'navy', x, .192, z, .185, .185, .10).rotation.x = Math.PI / 2;
      drum(g, 'gold', x, .192, z * 1.22, .086, .086, .04).rotation.x = Math.PI / 2;
    }
  },
};

function batch(source) {
  source.updateMatrixWorld(true);
  const batches = new Map();
  const position = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3();
  source.traverse(item => {
    if (!item.isMesh) return;
    if (!batches.has(item.material)) batches.set(item.material, { positions: [], normals: [] });
    const { positions, normals } = batches.get(item.material);
    const { attributes, index } = item.geometry;
    normalMatrix.getNormalMatrix(item.matrixWorld);
    const mirrored = item.matrixWorld.determinant() < 0;
    for (let offset = 0, count = index?.count ?? attributes.position.count; offset < count; offset++) {
      const vertex = mirrored && offset % 3 !== 0 ? offset + (offset % 3 === 1 ? 1 : -1) : offset;
      const point = index ? index.getX(vertex) : vertex;
      position.fromBufferAttribute(attributes.position, point).applyMatrix4(item.matrixWorld);
      normal.fromBufferAttribute(attributes.normal, point).applyNormalMatrix(normalMatrix);
      positions.push(position.x, position.y, position.z);
      normals.push(normal.x, normal.y, normal.z);
    }
  });
  const group = new THREE.Group();
  for (const [material, { positions, normals }] of batches) {
    const form = new THREE.BufferGeometry();
    form.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    form.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    const item = new THREE.Mesh(form, material);
    item.castShadow = item.receiveShadow = true;
    group.add(item);
  }
  return group;
}

const pieces = new Map();

export function makePiece(kind) {
  if (!pieces.has(kind)) {
    const group = new THREE.Group();
    sculpt[kind](group);
    pieces.set(kind, batch(group));
  }
  return pieces.get(kind).clone();
}

export function makeBase(stage) {
  const g = new THREE.Group();
  tile(g, 'cocoa', 0, -.42, 0, 4.39, 3.67, .18, .085);
  tile(g, 'ivory', 0, -.326, 0, 4.58, 3.84, .16, .076);
  tile(g, stage.rim, 0, -.197, 0, 4.67, 3.92, .2, .095);
  tile(g, stage.ground, 0, -.065, 0, 4.56, 3.81, .17, .076);

  if (stage.base === 'bakery') {
    const house = new THREE.Group();
    house.position.set(-.42, 0, -.35);
    makeHouse(house, true);
    g.add(house);
    for (let i = 0; i < 5; i++) {
      tile(g, i % 2 ? 'gold' : 'ivory', -.8 + i * .22, .028, .74 + i * .19, .35, .315, .066).rotation.z = i * .17;
    }
    for (const [x,z] of [[-1.88,-.74],[1.57,1.35],[1.8,1.34],[1.8,1.1],[-1.86,.53],[.8,-1.32],[1.07,-1.37]]) {
      ball(g, 'moss', x, .05, z, .17,.065,.13);
      flower(g, x, .12, z, z > 0 ? 'ivory' : 'rose', .8);
    }
    box(g, 'ivory', .89, -.188, 1.966, .75, .113, .041);
    for (let i = 0; i < 5; i++) box(g, 'cocoa', .73 + i * .083, -.19, 1.99, .03, .033, .014);
  } else if (stage.base === 'pond' || stage.base === 'harbor') {
    for (let i = 0; i < 10; i++) {
      const x = Math.sin(i * 3.27) * 1.83, z = Math.cos(i * 1.36) * 1.56;
      ball(g, i % 2 ? 'mint' : 'ivory', x, .024, z, .27 + .09 * Math.cos(i * 3), .016, .036);
    }
    for (const x of [-1.91, -1.67, 1.74, 1.97]) {
      tile(g, 'teal', x, .016, -1.37, .48,.64,.085);
      tile(g, 'mint', x, .048, -1.37, .44,.58,.052);
    }
    if (stage.base === 'harbor') {
      for (let i = 0; i < 6; i++) tile(g, 'gold', -.85 + i * .23, .029, .86, .21,.91,.085);
    }
  } else if (stage.base === 'rail') {
    for (let i = 0; i < 13; i++) tile(g, 'cocoa', (i - 6) * .32, .037, .17, .15, .83, .07);
    for (const z of [-.11,.45]) box(g, 'stone', 0, .084, z, 4.24, .08, .064);
  } else {
    for (let i = 0; i < 8; i++) {
      const x = (i - 3.5) * .47;
      tile(g, i % 2 ? 'ivory' : 'gold', x, .023, .84 - Math.cos(i * .59) * .28, .36,.35,.049).rotation.z = i * .13;
    }
  }
  for (const [x,z] of [[-2.03,.18],[2.04,-.59],[1.93,1.61],[-1.83,1.54],[.53,-1.63]]) {
    ball(g, stage.rim, x, .041, z, .078, .037, .058);
    ball(g, stage.rim, x + .12, .031, z + .041, .042, .024, .046);
  }
  return batch(g);
}
