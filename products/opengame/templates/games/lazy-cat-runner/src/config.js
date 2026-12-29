export const RUN = {
  laneWidth: 2.55,
  steering: 14,
  opening: 28,
  jumpTime: 0.82,
  jumpHeight: 1.70,
  slideTime: 0.86,
  grace: 1.12,
  hearts: 3,
  comboTime: 2.5,
  fishPoints: 50,
};

export const PALETTES = {
  terrace: { floor: 0xc47c62, seam: 0xedaa84, edge: 0xffd4a1, fog: 0xc6dfde, facades: [0xf7bd8c, 0xf39e8d, 0xffdf9e, 0x8ebfc0] },
  market: { floor: 0x708897, seam: 0xabb8b3, edge: 0xf5bf8e, fog: 0xc5ddd9, facades: [0xffce97, 0x9acac5, 0xe79784, 0xead9ae] },
  garden: { floor: 0xb18b69, seam: 0xdcc5a0, edge: 0xf5d498, fog: 0xc5dfc7, facades: [0xf1c783, 0x8cb7a2, 0xe4a787, 0xe9dab8] },
  golden: { floor: 0xa36d75, seam: 0xdd9a8e, edge: 0xffc294, fog: 0xf2c5ae, facades: [0xffcc8d, 0xd69e99, 0xf4a584, 0xb99bb9] },
};

// Each beat is read left to right. f = fish, h = hurdle, s = slide gate, x = blocked lane.
export const STAGES = [
  { name: 'Sunrise Roofs', theme: 'terrace', speed: 10, gap: 9, beats: '.f. .f. fh. f.. .f. .hf ..f h.. .f. .h. .f. f.. fh. .f.' },
  { name: 'Bakery Lane', theme: 'market', speed: 11, gap: 9, beats: '.f. .s. .f. fs. f.. ..f .hs ..f .f. hfs .f. s.h .f. .f.' },
  { name: 'Laundry Lines', theme: 'terrace', speed: 12, gap: 9, beats: 'f.. fs. .f. hfs ..f .sh ..f x.f .f. .sx .f. fh. sfh f.. f..' },
  { name: 'Lemon Gardens', theme: 'garden', speed: 13, gap: 9, beats: '.f. hfx .f. fxs f.. .s. .f. xfh ..f xsf ..f .f. shs .f. .f.' },
  { name: 'Fish Market', theme: 'market', speed: 14, gap: 9, beats: '..f xhf x.f sfx .f. xhf ..f hs. fsx f.. xfs .f. xsh .f. ..f' },
  { name: 'Chimney Mile', theme: 'terrace', speed: 15, gap: 9, beats: '.f. xhs .f. fxs h.. f.. xfs .f. shx ..f .xf .f. hfx xfx .f. .f.' },
  { name: 'Courtyard Rush', theme: 'garden', speed: 16, gap: 9, beats: 'f.. fsx .f. xfs xsh ..f xhf sxh ..f .fs hfx .f. xfx .f. hsh .f.' },
  { name: 'Golden Avenue', theme: 'golden', speed: 17, gap: 9, beats: '.f. xfx xhx .f. fsx f.. shx .f. xhf ..f xxs ..f xfx .f. hsh .f.' },
  { name: 'Terracotta Sprint', theme: 'terrace', speed: 18, gap: 9, beats: '..f xxf xxs ..f xfx .f. xhx .f. fxx f.. sxx f.. xfx .f. xhs .f. .f.' },
  { name: 'Last Light', theme: 'golden', speed: 19, gap: 9, beats: '.f. xfx xsx .f. xfx fxx hxx f.. xfx .f. xfx xxf xxs ..f xfx xhx .f. .f.' },
];

export const ENDLESS = STAGES.length;
