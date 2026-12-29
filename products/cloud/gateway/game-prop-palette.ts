import { gamePropPalettes } from '../shared/game-prop-palettes.ts';
import { ToolInputError } from '../shared/tool-input-error.ts';

/** Bake the chosen colors into the bundled GLB so every loader sees the same palette. */
export function applyPropPalette(glb: Buffer, palette: unknown): Buffer {
  if (typeof palette !== 'string' || !Object.hasOwn(gamePropPalettes, palette)) {
    throw new ToolInputError('Unknown built-in prop palette', 'palette', 'invalid_enum');
  }
  const colors = gamePropPalettes[palette as keyof typeof gamePropPalettes];
  if (!colors) return glb;
  const jsonEnd = 20 + glb.readUInt32LE(12);
  const document = JSON.parse(glb.toString('utf8', 20, jsonEnd));
  for (const material of document.materials) {
    if (!Object.hasOwn(colors, material.name)) continue;
    const color = colors[material.name as keyof typeof colors];
    const rgb = [16, 8, 0].map(shift => {
      const srgb = ((color >> shift) & 255) / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    });
    const pbr = material.pbrMetallicRoughness ??= {};
    pbr.baseColorFactor = [...rgb, pbr.baseColorFactor?.[3] ?? 1];
    if (material.name === 'emissive') material.emissiveFactor = rgb;
  }
  const json = Buffer.from(JSON.stringify(document));
  const padded = Buffer.alloc(Math.ceil(json.length / 4) * 4, 0x20);
  json.copy(padded);
  const result = Buffer.concat([glb.subarray(0, 20), padded, glb.subarray(jsonEnd)]);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(padded.length, 12);
  return result;
}
