import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, lstat, mkdir, mkdtemp, open, realpath, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { isSafeRelativeAssetPath } from '../../../../packages/opentv-shared/asset-urls.ts';
import { applyMediaSwap, fixOutOfBoundsEvents } from '../../../../packages/opentv-shared/interactive-engine.ts';
import type { InteractiveStoryDocument, StoryVideoRenderResult } from '../../../../packages/opentv-shared/interactive-types.ts';
import { extractVideoPosterFrame, renderStillKenBurnsClip, resolveMediaBinaries, videoEncoderArgs } from '../media/ffmpeg.ts';
import { REPO_ROOT } from '../paths.ts';

const fps = 24;
const { sin, cos, round, sqrt, max, min, abs } = Math;
type Point = [number, number];

function rgba(color: number) {
  return (0xff000000 | (color & 255) << 16 | color & 0xff00 | color >> 16) >>> 0;
}

class Frame {
  width: number;
  height: number;
  bytes: Buffer;
  pixels: Uint32Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.bytes = Buffer.alloc(width * height * 4);
    this.pixels = new Uint32Array(this.bytes.buffer, this.bytes.byteOffset, width * height);
  }

  rect(left: number, top: number, width: number, height: number, color: number) {
    const start = max(0, round(left)), end = min(this.width, round(left + width));
    if (start >= end) return;
    const pixel = rgba(color);
    for (let row = max(0, round(top)); row < min(this.height, round(top + height)); row++) {
      const offset = row * this.width;
      this.pixels.fill(pixel, offset + start, offset + end);
    }
  }

  oval(cx: number, cy: number, rx: number, ry: number, color: number) {
    for (let row = -Math.floor(ry); row <= ry; row++) {
      const span = round(rx * sqrt(1 - (row / ry) ** 2));
      this.rect(cx - span, cy + row, 2 * span + 1, 1, color);
    }
  }

  line(left: number, top: number, right: number, bottom: number, color: number, weight = 1) {
    const steps = max(1, Math.ceil(max(abs(right - left), abs(bottom - top))));
    for (let step = 0; step <= steps; step++) {
      this.rect(left + (right - left) * step / steps, top + (bottom - top) * step / steps, weight, weight, color);
    }
  }

  shape(color: number, ...points: Point[]) {
    const rows = points.map(point => point[1]);
    for (let row = max(0, Math.ceil(min(...rows))); row < min(this.height, max(...rows)); row++) {
      const spans: number[] = [];
      let [left, top] = points.at(-1)!;
      for (const [right, bottom] of points) {
        if ((top > row) !== (bottom > row)) spans.push(left + (right - left) * (row - top) / (bottom - top));
        left = right;
        top = bottom;
      }
      spans.sort((first, second) => first - second);
      for (let index = 0; index < spans.length; index += 2) {
        this.rect(spans[index], row, spans[index + 1] - spans[index], 1, color);
      }
    }
  }

  glow(cx: number, cy: number, rx: number, ry: number, color: number, intensity = 1) {
    const red = (color >> 16) * intensity, green = (color >> 8 & 255) * intensity, blue = (color & 255) * intensity;
    for (let row = max(0, round(cy - ry)); row <= min(this.height - 1, cy + ry); row++) {
      const falloff = 1 - ((row - cy) / ry) ** 2;
      const span = rx * sqrt(max(0, falloff));
      const stop = min(this.width - 1, cx + span);
      for (let column = max(0, Math.ceil(cx - span)); column <= stop; column++) {
        const light = (falloff - ((column - cx) / rx) ** 2) ** 3;
        const offset = (row * this.width + column) * 4;
        this.bytes[offset] = min(255, this.bytes[offset] + red * light);
        this.bytes[offset + 1] = min(255, this.bytes[offset + 1] + green * light);
        this.bytes[offset + 2] = min(255, this.bytes[offset + 2] + blue * light);
      }
    }
  }

  sky(top: number, horizon: number, end: number) {
    for (let row = 0; row < this.height; row++) {
      const shade = (shift: number) => round((top >> shift & 255) * (1 - row / this.height)
        + (horizon >> shift & 255) * (row / this.height));
      this.rect(0, row, this.width, 1, row < end ? shade(16) << 16 | shade(8) << 8 | shade(0) : 0x0a1220);
    }
  }
}

