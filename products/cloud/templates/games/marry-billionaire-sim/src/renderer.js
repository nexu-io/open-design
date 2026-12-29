import { PALETTES, VIEW } from './config.js';

const { width: W, height: H } = VIEW;
const lineArt = new Map();

function paint(ctx, shape, fill, stroke, width = 1) {
  if (!lineArt.has(shape)) lineArt.set(shape, new Path2D(shape));
  const path = lineArt.get(shape);
  if (fill) { ctx.fillStyle = fill; ctx.fill(path); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke(path); }
}

function ellipse(ctx, x, y, rx, ry, fill) {
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function gradient(ctx, x, y, x2, y2, ...colors) {
  const result = ctx.createLinearGradient(x, y, x2, y2);
  colors.forEach((color, i) => result.addColorStop(i / (colors.length - 1), color));
  return result;
}

function star(ctx, x, y, size, color) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(size / 10, size / 10);
  paint(ctx, 'M0 -10Q1 -1 8 0Q1 1 0 10Q-1 1 -8 0Q-1 -1 0 -10Z', color);
  ctx.restore();
}

function fitBackground(ctx, image, x, y, width, height) {
  if (!image.naturalWidth) return;
  const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
  const dw = image.naturalWidth * scale, dh = image.naturalHeight * scale;
  ctx.drawImage(image, x + (width - dw) / 2, y + (height - dh) / 2, dw, dh);
}

function architecture(ctx, colors, set, image, title) {
  const [dark, mid, light] = colors;
  const top = title ? 46 : 55;
  const floor = title ? 443 : 407;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(17, top, 356, floor - top, 15);
  ctx.clip();
  ctx.fillStyle = gradient(ctx, 40, top, 330, floor, dark, mid, dark);
  ctx.fillRect(17, top, 356, floor - top);

  ctx.save();
  ctx.translate(0, title ? 5 : -3);
  paint(ctx, 'M79 369V194C79 101 124 82 195 82S311 101 311 194V369Z', dark, light, 2);
  const aperture = new Path2D('M90 366V194C90 112 132 94 195 94S300 112 300 194V366Z');
  ctx.save();
  ctx.clip(aperture);
  ctx.fillStyle = gradient(ctx, 190, 94, 190, 367, dark, mid, '#171320');
  ctx.fillRect(90, 94, 210, 273);
  ctx.globalAlpha = set === 'garden' || set === 'flash' || set === 'yacht' ? .87 : .58;
  fitBackground(ctx, image, 90, 94, 210, 273);
  ctx.globalAlpha = 1;
  ctx.fillStyle = gradient(ctx, 195, 95, 195, 370, '#15122112', '#42273e15', '#180f1edb');
  ctx.fillRect(90, 94, 210, 273);
  ctx.restore();
  paint(ctx, 'M90 365V194C90 112 132 94 195 94S300 112 300 194V365 M195 95V365 M91 224H299', null, light + '72', 1.1);
  paint(ctx, 'M36 367V130H64V367 M326 367V130H354V367 M29 135H70 M320 135H361 M28 358H73 M318 358H363', null, light + '68', 1);
  paint(ctx, 'M42 350V150H58V350Z M332 350V150H348V350Z', null, light + '46');
  ellipse(ctx, 196, floor - 30, 181, 34, '#150d1d6e');
  for (const x of [52, 338]) {
    ellipse(ctx, x, 184, 22, 34, light + '16');
    paint(ctx, `M${x - 11} 181H${x + 11}L${x + 6} 196H${x - 6}Z`, '#f2c191', light + 'a0');
    ellipse(ctx, x, 180, 3, 7, '#fff1c5');
  }
  ctx.restore();

  ctx.fillStyle = gradient(ctx, 194, floor - 40, 194, floor, '#1d122000', '#1d1220');
  ctx.fillRect(17, floor - 40, 356, 40);
  ctx.restore();
  ctx.beginPath();
  ctx.roundRect(17.5, top + .5, 355, floor - top - 1, 15);
  ctx.strokeStyle = light + '75';
  ctx.lineWidth = 1;
  ctx.stroke();
}

