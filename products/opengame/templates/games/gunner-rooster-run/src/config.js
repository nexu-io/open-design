export const VIEW = { width: 400, height: 712, floor: 558 };

export const RULES = {
  speed: 230, acceleration: 1750, gravity: 1560, jump: 565,
  health: 3, fireDelay: 0.17, shotSpeed: 690, comboTime: 2.2,
};

export const PALETTES = {
  dusk: { sky: '#193649', haze: '#ff945e', metal: '#233743', edge: '#67afaf', lamp: '#ffc879' },
  fog: { sky: '#162b42', haze: '#737bcb', metal: '#272c48', edge: '#909ce2', lamp: '#e1bdff' },
  rust: { sky: '#352232', haze: '#ec735a', metal: '#462e37', edge: '#d48a74', lamp: '#ffd15c' },
  storm: { sky: '#152c3c', haze: '#4ea7a8', metal: '#243648', edge: '#7bdac9', lamp: '#96ffe1' },
};

// Pits and spikes are [start, width]. Ledges are [start, width, height above floor].
// Enemies are [x, archetype, optional height above floor]. Feather arcs are [start, count, height].
export const LEVELS = [
  { name: 'Sunset Scrapworks', palette: 'dusk', length: 1510,
    pits: [[520, 83]], ledges: [[225, 122, 61], [930, 142, 70]], spikes: [[1150, 39]],
    enemies: [[405, 'hopper'], [760, 'grunt'], [1040, 'grunt', 70], [1310, 'hopper']],
    feathers: [[132, 3, 25], [244, 4, 86], [512, 5, 40], [949, 4, 96], [1180, 4, 48]] },
  { name: 'Coil Alley', palette: 'fog', length: 1660,
    pits: [[388, 90], [1080, 84]], ledges: [[546, 116, 64], [935, 114, 65], [1210, 112, 85]], spikes: [[802, 51]],
    enemies: [[291, 'grunt'], [650, 'hopper', 64], [941, 'sentry'], [1390, 'hopper'], [1495, 'grunt']],
    feathers: [[162, 4, 24], [382, 5, 44], [560, 4, 87], [1070, 5, 52], [1226, 4, 107]] },
  { name: 'Bootleg Boiler', palette: 'rust', length: 1770,
    pits: [[625, 110], [1250, 95]], ledges: [[285, 113, 60], [840, 166, 82], [1450, 118, 70]], spikes: [[413, 42], [1117, 60]],
    enemies: [[262, 'hopper'], [517, 'sentry'], [945, 'sentry', 82], [1205, 'grunt'], [1578, 'hopper']],
    feathers: [[122, 4, 24], [297, 4, 82], [615, 6, 49], [860, 5, 107], [1238, 5, 52], [1460, 4, 96]] },
  { name: 'Volt Canal', palette: 'storm', length: 1900,
    pits: [[333, 108], [800, 93], [1410, 115]], ledges: [[492, 128, 74], [940, 116, 64], [1086, 140, 123]], spikes: [[688, 47], [1256, 52]],
    enemies: [[271, 'sentry'], [545, 'hopper', 74], [950, 'grunt'], [1180, 'sentry', 123], [1360, 'hopper'], [1700, 'sentry']],
    feathers: [[180, 4, 26], [324, 6, 47], [506, 4, 98], [790, 5, 49], [1098, 5, 146], [1400, 6, 52]] },
  { name: 'Purple Relay', palette: 'fog', length: 2040,
    pits: [[547, 113], [1090, 116], [1590, 100]], ledges: [[234, 152, 75], [747, 126, 62], [889, 143, 123], [1350, 138, 74]], spikes: [[431, 53], [1270, 43], [1790, 53]],
    enemies: [[318, 'grunt', 75], [480, 'sentry'], [759, 'hopper'], [972, 'sentry', 123], [1380, 'hopper', 74], [1540, 'sentry'], [1880, 'grunt']],
    feathers: [[126, 4, 26], [249, 5, 99], [538, 6, 49], [901, 5, 146], [1080, 6, 50], [1580, 6, 50]] },
  { name: 'Clunker Crossing', palette: 'dusk', length: 2150,
    pits: [[459, 119], [990, 122], [1710, 112]], ledges: [[258, 114, 61], [695, 133, 74], [1156, 144, 80], [1380, 132, 126]], spikes: [[620, 36], [872, 52], [1561, 71], [1950, 51]],
    enemies: [[337, 'hopper', 61], [405, 'sentry'], [781, 'sentry', 74], [1190, 'grunt', 80], [1370, 'hopper'], [1460, 'sentry', 126], [1860, 'hopper'], [2040, 'grunt']],
    feathers: [[123, 5, 27], [450, 6, 53], [708, 4, 100], [982, 6, 54], [1398, 5, 151], [1700, 6, 53]] },
  { name: 'Hot Rivet Run', palette: 'rust', length: 2260,
    pits: [[363, 120], [916, 107], [1417, 122], [1940, 108]], ledges: [[510, 140, 68], [701, 115, 103], [1130, 153, 70], [1654, 148, 69]], spikes: [[257, 49], [838, 52], [1310, 61], [1808, 64]],
    enemies: [[330, 'sentry'], [590, 'hopper', 68], [785, 'sentry', 103], [1120, 'hopper'], [1230, 'sentry', 70], [1595, 'grunt'], [1730, 'sentry', 69], [2110, 'hopper']],
    feathers: [[143, 4, 26], [355, 6, 54], [714, 4, 128], [909, 6, 50], [1408, 6, 54], [1670, 5, 93], [1930, 6, 51]] },
  { name: 'Thunder Salvage', palette: 'storm', length: 2420,
    pits: [[436, 127], [932, 120], [1484, 125], [2000, 119]], ledges: [[206, 118, 63], [625, 112, 67], [766, 122, 128], [1130, 162, 78], [1774, 148, 83]], spikes: [[320, 51], [820, 57], [1352, 66], [1891, 51], [2220, 57]],
    enemies: [[290, 'hopper', 63], [402, 'sentry'], [705, 'sentry', 67], [820, 'hopper', 128], [1129, 'grunt'], [1240, 'sentry', 78], [1690, 'hopper'], [1840, 'sentry', 83], [2200, 'hopper']],
    feathers: [[124, 4, 26], [426, 6, 54], [780, 4, 149], [923, 6, 55], [1474, 6, 55], [1785, 5, 106], [1990, 6, 54]] },
  { name: 'Midnight Foundry', palette: 'fog', length: 2520,
    pits: [[380, 128], [864, 126], [1330, 129], [1920, 122]], ledges: [[190, 109, 59], [590, 127, 75], [1013, 131, 65], [1171, 129, 126], [1658, 151, 76], [2160, 132, 74]], spikes: [[270, 47], [740, 58], [1240, 54], [1510, 54], [1831, 57], [2321, 61]],
    enemies: [[280, 'hopper', 59], [353, 'sentry'], [695, 'sentry', 75], [1040, 'hopper', 65], [1231, 'sentry', 126], [1493, 'grunt'], [1740, 'sentry', 76], [1890, 'hopper'], [2234, 'sentry', 74], [2420, 'hopper']],
    feathers: [[125, 4, 25], [370, 6, 55], [854, 6, 55], [1186, 5, 148], [1320, 6, 56], [1672, 5, 99], [1910, 6, 55]] },
  { name: 'The Last Roost', palette: 'rust', length: 2730,
    pits: [[410, 125], [905, 129], [1398, 128], [1910, 130], [2320, 123]], ledges: [[211, 126, 69], [619, 124, 73], [1056, 112, 63], [1200, 139, 124], [1670, 156, 78], [2100, 136, 73], [2495, 99, 65]], spikes: [[298, 48], [793, 62], [1300, 58], [1575, 64], [1790, 53], [2198, 52], [2558, 54]],
    enemies: [[302, 'sentry', 69], [394, 'hopper'], [713, 'sentry', 73], [1100, 'hopper', 63], [1298, 'sentry', 124], [1551, 'grunt'], [1760, 'sentry', 78], [1870, 'hopper'], [2170, 'sentry', 73], [2290, 'hopper'], [2495, 'sentry'], [2630, 'hopper']],
    feathers: [[130, 4, 27], [400, 6, 54], [895, 6, 56], [1213, 5, 149], [1388, 6, 55], [1688, 5, 104], [1900, 6, 56], [2311, 6, 54], [2503, 4, 88]] },
];