function clock(frame: Frame, digits: string, seconds: number) {
  frame.rect(476, 46, 109, 37, 0x709097);
  frame.rect(478, 48, 105, 33, 0x090f20);
  const amber = 0xffac63;
  const segments = [[0, 0, 12, 2], [11, 0, 2, 11], [11, 10, 2, 11], [0, 20, 12, 2],
    [0, 10, 2, 11], [0, 0, 2, 11], [0, 10, 12, 2]];
  [...digits].forEach((digit, index) => {
    const mask = [63, 6, 91, 79, 102, 109, 125, 7, 127, 111][Number(digit)];
    segments.forEach(([left, top, width, height], bit) => {
      if (mask & 1 << bit) frame.rect(490 + index * 19 + (index > 1 ? 10 : 0) + left, 54 + top, width, height, amber);
    });
  });
  if (seconds % 1 < 0.55) {
    frame.rect(528, 60, 3, 3, amber);
    frame.rect(528, 69, 3, 3, amber);
  }
  frame.glow(530, 65, 78, 29, 0xff691e, 0.11);
}

function train(frame: Frame, shot: number, seconds: number) {
  const leaving = shot === 11;
  const scale = leaving ? 1 - seconds * 0.15 : 1;
  const nose = leaving ? 110 + 85 * seconds : 551 - (shot % 4) * 53 - seconds * (shot === 9 ? 95 : 66);
  const base = 221 - 23 * (1 - scale);
  const point = (across: number, up: number): Point => [nose + across * scale, base - up * scale];
  frame.shape(0x81b8c1, point(0, 4), point(2, 42), point(22, 104), point(38, 111), [640, base - 111 * scale], [640, base]);
  frame.shape(0x10273c, point(1, 2), point(3, 41), point(24, 102), point(38, 108), [640, base - 108 * scale], [640, base]);
  frame.shape(0x428295, point(10, 45), point(26, 93), point(84, 93), point(84, 45));
  frame.shape(0xb4e4dc, point(18, 51), point(31, 89), point(71, 89), point(58, 51));
  frame.rect(nose + 87 * scale, base - 101 * scale, 640, 100 * scale, 0x243951);
  for (let index = 0; index < 13; index++) {
    const left = nose + (95 + index * 56) * scale;
    if (left > 640) break;
    const top = base - 88 * scale;
    frame.rect(left, top, 45 * scale, 46 * scale, 0x061422);
    frame.rect(left + 3, top + 3, 39 * scale, 40 * scale, index % 4 ? 0xffda99 : 0x548498);
    frame.rect(left + 21 * scale, top, 2, 44 * scale, 0x324051);
    if (index % 3) {
      frame.oval(left + 14 * scale, top + 29 * scale, 6 * scale, 7 * scale, 0x48515a);
      frame.oval(left + 14 * scale, top + 42 * scale, 11 * scale, 6 * scale, 0x48515a);
    }
  }
  frame.rect(nose, base - 32 * scale, 640, 5 * scale, 0xd24841);
  frame.rect(nose, base - 7 * scale, 640, 8 * scale, 0x050d1c);
  if (!leaving) {
    for (let index = 1; index <= 18; index++) {
      frame.glow(nose - 10 * index, base - 18 + index * (1.7 + sin(seconds * 2)), 27, 3 + index * 1.9, 0xffedbd, 0.32 - index * 0.016);
    }
  }
  for (const offset of [13, 70]) {
    const [cx, cy] = point(offset, 18);
    frame.oval(cx, cy, 5 * scale, 4 * scale, leaving ? 0xff2319 : 0xffffec);
    frame.glow(cx, cy, 67 * scale, 52 * scale, leaving ? 0xff1300 : 0xffce82, 0.88);
  }
}

