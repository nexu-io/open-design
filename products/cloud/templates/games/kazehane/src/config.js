export const VIEW = { width: 1280, height: 720, tide: 632 };

export const FLIGHT = {
  run: 250, fly: 330, lift: 218, dive: 330, glide: 55, gravity: 1120,
  jump: 390, recharge: 36, drain: 10, pulseRadius: 166, history: 2.8,
};

export const MODES = {
  voyage: { label: "Voyage", time: 1, drain: 1, wind: 1, hearts: 3 },
  breeze: { label: "Breeze", time: 1.7, drain: 0.65, wind: 0.65, hearts: 5 },
  gale: { label: "Gale", time: 0.77, drain: 1.32, wind: 1.35, hearts: 2 },
};

export const PALETTES = [
  { sky: "#619dcb", haze: "#fff1d0", sea: "#148ca2", deep: "#154664", ridge: "#719eaf", sun: "#fff6c2", grass: "#629b6b" },
  { sky: "#7e99cb", haze: "#ffe1c1", sea: "#388da7", deep: "#263e67", ridge: "#8c91b4", sun: "#ffefb0", grass: "#769466" },
  { sky: "#5e92bc", haze: "#e4f5d8", sea: "#237f96", deep: "#183f58", ridge: "#668fa4", sun: "#f7f7c6", grass: "#65a383" },
  { sky: "#8a7eb6", haze: "#ffd2be", sea: "#427698", deep: "#293c66", ridge: "#8e81a5", sun: "#ffe4a1", grass: "#8b9b6e" },
];

export const ECHO = { sky: "#6a609e", haze: "#ffc1dc", sea: "#6763ab", deep: "#302c5d", ridge: "#8a7aa7", sun: "#ffe1e0", grass: "#8c93a2" };

// Islands are [left, surface height, width]. Seals and rifts are [x, y] centers.
// Gusts are [left, top, width, height, vertical acceleration]. Rails are [start, end, track height].
const course = (name, tip, seconds, tint, islands, seals, rail, rifts = [], gusts = []) =>
  ({ name, tip, seconds, tint, islands, seals, rail, rifts, gusts });

export const LEVELS = [
  course("Sunbreak Pier", "Gather three wind seals, then cross the far torii.", 64, 0,
    [[0, 543, 228], [403, 487, 150], [736, 534, 145], [1078, 492, 202]],
    [[332, 443], [590, 351], [895, 449]], [149, 1148, 561]),
  course("Tramline Crossing", "Board the passing tram to rest and refill your wings.", 60, 0,
    [[0, 525, 190], [389, 465, 107], [763, 502, 114], [1090, 476, 190]],
    [[271, 510], [543, 424], [730, 512], [1004, 420]], [133, 1160, 551]),
  course("Mirrorwater Shrine", "Fly close and shatter the mirror rift.", 63, 1,
    [[0, 542, 222], [355, 502, 112], [628, 474, 149], [1080, 468, 200]],
    [[262, 458], [522, 372], [829, 385], [1000, 474]], [148, 1125, 567], [[676, 379]]),
  course("Heron Steps", "Ride the updraft to reach the high seals.", 62, 2,
    [[0, 535, 209], [327, 466, 141], [601, 384, 121], [852, 457, 96], [1098, 538, 182]],
    [[271, 420], [483, 344], [700, 280], [854, 349], [1030, 455]], [144, 1143, 570],
    [[567, 339]], [[471, 280, 111, 313, -540]]),
  course("Saltglass Tunnels", "Fold your wings to drop out of the crosswinds.", 59, 2,
    [[0, 480, 200], [370, 538, 116], [658, 471, 130], [963, 530, 102], [1108, 449, 172]],
    [[255, 485], [410, 448], [617, 510], [809, 432], [994, 444]], [136, 1162, 564],
    [[523, 459], [885, 489]], [[565, 323, 115, 153, 620]]),
  course("Twin Tides", "Two rifts lock the far torii. Rewind if you miss a seal.", 62, 1,
    [[0, 534, 192], [326, 442, 111], [577, 514, 123], [852, 432, 133], [1098, 521, 182]],
    [[265, 421], [462, 329], [647, 425], [795, 480], [1018, 362]], [134, 1153, 566],
    [[510, 440], [900, 335]], [[713, 332, 112, 244, -490]]),
  course("Cloudbreak Causeway", "Climb the first gust, then dive to the tramline.", 57, 2,
    [[0, 541, 184], [363, 397, 121], [652, 501, 112], [947, 398, 130], [1128, 527, 152]],
    [[245, 434], [388, 290], [560, 370], [739, 465], [907, 328], [1079, 442]], [125, 1177, 571],
    [[555, 299], [820, 438]], [[258, 265, 112, 310, -650], [804, 282, 108, 274, -575]]),
  course("Violet Headwind", "Watch the wind ribbons before crossing each gap.", 58, 3,
    [[0, 511, 177], [355, 483, 101], [614, 400, 105], [897, 527, 89], [1123, 488, 157]],
    [[235, 434], [397, 394], [569, 420], [712, 293], [901, 451], [1062, 397]], [111, 1174, 565],
    [[479, 390], [813, 408]], [[237, 325, 108, 208, 490], [526, 310, 107, 247, -595], [836, 333, 112, 257, 520]]),
  course("Lanterns at Low Tide", "Sweep the low seals and work back toward the light.", 58, 3,
    [[0, 541, 155], [288, 474, 122], [584, 518, 92], [813, 401, 113], [1105, 478, 175]],
    [[197, 521], [346, 387], [512, 505], [706, 537], [854, 307], [1000, 384], [1085, 515]], [100, 1170, 571],
    [[453, 417], [754, 446], [1025, 421]], [[447, 317, 104, 246, 540], [722, 312, 103, 270, -625]]),
  course("The Last Skywing", "Cross every current and open the final sky gate.", 55, 3,
    [[0, 519, 160], [311, 448, 104], [548, 399, 97], [794, 482, 106], [1002, 411, 99], [1150, 512, 130]],
    [[196, 470], [341, 355], [496, 454], [597, 285], [754, 416], [914, 509], [1059, 313], [1137, 437]], [102, 1196, 566],
    [[449, 366], [700, 350], [966, 405]], [[231, 287, 110, 285, -580], [661, 292, 113, 284, 555], [933, 281, 109, 289, -660]]),
];

export const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
export const exitOf = level => {
  const [left, y, width] = level.islands.at(-1);
  return { x: left + width * 0.57, y };
};
