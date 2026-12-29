export const FIELD = Object.freeze({
  width: 360, height: 640, top: 105, bottom: 578, playerX: 105,
  radius: 12, lives: 3, safeTime: 1.1, entry: 375, exitOffset: 168,
  pearlSpacing: 27, pearlSlope: 11,
  rise: -155, dive: 193, tap: 112, response: 6.5, maxStep: 1 / 30,
});

export const PALETTES = {
  lagoon: { water: '#35d3c8', deep: '#073c55', reef: '#147d91', tips: '#9cf2c8', accent: '#ffe6a1' },
  garden: { water: '#52d9b9', deep: '#103953', reef: '#168a77', tips: '#c8f699', accent: '#ffdb9b' },
  violet: { water: '#8cc5f2', deep: '#1a2451', reef: '#5655a2', tips: '#db9cf5', accent: '#fbdda8' },
  ember: { water: '#65cdc7', deep: '#252649', reef: '#974a68', tips: '#ffac92', accent: '#fff0aa' },
  abyss: { water: '#629dcf', deep: '#121d3a', reef: '#394b99', tips: '#9ae9f5', accent: '#f9e69c' },
};

function stage(name, palette, speed, spacing, gap, current, route) {
  return {
    name, palette: PALETTES[palette], speed, spacing, current,
    gates: route.map(([center, hazard = '', drift = 0, gapDelta = 0]) => ({
      center, hazard, drift, gap: gap + gapDelta,
    })),
  };
}

// Gate entries define the opening center, predator side, vertical drift, and gap adjustment.
export const STAGES = [
  stage('Coral Passage', 'lagoon', 112, 188, 208, 0, [
    [332], [415], [319, 'floor'], [238], [321], [408, 'ceiling'], [314],
  ]),
  stage('Kelp Ladder', 'garden', 120, 186, 195, 13, [
    [392], [299], [221, 'floor'], [310], [409, '', 16], [312, 'ceiling'], [244], [365],
  ]),
  stage('Glasswater Shelf', 'lagoon', 130, 184, 184, -17, [
    [285], [219, 'floor'], [345], [442], [324, 'ceiling'], [230, '', 22], [350], [416, 'ceiling'],
  ]),
  stage('Snapjaw Garden', 'ember', 137, 182, 178, 15, [
    [354, 'floor'], [421, 'ceiling'], [307], [221, 'floor'], [288, 'ceiling'], [402, '', 20], [335, 'floor'], [234],
  ]),
  stage('Violet Slipstream', 'violet', 144, 180, 174, -25, [
    [290, '', 24], [409, 'ceiling'], [336, '', 31], [235, 'floor'], [350, '', 25],
    [424, 'floor'], [303, '', 26], [231, 'ceiling'], [329],
  ]),
  stage('Cinder Grotto', 'ember', 150, 180, 168, 27, [
    [398, 'ceiling'], [322, 'floor'], [224, '', 22], [306, 'ceiling'], [408, 'floor'],
    [351, '', 27], [230, 'floor'], [314, 'ceiling'], [413, '', 18],
  ]),
  stage('Lantern Trench', 'abyss', 156, 179, 162, 30, [
    [286, 'floor', 18], [394, '', 23], [440, 'ceiling'], [321, 'floor', 20], [233, '', 27],
    [311, 'ceiling'], [410, 'floor', 15], [331, '', 24], [240, 'ceiling'],
  ]),
  stage('Riptide Run', 'garden', 162, 177, 158, -32, [
    [367, '', 25], [267, 'floor'], [211, 'ceiling', 18], [326, '', 29], [431, 'floor'],
    [350, 'ceiling', 25], [254, '', 25], [341, 'floor'], [421, '', 22], [319, 'ceiling'],
  ]),
  stage('Moonjaw Narrows', 'violet', 169, 177, 151, 32, [
    [298, 'ceiling', 22], [396, 'floor'], [310, '', 30], [219, 'floor', 16], [304, 'ceiling'],
    [409, '', 25], [336, 'floor', 26], [250, 'ceiling', 22], [342, 'floor'], [400, '', 26, -7],
  ]),
  stage('The Last Rift', 'abyss', 176, 178, 147, -36, [
    [376, 'floor', 19], [285, 'ceiling', 23], [220, '', 22], [334, 'floor'], [429, 'ceiling', 19],
    [366, 'floor', 25], [256, '', 27], [322, 'ceiling', 22, -9], [420, 'floor', 17],
    [340, 'ceiling', 28], [239, 'floor', 20], [328, '', 14, -10],
  ]),
];
