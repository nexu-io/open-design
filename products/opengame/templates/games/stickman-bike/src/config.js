export const PALETTE = {
  amber: '#ffc364', gold: '#ffde97', cream: '#fff3dc', coral: '#ff8b69',
  ink: '#18142d', dusk: '#39264d', plum: '#634162', mist: '#bb7580',
  neon: '#9af1dd', chrome: '#e6e1ef',
};

export const RIDE = {
  wheel: 19, axle: 64, start: 125, gravity: 860, hopSpeed: 335,
  pedal: 325, coastSpeed: 178, topSpeed: 440, crashAngle: 1.04,
  maxStep: 1 / 120, gapDepth: 220,
};

// Each pair gives the next waypoint's horizontal distance and height change.
// A third value marks a gap. Positive height changes descend the trail.
export const LEVELS = [
  { name: 'Sunset Roll', points: [[410,0],[290,-40],[280,50],[290,-65],[320,55],[370,0]] },
  { name: 'Cinder Hills', points: [[360,0],[230,-58],[220,64],[240,-83],[260,105],[210,-38],[360,0]] },
  { name: 'Copper Creek', points: [[340,0],[260,-40],[180,-20],[100,28,1],[290,48],[250,-56],[270,40],[330,0]] },
  { name: 'Needle Ridge', points: [[320,0],[230,-92],[210,90],[220,-110],[210,120],[170,-64],[280,50],[380,0]] },
  { name: 'Twin Gulch', points: [[320,0],[230,-48],[140,-28],[115,32,1],[270,26],[160,-43],[123,35,1],[295,30],[370,0]] },
  { name: 'The Switchback', points: [[300,0],[245,76],[175,-78],[185,86],[222,-110],[120,31,1],[235,48],[260,-84],[190,58],[360,0]] },
  { name: 'Wildfire Run', points: [[320,0],[225,-62],[125,-40],[132,35,1],[190,77],[210,-80],[135,32,1],[230,48],[165,-72],[220,60],[350,0]] },
  { name: 'High Divide', points: [[325,0],[235,-100],[160,-40],[142,48,1],[245,65],[155,-75],[125,-22],[186,21,1],[245,64],[270,10],[390,0]] },
  { name: 'Last Light', points: [[305,0],[190,-64],[122,24,1],[210,70],[170,-72],[135,35,1],[185,72],[200,-118],[209,25,1],[230,44],[370,0]] },
  { name: 'Skyline Final', points: [[320,0],[235,-80],[145,-38],[150,40,1],[210,84],[178,-71],[204,27,1],[190,60],[185,-105],[290,29,1],[220,52],[172,-54],[245,28],[400,0]] },
].map((level, index) => {
  let x = 0;
  let y = 0;
  const segments = level.points.map(([width, rise, gap]) => {
    const segment = { x, y, width, rise, gap: Boolean(gap) };
    x += width;
    y += rise;
    return segment;
  });
  const coins = segments.flatMap((segment, i) => {
    if (!i || i === segments.length - 1) return [];
    return (segment.gap ? [.22, .50, .78] : [.32, .62]).map(t => ({
      x: segment.x + segment.width * t,
      y: segment.y + segment.rise * t - (segment.gap ? 79 + 22 * Math.sin(t * Math.PI) : 61),
    }));
  });
  return { ...level, index, segments, coins, finish: x - 110 };
});

export const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