function traveler(frame: Frame, center: number, size: number, seconds: number) {
  const breath = 2 * sin(3 * seconds), sway = 5 * sin(2.3 * seconds);
  const point = (across: number, up: number): Point => [
    center + across * size + sway * up / 180, 290 - up * size - breath * up / 120,
  ];
  const ink = 0x080e20;
  frame.oval(center, 292, 51 * size, 5, 0x071123);
  for (const side of [-1, 1]) frame.line(...point(side * 8, 37), ...point(side * 11, 4), ink, 9);
  frame.oval(...point(0, 94), 17 * size, 21 * size, ink);
  frame.shape(0x62889c, point(-15, 90), point(14, 90), point(34, 23), point(8, 18), point(-34, 22));
  frame.shape(ink, point(-16, 92), point(13, 92), point(32, 23), point(7, 19), point(-34, 22));
  frame.shape(0x172039, point(9, 76), point(28, 25), point(12, 24));
  frame.line(...point(13, 57), ...point(13 + sway, 148), 0x260f1e, 2);
  for (let offset = -15; offset < 73; offset++) {
    const wave = max(0, offset - 12);
    const [left, top] = point(offset, 85 - wave * 0.11 + wave * sin(6 * seconds - offset / 10) * 0.17);
    frame.rect(left, top, 2, (8 - wave * 0.072) * size, offset < 15 ? 0xd2253b : 0xff5147);
  }
  const [cx, cy] = point(11 + sway, 141);
  for (let offset = -70; offset <= 70; offset++) {
    const curve = (offset / 70) ** 2;
    const top = cy + (curve * 33 + sway * offset / 90) * size;
    const depth = (1 - curve) * 33 + 4 * cos(offset / 6);
    const color = abs(offset) < 34 - curve * 9 ? 0xec3640 : offset < 0 ? 0x9a1938 : 0xbc1f39;
    frame.rect(cx + offset * size, top, size + 0.5, max(1, depth * size), color);
    frame.rect(cx + offset * size, top, size + 0.5, 1.5, 0xff7963);
  }
  frame.line(cx, cy - 4, cx, cy, 0x41182b, 2);
}

function goldenKey(frame: Frame, cx: number, seconds: number) {
  const cy = 162 + 9 * sin(seconds * 2.7), angle = 0.65 + 0.62 * sin(seconds * 1.9);
  const point = (across: number, down: number): Point => [
    cx + across * cos(angle) - down * sin(angle), cy + down * cos(angle) + across * sin(angle),
  ];
  frame.glow(cx, cy, 85, 98, 0xffa628, 0.55);
  for (const [color, weight] of [[0x8e4617, 8], [0xffcb4a, 6], [0xfff5bc, 2]]) {
    for (let index = 0; index < 28; index++) {
      frame.oval(...point(16 * cos(index * Math.PI / 14), 16 * sin(index * Math.PI / 14) - 24), weight / 2, weight / 2, color);
    }
    frame.line(...point(0, -8), ...point(0, 41), color, weight);
    for (const down of [28, 40]) frame.line(...point(0, down), ...point(13, down), color, weight);
  }
  for (let index = 0; index < 32; index++) {
    const left = cx - 49 + index * 23 % 101 + sin(seconds * 4 + index) * 8;
    const top = cy + 65 - (index * 19 + seconds * 42) % 142;
    frame.glow(left, top, 5, 7, 0xffcc56, 0.55 + 0.45 * sin(6 * seconds + index));
  }
}

