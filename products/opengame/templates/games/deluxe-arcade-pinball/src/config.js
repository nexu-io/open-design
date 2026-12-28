export const WIDTH = 390;
export const HEIGHT = 694;

export const PHYSICS = {
  step: 1 / 240, radius: 7, gravity: 495, maxSpeed: 1120, drag: .11,
  railBounce: .76, flipperLength: 57, flipperRadius: 8, flipperRest: .29,
  flipperRaised: -.67, flipperSpeed: 23, flipperReturn: 12,
  launchSpeed: 925, serveDelay: .95, ballSave: 5, comboWindow: 2.35,
  maxCombo: 4, stallSpeed: 36, stallTime: 1.15,
  rampPoints: 725, slingPoints: 80, targetPoints: 225, bankBonus: 650,
};

export const INK = {
  void: '#100c21', plum: '#321d42', brass: '#edb785', cream: '#fff0cf',
  coral: '#ff80a8', ice: '#78ebf1', violet: '#ad8aff',
};

export const FLIPPERS = [{ x: 124, y: 574, side: 1 }, { x: 266, y: 574, side: -1 }];
export const LAUNCH = { x: 350, y: 594 };
export const RAMPS = [
  { x: 64, y: 276, color: 'ice', path: [[64, 276], [57, 228], [64, 186], [91, 157], [132, 151], [165, 172], [175, 208]] },
  { x: 304, y: 265, color: 'coral', path: [[304, 265], [315, 224], [303, 181], [278, 153], [240, 146], [209, 164], [194, 195]] },
];

export const RAILS = [
  { points: [[25, 414], [25, 222], [34, 184], [59, 151], [99, 127], [147, 116], [245, 116], [291, 125], [330, 147], [355, 179], [366, 221], [366, 613], [357, 624], [342, 624], [333, 615], [333, 256]], radius: 3 },
  { points: [[25, 385], [25, 480], [50, 530], [111, 573], [124, 574]], radius: 4 },
  { points: [[333, 409], [333, 480], [310, 532], [279, 571], [266, 574]], radius: 4 },
  { points: [[25, 463], [25, 616], [38, 630], [147, 630]], radius: 4 },
  { points: [[333, 463], [333, 612], [319, 630], [243, 630]], radius: 4 },
];

export const SLINGS = [
  { points: [[55, 451], [58, 502], [103, 534], [55, 451]], radius: 5, x: 72, y: 499 },
  { points: [[303, 451], [302, 502], [279, 534], [303, 451]], radius: 5, x: 294, y: 499 },
];

export const STAGES = [
  { name: 'First Light', goal: 4200, strikeGoal: 1, balls: 4, pace: 1, bumpers: [[125, 257, 25], [239, 257, 25], [181, 330, 28]], targets: [[109, 389], [181, 408], [253, 389]], posts: [] },
  { name: 'After Hours', goal: 6500, strikeGoal: 2, balls: 4, pace: 1.04, bumpers: [[181, 243, 27], [111, 317, 22], [245, 336, 25]], targets: [[119, 397], [170, 386], [222, 400]], posts: [[277, 412]] },
  { name: 'Neon Alley', goal: 8500, strikeGoal: 2, balls: 4, pace: 1.08, bumpers: [[118, 238, 23], [246, 242, 25], [146, 321, 23], [228, 357, 21]], targets: [[101, 389], [154, 418], [254, 410]], posts: [[193, 292]] },
  { name: 'Switchback', goal: 10500, strikeGoal: 2, balls: 4, pace: 1.12, bumpers: [[224, 246, 27], [118, 290, 25], [214, 351, 26]], targets: [[102, 371], [137, 387], [263, 378], [249, 421]], posts: [[171, 256], [144, 449]] },
  { name: 'Velvet Orbit', goal: 13500, strikeGoal: 3, balls: 4, pace: 1.16, bumpers: [[150, 245, 23], [242, 287, 25], [115, 348, 24], [205, 387, 21]], targets: [[89, 294], [268, 336], [260, 409]], posts: [[182, 312], [155, 447]] },
  { name: 'Midnight Run', goal: 16000, strikeGoal: 3, balls: 4, pace: 1.20, bumpers: [[111, 245, 21], [236, 233, 22], [175, 300, 30], [265, 362, 20]], targets: [[112, 387], [155, 402], [203, 402], [243, 421]], posts: [[127, 340], [210, 448]] },
  { name: 'Electric Mile', goal: 19000, strikeGoal: 3, balls: 4, pace: 1.24, rampGoal: 1, bumpers: [[133, 241, 24], [235, 271, 22], [110, 330, 20], [207, 351, 24]], targets: [[97, 392], [155, 373], [243, 407], [269, 386]], posts: [[185, 237], [172, 439]] },
  { name: 'Gold Circuit', goal: 22000, strikeGoal: 3, balls: 4, pace: 1.28, rampGoal: 1, bumpers: [[232, 236, 22], [117, 276, 22], [239, 329, 25], [150, 367, 23]], targets: [[99, 390], [196, 373], [219, 408], [259, 425]], posts: [[168, 280], [94, 346], [178, 456]] },
  { name: 'Last Call', goal: 25000, strikeGoal: 4, balls: 3, pace: 1.32, rampGoal: 1, bumpers: [[124, 236, 23], [246, 256, 22], [177, 322, 26], [241, 391, 22]], targets: [[96, 364], [135, 395], [184, 408], [269, 338]], posts: [[172, 248], [111, 436], [237, 463]] },
  { name: 'Grand Finale', goal: 28000, strikeGoal: 4, balls: 3, pace: 1.36, rampGoal: 2, bumpers: [[119, 230, 20], [249, 236, 21], [168, 281, 23], [232, 332, 24], [139, 369, 23]], targets: [[100, 322], [106, 398], [173, 418], [235, 406], [272, 377]], posts: [[212, 258], [191, 372], [141, 457]] },
];

export function flipperTip(flipper) {
  return {
    x: flipper.x + flipper.side * Math.cos(flipper.angle) * PHYSICS.flipperLength,
    y: flipper.y + Math.sin(flipper.angle) * PHYSICS.flipperLength,
  };
}