const scenery = {
  door: 'M29 350H109V387H29Z M42 345H96 M56 335H82V345H56Z M281 324H366 M289 324V382 M358 324V382',
  table: 'M20 351Q61 333 105 350L120 400H20Z M36 350H98 M270 350Q322 329 367 351V403H266Z M281 350H357',
  gallery: 'M32 207H101V273H32Z M39 214H94V266H39Z M303 203H360V254H303Z M310 210H353V247H310Z',
  flash: 'M34 305L78 282L96 304L56 330Z M49 324L37 375 M77 314L92 372 M313 310L354 324L361 296L327 276Z M332 322L322 379',
  yacht: 'M20 315H370 M20 332H370 M37 316V371 M85 316V376 M310 316V376 M351 316V371 M249 315L285 243L296 315Z',
  opera: 'M22 59Q79 123 100 204Q67 240 29 254Z M368 59Q311 123 290 204Q323 240 361 254Z M29 257L80 229 M361 257L310 229',
  garden: 'M33 354L44 389H80L92 354Z M62 354Q22 336 30 305Q54 313 62 354Q62 312 87 287Q102 321 62 354 M311 355L316 391H352L361 355Z M335 355Q301 312 302 291Q339 299 335 355Q355 322 369 321Q373 349 335 355',
  press: 'M31 338H105L96 389H39Z M67 336L77 300L100 292 M62 338L56 307L36 294 M306 383L337 309L363 383M320 352H350',
  library: 'M30 251H85V370H30Z M305 251H360V370H305Z M30 279H85 M30 313H85 M30 345H85 M305 279H360 M305 313H360 M305 345H360 M38 257V279 M49 256V279 M59 260V279 M71 258V279 M315 284V312 M328 287V312 M342 284V312',
  ball: 'M195 56V113 M154 109Q160 143 195 138Q230 143 236 109 M174 108Q173 130 195 137Q217 130 216 108 M150 112H160 M169 111H179 M211 111H221 M231 112H241',
};

function drawSet(ctx, set, colors) {
  const [dark, mid, light] = colors;
  paint(ctx, scenery[set], mid + (set === 'opera' ? 'd9' : 'aa'), light + 'a8', 1.25);
  if (set === 'gallery') {
    paint(ctx, 'M41 260L56 238L65 246L79 228L92 253V264H41Z M313 242L324 226L333 230L340 218L351 241V245H313Z', dark + 'e0', light + '5a');
  }
  if (set === 'ball') {
    for (const x of [154, 174, 216, 236]) star(ctx, x, 108, 5, '#ffebba');
  }
  if (set === 'flash' || set === 'press') {
    star(ctx, 64, 271, 11, light);
    star(ctx, 342, 266, 8, light);
  }
}

function guest(ctx, x, y, scale, role, colors) {
  const aunt = role === 'aunt';
  const [dark, mid, light] = colors;
  const hair = aunt ? '#b3a1a8' : '#211820';
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const coat = gradient(ctx, -65, 112, 71, 284, '#171925', aunt ? mid : '#3d4759', '#161725');
  const skin = gradient(ctx, -47, 55, 39, 120, '#c17d70', '#efb3a0', '#98565e');
  paint(ctx, 'M-85 282L-69 166Q-66 144 -38 137L-22 129H21L42 138Q69 145 72 163L88 282Z', coat, '#201722', 2);
  paint(ctx, 'M-29 93L-27 134L-38 140L0 172L37 139L24 130L24 92Z', skin, '#563744', 1.4);
  paint(ctx, aunt ? 'M-39 140L0 164L35 140L22 188L0 204L-25 182Z' : 'M-35 141L0 156L32 138L12 222H-12Z', aunt ? '#7e536e' : '#d1bdb2', light + '75');
  paint(ctx, 'M-40 140L-53 174L-27 184L-39 199L-7 251 M39 138L54 174L28 184L39 199L8 251', null, '#c5b0ba88', 1.1);
  if (!aunt) paint(ctx, 'M-16 148L0 155L16 147L14 165L0 159L-15 166Z', dark, '#a88d8e');
  if (aunt) {
    for (let i = 0; i < 9; i += 1) ellipse(ctx, -24 + i * 6, 148 + 15 * Math.sin(i / 8 * Math.PI), 2.7, 2.7, '#f6d8bf');
  }
  paint(ctx, 'M-42 75Q-51 62 -50 46Q-49 13 -21 8Q16 -5 41 21Q53 36 43 69L33 104L-33 102Z', hair, '#37212b', 2);
  if (aunt) ellipse(ctx, 39, 25, 21, 24, '#887381');
  paint(ctx, 'M-37 46Q-38 76 -30 96Q-19 121 0 124Q24 124 34 98Q41 78 38 48Q20 52 5 30Q-3 52 -37 46Z', skin, '#593441', 1.4);
  paint(ctx, 'M-33 62Q-20 56 -12 64 M10 62Q20 56 31 63 M1 66L-3 86L5 88', null, '#683f4a', 1.5);
  paint(ctx, 'M-31 70Q-24 65 -15 70 M12 70Q21 65 29 70', null, '#372530', 2.4);
  ellipse(ctx, -22, 70, 2, 2.7, '#292331');
  ellipse(ctx, 19, 70, 2, 2.7, '#292331');
  paint(ctx, 'M-11 101Q0 105 12 98Q4 107 -3 107Z', '#a35c64');
  paint(ctx, 'M-42 35Q-20 11 12 14 M17 15Q32 19 39 31', null, aunt ? '#e1c5c2' : '#6b4954', 1.8);
  ctx.restore();
}

