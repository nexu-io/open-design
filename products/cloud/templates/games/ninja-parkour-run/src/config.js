export const RULES = Object.freeze({
  laneWidth: 1.55,
  roofWidth: 5.55,
  gravity: 22,
  jumpSpeed: 8.9,
  airJumpSpeed: 8.6,
  coyoteTime: 0.10,
  jumpBuffer: 0.13,
  dashTime: 0.33,
  dashCooldown: 0.94,
  dashBoost: 8,
  throwCooldown: 0.3,
  starSpeed: 31,
  fallLimit: -4.5,
});

// Each roof specifies its length, the gap after it, then distance/lane/object marks.
// Lanes are -1, 0, 1. Objects are jade (j), spikes (s), sentry (n), and dodge bolt (b).
export const STAGES = [
  { name: 'Lantern Quarter', speed: 8.8, tint: 0x869bff, roofs: [
    [23, 2.8, '7/0/j 11/0/j 16/0/s 18/-1/j'],
    [19, 3.4, '4/0/j 8/1/j 12/0/n 16/0/j'],
    [20, 3.9, '4/-1/j 8/-1/j 11/0/s 14/1/j'],
    [19, 0, '4/0/j 8/0/n 13/0/j'],
  ] },
  { name: 'Crimson Eaves', speed: 9.2, tint: 0xbb8fdc, roofs: [
    [21, 3.3, '6/0/j 10/1/j 13/0/s 17/1/n'],
    [20, 4.4, '4/1/j 8/0/n 12/-1/j 15/1/s'],
    [16, 3.9, '3/0/j 7/1/b 11/0/s'],
    [21, 0, '5/0/n 10/-1/j 14/-1/j'],
  ] },
  { name: 'Silent Market', speed: 9.6, tint: 0x78b6d9, roofs: [
    [23, 3.7, '6/-1/j 10/0/n 14/-1/s 14/0/s 18/1/j'],
    [19, 4.8, '4/0/b 8/1/j 12/1/n 15/0/j'],
    [22, 5.2, '5/-1/j 9/0/b 13/-1/s 17/0/s'],
    [22, 0, '6/1/n 10/0/j 14/1/j'],
  ] },
  { name: 'Paper Moon', speed: 10, tint: 0xb79cff, roofs: [
    [20, 4.5, '6/0/j 10/-1/n 13/0/b 16/1/j'],
    [16, 5.5, '4/1/j 8/-1/s 8/0/s 12/1/n'],
    [19, 4.1, '4/0/j 7/-1/b 11/0/s 15/-1/j'],
    [17, 4.9, '3/1/j 7/1/n 12/0/b'],
    [16, 0, '4/0/j 8/-1/j 11/0/n'],
  ] },
  { name: 'Bell Tower', speed: 10.4, tint: 0x97abed, roofs: [
    [23, 5.8, '7/0/j 10/0/n 13/-1/b 17/0/s 20/1/j'],
    [17, 4.2, '4/1/s 7/0/j 11/-1/n'],
    [20, 6, '4/-1/j 8/0/b 12/0/s 12/1/s 16/-1/j'],
    [16, 4.4, '4/-1/n 8/0/j 12/1/b'],
    [18, 0, '5/0/s 8/1/j 12/1/n'],
  ] },
  { name: 'Storm Crossing', speed: 10.8, tint: 0x79c4ea, roofs: [
    [22, 5, '7/0/j 11/0/b 15/1/n 18/-1/j'],
    [15, 6.7, '4/-1/b 7/0/s 10/1/j'],
    [18, 5.6, '4/1/n 8/-1/j 12/0/b 14/1/s'],
    [16, 6.5, '4/0/j 7/-1/s 7/0/s 11/1/n'],
    [21, 0, '5/0/b 10/-1/j 14/-1/n'],
  ] },
  { name: 'Ash District', speed: 11.2, tint: 0xd397b5, roofs: [
    [21, 6.7, '6/0/j 10/0/n 14/-1/s 14/1/s 17/0/b'],
    [19, 6.9, '4/0/j 7/0/s 7/1/s 11/-1/n 15/1/j'],
    [15, 5.5, '4/0/b 8/-1/n 11/1/j'],
    [18, 7.3, '4/1/j 8/1/b 11/-1/s 11/0/s 15/1/n'],
    [19, 0, '4/0/b 8/0/j 12/-1/n'],
  ] },
  { name: 'Frozen Pagoda', speed: 11.6, tint: 0x92d7f4, roofs: [
    [22, 7.2, '7/0/j 10/-1/b 13/1/n 17/0/s'],
    [16, 6.1, '4/-1/j 7/-1/s 7/1/s 11/0/n'],
    [18, 7.7, '4/0/b 7/1/j 10/0/s 14/1/n'],
    [14, 6.6, '4/-1/n 7/0/b 10/1/j'],
    [18, 7.4, '4/1/b 8/0/n 12/-1/j 14/1/s'],
    [18, 0, '4/0/j 7/0/s 11/1/n'],
  ] },
  { name: 'Midnight Keep', speed: 12, tint: 0xad96f6, roofs: [
    [21, 7.3, '6/0/j 10/0/b 13/1/n 16/-1/s 16/0/s'],
    [17, 8.1, '4/1/j 7/1/s 10/-1/n 13/0/b'],
    [15, 7, '4/1/b 8/0/s 11/-1/j'],
    [18, 8.4, '4/-1/j 7/-1/n 11/0/b 14/1/s'],
    [16, 7.6, '4/0/n 7/0/s 7/1/s 12/-1/b'],
    [20, 0, '4/0/j 8/0/n 12/1/j 15/-1/s'],
  ] },
  { name: 'Last Light Citadel', speed: 12.5, tint: 0xf1a0c1, roofs: [
    [23, 8.2, '6/0/j 10/0/n 13/-1/b 16/1/s 16/0/s 19/-1/j'],
    [16, 8.6, '4/-1/n 7/-1/s 7/1/s 11/0/b'],
    [17, 8, '4/0/j 7/1/b 10/0/n 14/-1/s'],
    [16, 9, '4/1/n 7/0/s 7/-1/s 11/1/b'],
    [18, 8.5, '4/1/j 7/1/s 7/0/s 11/-1/n 14/-1/b'],
    [22, 0, '4/0/j 7/0/b 11/1/n 15/-1/n'],
  ] },
];

export const PALETTE = {
  sky: 0x121a32, fog: 0x242a46, roof: 0x34445d, glaze: 0x576d82,
  stone: 0x252539, timber: 0x542e3c, bronze: 0xd99858, ember: 0xff8060,
  jade: 0x72fae0, cloth: 0x202b48, armor: 0x354a6e, scarf: 0xfb594e,
};
