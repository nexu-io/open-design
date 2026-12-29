export const ART = {
  night: '#161a32',
  ink: '#22233f',
  gold: '#ffbe63',
  flare: '#fff0bd',
  mint: '#8deadc',
  rose: '#eb816e',
  stone: ['#484265', '#292941', '#201f34'],
  sky: ['#222b59', '#b36387', '#f3a36a'],
  ridge: ['#504568', '#57425e', '#322f4f'],
};

export const PHYSICS = {
  step: 1 / 120,
  gravity: 1100,
  startSpeed: 160,
  cruiseSpeed: 280,
  maxSpeed: 820,
  chargeTime: 0.69,
  minLift: 350,
  liftGain: 255,
  landingTolerance: 9,
  fallLimit: 970,
  ringRadius: 44,
};

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
export const mix = (a, b, amount) => a + (b - a) * amount;

// Each runway is a polyline of [world x, surface height]. Leave space between runways for gaps.
// Rings are optional score pickups. Beacon gates appear on the last runway.
export const LEVELS = [
  {
    name: 'First Light', region: 'Ember Flats',
    hint: 'Release at the runway edge.',
    runs: [[[0,510],[295,510],[416,474]],[[631,488],[874,488],[1056,507]]],
    rings: [[522,355]], finish: 976,
  },
  {
    name: 'Copper Dip', region: 'Ember Flats',
    hint: 'Tap to hop. Hold for a longer jump.',
    runs: [[[0,495],[155,495],[398,558],[543,523]],[[812,477],[1018,527],[1121,525]],[[1344,541],[1678,541]]],
    rings: [[660,375],[1232,409]], finish: 1575,
  },
  {
    name: 'Switchback', region: 'Copper Range',
    hint: 'An upward swipe clears tall ledges.',
    runs: [[[0,530],[225,530],[417,486]],[[735,398],[948,398],[1052,433]],[[1232,527],[1452,527],[1560,500]],[[1794,476],[2120,476]]],
    rings: [[567,315],[1137,365],[1666,369]], finish: 2020,
  },
  {
    name: 'Cinder Steps', region: 'Copper Range',
    hint: 'Land early to charge your next jump.',
    runs: [[[0,550],[240,550],[400,516]],[[712,468],[857,468],[990,439]],[[1260,382],[1490,382]],[[1705,474],[1975,535],[2150,535]]],
    rings: [[535,368],[1118,290],[1603,275]], finish: 2050,
  },
  {
    name: 'Sundown Mile', region: 'Mirage Basin',
    hint: 'Tap in the air for one extra burst.',
    runs: [[[0,468],[245,468],[488,530],[582,494]],[[1032,525],[1188,525],[1325,488]],[[1600,412],[1810,412],[1930,448]],[[2270,515],[2630,515]]],
    rings: [[779,333],[890,356],[1468,310],[2095,343]], finish: 2520,
  },
  {
    name: 'High Mesa', region: 'Mirage Basin',
    hint: 'Build a full charge for the high ledges.',
    runs: [[[0,548],[232,548],[408,499]],[[781,346],[997,346],[1080,370]],[[1395,496],[1595,496],[1730,453]],[[2007,369],[2300,369]]],
    rings: [[594,273],[1230,267],[1855,269]], finish: 2198,
  },
  {
    name: 'Glass Ravine', region: 'Violet Divide',
    hint: 'A quick hop helps you land on short runways.',
    runs: [[[0,502],[282,502],[440,460]],[[769,449],[954,449]],[[1167,498],[1382,498],[1455,471]],[[1825,385],[2014,385]],[[2240,493],[2570,493]]],
    rings: [[594,305],[1053,331],[1625,280],[2115,288]], finish: 2463,
  },
  {
    name: 'Afterburn', region: 'Violet Divide',
    hint: 'Save your midair burst for the wider gaps.',
    runs: [[[0,535],[288,535],[461,489]],[[1013,476],[1208,476],[1338,431]],[[1680,352],[1887,352],[2010,405]],[[2462,513],[2820,513]]],
    rings: [[689,296],[850,312],[1515,251],[2236,284]], finish: 2718,
  },
  {
    name: 'Sunbreak', region: 'Last Horizon',
    hint: 'Chain ring pickups before touching down.',
    runs: [[[0,552],[210,552],[396,514]],[[707,478],[919,472]],[[1220,401],[1422,401],[1529,376]],[[1928,419],[2160,481],[2282,450]],[[2680,356],[3020,356]]],
    rings: [[550,348],[1050,292],[1726,226],[2450,248],[2580,272]], finish: 2920,
  },
  {
    name: 'Final Horizon', region: 'Last Horizon',
    hint: 'Mix short hops, charged launches and air bursts.',
    runs: [[[0,524],[233,524],[438,477]],[[934,388],[1115,388],[1217,424]],[[1488,486],[1650,486],[1746,447]],[[2150,320],[2350,320]],[[2608,425],[2800,479],[2895,453]],[[3355,405],[3735,405]]],
    rings: [[638,277],[776,266],[1345,303],[1923,233],[2485,223],[3086,253],[3226,280]], finish: 3622,
  },
];
