export const PAGE_SIZE = 4;
export const JUDGING_SECONDS = .85;
export const STORAGE_SLOT = 'sweet-princess-showcase-v2';

export const CATEGORIES = [
  { id: 'hair', label: 'Hair', shapes: ['Ribbon bob', 'Silk fall', 'Twin tails', 'Rose bun', 'Waterfall', 'Halo braid', 'Star pony', 'Petal crop'] },
  { id: 'dress', label: 'Gowns', shapes: ['Petal ballgown', 'Velvet column', 'Shell mermaid', 'Sugar tutu', 'Pearl cascade', 'Star cape', 'Bloom bell', 'Tea dress'] },
  { id: 'shoes', label: 'Shoes', shapes: ['Satin bows', 'Court heels', 'Glass slippers', 'Cloud flats', 'Pearl straps', 'Star boots', 'Garden pumps', 'Tea loafers'] },
  { id: 'accessory', label: 'Jewels', shapes: ['Silk ribbon', 'Gold diadem', 'Shell pin', 'Candy bow', 'Pearl tiara', 'Crescent comb', 'Flower clip', 'Velvet beret'] },
];

const styles = ['Romantic', 'Regal', 'Dreamy', 'Playful', 'Regal', 'Dreamy', 'Romantic', 'Playful'];

const swatches = [
  ['Rose', 'Pink', '#f7a8c8', '#822f64', '#ffe7f2'],
  ['Iris', 'Lilac', '#bfa4fb', '#59408c', '#f5e9ff'],
  ['Lagoon', 'Blue', '#88cbe9', '#315b98', '#e4fbff'],
  ['Custard', 'Gold', '#f6ca82', '#965340', '#fff4cb'],
  ['Mint', 'Green', '#8cdac5', '#2e736d', '#e3fff2'],
  ['Shell', 'Pearl', '#eedce6', '#836583', '#fff7f4'],
  ['Sorbet', 'Pink', '#fc9db2', '#952851', '#fff0e5'],
  ['Orchid', 'Lilac', '#d092d9', '#722f78', '#fff0ff'],
  ['Rain', 'Blue', '#91b3ec', '#394582', '#eef5ff'],
  ['Honey', 'Gold', '#dea24d', '#744230', '#fff2bd'],
  ['Jade', 'Green', '#5ab899', '#275752', '#ddf8e1'],
  ['Opal', 'Pearl', '#d7ddeb', '#646683', '#fffcf3'],
  ['Nectar', 'Pink', '#e97daa', '#773259', '#ffd9e1'],
  ['Wisteria', 'Lilac', '#a992d6', '#4d366f', '#f5dfff'],
  ['Glacier', 'Blue', '#9cdaea', '#4f77a2', '#f2ffff'],
  ['Peach', 'Gold', '#ffba91', '#965047', '#ffebcf'],
  ['Celadon', 'Green', '#a2c98f', '#476a57', '#f4f8d4'],
  ['Meringue', 'Pearl', '#efe3ce', '#876b71', '#fff9e4'],
  ['Peony', 'Pink', '#f2c1d7', '#a45779', '#ffeff5'],
  ['Plum', 'Lilac', '#a473ad', '#472544', '#f3c6fa'],
  ['Twilight', 'Blue', '#7396d2', '#323a72', '#dcf1ff'],
  ['Amber', 'Gold', '#d99259', '#7b4148', '#ffe2a7'],
  ['Fern', 'Green', '#8db389', '#395850', '#e6f8dc'],
  ['Dove', 'Pearl', '#c8bdcc', '#61546f', '#f9eff5'],
  ['Berry', 'Pink', '#bd5982', '#552846', '#f3a9c4'],
  ['Thistle', 'Lilac', '#d9bcea', '#75568c', '#fff2ff'],
  ['Dew', 'Blue', '#9fd7dc', '#3a7085', '#e7fffa'],
  ['Toffee', 'Gold', '#be8057', '#6e3e39', '#f8d4ae'],
  ['Sage', 'Green', '#9ebba7', '#4f6967', '#e7f6da'],
  ['Ivory', 'Pearl', '#f0e1df', '#8c758c', '#fff8ef'],
];

export const WARDROBE = Object.fromEntries(CATEGORIES.map(({ id, shapes }, category) => {
  const colorCount = id === 'hair' ? swatches.length : 12;
  const items = Array.from({ length: shapes.length * colorCount }, (_, index) => {
    const shape = index % shapes.length;
    const dye = Math.floor(index / shapes.length);
    const [color, family, base, shadow, light] = swatches[(dye + shape + category * 2) % colorCount];
    return { index, shape, color, family, base, shadow, light, style: styles[shape], name: shapes[shape] };
  });
  return [id, items];
}));

// A runway names its winning style and its accepted color families.
export const LEVELS = [
  { name: 'Petal Promenade', style: 'Romantic', colors: ['Pink', 'Pearl'], target: 52, sky: '#ed97bc', dark: '#5b447d' },
  { name: 'Candy Carousel', style: 'Playful', colors: ['Pink', 'Gold'], target: 57, sky: '#efa4b4', dark: '#864779' },
  { name: 'Seaglass Soirée', style: 'Dreamy', colors: ['Blue', 'Green'], target: 62, sky: '#a9e8dd', dark: '#3f6187' },
  { name: 'The Pearl Court', style: 'Regal', colors: ['Pearl', 'Gold'], target: 66, sky: '#ffe0b6', dark: '#735184' },
  { name: 'Iris Afterglow', style: 'Romantic', colors: ['Lilac', 'Pink'], target: 70, sky: '#dfa4df', dark: '#57417d' },
  { name: 'The Gilded Parade', style: 'Playful', colors: ['Gold', 'Green'], target: 74, sky: '#f5cb92', dark: '#775680' },
  { name: 'Moonwater Waltz', style: 'Dreamy', colors: ['Blue', 'Lilac'], target: 79, sky: '#adbaf3', dark: '#423c78' },
  { name: 'Crown of Roses', style: 'Regal', colors: ['Pink', 'Pearl'], target: 84, sky: '#f5a6b8', dark: '#693d6c' },
  { name: 'The Emerald Oath', style: 'Regal', colors: ['Green', 'Gold'], target: 90, sky: '#ade0b9', dark: '#375770' },
  { name: 'Midnight Finale', style: 'Dreamy', colors: ['Lilac', 'Pearl'], target: 96, sky: '#a793e0', dark: '#363065' },
];

export const POSES = [
  { skin: '#ffd8c4', shade: '#d38185', eyes: '#5a3b86' },
  { skin: '#d99b7d', shade: '#a15365', eyes: '#4d386b' },
  { skin: '#a66a55', shade: '#753d55', eyes: '#264666' },
  { skin: '#ffe5d5', shade: '#d9949d', eyes: '#37687a' },
];
