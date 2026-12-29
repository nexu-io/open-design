export const PALETTE = {
  sun: 0xffdbad, sky: 0x9dc4e0, fog: 0xb26e65, sand: 0x94634f,
  rock: [0xb2765e, 0x956052, 0xc58563, 0x7a5351],
  asphalt: 0x555463, shoulder: 0x333340, paint: 0xffebd2,
  curb: 0xec5e40, boost: 0x65f4de, smoke: 0xdac1c4,
};

export const DRIVE = {
  cruise: 37, driftSpeed: 28, slowSpeed: 16, boostSpeed: 51,
  approach: 13, release: 7, boostSeconds: 1.25,
  edgeGrip: 19, driftGrip: 12, startArmor: 100, scrapeDamage: 47,
};

export const RIDES = [
  { name: 'S1 Apex', cost: 0, speed: 0, grip: 0, paint: 0xffb525 },
  { name: 'R2 Vortex', cost: 3, speed: 4, grip: 0.7, paint: 0x4be8d0 },
  { name: 'GT3 Mirage', cost: 7, speed: 8, grip: 1.2, paint: 0xff6655 },
];

export const STAGES = [
  { name: 'Sunset Basin', width: 14, time: 33, target: 450, laps: 1, radius: 27,
    points: [[-45,65],[-45,5],[-15,-40],[48,-40],[68,-5],[41,57],[3,75]] },
  { name: 'Red Mesa', width: 13, time: 32, target: 740, laps: 1, radius: 23,
    points: [[-56,55],[-59,-22],[-30,-54],[16,-44],[58,-65],[77,-19],[45,8],[64,57],[12,78]] },
  { name: 'Coyote Bend', width: 13, time: 30, target: 850, laps: 1, radius: 22,
    points: [[-62,66],[-60,-4],[-78,-45],[-33,-79],[26,-70],[60,-40],[34,-8],[72,17],[58,67],[3,91]] },
  { name: 'Copper Switch', width: 12, time: 31, target: 1060, laps: 1, radius: 21,
    points: [[-67,67],[-69,0],[-33,-23],[-64,-62],[-30,-90],[39,-78],[80,-41],[48,-4],[82,32],[40,80],[-10,85]] },
  { name: 'Dry River', width: 12, time: 29, target: 1240, laps: 1, radius: 22,
    points: [[-46,73],[-58,10],[-28,-24],[-66,-70],[-8,-87],[55,-78],[83,-34],[45,-10],[75,36],[52,80],[-3,99]] },
  { name: 'Basalt Run', width: 11.5, time: 49, target: 2300, laps: 2, radius: 23,
    points: [[-72,57],[-80,-4],[-71,-64],[-19,-82],[14,-48],[54,-75],[87,-36],[72,8],[35,24],[63,75],[-8,88]] },
  { name: 'Firebreak', width: 11, time: 47, target: 2580, laps: 2, radius: 23,
    points: [[-70,60],[-67,0],[-93,-40],[-51,-77],[0,-64],[30,-96],[84,-70],[99,-23],[65,3],[91,48],[45,88],[-11,77]] },
  { name: 'Last Light', width: 10.5, time: 46, target: 2800, laps: 2, radius: 23,
    points: [[-80,63],[-83,-7],[-50,-34],[-72,-75],[-22,-99],[15,-65],[64,-91],[98,-45],[79,-9],[47,18],[78,60],[24,93],[-31,81]] },
  { name: 'Kingsgate', width: 10, time: 50, target: 3000, laps: 2, radius: 23,
    points: [[-88,63],[-88,1],[-53,-28],[-86,-63],[-46,-104],[7,-79],[36,-107],[89,-74],[105,-23],[73,7],[101,49],[58,93],[-4,77],[-43,103]] },
];
