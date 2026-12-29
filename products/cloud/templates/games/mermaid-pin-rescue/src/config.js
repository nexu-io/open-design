export const VIEW = { width: 390, height: 693 };
export const GRID = { left: 86, top: 185, column: 109, row: 105 };
export const FLOW_TIME = 0.32;
export const POINTS = { water: 250, reaction: 170, diversion: 120, rescue: 600 };

export const MATERIALS = {
  w: { name: 'Water', light: '#afffff', bright: '#33e5ef', dark: '#0879b2' },
  l: { name: 'Lava', light: '#fff1a4', bright: '#ff9c47', dark: '#b63e43' },
  s: { name: 'Shark', light: '#fbbce1', bright: '#b48bea', dark: '#5354a7' },
  d: { name: 'Drain', light: '#a8ffdb', bright: '#50caab', dark: '#17525e' },
  m: { name: 'Mermaid', light: '#ffe6bf', bright: '#fcaa9d', dark: '#814d79' },
};

export const STAGES = [
  'Sunlit Shoal', 'Coral Gardens', 'Shark Alley', 'Ember Vents', 'Pearl Pockets',
  'Kelp Labyrinth', 'Moonpool Reef', 'Obsidian Hall', 'Twin Currents', 'The Last Lagoon',
];

// A–L are grid positions, read left to right and top to bottom. A pair such
// as BE is a one-way passage from B to E. Each passage starts pinned shut.
// When a chamber has several open outlets, the first unblocked one wins.
function dive(name, chambers, passages, hint, goal = 1) {
  const nodes = Object.fromEntries(chambers.split(' ').map(([id, kind]) => {
    const index = id.charCodeAt(0) - 65;
    return [id, {
      id, kind,
      x: GRID.left + (index % 3) * GRID.column,
      y: GRID.top + Math.floor(index / 3) * GRID.row,
    }];
  }));
  const pins = passages.split(' ').map((id) => ({ id, from: id[0], to: id[1] }));
  const grid = Object.values(nodes);
  const columns = grid.map((node) => node.x);
  const bounds = { left: Math.min(...columns) - 60, right: Math.max(...columns) + 60 };
  return { name, nodes, pins, hint, goal, bounds, home: grid.find((node) => node.kind === 'm') };
}

export const LEVELS = [
  dive('First Splash', 'Bw E H Km', 'BE EH HK', 'Pull the gold rings to bring water to the mermaid.'),
  dive('Side Channel', 'Aw D E Fd Hm', 'AD DE EH EF', 'Follow the arrows. The green drain swallows water, too.'),
  dive('Coral Heat', 'Aw Cw D E F Hl Km', 'AD DE EH CF FE HK', 'Send one drop to cool the lava. Save the second drop.'),
  dive('Hot Shortcut', 'Bw Cl Dd E F Hm', 'BE CF FE EH ED', 'Send lava left into the drain before opening the rescue route.'),
  dive('Feeding Time', 'Aw Cs D E F Hm Id', 'AD DE EH CF FE FI', 'The shark belongs in the green drain.'),
  dive('False Exit', 'Bw Dd E Fs H I K Lm', 'BE FE ED EH HI IL HK KL', 'Get the shark out through the left drain before saving the mermaid.'),
  dive('Steam Pocket', 'Aw Cl D E F Gd Hl Km', 'AD DE EH CF FE HK HG', 'The same drain can catch both lava pockets. Open the rescue route last.'),
  dive('Crab Trap', 'Aw Cl D Es F Gd H Im', 'AD DG DE CF FE EH HI', 'Lava can stop a shark. Keep the water out of their way.'),
  dive('Two Pearls', 'Aw Bw D E Fd G H Km', 'AD DG GH BE EH EF HK', 'The mermaid needs both drops.', 2),
  dive('Safety Valve', 'Aw Cw D E F Gl H Jd Km', 'AD DG DE CF FE EH HK GJ GH', 'Lava has two outlets. Choose the drain and send both drops through the middle.', 2),
  dive('Kelp Junction', 'Bw Cs D E F Gd H Km', 'BE CF FE EH ED DG HK', 'Drain the shark through the left passage, then open the passage below the junction.'),
  dive('Forked Reef', 'Aw Bw Cs D E F Gd H I Km', 'AD DE BE CF FI IH EH HG HK', 'Bring the shark down the right lane to the drain before releasing both drops.', 2),
  dive('Moonstone', 'Al Bw Cw D Es F Gd H Im', 'AD DE BE CF FE EH HI DG', 'Cool the shark first. Two reservoirs feed the moonpool.', 2),
  dive('Split Tide', 'Aw Cw D El F Gs H I Jd Km', 'AD DG DE CF FI IH EH HG GJ HK', 'Send the shark down the left drain. Route lava after it.'),
  dive('Blackwater', 'Al Bw Cs D E F G H Id Km', 'AD DE BE CF FE FI EH HK DG GH', 'There is one drain for two hazards, but they can stop each other.'),
  dive('Cinder Choir', 'Aw Bw Cl D Es F Gl H I Jd Km', 'AD DE BE CF FE EH HK GJ DG FI IH', 'Send the lower lava to the drain, then use the upper lava to stop the shark.', 2),
  dive('Crosscurrents', 'Aw Bw Cs D El F Gd H I Km', 'AD DG DE BE CF FE FI IH EH HG HK', 'Bring the shark and lava together before routing both drops.', 2),
  dive('Pearl Relay', 'Aw Bl Cw D E Fs Gd H I Km', 'AD DE BE CF EF FI IH EH HG HK DG', 'Route lava across to the shark. Deliver both drops through the middle.', 2),
  dive('Lagoon Lock', 'Al Bw Cw D E Fs G H Il Jd Km', 'AD DG GJ DE BE CF FE FI IH HG EH HK', 'Use the drain for one hazard and let the others meet.', 2),
  dive('Home Current', 'Aw Bw Cl D Es F Gl H I Jd Km Ld', 'AD DE DG BE CF FE FI IL GJ GH EH HK IH', 'Guide two drops home after clearing both lava pockets and the shark.', 2),
];
