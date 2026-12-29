export const VIEW = { width: 1280, height: 720, horizon: 300, riderY: 600, drawDistance: 190 };
export const BIKE = {
  integrity: 3, steering: 13, jumpTime: 0.82, jumpHeight: 1.12,
  boostTime: 1.85, boostSpeed: 13, chargeNeeded: 3, hitGrace: 1.15,
  gatePeriod: 2.6, gateOpenTime: 0.9,
};

const dusk = { rock: '#48304e', ridge: '#684268', sand: '#4c293d', haze: '#fca974', edge: '#ffb57e' };
const ember = { rock: '#43243a', ridge: '#713d51', sand: '#542b36', haze: '#ff986a', edge: '#ff9f70' };
const violet = { rock: '#292c50', ridge: '#514272', sand: '#35283f', haze: '#df9bba', edge: '#e4a8c5' };

export const PALETTE = {
  road: '#272838', roadDark: '#111622',
  cyan: '#72ffe7', amber: '#ffc073', danger: '#ff6e65', white: '#fff5e5',
};

// Each row reads left to right. C = charge, B = barrier, S = jumpable spikes,
// G = timed gate, and . = open lane. Start and finish distances are in meters.
export const STAGES = [
  { name: 'Sunset Run', zone: 'Dry Lake Highway', speed: 25, gap: 37, bend: 0.16, palette: dusk, rows: 'C.B .C. B.C .BC C.B BC. .CC CB.' },
  { name: 'Copper Cut', zone: 'Copper Basin', speed: 27, gap: 36, bend: -0.28, palette: ember, rows: '.CB B.C S.C .SB C.B BC. .SC CSB .C.' },
  { name: 'Dustline', zone: 'Salt Flats', speed: 29, gap: 36, bend: 0.42, palette: dusk, rows: 'CCB C.S B.C BSC .B. SBC C.B .CS CS. B.C' },
  { name: 'Signal Pass', zone: 'Relay Canyon', speed: 30, gap: 36, bend: -0.46, palette: violet, rows: 'G.C C.B .CG B.S CGB GCS .SC BC. CBG .C.' },
  { name: 'Glass Ridge', zone: 'Mirror Heights', speed: 32, gap: 36, bend: 0.52, palette: violet, rows: 'CB. .GC BSC CSB G.C B.G SCB .CS GBC CS. B.C' },
  { name: 'Hot Switch', zone: 'Red Switchbacks', speed: 33, gap: 35, bend: -0.58, palette: ember, rows: '.CB BGC CSG GCB .SC B.C CBG .GB CSB BSC .CC GCB' },
  { name: 'Dead Air', zone: 'Black Mesa', speed: 34, gap: 35, bend: 0.65, palette: violet, rows: 'BCG CGS S.C GBC CGB BCS .GC CSB G.C SCB BGC C.S' },
  { name: 'Afterburn', zone: 'Ember Narrows', speed: 36, gap: 35, bend: -0.66, palette: ember, rows: 'CG. GBC BCS CBG SBC BGC CSB G.C SCG B.C CSG GCB BSC' },
  { name: 'Last Light', zone: 'Twilight Divide', speed: 37, gap: 34, bend: 0.72, palette: dusk, rows: 'GCB BSC CBG GSC BCG CSB GBC .CG SBC CGS BGC SCB CBG GCS' },
  { name: 'Red Horizon', zone: 'Horizon Summit', speed: 39, gap: 34, bend: -0.77, palette: ember, rows: 'CGB GSC BCS CGS SBC GBC CBG BGC GCB CSB SGC BCG GSC CGB BSC' },
].map(({ rows, ...stage }) => {
  const layout = rows.split(' ');
  return { ...stage, layout, length: 64 + layout.length * stage.gap };
});

export const FIRST_ROW = 58;
export const STAGE_NUMBER = (index) => String(index + 1).padStart(2, '0');
