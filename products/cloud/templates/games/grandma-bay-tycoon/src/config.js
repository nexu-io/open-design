export const WORLD = { width: 390, height: 448 };
export const PLOTS = [
  { x: 95, y: 258, crop: 'mango' },
  { x: 179, y: 274, crop: 'coconut' },
  { x: 114, y: 321, crop: 'coconut' },
  { x: 204, y: 338, crop: 'mango' },
];
export const ACTION_POINTS = { fish: { x: 315, y: 336 }, cook: { x: 228, y: 184 }, decorate: { x: 296, y: 247 }, deliver: { x: 177, y: 402 } };
export const ECONOMY = { fishTime: 4, decorCost: 4, startingCoins: 2, comboWindow: 18, maxDecor: 3 };
export const GOODS = {
  mango: { name: 'Mango', time: 3.3, color: '#ffa54d' },
  coconut: { name: 'Coconut', time: 4.4, color: '#91af5d' },
  fish: { name: 'Catch', color: '#63c8d9' },
  bowl: { name: 'Sunshine bowl', short: 'Bowl', needs: { mango: 1, fish: 1 }, time: 2.4, color: '#ffbc73' },
  stew: { name: 'Coconut stew', short: 'Stew', needs: { coconut: 1, fish: 1 }, time: 3.4, color: '#f0d59b' },
  feast: { name: 'Bay platter', short: 'Platter', needs: { mango: 1, coconut: 1, fish: 1 }, time: 4, color: '#ffa78c' },
};
export const RECIPES = ['bowl', 'stew', 'feast'];
export const DECOR = ['Welcome bench', 'Hibiscus pots', 'Festival lanterns'];
export const VILLAGERS = {
  lina: { name: 'Lina', role: 'Ferry captain', skin: '#c48061', hair: '#352e35', shirt: '#e97c73' },
  tio: { name: 'Uncle Teo', role: 'Net maker', skin: '#a86950', hair: '#e3ded2', shirt: '#669891' },
  mei: { name: 'Mei', role: 'Island baker', skin: '#e2a380', hair: '#443134', shirt: '#c57fa0' },
  ari: { name: 'Ari', role: 'Shell collector', skin: '#b97b56', hair: '#51362e', shirt: '#deae56' },
  nana: { name: 'Grandma', role: 'Keeper of the bay', skin: '#c88b6a', hair: '#fff2da', shirt: '#779754' },
};
const order = (who, note, needs, pay = 4) => ({ who, note, needs, pay });

export const STAGES = [
  { title: 'A Little Homecoming', time: 66, plots: 2, decor: 0, story: 'Grandma left the gate open. The ferry is already on its way.', orders: [
    order('lina', 'A ripe mango for the last ferry ride.', { mango: 1 }),
    order('nana', 'Let’s share our first meal on the porch.', { bowl: 1 }),
  ] },
  { title: 'The Old Jetty', time: 72, plots: 2, decor: 1, story: 'A familiar boat noses up to the old fishing dock.', orders: [
    order('tio', 'Save me the freshest catch.', { fish: 2 }),
    order('lina', 'A coconut to cool down after the crossing.', { coconut: 1, mango: 1 }),
  ] },
  { title: 'Porchlight Supper', time: 76, plots: 3, decor: 1, story: 'The smell of supper drifts past the harbor wall.', orders: [
    order('mei', 'Coconut stew, just like Grandma makes.', { stew: 1 }),
    order('ari', 'I promised my sister some mangoes.', { mango: 2 }),
    order('nana', 'A bowl for the neighbor who fixed our gate.', { bowl: 1 }),
  ] },
  { title: 'Market Morning', time: 82, plots: 3, decor: 1, story: 'The market is back. Someone is tuning a guitar.', orders: [
    order('lina', 'A bowl and a mango before the noon ferry.', { bowl: 1, mango: 1 }),
    order('tio', 'Two fish for the market stall.', { fish: 2 }),
    order('mei', 'A stew and a coconut for my next batch.', { stew: 1, coconut: 1 }),
  ] },
  { title: 'The Long Table', time: 86, plots: 4, decor: 2, story: 'Neighbors carry extra chairs down to the water.', orders: [
    order('nana', 'The bay platter belongs in the middle of the table.', { feast: 1 }),
    order('ari', 'Something warm after a morning in the surf.', { bowl: 1, stew: 1 }),
    order('tio', 'Three coconuts for everyone to share.', { coconut: 3 }),
  ] },
  { title: 'First Ferry In', time: 94, plots: 4, decor: 2, story: 'Visitors arrive with sun hats and empty picnic baskets.', orders: [
    order('lina', 'I need two bowls for passengers.', { bowl: 2 }),
    order('mei', 'Set aside two mangoes and a stew for me.', { mango: 2, stew: 1 }),
    order('ari', 'A platter for the visitors at the pier.', { feast: 1 }),
  ] },
  { title: 'A Seat by the Sea', time: 99, plots: 4, decor: 2, story: 'Someone has painted a new sign for the village.', orders: [
    order('tio', 'Two stews for the crew after their shift.', { stew: 2 }),
    order('mei', 'A platter and a mango for the new guests.', { feast: 1, mango: 1 }),
    order('lina', 'A bowl and a catch for the evening ferry.', { bowl: 1, fish: 1 }),
    order('ari', 'Two coconuts for the walk home.', { coconut: 2 }),
  ] },
  { title: 'Lantern Tide', time: 104, plots: 4, decor: 3, story: 'The first lanterns go up as the tide rolls in.', orders: [
    order('ari', 'Two sunshine bowls for the lantern crew.', { bowl: 2 }),
    order('tio', 'A coconut stew and a fish for the grill.', { stew: 1, fish: 1 }),
    order('mei', 'Two platters for the garden table.', { feast: 2 }),
    order('nana', 'Three mangoes for a lantern-lit dessert.', { mango: 3 }),
  ] },
  { title: 'The Island Reunion', time: 113, plots: 4, decor: 3, story: 'The ferry brings faces Grandma hasn’t seen in years.', orders: [
    order('lina', 'A platter and a stew for the people just off the boat.', { feast: 1, stew: 1 }),
    order('mei', 'Two bowls and a coconut for the dessert table.', { bowl: 2, coconut: 1 }),
    order('tio', 'Three catches for the neighbors manning the grill.', { fish: 3 }),
    order('ari', 'A platter and two mangoes for my family.', { feast: 1, mango: 2 }),
  ] },
  { title: 'Grandma’s Jubilee', time: 125, plots: 4, decor: 3, story: 'Tonight, every table in the bay has a place set.', orders: [
    order('nana', 'Let’s start with two platters for our oldest friends.', { feast: 2 }),
    order('mei', 'Two stews and two mangoes for the bakery table.', { stew: 2, mango: 2 }),
    order('lina', 'Two sunshine bowls for the returning crew.', { bowl: 2 }),
    order('tio', 'Two catches and two coconuts for the fire pit.', { fish: 2, coconut: 2 }),
    order('ari', 'One last platter for Grandma herself.', { feast: 1 }),
  ] },
];

export const PALETTE = {
  ink: '#173d40', cream: '#fff2d6', gold: '#ffd174', leaf: '#96d66e',
  sea: '#238f9b', foam: '#d3fff3', coral: '#fb8c76', soil: '#92523b',
};