function heroine(ctx, x, y, scale, colors, outfit, reaction, time) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  const [, , light] = colors;
  const hair = gradient(ctx, -60, 19, 48, 195, '#79485a', '#412534', '#261826');
  const skin = gradient(ctx, -53, 70, 49, 167, '#f8c4a4', '#e99b8e', '#a45e6b');
  const silk = gradient(ctx, -85, 190, 77, 289, '#351c37', outfit, '#d0848e', '#52263e');
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ellipse(ctx, -2, 298, 105, 21, '#150d1f65');
  paint(ctx, 'M-51 85Q-66 59 -59 32Q-52 -1 -21 -9Q16 -24 42 5Q69 30 57 79Q74 113 58 167Q57 197 75 207Q47 229 21 193L-23 164Q-42 215 -75 199Q-56 182 -62 149Q-75 109 -51 85Z', hair, '#301e2e', 2.5);
  paint(ctx, 'M-53 68Q-57 16 -18 -3 M-50 116Q-65 145 -50 171 M36 8Q62 32 48 71 M51 107Q68 137 53 173 M-45 45Q-42 15 -16 9', null, '#b879857c', 1.35);

  paint(ctx, 'M-24 102Q-18 132 -31 141L-61 151Q-80 158 -88 185L-111 239Q-117 255 -106 265Q-98 269 -92 252L-60 210L-43 186H43L61 209L91 244Q101 260 108 253Q116 248 106 232L83 176Q76 155 57 150L26 141Q17 131 21 105Z', skin, '#8a5061', 1.9);
  paint(ctx, 'M-51 154Q-27 160 -10 150 M12 150Q34 159 52 153 M-62 171Q-78 187 -87 210 M64 167Q79 184 88 209', null, '#ffe0b6ad', 1.55);
  paint(ctx, 'M-57 166Q-40 157 -14 177Q-2 183 10 171Q34 152 58 166Q60 186 44 210Q35 227 47 246Q65 261 97 305H-109Q-80 272 -55 246Q-39 226 -46 208Q-59 190 -57 166Z', silk, '#4b253d', 2.1);
  paint(ctx, 'M-55 170Q-39 162 -14 180Q0 192 13 175Q34 158 55 169 M-46 206Q-23 220 41 198 M-43 226Q-7 242 41 216 M-46 240Q-9 251 45 235 M-55 248Q-37 272 -62 298 M-21 245Q2 272 -1 305 M34 241Q36 271 71 305', null, '#ffd1af83', 1.55);
  paint(ctx, 'M-52 177Q-32 178 -12 193Q-13 207 -43 207Z M10 191Q31 166 52 173Q48 182 40 190Z M-41 254Q-23 249 -14 255Q-25 280 -44 300H-70Z', '#ffddc323');

  ellipse(ctx, -40, 80, 8, 12, '#d99083');
  ellipse(ctx, 39, 80, 8, 12, '#d99083');
  paint(ctx, 'M-44 48Q-46 74 -38 94Q-29 114 -11 124Q-2 130 8 125Q34 113 41 88Q46 68 41 42Q26 39 9 16Q-8 39 -44 48Z', skin, '#88515d', 1.8);
  paint(ctx, 'M-45 52Q-31 48 -12 34Q-1 26 8 12Q24 37 45 49Q50 20 34 5Q13 -12 -15 -4Q-46 3 -52 30Z', hair, '#4a2b3d', 1.4);
  paint(ctx, 'M-47 36Q-28 33 -9 12 M19 7Q26 24 44 34', null, '#bf84928c', 1.7);
  ellipse(ctx, -27, 91, 9, 4, '#d6747c6b');
  ellipse(ctx, 26, 91, 9, 4, '#d6747c6b');
  paint(ctx, 'M-36 62Q-25 55 -13 63 M13 63Q24 56 35 62 M2 73L-3 91L4 92', null, '#935965', 1.65);

  if (Math.floor(time * 10) % 53 === 51) {
    paint(ctx, 'M-36 73Q-26 82 -13 74 M13 74Q25 82 35 73', null, '#432638', 2);
  } else {
    paint(ctx, 'M-36 73Q-25 61 -13 74Q-24 83 -35 75Z M13 74Q24 61 35 73Q24 83 13 74Z', '#fff0d8', '#754651', 1.1);
    ellipse(ctx, -24, 73.2, 4.8, 5.4, '#68484a');
    ellipse(ctx, 24, 73.2, 4.8, 5.4, '#68484a');
    ellipse(ctx, -24, 73.7, 2.6, 3.8, '#342437');
    ellipse(ctx, 24, 73.7, 2.6, 3.8, '#342437');
    ellipse(ctx, -25.6, 71.3, 1.35, 1.35, '#fff4da');
    ellipse(ctx, 22.4, 71.3, 1.35, 1.35, '#fff4da');
    paint(ctx, 'M-39 69L-35 73Q-26 65 -17 71 M35 73L39 69 M17 71Q26 65 35 73', null, '#432638', 2);
  }
  const lips = reaction === 'wrong' ? 'M-10 106Q0 99 10 105Q0 109 -10 106Z' :
    'M-12 101Q-3 103 0 101Q4 103 13 99Q8 111 0 111Q-7 110 -12 101Z';
  paint(ctx, lips, '#a84764');
  if (reaction === 'right') paint(ctx, 'M-10 102Q2 104 11 101L7 105Q-3 108 -10 102Z', '#ffeedc');
  paint(ctx, 'M-40 84L-42 109 M40 84L42 109 M-29 143Q0 167 30 143', null, '#f8cc8e', 1.5);
  for (const side of [-1, 1]) {
    const ear = side * 42;
    ellipse(ctx, ear, 90, 2.8, 2.8, '#fff0ca');
    star(ctx, ear, 106, 5.6, '#ffe1a3');
  }
  star(ctx, 0, 155, 6, light);
  for (const [sx, sy, size] of [[-41, 183, 3], [41, 177, 3], [-37, 263, 4], [42, 274, 4], [2, 216, 2]]) {
    star(ctx, sx, sy, size, '#ffe8babb');
  }
  ctx.restore();
}

