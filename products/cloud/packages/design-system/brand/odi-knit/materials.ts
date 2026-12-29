import original from './knit.webp';
import gummy from './materials/gummy.webp';
import frosted from './materials/frosted.webp';
import knit from './materials/lilac.webp';
import foil from './materials/foil.webp';
import liquid from './materials/liquid.webp';
import fur from './materials/fur.webp';

// The six finishes share the same head and eye tracks. Only the surface changes.
export const odiMaterials = {
  original: { texture: original, base: '#7fe446' },
  gummy: { texture: gummy, base: '#ff9020' },
  frosted: { texture: frosted, base: '#5177be' },
  knit: { texture: knit, base: '#b299cf' },
  foil: { texture: foil, base: '#9c9c9c' },
  liquid: { texture: liquid, base: '#595959' },
  fur: { texture: fur, base: '#f6bd1e' },
};

export type OdiMaterial = keyof typeof odiMaterials;