function station(frame: Frame, shot: number) {
  const dawn = shot === 10, warning = shot === 9 || shot === 12;
  const focus = [0, 409, 337, 195, 164, 205, 366, 245, 406, 447, 270, 195, 340][shot] || 320;
  frame.sky(dawn ? 0x663860 : warning ? 0x241028 : 0x04112e, dawn ? 0xffcb94 : warning ? 0xd43850 : 0x57a7bb, 226);
  frame.glow(focus, 144, 290, 195, dawn ? 0xffb668 : 0x81d2ff, 0.72);
  frame.oval(focus, 136, dawn ? 52 : 24, dawn ? 52 : 24, 0xffebc8);
  for (let index = 0; index < 33; index++) {
    const top = 135 + index * 47 % 61;
    frame.rect(index * 20, top, 21, 226 - top, index % 2 ? 0x163355 : 0x1e4560);
    for (let row = top + 6; row < 206; row += 9) {
      frame.rect(index * 20 + 4, row, 3, 3, row % 4 ? 0x418097 : 0xebaf72);
      frame.rect(index * 20 + 11, row, 4, 3, row % 5 ? 0x295270 : 0x90dedb);
    }
  }
  frame.rect(0, 206, 640, 20, 0x09192c);
  frame.shape(0x081329, [0, 0], [640, 0], [640, 22], [291, 92], [0, 48]);
  for (const left of [0, 113, 211, 385, 512, 640]) frame.line(left, 0, 291, 92, 0x213952, 2);
  frame.line(0, 48, 291, 92, 0x48718a, 2);
  frame.line(291, 92, 640, 22, 0x48718a, 2);
  for (const left of [493, 564]) frame.rect(left, 0, 3, 49, 0x071227);
  return (seconds: number) => {
    if (shot >= 6) train(frame, shot, seconds);
    for (let index = 0; index < 4; index++) {
      const left = 30 + index * 64, top = 54 + index * 10, width = 17 - index * 3;
      frame.rect(left, top - 12, width, 231 - top, 0x0b172b);
      frame.line(left + 3, top + width * 2, left + width * 3, top - 8, 0x0b172b, 5);
      const flicker = sin(43 * seconds + index * 5) > 0.93 ? 0.32 : 0.88 + 0.12 * sin(seconds * 8 + index);
      frame.rect(left + width + 3, top + 4, width * 2.4, 3, flicker < 0.4 ? 0x5997a2 : 0xe1ffff);
      frame.glow(left + width * 2, top + 6, width * 4, width * 3, 0x8ceaff, flicker);
      frame.glow(left + width * 2, 159, width * 3, 133, 0x73cde2, flicker * 0.23);
    }
    clock(frame, dawn ? '0540' : shot < 6 ? '2359' : '0000', seconds);
    for (let row = 226; row < 360; row++) {
      const shift = round(6 * sin(row * 17 + 4 * seconds) + 3 * sin(row + 8 * seconds));
      const mirror = (451 - row) * 640;
      const mask = sin(row * 5.2 + seconds * 4) > 0.8 ? 0x7f7f7f : 0x3f3f3f;
      const bits = mask === 0x7f7f7f ? 1 : 2;
      for (let column = 0; column < 640; column++) {
        const reflected = frame.pixels[mirror + column + shift];
        frame.pixels[row * 640 + column] = 0xff170e07 + (reflected >>> bits & mask);
      }
    }
    for (const left of [-140, 88, 287, 519, 820]) frame.line(306, 226, left, 360, 0x172e43, 2);
    for (let index = 0; index < 9; index++) frame.rect(0, 226 + index * index * 2, 640, 1, 0x243950);
    frame.rect(0, 228, 640, 3, 0xdeb469);
    for (let index = 0; index < 58; index++) {
      const age = (seconds * 1.4 + index * 0.137) % 1;
      const left = index * 137 % 640, top = 236 + index * 71 % 124;
      frame.rect(left - 14 * age, top, 28 * age, 1, age < 0.46 ? 0x71a6bb : 0x395771);
      frame.rect(left - 6 * age, top + 3 * age, 12 * age, 1, 0x416380);
    }
    if (dawn) {
      for (let ray = 0; ray < 5; ray++) {
        for (let row = 0; row < 13; row++) {
          frame.glow(270 + row * (ray * 10 - 17 + 6 * sin(seconds)), 130 + row * 17, 22 + row * 2, 32, 0xffae5c, 0.22);
        }
      }
    }
    if (warning) frame.glow(524, 96, 260, 214, 0xff1304, 0.52 + 0.48 * sin(6 * seconds));
    frame.glow(focus, 312, 66, 54, 0xff231b, 0.25 + 0.07 * sin(seconds * 3));
    traveler(frame, focus, [2, 7, 8, 12].includes(shot) ? 1.27 : 1, seconds);
    if (shot === 4 || shot === 8) goldenKey(frame, 302, seconds);
    for (let index = 0; index < (dawn ? 48 : 262); index++) {
      const speed = 238 + index * 83 % 347;
      const top = (index * 137 + seconds * speed) % 390 - 26;
      const left = (index * 281 + 83 - top * 0.19 + shot * 29) % 680 - 12;
      frame.line(left, top, left - speed * 0.006, top + speed * 0.031, index % 5 ? 0x537a97 : 0xa5cdda);
    }
  };
}