const iconShapes = {
  cape: 'M26 9L35 15L44 9L49 19L65 51Q49 58 35 52Q19 58 5 51L21 19Z M26 10Q35 24 44 10 M23 26L17 45 M47 26L53 45',
  gown: 'M25 8L35 15L45 8L47 19L40 29L53 52Q35 60 17 52L30 29L23 19Z M29 29H41 M34 33L29 49 M38 34L42 49',
  shirt: 'M23 10L35 14L47 10L61 20L54 32L47 28V52H23V28L16 32L9 20Z M26 12L35 23L44 12 M35 24V35',
  lipstick: 'M27 31H43V54H27Z M29 29V17Q30 10 40 5V31Z M27 43H43',
  ticket: 'M8 17H62V26Q51 32 62 40V48H8V40Q19 33 8 26Z M22 25H45 M22 31H39 M22 38H44 M49 22V43',
  invite: 'M10 14H60V48H10Z M10 15L35 36L60 15 M10 47L27 30 M60 47L43 30 M35 21L38 25L35 29L32 25Z',
  spoon: 'M32 31Q18 26 25 13Q28 7 35 7Q46 7 47 18Q48 28 39 31L39 54Q35 58 32 54Z',
  fork: 'M25 11H27V24H31V11H33V24H37V11H39V24H43V11H45V26Q45 33 38 35V54H32V35Q25 33 25 26Z',
  knife: 'M36 7Q44 12 43 36L38 39V55H31V37Q26 24 36 7Z M32 36H43',
  glasses: 'M9 22Q20 16 30 22L33 26H37L40 22Q52 16 61 22L57 39Q47 45 39 39L35 32L31 39Q22 45 12 39Z M12 25L8 15 M58 25L63 15',
  flute: 'M24 7H46L43 27Q41 34 36 35V51H47V55H23V51H33V35Q28 34 26 27Z M26 22H44',
  fan: 'M35 52L8 21Q35 -3 62 21Z M15 16L35 52L23 11 M35 52V8 M35 52L48 12 M35 52L56 16',
  pearls: 'M10 21Q12 49 35 52Q57 49 60 21L57 19Q53 40 35 44Q17 40 13 19Z M35 44L39 50L35 57L31 50Z',
  jacket: 'M24 8L35 13L46 8L57 14L66 43L56 46L50 28L49 54H21L20 28L14 46L4 43L13 14Z M24 8L21 22L35 36L46 8 M35 36V54',
  camera: 'M8 19H24L28 13H44L48 19H62V48H8Z M45 33A10 10 0 1 1 25 33A10 10 0 1 1 45 33 M50 25H57',
  recorder: 'M24 9H46V54H24Z M28 14H42V25H28Z M37 33A2 2 0 1 1 33 33A2 2 0 1 1 37 33 M29 43H41 M29 47H41',
  flash: 'M16 11H54V31H16Z M28 31H43V49H28Z M24 49H47V55H24Z M20 17H50 M20 22H50',
  megaphone: 'M9 26H22L56 12V45L22 34H9Z M24 35L33 39L27 54H20Z M62 16L67 12 M63 27H69 M62 39L67 44',
  shoe: 'M9 38L26 36L33 19L45 23L50 35L62 41V50H9Z M10 45H61 M32 27L43 31 M28 33L40 36',
  heel: 'M8 18Q15 15 23 22Q31 35 41 38L62 41V50Q45 54 28 43L18 32L14 53H9Z M14 28L18 32',
  slipper: 'M8 37Q12 27 37 29L57 35Q66 38 61 49H9Z M10 44H61 M25 31Q35 11 40 32Q43 17 52 27L46 33',
  bell: 'M15 43Q22 38 22 28Q22 17 33 14V9H38V14Q49 17 49 28Q49 38 55 43V48H15Z M30 48Q30 56 36 56Q42 56 42 48',
  book: 'M12 12H50L58 18V53H17Q12 53 12 48Z M20 12V48 M17 48H53 M28 25H48 M28 31H43',
  duck: 'M11 34Q19 42 28 36Q22 27 28 20Q39 10 47 19L49 24L59 26L51 32L45 33Q57 37 57 46Q49 55 31 54Q15 54 11 43Z M40 24H42 M26 42Q31 46 43 43',
  key: 'M29 20Q29 7 41 7Q53 7 53 20Q53 30 43 33V53H38V49H32V44H38V33Q29 30 29 20Z M46 20A5 5 0 1 1 36 20A5 5 0 1 1 46 20',
  lantern: 'M27 15V11Q35 2 43 11V15 M20 17H50L45 23H25Z M25 23H45L49 47H21Z M20 47H50V53H20Z M35 42Q28 39 36 30Q44 39 35 42Z',
};

