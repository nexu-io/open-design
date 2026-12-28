import { PALETTE, RULES, THREATS, VIEW, clamp } from './config.js';

const { width: W, height: H } = VIEW;
const HORIZON = 472;
const TAU = Math.PI * 2;
const noise = seed => {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
};

function poly(c, color, points) {
  c.beginPath();
  c.moveTo(points[0][0], points[0][1]);
  for (const [x, y] of points.slice(1)) c.lineTo(x, y);
  c.closePath();
  c.fillStyle = color;
  c.fill();
}

function line(c, color, width, points) {
  c.beginPath();
  c.moveTo(points[0][0], points[0][1]);
  for (const [x, y] of points.slice(1)) c.lineTo(x, y);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.stroke();
}

function oval(c, color, x, y, rx, ry) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, TAU);
  c.fillStyle = color;
  c.fill();
}

function vertical(c, y1, y2, top, bottom) {
  const gradient = c.createLinearGradient(0, y1, 0, y2);
  gradient.addColorStop(0, top);
  gradient.addColorStop(1, bottom);
  return gradient;
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.c = canvas.getContext('2d');
    this.backdrop = new Image();
    this.backdrop.src = './assets/bg.jpg';
    this.center = W / 2;
  }

  resize() {
    const bounds = this.canvas.getBoundingClientRect();
    const scale = Math.min(devicePixelRatio || 1, 2);
    for (const [dimension, size] of [['width', bounds.width], ['height', bounds.height]]) {
      const pixels = Math.max(1, Math.round(size * scale));
      if (this.canvas[dimension] !== pixels) this.canvas[dimension] = pixels;
    }
  }

  project(x, z) {
    const depth = z * z * 0.76 + z * 0.24;
    return {
      x: this.center + 24 * (1 - z) + x * (29 + 532 * depth),
      y: HORIZON + (H - HORIZON - 4) * depth,
      scale: 0.16 + 1.24 * Math.max(0, depth),
    };
  }

  quad(color, x1, x2, near, far) {
    const points = [[x1, near], [x2, near], [x2, far], [x1, far]]
      .map(([x, z]) => this.project(x, z));
    poly(this.c, color, points.map(p => [p.x, p.y]));
  }

  background(tint) {
    const { c, backdrop } = this;
    c.fillStyle = vertical(c, 0, H, '#152635', '#93634b');
    c.fillRect(0, 0, W, H);
    if (backdrop.complete && backdrop.naturalWidth) {
      const scale = Math.max(W / backdrop.naturalWidth, H / backdrop.naturalHeight);
      const w = backdrop.naturalWidth * scale;
      const h = backdrop.naturalHeight * scale;
      c.drawImage(backdrop, (W - w) / 2, (H - h) / 2, w, h);
    }
    const wash = c.createRadialGradient(1000, 405, 10, 1000, 405, 530);
    wash.addColorStop(0, tint + '44');
    wash.addColorStop(1, '#10182400');
    c.fillStyle = wash;
    c.fillRect(0, 0, W, H);
    c.fillStyle = vertical(c, 360, 710, '#101a2300', '#090e17');
    c.fillRect(0, 360, W, 350);
  }

  road(time, tint) {
    const { c } = this;
    this.quad(vertical(c, HORIZON, H, '#293537', '#141e26'), -1.65, 1.65, 1.12, 0);
    for (const side of [-1, 1]) {
      const inner = side * 1.02;
      const outer = side * 1.15;
      this.quad('#3a4448', inner, outer, 1.12, 0);
      this.quad('#111b23', outer, side * 1.37, 1.12, 0);
    }
    this.quad(vertical(c, HORIZON, H, ...PALETTE.asphalt), -1.02, 1.02, 1.12, 0);
    for (const edge of [-1.012, 1.012]) {
      this.quad(tint + 'a0', edge - 0.006, edge + 0.006, 1.12, 0);
    }
    const travel = (time * 0.25) % 1;
    for (let row = 0; row < 14; row++) {
      const z = (row + travel) / 13;
      const fade = clamp(z, 0, 1);
      const strip = Math.floor(row - time * 3.25);
      for (const lane of [-0.645, -0.215, 0.215, 0.645]) {
        c.globalAlpha = 0.34 * fade;
        this.quad('#e9c492', lane - 0.004, lane + 0.004, z + 0.028, z);
      }
      c.globalAlpha = 0.16 + fade * 0.21;
      this.quad('#768382', -1.02, 1.02, z + 0.003, z);
      c.globalAlpha = 1;
      for (let chip = 0; chip < 7; chip++) {
        const seed = strip * 13 + chip;
        const x = noise(seed) * 1.94 - 0.97;
        const p = this.project(x, z + noise(seed + 31) * 0.065);
        line(c, noise(seed + 2) > 0.48 ? '#454e4c' : '#101820', p.scale,
          [[p.x, p.y], [p.x + 9 * p.scale, p.y - 2 * p.scale], [p.x + 16 * p.scale, p.y]]);
      }
    }
    const roadsideTravel = time * 1.9;
    for (let row = 0; row < 10; row++) {
      const z = (row + roadsideTravel % 1) / 8.8;
      const landmark = ((row - Math.floor(roadsideTravel)) % 12 + 12) % 12;
      for (const side of [-1, 1]) {
        const p = this.project(1.24 * side, z);
        c.save();
        c.translate(p.x, p.y);
        c.scale(p.scale * side, p.scale);
        poly(c, '#202b32', [[-6,1],[35,6],[78,1],[60,-10],[7,-11]]);
        poly(c, '#343e3e', [[-8,-3],[1,-12],[27,-22],[53,-18],[71,-7],[35,0]]);
        line(c, '#667169', 2, [[1,-12],[27,-22],[53,-18]]);
        if (landmark % 3 === 1) {
          oval(c, tint + '20', 3, -12, 16, 10);
          oval(c, tint, 3, -12, 4, 2);
        }
        if (landmark % 4 === (side === 1 ? 2 : 0)) this.lamp(tint);
        if (landmark % 4 === (side === 1 ? 0 : 3)) this.wreck(tint);
        c.restore();
      }
    }
  }

  lamp(tint) {
    const { c } = this;
    line(c, '#101b23', 7, [[22,0],[19,-109],[11,-121],[-19,-121]]);
    line(c, '#717a6b', 1.7, [[19,-4],[16,-108],[10,-118],[-17,-119]]);
    poly(c, '#27353a', [[-24,-123],[-12,-123],[-10,-118],[-26,-118]]);
    const glow = c.createRadialGradient(-19, -117, 0, -19, -117, 24);
    glow.addColorStop(0, tint + '81');
    glow.addColorStop(1, tint + '00');
    oval(c, glow, -19, -117, 24, 24);
    line(c, tint, 2.3, [[-24,-118],[-14,-118]]);
  }

  wreck(tint) {
    const { c } = this;
    c.translate(36, 1);
    oval(c, '#0a111abd', 0, 2, 47, 10);
    oval(c, '#121b22', -22, -1, 10, 8);
    oval(c, '#121b22', 25, -2, 10, 8);
    poly(c, vertical(c, -35, 0, '#737369', '#293537'),
      [[-43,-4],[-41,-14],[-27,-19],[-16,-31],[7,-34],[23,-26],[31,-18],[42,-18],[44,-8],[35,-3]]);
    poly(c, '#30444c', [[-24,-19],[-13,-29],[6,-31],[14,-25],[10,-20]]);
    poly(c, '#192d35', [[14,-21],[17,-26],[26,-20]]);
    line(c, '#a6a594', 1.5, [[-38,-13],[-26,-17],[10,-17]]);
    line(c, tint + '95', 2, [[31,-15],[40,-15]]);
    line(c, '#161f28', 1.5, [[5,-18],[2,-12],[6,-9],[-3,-4]]);
  }

  chopper(x, y, scale, time, tint, target) {
    const { c } = this;
    if (target) {
      const beam = vertical(c, y, target.y, tint + '08', tint + '58');
      poly(c, beam, [[x + 22 * scale, y + 15 * scale], [target.x + 65, target.y], [target.x - 65, target.y]]);
      oval(c, tint + '39', target.x, target.y, 64, 13);
    }
    c.save();
    c.translate(x, y + Math.sin(time * 2.1) * 5 * scale);
    c.scale(scale, scale);
    const rotor = 72 + Math.sin(time * 29) * 29;
    oval(c, '#d8d3b840', -1, -36, rotor, 3);
    line(c, '#d9d7c78a', 1.3, [[-rotor, -37], [rotor, -35]]);
    line(c, '#11191e', 5, [[-7, -36], [-7, -22]]);
    poly(c, '#28373b', [[-21,-5],[-89,-13],[-108,-27],[-114,-26],[-111,-6],[-23,13]]);
    line(c, '#768173', 2, [[-109,-24],[-88,-12],[-42,-7]]);
    const shell = vertical(c, -27, 22, '#79867a', '#182329');
    poly(c, shell, [[-47,3],[-39,-17],[-17,-25],[20,-23],[37,-14],[54,0],[51,11],[30,18],[-24,18],[-40,12]]);
    poly(c, '#293f49', [[12,-19],[31,-15],[49,-2],[36,0],[15,-4]]);
    line(c, '#a6bdb6', 1.6, [[15,-18],[31,-14],[44,-4]]);
    poly(c, '#192b33', [[-19,-16],[2,-17],[4,-2],[-20,-2]]);
    line(c, '#a9ad91', 1.1, [[-44,2],[-32,8],[34,9],[50,5]]);
    line(c, '#1a2228', 3.5, [[-24,15],[-21,26],[35,26],[43,21]]);
    line(c, '#1a2228', 3.5, [[25,15],[21,25]]);
    oval(c, '#fa825ba0', -102, -17, 5, 4);
    oval(c, '#ffd38f', -102, -17, 2, 2);
    oval(c, '#fff0ba', 43, 10, 4, 2);
    c.restore();
  }

  sprite(kind, x, z, time, id, flash = false) {
    const { c } = this;
    const p = this.project(x, z);
    c.save();
    c.translate(p.x, p.y);
    c.scale(p.scale, p.scale);
    if (kind === 'barrier') this.barrier(flash);
    else if (kind === 'ammo' || kind === 'survivor') this.pickup(kind, time);
    else this.person(kind, time, id, flash);
    c.restore();
  }

  person(kind, time, id, flash) {
    const { c } = this;
    const player = kind === 'player' || kind === 'ally';
    const brute = kind === 'brute';
    const skin = player ? '#e4b790' : THREATS[kind].skin;
    const cloth = player ? (kind === 'ally' ? '#67988f' : '#cd8150') : THREATS[kind].suit;
    const beat = time * (kind === 'runner' ? 20 : 14) + id * 1.7;
    const gait = Math.sin(beat) * 8;
    oval(c, '#070d16aa', 3, 2, brute ? 23 : 18, 6);
    if (brute) c.scale(1.38, 1.15);
    c.translate(0, -Math.abs(Math.cos(beat)) * 3);
    for (const side of [-1, 1]) {
      const stride = gait * side;
      line(c, '#171f2c', 8, [[side * 5,-24],[side * 7 + stride * 0.55,-12],[side * 8 + stride, -3]]);
      line(c, '#424b49', 2, [[side * 5,-21],[side * 7 + stride * 0.55,-12],[side * 8 + stride,-5]]);
      line(c, '#0a141c', 5, [[side * 8 + stride - 4,-2],[side * 8 + stride + 3,-2]]);
    }
    for (const side of [-1, 1]) {
      const hand = player ? -43 : -24 + side * gait * 0.45;
      line(c, '#151e24', 9, [[side * 11,-40],[side * 16,-33],[side * 17,hand]]);
      line(c, cloth, 5, [[side * 11,-40],[side * 16,-33],[side * 17,hand]]);
      oval(c, skin, side * 17, hand, 3.5, 4);
    }
    poly(c, '#111b26', [[-15,-42],[0,-48],[14,-42],[11,-25],[4,-20],[-11,-24]]);
    poly(c, vertical(c, -46, -23, flash ? '#f1f5cd' : cloth, '#283037'),
      [[-13,-40],[0,-46],[12,-40],[9,-26],[1,-23],[-10,-26]]);
    line(c, '#dfd6ad80', 1.4, [[-11,-39],[0,-43],[9,-38]]);
    if (player) {
      poly(c, '#293e43', [[-9,-39],[8,-40],[9,-29],[5,-24],[-8,-28]]);
      poly(c, '#566e68', [[-7,-38],[6,-38],[7,-33],[-7,-32]]);
      line(c, '#122128', 2, [[-8,-29],[7,-29]]);
      line(c, '#192a31', 5, [[13,-38],[15,-48],[15,-57]]);
      line(c, '#b4c2a7', 1.3, [[16,-47],[16,-56]]);
    } else {
      line(c, '#231d26', 2.5, [[-8,-36],[-3,-32],[0,-28],[6,-30]]);
    }
    oval(c, '#152127', 0, -51, 10, 11);
    oval(c, skin, 0, -51, 8, 8.5);
    if (player) {
      poly(c, vertical(c, -61, -48, '#92a296', '#3b5757'),
        [[-9,-53],[-7,-59],[0,-62],[8,-57],[10,-49],[2,-47],[-7,-49]]);
      line(c, '#c1c9a9', 1.6, [[-7,-55],[-1,-59],[5,-57]]);
    } else {
      poly(c, '#4e5342', [[-8,-55],[-6,-60],[2,-61],[7,-57],[8,-54],[2,-55],[-4,-52]]);
      line(c, '#253128', 2, [[-5,-49],[-1,-48],[1,-48],[5,-49]]);
      oval(c, '#e8ee95', -4, -49, 1.5, 1.3);
      oval(c, '#e8ee95', 4, -49, 1.5, 1.3);
      line(c, '#45543a', 1.3, [[-3,-45],[2,-45]]);
    }
  }

  barrier(flash) {
    const { c } = this;
    oval(c, '#060c15ad', 2, 2, 30, 7);
    poly(c, '#1c2931', [[-31,1],[-25,-26],[22,-26],[30,-18],[31,1]]);
    poly(c, '#758171', [[-25,-26],[21,-26],[29,-19],[-28,-19]]);
    poly(c, flash ? '#f8d297' : '#9e724c', [[-28,-19],[29,-19],[26,-5],[-29,-5]]);
    for (const x of [-21,-5,11,26]) {
      poly(c, '#392e30', [[x,-19],[x+7,-19],[x-1,-5],[x-8,-5]]);
    }
    line(c, '#e5b579', 1.6, [[-28,-18],[27,-18]]);
    oval(c, '#ff9765', -22, -23, 3, 2);
    oval(c, '#ff9765', 19, -23, 3, 2);
  }

  pickup(kind, time) {
    const { c } = this;
    const rescue = kind === 'survivor';
    const color = rescue ? PALETTE.blue : PALETTE.gold;
    const bob = Math.sin(time * 6) * 3;
    oval(c, color + '27', 0, 0, 26, 9);
    oval(c, color + '5c', 0, 0, 16, 5);
    if (rescue) {
      this.person('ally', time * 0.25, 0, false);
      c.translate(0, -57 + bob);
    } else {
      c.translate(0, -6 + bob);
      poly(c, '#2d2727', [[-18,1],[-17,-21],[-10,-27],[14,-27],[18,-21],[18,1]]);
      poly(c, '#bb8051', [[-17,-21],[-10,-27],[14,-27],[18,-21]]);
      poly(c, '#635642', [[-16,-20],[16,-20],[16,-1],[-16,-1]]);
      line(c, color, 1.4, [[-16,-19],[15,-19]]);
      c.translate(0, -10);
    }
    const symbolY = rescue ? -19 : 0;
    if (rescue) {
      oval(c, '#132e38', 0, symbolY, 10, 10);
      line(c, color, 2.5, [[-5,symbolY],[5,symbolY]]);
      line(c, color, 2.5, [[0,symbolY - 5],[0,symbolY + 5]]);
    } else {
      for (const x of [-6, 0, 6]) line(c, color, 2.4, [[x,5],[x,-4],[x+1,-6]]);
    }
  }

  extraction(game, time) {
    const x = game.stage.extractionLane * RULES.laneWidth;
    const until = game.stage.end - game.clock;
    const laneZ = clamp(RULES.contact - Math.max(0, until) * 0.12, 0.12, RULES.contact);
    const target = this.project(x, laneZ);
    const { c } = this;
    this.quad('#76f1d42d', x - 0.16, x + 0.16, laneZ + 0.09, laneZ - 0.07);
    for (const edge of [x - 0.16, x + 0.16]) {
      this.quad('#9dffe1bf', edge - 0.005, edge + 0.005, laneZ + 0.09, laneZ - 0.07);
    }
    const rx = 65 * target.scale;
    oval(c, '#67e8c140', target.x, target.y, rx, rx * 0.24);
    c.beginPath();
    c.ellipse(target.x, target.y, rx * (0.88 + Math.sin(time * 8) * 0.08), rx * 0.24, 0, 0, TAU);
    c.strokeStyle = '#a5ffe4';
    c.lineWidth = 2;
    c.stroke();
    c.textAlign = 'center';
    c.font = '800 17px system-ui';
    c.fillStyle = '#c7fff0';
    c.fillText('EXTRACTION', target.x, target.y - 75 * target.scale);
    return target;
  }

  effects(game) {
    const { c } = this;
    for (const shot of game.shots) {
      const near = this.project(shot.x, shot.z);
      const far = this.project(shot.x, Math.max(0, shot.z - 0.065));
      line(c, '#ffab4c66', 7 * near.scale, [[near.x,near.y-36*near.scale],[far.x,far.y-36*far.scale]]);
      line(c, '#ffedb2', 2.2 * near.scale, [[near.x,near.y-36*near.scale],[far.x,far.y-36*far.scale]]);
    }
    for (const fx of game.effects) {
      const age = game.clock - fx.time;
      const p = this.project(fx.x, fx.z);
      if (age < 0.42) {
        for (let i = 0; i < fx.count; i++) {
          const seed = fx.seed * 47 + i;
          const drift = (noise(seed) - 0.5) * age * 210;
          const lift = age * (44 + noise(seed + 3) * 105) - age * age * 195;
          c.globalAlpha = 1 - age / 0.42;
          const size = (1 + noise(seed + 11) * 3) * p.scale;
          oval(c, fx.color, p.x + drift * p.scale, p.y - (33 + lift) * p.scale, size, size * 0.65);
        }
      }
      if (fx.label) {
        c.globalAlpha = clamp((0.83 - age) * 3, 0, 1);
        c.font = '850 ' + Math.round(15 + p.scale * 9) + 'px system-ui';
        c.textAlign = 'center';
        const y = p.y - 53 * p.scale - age * 45;
        c.strokeStyle = '#101a23';
        c.lineWidth = 5;
        c.lineJoin = 'round';
        c.strokeText(fx.label, p.x, y);
        c.fillStyle = fx.color;
        c.fillText(fx.label, p.x, y);
      }
      c.globalAlpha = 1;
    }
  }

  draw(game, ambient, reduced) {
    const { c, canvas } = this;
    const title = game.phase === 'title';
    const time = title ? ambient : game.clock;
    const tint = game.stage.tint;
    const portrait = canvas.parentElement.classList.contains('portrait');
    this.center = title && !portrait ? 803 : 640;
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    this.background(tint);
    c.save();
    if (!reduced) c.translate(Math.sin(time * 130) * game.shake * 18, Math.cos(time * 114) * game.shake * 12);
    this.road(time, tint);
    if (title) {
      const spotlight = this.project(0.47, 0.68);
      this.chopper(this.center + 130, 320, 1.13, time, tint, spotlight);
      this.sprite('brute', -0.23, 0.38, time, 1);
      this.sprite('walker', 0.40, 0.53, time, 4);
      this.sprite('runner', 0.78, 0.68, time, 6);
      this.sprite('ammo', 0.62, 0.81, time, 3);
      this.sprite('barrier', -0.82, 0.71, time, 1);
      this.sprite('survivor', -0.43, 0.86, time, 5);
      this.sprite('ally', 0.14, 0.88, time, 2);
      this.sprite('player', 0.035, 0.93, time, 0);
    } else {
      if (game.clock >= game.stage.end - 5) {
        const target = this.extraction(game, time);
        this.chopper(target.x + 68, 337 + target.scale * 50, 0.6 + target.scale * 0.34, time, '#a9ffdd', target);
      }
      const figures = game.entities.slice();
      const player = game.player;
      for (let i = 0; i < game.squad; i++) {
        const slot = i - (game.squad - 1) / 2;
        figures.push({ kind: i ? 'ally' : 'player', x: player.x + slot * 0.067,
          z: player.z + i * 0.023, id: -i, flash: game.safeUntil });
      }
      figures.sort((a, b) => a.z - b.z);
      for (const unit of figures) this.sprite(unit.kind, unit.x, unit.z, time, unit.id, unit.flash > time);
      this.effects(game);
    }
    c.restore();
    for (let i = 0; i < (reduced ? 12 : 48); i++) {
      const x = (noise(i) * W * 1.3 + time * (8 + noise(i + 19) * 15)) % (W + 24) - 12;
      const y = H + 10 - (noise(i + 9) * 376 + time * (10 + noise(i + 7) * 11)) % 380;
      c.globalAlpha = 0.18 + noise(i + 67) * 0.42;
      oval(c, tint, x, y, 0.6 + noise(i + 49) * 1.65, 0.75);
    }
    c.globalAlpha = 1;
  }
}
