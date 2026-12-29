export const WIDTH = 432;
export const HEIGHT = 768;

export const PALETTE = {
  amber: { name: 'HONEY', mark: 'diamond', light: '#ffda83', paint: '#ffaa44', shade: '#a14a29' },
  mint: { name: 'FERN', mark: 'triangle', light: '#bfefbd', paint: '#75cd91', shade: '#247160' },
  rose: { name: 'ROSE', mark: 'circle', light: '#ffc1b7', paint: '#f58583', shade: '#a33f58' },
};

export const RULES = {
  arrivalPoints: 100,
  comboPoints: 25,
  dispatchDelay: 0.48,
  collisionDistance: 18,
  switchRadius: 31,
  maxStep: 1 / 30,
};

const depot = (x, to) => ({ x, y: 586, to: [to] });
const junction = (x, y, left, right) => ({ x, y, to: [left, right] });
const bend = (x, y, to) => ({ x, y, to: [to] });
const station = (x, color) => ({ x, y: 295, color, to: [] });
const colors = { A: 'amber', M: 'mint', R: 'rose' };

// Exit order is left to right. The manifest lists trains in departure order.
const stage = (name, hint, speed, interval, manifest, nodes) => ({
  name, hint, speed, interval,
  manifest: [...manifest].map((letter) => colors[letter]),
  nodes,
});

export const LEVELS = [
  stage('Meadow Junction', 'Tap the brass switch to change tracks.', 78, 2.9, 'MAM', {
    depot: depot(216, 'a'), a: junction(216, 451, 'honey', 'fern'),
    honey: station(99, 'amber'), fern: station(333, 'mint'),
  }),
  stage('Orchard Cut', 'Watch the queue before each train reaches a switch.', 86, 2.7, 'MAAM', {
    depot: depot(311, 'a'), a: junction(252, 466, 'honey', 'b'),
    b: bend(339, 385, 'fern'), honey: station(94, 'amber'), fern: station(339, 'mint'),
  }),
  stage('Three Pines', 'Follow the lit rails to see where a train will go.', 89, 2.7, 'RMAMR', {
    depot: depot(246, 'a'), a: junction(246, 494, 'b', 'rose'),
    b: junction(143, 394, 'honey', 'fern'), honey: station(72, 'amber'),
    fern: station(218, 'mint'), rose: station(359, 'rose'),
  }),
  stage('River Fork', 'One switch can be set while a train is still approaching another.', 93, 2.6, 'ARMMRA', {
    depot: depot(159, 'a'), a: junction(159, 489, 'honey', 'b'),
    b: junction(290, 416, 'fern', 'rose'), honey: station(74, 'amber'),
    fern: station(216, 'mint'), rose: station(360, 'rose'),
  }),
  stage('Rosewood Bend', 'Platform positions change. Check the cargo symbol.', 97, 2.5, 'RAMRMA', {
    depot: depot(250, 'a'), a: junction(250, 496, 'b', 'honey'),
    b: junction(138, 403, 'rose', 'fern'), honey: station(361, 'amber'),
    fern: station(213, 'mint'), rose: station(72, 'rose'),
  }),
  stage('Twin Cuttings', 'The two inner branches share a platform.', 98, 2.45, 'MARMRAM', {
    depot: depot(222, 'a'), a: junction(222, 511, 'b', 'c'),
    b: junction(113, 418, 'honey', 'join'), c: junction(317, 418, 'join', 'rose'),
    join: bend(215, 356, 'fern'), honey: station(69, 'amber'),
    fern: station(216, 'mint'), rose: station(363, 'rose'),
  }),
  stage('Fern Viaduct', 'Set the upper junction before the engine climbs the bend.', 103, 2.38, 'MRAMARR', {
    depot: depot(98, 'a'), a: junction(130, 487, 'fern', 'b'),
    b: junction(276, 449, 'c', 'rose'), c: bend(219, 364, 'honey'),
    honey: station(226, 'amber'), fern: station(70, 'mint'), rose: station(360, 'rose'),
  }),
  stage('Highland Yards', 'Scan all three switches before dispatch.', 104, 2.25, 'RAMAMRMA', {
    depot: depot(213, 'a'), a: junction(213, 532, 'b', 'c'),
    b: junction(102, 451, 'fern', 'join'), c: junction(327, 441, 'join', 'honey'),
    join: bend(215, 366, 'rose'), honey: station(363, 'amber'),
    fern: station(69, 'mint'), rose: station(216, 'rose'),
  }),
  stage('Copper Pass', 'Long routes and short routes can meet at the same platform.', 108, 2.1, 'MAARRAMR', {
    depot: depot(302, 'a'), a: junction(270, 505, 'b', 'c'),
    b: junction(118, 410, 'rose', 'join'), c: junction(356, 425, 'join', 'fern'),
    join: bend(215, 361, 'honey'), honey: station(215, 'amber'),
    fern: station(363, 'mint'), rose: station(71, 'rose'),
  }),
  stage('Summit Express', 'Keep the next two departures in view.', 113, 1.96, 'RAMMRARMAR', {
    depot: depot(207, 'a'), a: junction(207, 523, 'b', 'c'),
    b: junction(105, 455, 'honey', 'd'), c: junction(337, 449, 'd', 'fern'),
    d: junction(217, 381, 'honey', 'rose'), honey: station(68, 'amber'),
    fern: station(363, 'mint'), rose: station(225, 'rose'),
  }),
];