export function paintIcon(canvas, icon, index) {
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const shades = [['#f8d697', '#a95963'], ['#f6b4bd', '#9f4b73'], ['#d2e5df', '#537f8e']][index];
  ellipse(ctx, 35, 34, 28, 25, '#2a192f40');
  ctx.save();
  ctx.translate(0, 2);
  paint(ctx, iconShapes[icon], '#1d122695', '#24132866', 3);
  ctx.restore();
  const finish = gradient(ctx, 13, 9, 52, 55, shades[0], shades[1]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  paint(ctx, iconShapes[icon], finish, '#ffe2bd', 1.1);
  star(ctx, 57, 12, 5, '#ffe7b3');
  star(ctx, 14, 51, 3, shades[0]);
}

export function createRenderer(canvas, reducedMotion) {
  const ctx = canvas.getContext('2d');
  const background = new Image();
  background.src = './assets/bg.jpg';

  const motes = Array.from({ length: 24 }, (_, i) => ({
    x: 22 + ((i * 73 + 17) % 348), y: 67 + ((i * 41) % 324), size: 1 + i % 3,
  }));
  let particles = [];
  let popups = [];
  let time = 0;
  let shake = 0;
  let flash = 0;
  let entrance = 0;

  function resize() {
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    const box = canvas.getBoundingClientRect();
    canvas.width = Math.max(1, Math.round(box.width * ratio));
    canvas.height = Math.max(1, Math.round(box.height * ratio));
  }

  function cue(event) {
    if (event.type === 'entrance' || event.type === 'beat') {
      entrance = reducedMotion.matches ? 0 : .24;
      if (event.type === 'entrance') { particles = []; popups = []; shake = 0; flash = 0; }
      return;
    }
    if (event.type === 'wrong') {
      if (!reducedMotion.matches) { shake = .25; flash = .22; }
      return;
    }
    if (!['right', 'clear', 'victory'].includes(event.type)) return;
    if (event.points) popups.push({ points: event.points, combo: event.combo, life: .92 });
    if (reducedMotion.matches) return;
    const count = event.type === 'right' ? 24 : 58;
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 36 + Math.random() * 150;
      particles.push({
        x: event.type === 'right' ? 175 : 195, y: event.type === 'right' ? 250 : 297,
        vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 32,
        life: .45 + Math.random() * .85, size: 2 + Math.random() * 4,
        color: ['#ffe4ad', '#ffd0d2', '#eab177', '#fff0d3'][i % 4],
      });
    }
  }

  function render(game, dt) {
    const still = reducedMotion.matches;
    time += still ? 0 : dt;
    shake = Math.max(0, shake - dt);
    flash = Math.max(0, flash - dt);
    entrance = Math.max(0, entrance - dt);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);

    const title = game.state.phase === 'title';
    const stage = game.stage();
    const colors = PALETTES[stage.palette];
    const [dark, mid, light] = colors;
    ctx.fillStyle = gradient(ctx, 0, 0, W, H, '#17121f', dark, '#1a101c');
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = .23;
    fitBackground(ctx, background, 0, 0, W, H);
    ctx.globalAlpha = 1;
    ctx.fillStyle = gradient(ctx, 0, 0, 0, H, '#24142596', '#2a192d20', '#231522');
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (!still && shake) ctx.translate(Math.sin(time * 123) * shake * 21, Math.cos(time * 94) * shake * 9);
    architecture(ctx, colors, stage.set, background, title);
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(18, title ? 47 : 56, 354, title ? 395 : 350, 14);
    ctx.clip();
    drawSet(ctx, title ? 'ball' : stage.set, colors);

    const halo = ctx.createRadialGradient(177, 217, 8, 177, 217, 153);
    halo.addColorStop(0, light + '63');
    halo.addColorStop(.52, mid + '38');
    halo.addColorStop(1, light + '00');
    ctx.fillStyle = halo;
    ctx.fillRect(20, 58, 350, 350);
    ellipse(ctx, 195, 371, 144, 18, '#1b112460');

    const bob = Math.sin(time * 1.7) * 2.1;
    guest(ctx, title ? 277 : 283, (title ? 124 : 119) - bob * .55, title ? .91 : .78,
      title ? 'theo' : stage.guest, colors);
    const outfit = game.state.look ?? stage.outfit;
    heroine(ctx, title ? 158 : 152, (title ? 107 : 102) + bob + entrance * 20, title ? 1.06 : .94,
      colors, outfit, title ? null : (game.state.pending && game.state.feedback?.tone) || (shake > 0 ? 'wrong' : null), time);

    ctx.globalAlpha = .75;
    for (const [i, mote] of motes.entries()) {
      const pulse = Math.sin(time * 1.1 + i * 2) * .28 + .52;
      ctx.globalAlpha = pulse;
      star(ctx, mote.x + Math.sin(time * .7 + i) * 7, mote.y - Math.sin(time * .45 + i) * 7, mote.size, light);
    }
    ctx.globalAlpha = 1;
    ctx.restore();
    ctx.restore();

    if (flash) {
      ctx.fillStyle = `rgba(243,109,114,${flash * .42})`;
      ctx.fillRect(0, 0, W, H);
    }

    for (const p of particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 104 * dt;
      ctx.globalAlpha = Math.min(1, p.life * 2);
      star(ctx, p.x, p.y, p.size, p.color);
    }
    particles = particles.filter(p => p.life > 0);
    ctx.globalAlpha = 1;
    for (const popup of popups) {
      popup.life -= dt;
      if (popup.life <= 0) continue;
      const y = still ? 242 : 265 - (.92 - popup.life) * 42;
      ctx.globalAlpha = Math.min(1, popup.life * 3);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#261623';
      ctx.lineWidth = 5;
      ctx.fillStyle = '#ffe0a8';
      ctx.font = 'italic 700 33px Georgia, serif';
      const value = `+${popup.points}`;
      ctx.strokeText(value, 202, y);
      ctx.fillText(value, 202, y);
      if (popup.combo > 1) {
        ctx.font = 'bold 11px system-ui, sans-serif';
        const combo = `${popup.combo} IN A ROW`;
        ctx.strokeText(combo, 202, y + 17);
        ctx.fillText(combo, 202, y + 17);
      }
      ctx.restore();
    }
    popups = popups.filter(popup => popup.life > 0);
    ctx.globalAlpha = 1;
  }

  return { resize, render, cue };
}
