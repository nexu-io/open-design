import { CLASSES, ENEMIES, ITEMS } from './config.js';

function load(file) {
  const image = new Image();
  image.src = new URL(`../assets/${file}`, import.meta.url);
  return image;
}

export function loadArt() {
  const background = load('bg.jpg');
  const keys = [...Object.keys(CLASSES), ...Object.keys(ENEMIES).filter(key => !ENEMIES[key].art),
    ...Object.keys(ITEMS).filter(key => key !== 'tile')];
  const sprites = Object.fromEntries(keys.map(key => [key, load(`${key}.webp`)]));

  function sprite(ctx, key, x, y, size, alignment = 0.5, heightBased = false) {
    const image = sprites[key];
    if (!image?.naturalWidth) return false;
    const scale = size / (heightBased ? image.naturalHeight : Math.max(image.naturalWidth, image.naturalHeight));
    const width = image.naturalWidth * scale;
    const height = image.naturalHeight * scale;
    ctx.drawImage(image, x - width / 2, y - height * alignment, width, height);
    return true;
  }

  return { background, sprite };
}