function palace(frame: Frame, shot: number) {
  const night = shot === 6, gold = shot === 5;
  const moon = shot % 2 ? 210 : 139;
  const center = [0, 325, 294, 362, 276, 315, 379][shot] || 325;
  const trim = 0xffc167;
  frame.sky(night ? 0x100d2c : 0x460b22, night ? 0xb7c2f6 : 0xff9f59, 432);
  frame.glow(moon, 190, 196, 215, gold ? 0xffb654 : 0xff8553, night ? 0.2 : 0.68);
  frame.oval(moon, 190, 79, 79, night ? 0xcecae8 : 0xffda9c);
  for (let tier = 0; tier < 3; tier++) {
    const top = 218 + tier * 66, width = 94 + tier * 45;
    frame.rect(180 - width, top, width * 2, 82, 0x611829);
    for (let left = 181 - width; left < 180 + width; left += 16) {
      frame.rect(left, top + 13, 8, 36, 0xe88044);
      frame.rect(left + 3, top + 13, 1, 36, 0x8d2628);
    }
    for (let column = -width - 19; column <= width + 19; column++) {
      const ridge = top - 43 + 36 * sin(abs(column) / width * 1.98);
      frame.rect(180 + column, ridge, 1, top + 7 - ridge - max(0, abs(column) - width) * 0.58, column % 7 ? 0x260f23 : 0x4b1e2e);
      frame.rect(180 + column, ridge, 1, 2, trim);
    }
  }
  frame.rect(0, 430, 360, 210, 0x290f20);
  for (let step = 0; step < 10; step++) frame.rect(0, 432 + 2.5 * step ** 2, 360, 2, 0x873339);
  for (const side of [-1, 1]) {
    const pillar = 180 + side * 159;
    frame.rect(pillar - 23, 0, 46, 590, 0x490c1b);
    frame.rect(pillar - 9, 0, 9, 576, 0x962031);
    for (const top of [51, 62, 489, 502, 518]) frame.rect(pillar - 23, top, 46, 4, 0xc58045);
    for (let fold = 0; fold < 6; fold++) {
      const left = 180 + side * fold * 25;
      frame.shape(fold % 2 ? 0x760f26 : 0x570e23, [left, 0], [180 + side * 180, 0], [180 + side * 180, 199 - fold * 18],
        [180 + side * 104, 67 - fold * 11]);
    }
  }
  frame.oval(180, center - 37, 43, 60, 0x170d1f);
  frame.oval(180, center - 92, 26, 25, 0x170d1f);
  const robe = gold ? 0xb46624 : night ? 0x342036 : 0x91122b;
  frame.shape(robe, [144, center], [216, center], [267, center + 33], [324, 535], [241, 501],
    [282, 640], [78, 640], [119, 501], [36, 535], [93, center + 33]);
  for (const side of [-1, 1]) {
    for (let fold = 0; fold < 4; fold++) {
      frame.line(180 + side * (46 + fold * 10), center + 14 + fold * 6, 180 + side * (79 + fold * 21),
        530 - (3 - fold) * 10, fold === 3 ? trim : 0x5c1127, 2);
    }
    frame.line(180 + side * 42, center, 180, center + 87, trim, 4);
    frame.line(180 + side * 37, center - 39, 180 + side * 55, center - 98, trim, 2);
  }
  frame.oval(181, center + 92, 14, 17, trim);
  frame.oval(181, center + 92, 10, 13, 0x439f8a);
  const crown = center - 83;
  frame.shape(0xd08734, [143, crown + 12], [125, crown - 21], [161, crown - 4], [180, crown - 42],
    [199, crown - 4], [235, crown - 21], [217, crown + 12]);
  frame.rect(143, crown + 9, 74, 4, trim);
  frame.oval(180, crown - 5, 6, 11, 0x8c1528);
  return (seconds: number) => {
    const fire = sin(seconds * 2.8 + shot) * 0.12 + sin(seconds * 11) * 0.026;
    frame.glow(moon, 159, 144, 179, night ? 0x7b99ff : 0xffb75c, 0.21 + fire);
    for (const side of [-1, 1]) {
      const phase = 1.85 * seconds + side + shot;
      const pivot = 180 + side * 115;
      const cx = pivot + 13 * sin(phase), cy = 142 - 3 * sin(phase) ** 2;
      frame.line(pivot, 0, cx, cy, trim, 2);
      frame.oval(cx, cy, 23, 35, 0xc21b24);
      for (const offset of [-17, -9, 0, 9, 17]) frame.oval(cx + offset, cy, 3, 30 - abs(offset) / 2, 0xe13920);
      for (const offset of [-33, 30]) frame.rect(cx - 14, cy + offset, 28, 5, 0x59202a);
      for (const offset of [-4, 0, 4]) frame.line(cx + offset, cy + 36, cx + offset + 10 * sin(phase - 0.6), cy + 71, trim, 2);
      frame.glow(cx, cy, 48, 67, 0xffb736, 0.86 + fire);
      frame.glow(cx, cy, 115, 175, 0xff5011, 0.32 + fire);
    }
    frame.glow(180, crown, 92, 77, 0xffad34, 0.27 + 0.17 * sin(seconds * 4));
    for (let bead = -4; bead <= 4; bead++) {
      const left = 180 + bead * 10;
      for (let drop = 0; drop < 4 + abs(bead) * 2; drop++) {
        frame.oval(left + drop * 0.36 * sin(3 * seconds + bead), crown + 14 + drop * 6, 1, 2, trim);
      }
      frame.glow(left, crown + 9, 9, 18, 0xffe6a2, 0.5 + 0.5 * sin(seconds * 5 - bead));
    }
    frame.glow(180, 635, 244, 163, 0xff5116, 0.3 + fire);
    for (let index = 0; index < 86; index++) {
      const left = index * 151 % 360 + 13 * sin(2 * seconds + index);
      const top = 650 - (index * 263 + seconds * (43 + index % 57) + shot * 51) % 670;
      frame.glow(left, top, 7, 10, 0xff9f2a, 0.5 + 0.37 * sin(seconds * 5 + index));
      frame.rect(left, top, index % 3 ? 1 : 2, 3, 0xffd983);
    }
  };
}

