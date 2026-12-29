export const VIEW = { width: 1280, height: 720, riderX: 310 };

export const RULES = {
  unitsPerMeter: 8,
  gravity: 1030,
  jumpVelocity: 308,
  rampVelocity: 425,
  flipRate: 15.7,
  flipDelay: 0.11,
  flipBonus: 250,
  boostDuration: 1.9,
  boostSpeed: 175,
  initialGap: 327,
  maxGap: 470,
  caughtGap: 76,
  hitGap: 78,
  roughGap: 40,
  boostLeadRate: 48,
  rampHeight: 30,
};

export const PALETTES = {
  dawn:  { sky: "#398dcc", horizon: "#dfedee", light: "#ffe0a7", far: "#6c9bc7", rock: "#34658f", shade: "#234264", snow: "#effaff", ice: "#a6d9ef", deep: "#1a3a62" },
  ice:   { sky: "#3567a5", horizon: "#c9eef9", light: "#f3f9ff", far: "#648ab9", rock: "#35577f", shade: "#223754", snow: "#edfcff", ice: "#89d7f0", deep: "#203c68" },
  dusk:  { sky: "#4e548e", horizon: "#edc1c4", light: "#ffc68c", far: "#837cac", rock: "#564f81", shade: "#343558", snow: "#fff3f8", ice: "#c2b7e8", deep: "#392e62" },
  storm: { sky: "#344465", horizon: "#9dbbce", light: "#c3e3ea", far: "#526b91", rock: "#3c5276", shade: "#26354e", snow: "#e3f4fa", ice: "#95b7d4", deep: "#243756" },
};

const obstacleTypes = {
  r: { kind: "rock", width: 47, height: 31 },
  b: { kind: "boulder", width: 66, height: 48 },
  i: { kind: "ice", width: 72, height: 36 },
  j: { kind: "ramp", width: 112, height: RULES.rampHeight },
};

// Route markers are in meters. Ramps launch automatically at their right edge.
function level(name, note, length, speed, pressure, relief, palette, route) {
  return {
    name, note, length, speed, pressure, relief, palette: PALETTES[palette],
    finish: length * RULES.unitsPerMeter,
    objects: route.map(([meter, type]) => ({ x: meter * RULES.unitsPerMeter, ...obstacleTypes[type] })),
  };
}

export const LEVELS = [
  level("First Tracks", "Wide gaps to find your rhythm.", 700, 355, 8, 18, "dawn",
    [[83,"r"],[150,"j"],[181,"r"],[250,"r"],[325,"b"],[386,"j"],[417,"i"],[482,"r"],[553,"j"],[585,"b"],[642,"r"]]),
  level("Pine Traverse", "Low rocks between long jumps.", 740, 372, 10, 23, "dawn",
    [[65,"r"],[120,"r"],[172,"j"],[207,"i"],[260,"r"],[315,"b"],[375,"j"],[410,"b"],[474,"r"],[535,"i"],[594,"j"],[628,"r"],[694,"b"]]),
  level("Glass Gully", "Hop early over wide ice shelves.", 770, 388, 12, 25, "ice",
    [[66,"i"],[123,"r"],[175,"j"],[216,"i"],[265,"i"],[319,"b"],[370,"j"],[411,"b"],[469,"i"],[526,"r"],[585,"j"],[626,"i"],[684,"b"],[730,"i"]]),
  level("Copper Ridge", "Rolling hills hide taller boulders.", 800, 400, 14, 36, "dusk",
    [[62,"b"],[119,"j"],[162,"b"],[216,"b"],[263,"r"],[317,"i"],[372,"j"],[414,"r"],[468,"b"],[519,"i"],[560,"r"],[616,"j"],[660,"b"],[713,"b"],[760,"r"]]),
  level("Switchback", "Read the quick pairs between ramps.", 820, 415, 16, 39, "ice",
    [[58,"r"],[94,"b"],[151,"j"],[196,"i"],[253,"r"],[290,"i"],[341,"b"],[396,"j"],[441,"b"],[500,"b"],[540,"r"],[599,"j"],[640,"i"],[702,"r"],[744,"b"],[788,"i"]]),
  level("White Squall", "The avalanche closes faster here.", 860, 430, 18, 35, "storm",
    [[56,"i"],[96,"r"],[148,"j"],[193,"b"],[251,"i"],[298,"b"],[350,"j"],[396,"i"],[452,"r"],[491,"b"],[548,"j"],[597,"b"],[652,"i"],[697,"r"],[743,"j"],[790,"i"],[830,"b"]]),
  level("Sunset Chute", "Link clean backflips to keep your lead.", 880, 447, 21, 47, "dusk",
    [[55,"b"],[95,"i"],[145,"j"],[193,"b"],[246,"b"],[291,"r"],[341,"j"],[391,"i"],[452,"b"],[494,"i"],[545,"j"],[596,"b"],[653,"r"],[696,"b"],[747,"j"],[795,"i"],[842,"b"]]),
  level("Cold Divide", "Fast snow and little room between hazards.", 910, 460, 23, 49, "ice",
    [[52,"i"],[96,"b"],[145,"j"],[196,"b"],[251,"i"],[293,"b"],[338,"j"],[392,"i"],[450,"b"],[492,"i"],[535,"r"],[587,"j"],[640,"b"],[694,"i"],[737,"b"],[787,"j"],[841,"i"],[880,"b"]]),
  level("Black Diamond", "Four ramps. Make each landing count.", 940, 476, 25, 55, "storm",
    [[51,"b"],[94,"i"],[139,"j"],[191,"b"],[246,"i"],[288,"b"],[333,"r"],[380,"j"],[433,"i"],[492,"b"],[531,"b"],[573,"i"],[622,"j"],[677,"b"],[734,"i"],[777,"b"],[821,"j"],[876,"i"],[914,"b"]]),
  level("Summit Break", "Steep rollers and the fastest avalanche.", 980, 492, 27, 60, "dusk",
    [[50,"b"],[94,"i"],[140,"j"],[198,"b"],[255,"b"],[297,"i"],[343,"j"],[400,"i"],[456,"b"],[494,"i"],[552,"b"],[604,"j"],[658,"i"],[706,"b"],[751,"i"],[795,"j"],[850,"b"],[895,"i"],[939,"b"]]),
];
