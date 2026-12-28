export const VIEW = { width: 390, height: 844 };
export const ECONOMY = {
  rentEvery: 2.4, rentCap: 11, comboWindow: 1.65,
  upgrade: [30, 56, 90], hire: 40, expand: [82, 142],
};
export const PALETTE = {
  ink: '#132529', mortar: '#4e5751', concrete: '#998870', limewash: '#d3b98e',
  brass: '#f3bc6e', cream: '#ffedbe', neon: '#ff9f69', mint: '#a8dfbf',
  roof: '#3d5853', roofEdge: '#73907c', shadow: '#101b21',
};

// Each shop has its own storefront colors, shopkeeper, rent and recruitment line.
export const SHOPS = [
  { name: 'Iron Wok Noodles', sign: '鐵鍋麵', keeper: 'Auntie Mei', trade: 'noodles', color: '#b34f39', light: '#f9875d', base: 6, quip: 'Auntie Mei can pull noodles with one hand and settle a rent dispute with the other.' },
  { name: 'Jade Crane Tea', sign: '玉鶴茶', keeper: 'Uncle Lok', trade: 'tea', color: '#35796e', light: '#73c6a1', base: 5, quip: 'Uncle Lok serves every pot with a perfectly unnecessary bow.' },
  { name: 'Cloud Palm Dojo', sign: '雲掌館', keeper: 'Master Fong', trade: 'dojo', color: '#546689', light: '#b2bcf7', base: 5, quip: 'Master Fong teaches the students to bow before they jump the rent queue.' },
  { name: 'Lucky Hem Tailor', sign: '順記衣', keeper: 'Sifu Lin', trade: 'tailor', color: '#865965', light: '#f3a5b2', base: 5, quip: 'Sifu Lin can hem a jacket in the time it takes a student to land.' },
  { name: 'Paper Moon Goods', sign: '紙月店', keeper: 'Moon', trade: 'paper', color: '#a57537', light: '#f7d47a', base: 7, quip: 'Moon folds a receipt into a tiny crane. Somehow, the audit still balances.' },
  { name: 'Lion Step Society', sign: '醒獅會', keeper: 'Little Bo', trade: 'lion', color: '#a94b4f', light: '#fc9f7d', base: 7, quip: 'Little Bo insists the lion needs its own lease. It now has one.' },
];

export const LEVELS = [
  { name: 'First Light', cash: 70, seconds: 65, target: 400, floors: 2, upgrades: 1, hires: 0, open: 1, theme: '#45685f', intro: 'Auntie Mei’s noodle shop needs a better wok before the breakfast rush.', ending: 'The first rent envelope lands just as Mei lifts the lid on a fresh pot of broth.' },
  { name: 'The Tea Truce', cash: 68, seconds: 66, target: 590, floors: 2, upgrades: 1, hires: 1, open: 1, theme: '#647664', intro: 'Uncle Lok offers tea to both sides of a noisy courtyard dispute.', ending: 'The fighting stops. The arguing about how to steep oolong does not.' },
  { name: 'Footsteps Above', cash: 82, seconds: 68, target: 820, floors: 3, upgrades: 1, hires: 1, open: 2, theme: '#526680', intro: 'Master Fong needs a practice hall before another chair goes through a window.', ending: 'A clean row of shoes outside the dojo tells you the upstairs experiment worked.' },
  { name: 'Rain on Tin', cash: 60, seconds: 69, target: 1000, floors: 3, upgrades: 2, hires: 1, open: 2, theme: '#405174', rain: true, intro: 'A cloudburst sends the whole alley indoors. The tailor knows what to do.', ending: 'The patched awning survives the storm, and Lin gets a line of grateful customers.' },
  { name: 'The Lantern Debt', cash: 80, seconds: 72, target: 1250, floors: 3, upgrades: 2, hires: 2, open: 2, theme: '#835857', intro: 'Moon supplies lanterns on credit. Put the new upstairs shops to work.', ending: 'Moon takes the final payment in coins, plus a complimentary bowl of noodles.' },
  { name: 'Midnight Inspection', cash: 65, seconds: 68, target: 1530, floors: 3, upgrades: 3, hires: 2, open: 2, theme: '#384960', rain: true, intro: 'A by-the-book inspector arrives in the middle of the dinner rush.', ending: 'The inspector stamps the ledger and asks if the night shift serves dumplings.' },
  { name: 'Lion at the Door', cash: 88, seconds: 66, target: 1775, floors: 3, upgrades: 3, hires: 2, open: 2, theme: '#704c58', intro: 'Little Bo’s lion troupe needs a place to rehearse before the festival.', ending: 'The lion dances through the gate and the courtyard applauds from every balcony.' },
  { name: 'A Roof for Everyone', cash: 65, seconds: 74, target: 2000, floors: 3, upgrades: 4, hires: 3, open: 1, theme: '#486d70', intro: 'Three tenants arrive with the same promise of a room. You have one spare key.', ending: 'Every household has an address at last. The pigeon coop is still under negotiation.' },
  { name: 'Festival Rush', cash: 94, seconds: 65, target: 2200, floors: 3, upgrades: 4, hires: 3, open: 2, theme: '#966050', intro: 'The festival crowds are here early. Every shop will have to pull its weight.', ending: 'The vendors sell out, Little Bo takes a bow, and nobody remembers who started the parade.' },
  { name: 'The Last Lease', cash: 90, seconds: 68, target: 2500, floors: 3, upgrades: 5, hires: 4, open: 2, theme: '#876179', intro: 'The old lease expires at midnight. The tenants ask you to sign the new one together.', ending: 'Six signatures fill the new lease. Auntie Mei makes room for yours under a grease stain.' },
];