function backdrop(frame: Frame, shot: number) {
  const { width, height } = frame;
  const horizon = round(height * 0.68);
  frame.sky(0x0b142e, 0x688aa1, horizon);
  const moon = width * (shot % 2 ? 0.68 : 0.32);
  frame.oval(moon, height * 0.33, 32, 32, 0xffefce);
  for (let layer = 0; layer < 3; layer++) {
    for (let column = 0; column < width; column++) {
      const ridge = horizon - (3 - layer) * 18 + 17 * sin(column / 43 + layer + shot) + 7 * cos(column / 19 + layer);
      frame.rect(column, ridge, 1, horizon - ridge, [0x395574, 0x233f5c, 0x12243c][layer]);
    }
  }
  return (seconds: number) => {
    frame.glow(moon, height * 0.33, 159, 144, 0xffd596, 0.4 + 0.1 * sin(seconds));
    for (let index = 0; index < 7; index++) {
      frame.glow((index * 113 + seconds * 17) % (width + 200) - 100, horizon - 23 - index * 11, 157, 24, 0x92b5bf, 0.18);
    }
    for (let row = horizon; row < height; row += 3) {
      const span = 5 + 15 * (1 + sin(seconds * 3.5 + row * 2.9));
      frame.glow(moon + 12 * sin(row + seconds * 2), row, span, 2, 0xbeddde, 0.48);
    }
  };
}

async function encode(
  ffmpeg: string,
  inputs: string[],
  duration: number,
  output: string,
  size: { width: number; height: number },
  frames?: Iterable<Buffer>,
) {
  const encoderArgs = await videoEncoderArgs(ffmpeg, size.width, size.height, fps);
  const child = spawn(ffmpeg, [
    '-v', 'error', '-nostdin', '-filter_threads', '1', ...inputs, '-t', String(duration),
    ...encoderArgs, '-threads', '3', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', output,
  ], { timeout: 120_000 });
  let diagnostics = '';
  child.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-2048); });
  child.stdout.resume();
  const finished = new Promise<void>((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error(`FFmpeg failed: ${diagnostics || code}`)));
  });
  if (!frames) child.stdin.end();
  const [result, input] = await Promise.allSettled([finished, frames && pipeline(frames, child.stdin)]);
  if (result.status === 'rejected') throw result.reason;
  if (input.status === 'rejected') throw input.reason;
}

async function animatic(ffmpeg: string, story: InteractiveStoryDocument, shot: number, duration: number, output: string) {
  const rain = story.templateId === 'midnight-station';
  const hall = story.templateId === 'palace-reborn-vertical';
  const vertical = hall || (!rain && story.aspectRatio === '9:16');
  const frame = new Frame(vertical ? 360 : 640, vertical ? 640 : 360);
  const draw = (rain ? station : hall ? palace : backdrop)(frame, shot);
  const background = Buffer.from(frame.bytes);
  function* frames() {
    for (let index = 0; index < round(duration * fps); index++) {
      frame.bytes.set(background);
      draw(index / fps);
      yield Buffer.from(frame.bytes);
    }
  }
  const ambience = rain
    ? 'anoisesrc=color=pink:amplitude=0.28:sample_rate=44100,highpass=f=520,lowpass=f=4700[rain];'
      + 'aevalsrc=0.045*sin(2*PI*55*t)+0.022*sin(2*PI*57*t)[hum];[rain][hum]amix=inputs=2:normalize=0'
    : 'aevalsrc=0.042*sin(2*PI*110*t)+0.023*sin(2*PI*164.81*t)+0.047*sin(2*PI*659.26*t)*exp(-1.7*t)';
  await encode(ffmpeg, [
    '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${frame.width}x${frame.height}`, '-r', String(fps), '-i', 'pipe:0',
    '-f', 'lavfi', '-i', ambience, '-af', `afade=t=in:d=0.12,afade=t=out:st=${max(0.1, duration - 0.35)}:d=0.35`,
  ], duration, output, { width: frame.width, height: frame.height }, frames());
}

