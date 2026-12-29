export const WORLD = {
  width: 390,
  runnerX: 84,
  gravity: 1510,
  jumpSpeed: 515,
  doubleJumpSpeed: 455,
  slideSeconds: 0.68,
  standingHeight: 51,
  slideHeight: 22,
  halfWidth: 13,
  finishLead: 205,
};

export const SKINS = [
  { name: 'Skyline', color: '#a4eaff' },
  { name: 'Solar', color: '#ffdd68' },
  { name: 'Mint', color: '#77e9dc' },
  { name: 'Rose', color: '#f7bcf2' },
  { name: 'Coral', color: '#ffaca0' },
];

export const PALETTES = [
  { sky: '#153c4d', far: '#329d9b', near: '#143f49', rail: '#86f5d1', warm: '#ffd07c' },
  { sky: '#372b52', far: '#a96b8f', near: '#47365b', rail: '#ffaed9', warm: '#ffcd83' },
  { sky: '#1e315c', far: '#646eb7', near: '#263859', rail: '#a9baff', warm: '#ffb68c' },
  { sky: '#412b38', far: '#bc735d', near: '#50313b', rail: '#ffd19e', warm: '#ff997d' },
];

// The first obstacle arrives after the lead-in. Each gap is measured from
// the previous obstacle. H = hurdle, S = slide gate, V = tall vault.
export const STAGES = [
  { name: 'Canopy Line', palette: 0, speed: 202, rise: 24, layout: 'H360 H330 S350 H325 S355 H350' },
  { name: 'Low Signal', palette: 0, speed: 218, rise: 28, layout: 'S365 H345 S340 S308 H365 S330 H355' },
  { name: 'Rose District', palette: 1, speed: 231, rise: 30, layout: 'H362 S332 H318 H300 S347 H331 S345 H323' },
  { name: 'Highwire', palette: 1, speed: 243, rise: 30, layout: 'H362 V390 S375 H341 V395 H362 S335 V388' },
  { name: 'Blue Hour', palette: 2, speed: 253, rise: 34, layout: 'S372 H330 V440 S390 S330 H345 S360 V449 H368' },
  { name: 'West Viaduct', palette: 3, speed: 264, rise: 36, layout: 'H390 S355 V456 H390 S350 V460 S405 H345 S370' },
  { name: 'Afterlight', palette: 1, speed: 274, rise: 39, layout: 'S394 S345 V468 H428 H355 S385 V480 H425 S372 V475' },
  { name: 'Night Transit', palette: 2, speed: 286, rise: 44, layout: 'V452 H460 S390 V515 S475 H378 S397 V534 S475 H380' },
  { name: 'Ember Run', palette: 3, speed: 297, rise: 49, layout: 'H422 V542 S488 V555 H510 S418 S412 V560 H504 S423 V548' },
  { name: 'Summit Rush', palette: 0, speed: 308, rise: 55, layout: 'V485 S520 H435 V580 H534 S430 V570 S527 H430 S435 V590 H536' },
];

export const ENDLESS = {
  name: 'Endless Run',
  palette: 2,
  speed: 219,
  rise: 147,
  layout: 'H370 S350 H330 V415',
};

export const HAZARDS = {
  H: { width: 40, bottom: 0, top: 43, label: 'JUMP', color: '#ffb566' },
  S: { width: 53, bottom: 31, top: 68, label: 'SLIDE', color: '#6cebd9' },
  V: { width: 38, bottom: 0, top: 111, label: 'DOUBLE JUMP', color: '#ff99bc' },
};
