export const VIEW = { width: 390, height: 694 };
export const RULES = {
  traySize: 7,
  tileSize: 54,
  tileGap: 52,
  pointsPerMatch: 100,
  comboSeconds: 5,
  undos: 2,
  hints: 2,
};
export const TRAY = { x: 24, y: 574, gap: 49, size: 45 };
export const BACKGROUND = "./assets/bg.jpg";
export const STORAGE_SLOT = "garden-makeover-match.v2";

export const COLORS = {
  ink: "#253e2d", jade: "#315741", cream: "#fff6da", gold: "#ffdb77",
  mist: "#c2dec1", shade: "#102f27",
};
export const TILES = [
  { name: "Wildflower", shades: ["#ffbdd0", "#d95380", "#96344c"] },
  { name: "Fern", shades: ["#c3ee83", "#5baa45", "#2c693a"] },
  { name: "Tangerine", shades: ["#ffe090", "#f39b37", "#bd532b"] },
  { name: "Watering can", shades: ["#a5ebec", "#50a9bc", "#27677d"] },
  { name: "Toadstool", shades: ["#ffb4a0", "#f06657", "#aa3c42"] },
  { name: "Butterfly", shades: ["#e2bdfc", "#a676dc", "#6e479a"] },
  { name: "Strawberry", shades: ["#ffa8a8", "#e84c65", "#a52f51"] },
  { name: "Bumblebee", shades: ["#fff4a7", "#f8c750", "#93622f"] },
  { name: "Garden boots", shades: ["#c1dbfc", "#719cd8", "#3e588e"] },
  { name: "Seed packet", shades: ["#fff3a5", "#d6ab54", "#82612b"] },
];

export const RENOVATIONS = [
  { name: "Petal Beds", cost: 3, description: "Plant ribbons of pink and ivory along the path." },
  { name: "Lily Fountain", cost: 7, description: "Bring running water back to the courtyard." },
  { name: "Glasshouse", cost: 12, description: "Glaze the old frame and fill it with green." },
  { name: "Lantern Walk", cost: 19, description: "Line the garden path with warm lantern light." },
  { name: "Rose Arbor", cost: 26, description: "Train climbing roses around the garden gate." },
];

// Each layer is a centered footprint. Spaces are open ground and # marks a tile.
export const LEVELS = [
  { name: "The Gate", types: 4, seed: 72, layers: [
    [" #### ", "######", " #### "], [" ## ", "####", " ## "], ["##"],
  ] },
  { name: "Herb Steps", types: 5, seed: 821, layers: [
    [" ### ", "#####", "#####", " ### "], [" ## ", "####", "####", " ## "], ["###", "###", " ##"],
  ] },
  { name: "Orchard Walk", types: 5, seed: 531, layers: [
    ["##  ##", "######", "######", "##  ##"], [" ## ", "####", "####", "####", " ## "], ["# #", "###", "# #", " ##"],
  ] },
  { name: "Lily Court", types: 6, seed: 154, layers: [
    [" #### ", "######", "##  ##", "######", " #### "], ["##  ##", " #### ", " #### ", "##  ##"], [" ## ", "####", " ## "], [" #", "##"],
  ] },
  { name: "The Potting Shed", types: 7, seed: 987, layers: [
    ["####  ", "##### ", "######", " #####", "  ####"], ["#####", "## ##", " ### ", "## ##", "#####"], [" ## ", "####", "####", " ## "], ["##", "# "],
  ] },
  { name: "Wisteria Terrace", types: 7, seed: 480, layers: [
    [" #### ", "######", "######", "######", " #### "], ["# # #", "#####", "#####", "#####", "# # #"], [" ## ", " ###", "### ", " ## "], ["###", "###", "###"],
  ] },
  { name: "The Glasshouse", types: 8, seed: 213, layers: [
    ["######", "##  ##", "######", "##  ##", "######"], [" ### ", "#####", "## ##", "#####", " ### "], ["####", "####", "####", "####"], [" ##", "###", "## "], ["###", "###"],
  ] },
  { name: "The Fernery", types: 8, seed: 802, layers: [
    ["##  ##", "######", "######", "######", "##  ##"], ["#####", "# # #", "#####", "# # #", "#####"], ["#  #", " ## ", "####", " ## ", "#  #"], ["###", "###", "###"], ["##", "##"],
  ] },
  { name: "Lantern Court", types: 9, seed: 48, layers: [
    ["######", "######", "##  ##", "######", "######"], ["#####", "#####", "## ##", "#####", "#####"], ["####", "#  #", "####", "#  #", "####"], ["###", " # ", "###"], ["# #", "###", "# #", " ##"],
  ] },
  { name: "Rose Arbor", types: 10, seed: 904, layers: [
    ["######", "######", "######", "######", "######"], ["#####", "#####", "#####", "#####", "#####"], ["####", "####", "#  #", "####", "####"], ["###", "###", "###"], ["## ", "###", " ##", " ##", "  #", "#  "],
  ] },
];

export function starPath(ctx, x, y, radius) {
  ctx.beginPath();
  for (let point = 0; point < 10; point++) {
    const a = point * Math.PI / 5 - Math.PI / 2;
    const r = radius * (point % 2 ? .46 : 1);
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}