async function readableFile(file: string) {
  try {
    await access(file);
    return file;
  } catch {
    // fail-open: Missing example clips fall back to the generated animatic.
    return undefined;
  }
}

async function neonClip(ffmpeg: string, story: InteractiveStoryDocument, shot: number, output: string) {
  const base = path.join(REPO_ROOT, 'examples', 'short-drama-neon-rain');
  const root = path.join(base, 'assets', 'videos');
  const packagedFinal = await readableFile(path.join(base, 'final.mp4'));
  const first = await readableFile(path.join(root, 'neon-vid-1-1-f1b770.mp4'));
  const second = await readableFile(path.join(root, 'neon-vid-2-1-76c373.mp4'));
  const final = await readableFile(path.join(root, 'final-1797276721489.mp4')) ?? packagedFinal;
  if (!first && !second && !final) {
    await animatic(ffmpeg, story, shot, 5, output);
    return;
  }
  const fallback = final ?? first ?? second!;
  const cuts = [
    { source: first ?? fallback, start: first ? 0 : 0, zoom: 1, saturation: 1, tint: 0 },
    { source: second ?? fallback, start: second ? 0 : 1.2, zoom: 1.04, saturation: 0.92, tint: 0.05 },
    { source: final ?? fallback, start: 1.6, zoom: 1.12, saturation: 0.78, tint: -0.06 },
    { source: final ?? fallback, start: 3.2, zoom: 1.06, saturation: 1.12, tint: 0.03 },
    { source: final ?? fallback, start: 5, zoom: 1, saturation: 1.09, tint: -0.04 },
    { source: first ?? fallback, start: first ? 0.125 : 4.2, zoom: 1.19, saturation: 0.7, tint: 0.09 },
  ];
  const cut = cuts[(shot - 1) % cuts.length];
  const silent = second !== undefined && cut.source === second && final !== undefined;
  // Use LGPL-compatible hue + colorbalance filters (avoid GPL-only eq filter on desktop FFmpeg).
  const filter = `setpts=PTS-STARTPTS,fps=24,scale=${round(720 * cut.zoom)}:${round(1280 * cut.zoom)}:force_original_aspect_ratio=increase,`
    + `crop=720:1280,setsar=1,hue=s=${cut.saturation},colorbalance=bs=${cut.tint}`;
  await encode(ffmpeg, [
    '-ss', String(cut.start), '-i', cut.source, ...(silent ? ['-ss', '5', '-i', final!] : []),
    '-map', '0:v:0', '-map', silent ? '1:a:0' : '0:a:0', '-vf', filter, '-fps_mode', 'cfr',
    '-af', 'afade=t=in:d=0.05,afade=t=out:st=4.86:d=0.14,apad',
  ], 5, output, { width: 720, height: 1280 });
}

async function localAsset(root: string, relative?: string) {
  if (!relative?.startsWith('assets/') || !isSafeRelativeAssetPath(relative)) return;
  const file = path.join(root, relative);
  const info = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (info?.isFile() && info.size && await realpath(file) === file) return file;
}

async function verifyStill(file: string) {
  const handle = await open(file, 'r');
  try {
    const header = Buffer.alloc(12);
    await handle.read(header);
    if (header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
      || header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))
      || (header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP')) return;
    throw Object.assign(new Error('Expected a PNG, JPEG or WebP still.'), { status: 400 });
  } finally {
    await handle.close();
  }
}

function safeName(id: string) {
  return /^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,119}$/.test(id) ? id : createHash('sha256').update(id).digest('hex');
}

export async function synthesizeStoryVideos(opts: {
  projectDir: string; story: InteractiveStoryDocument; nodeIds?: string[]; force?: boolean;
}): Promise<Omit<StoryVideoRenderResult, 'validation'>> {
  let story = opts.story;
  if (!/^[a-zA-Z0-9_-]{3,80}$/.test(story.id)) throw Object.assign(new Error('Invalid story ID.'), { status: 400 });
  const root = await realpath(opts.projectDir);
  const selected = opts.nodeIds && new Set(opts.nodeIds);
  const skippedNodeIds: string[] = [];
  const template = story.templateId;
  const neon = template === 'neon-rain-drama';
  const animated = template === 'midnight-station' || template === 'palace-reborn-vertical';
  const relative = `assets/interactive/${story.id}`;
  const jobs = [];
  const names = new Set<string>();
  for (const [index, node] of story.nodes.entries()) {
    if (selected && !selected.has(node.id)) continue;
    const { media } = node;
    if (!opts.force && media.kind === 'video' && await localAsset(root, media.assetPath)) {
      skippedNodeIds.push(node.id);
      continue;
    }
    const name = safeName(node.id);
    const original = media.assetPath === `${relative}/${name}.mp4` ? media.previousMedia : undefined;
    const source = original ?? media;
    // Prioritize custom local still images even inside template stories after media swap.
    const still = /\.(png|jpe?g|webp)$/i.test(source.assetPath ?? '')
      ? await localAsset(root, source.assetPath) : undefined;
    const useNeon = neon && !still;
    const useAnimated = animated && !still;
    if (!useNeon && !useAnimated && !still && source.kind !== 'storyboard' && source.kind !== 'placeholder') {
      skippedNodeIds.push(node.id);
      continue;
    }
    if (names.has(name.toLowerCase())) throw Object.assign(new Error('Duplicate render filename.'), { status: 400 });
    names.add(name.toLowerCase());
    const shot = /^0?[1-9]\d?$/.test(node.code) ? Number(node.code) : index + 1;
    const maxRenderSeconds = 60;
    const duration = useNeon ? 5 : useAnimated ? 4.5 : min(maxRenderSeconds, max(1, round(media.durationMs * fps / 1000) / fps));
    jobs.push({ id: node.id, name, shot, still, useNeon, duration, original, source });
  }
  const engines = new Set(jobs.map(job => job.useNeon ? 'example_ai_video' : job.still ? 'ken_burns_still' : 'procedural_animatic'));
  const engine = engines.size > 1 ? 'mixed' : engines.values().next().value ?? (neon ? 'example_ai_video' : 'procedural_animatic');
  const renderedNodeIds = jobs.map(job => job.id);
  if (!jobs.length) return { story, renderedNodeIds, skippedNodeIds, engine };
  const { ffmpeg } = await resolveMediaBinaries();
  if (!ffmpeg) throw new Error('FFmpeg is required to render interactive videos.');
  let directory = root;
  for (const part of relative.split('/')) {
    directory = path.join(directory, part);
    await mkdir(directory).catch(error => { if (error.code !== 'EEXIST') throw error; });
    if (!(await lstat(directory)).isDirectory()) throw Object.assign(new Error('Unsafe render directory.'), { status: 400 });
  }
  const staging = await mkdtemp(path.join(directory, '.render-'));
  let aborted = false;
  try {
    const queue = jobs.values();
    const worker = async () => {
      for (const job of queue) {
        if (aborted) return;
        const output = path.join(staging, `${job.name}.mp4`);
        try {
          if (job.useNeon) await neonClip(ffmpeg, story, job.shot, output);
          else if (job.still) {
            await verifyStill(job.still);
            const portrait = story.aspectRatio === '9:16';
            await renderStillKenBurnsClip(job.still, job.duration, output, {
              width: portrait ? 360 : 640, height: portrait ? 640 : 360, fps,
            });
          } else await animatic(ffmpeg, story, job.shot, job.duration, output);
          if (!await extractVideoPosterFrame(output, path.join(staging, `${job.name}.jpg`))) {
            throw new Error(`Failed to extract poster for ${job.id}.`);
          }
        } catch (error) {
          aborted = true;
          throw error;
        }
      }
    };
    const results = await Promise.allSettled(Array.from({ length: min(3, jobs.length) }, worker));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    for (const job of jobs) {
      for (const extension of ['mp4', 'jpg']) {
        const file = `${job.name}.${extension}`;
        await rename(path.join(staging, file), path.join(directory, file));
      }
      const swapped = applyMediaSwap(story, job.id, {
        kind: 'video', durationMs: round(job.duration * 1000),
        assetPath: `${relative}/${job.name}.mp4`, posterPath: `${relative}/${job.name}.jpg`,
        sourceCanvasNodeId: job.source.sourceCanvasNodeId, sourceCanvasId: job.source.sourceCanvasId,
        sourceShotId: job.source.sourceShotId, audioPath: job.source.audioPath,
      });
      if (job.original) swapped.story.nodes.find(node => node.id === job.id)!.media.previousMedia = job.original;
      story = fixOutOfBoundsEvents(swapped.story, job.id).story;
    }
    return { story, renderedNodeIds, skippedNodeIds, engine };
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
