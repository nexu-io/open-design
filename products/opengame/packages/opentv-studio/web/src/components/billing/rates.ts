// Reference estimates from the approved mockup. Never use for settlement.
const durationSeconds = 10;
export const seedance26 = {
  name: 'Seedance 2.6', slug: 'dreamina-seedance-2-6', icon: 'seedance',
  unit: 'clip',
  settings: [{
    label: `1080p · ${durationSeconds}s · 16:9 · 24 fps · no video input`,
    durationSeconds, micros: 602640 * durationSeconds,
  }],
};

const featured = [
  {
    name: 'GPT-6.3 Astra Codex', slug: 'gpt-6-3-astra', icon: 'openai',
    unit: 'request',
    settings: [
      { label: 'Text reasoning', micros: null },
    ],
  },
  seedance26,
  {
    name: 'Seedance 2.5', slug: 'doubao-seedance-2-5-260628', icon: 'seedance',
    unit: 'clip',
    settings: [
      { label: '720p · 5s · reference video', micros: 691200 },
    ],
  },
  {
    name: 'MAGI-2', slug: 'magi-2', icon: 'magi',
    unit: 'clip',
    // Go MAGI-2: $0.048/s without video input. Reference-video jobs have a different rate.
    settings: [5, 4].map(seconds => ({
      label: `1080p · ${seconds}s · native audio · no video input`,
      durationSeconds: seconds, micros: 48_000 * seconds,
    })),
  },
  {
    name: 'HappyWan', slug: 'happywan', icon: 'happywan',
    unit: 'clip',
    settings: [
      { label: '720p · 5s minimum', micros: 412565 },
      { label: '480p · 5s minimum', micros: 206280 },
      { label: '1080p · 5s minimum', micros: 825125 },
    ],
  },
  {
    name: 'Kling 4.5', slug: 'kling-4-5-preview', icon: 'kling',
    unit: 'clip',
    settings: [
      { label: '480p · 5s', micros: 278000 },
      { label: '1080p · 5s', micros: 1041500 },
    ],
  },
  {
    name: 'Nano Banana 3', slug: 'nano-banana-3', icon: 'nano',
    unit: 'image',
    settings: [
      { label: '1K · generation or edit', micros: 33600 },
      { label: '2K · generation or edit', micros: 50400 },
      { label: '4K · generation or edit', micros: 113000 },
      { label: '8K · generation or edit', micros: 340200 },
    ],
  },
  {
    name: 'GPT Image 2.6', slug: 'gpt-image-2-6-flare', icon: 'openai',
    unit: 'image',
    settings: [
      { label: '1K · medium · generate', micros: 14536 },
      { label: '1K · medium · edit', micros: 40136 },
      { label: '1K · low · generate', micros: 8704 },
      { label: '1K · low · edit', micros: 34304 },
      { label: '1K · high · generate', micros: 46144 },
      { label: '1K · high · edit', micros: 71744 },
    ],
  },
  {
    name: 'Seedream 5.5', slug: 'seedream-5-5', icon: 'seedance',
    unit: 'image',
    settings: [
      { label: '1K · 1:1', micros: 20000 },
      { label: '2K · 1:1', micros: 35000 },
    ],
  },
];

// Public Go reference prices, not a list of account entitlements.
// The signed-in media catalog uses opendesign:<id>, different from AtlasCloud.
const more = [
  ['Seedance 2.5 Flash', 'doubao-seedance-2-5-flash-261115', 'seedance', 'clip', '720p · 5s · no video input', 756000],
  ['Seedance 2.0', 'doubao-seedance-2-0-260128', 'seedance', 'clip', '720p · 5s · no video input', 756000],
  ['Wan 2.7', 'wan-2-7', 'happywan', 'clip', '720p · 5s', 500000],
  ['GPT Image 2.6 Sunburst', 'gpt-image-2-6-sunburst', 'openai', 'image', '1K · medium · generate', 14536],
  ['GPT Image 2.0', 'gpt-image-2', 'openai', 'image', '1K · medium · generate', 56000],
  ['Nano Banana 2', 'nano-banana-2', 'nano', 'image', '1K · generation or edit', 80000],
  ['Nano Banana 2 Lite', 'nano-banana-2-lite', 'nano', 'image', '1K', 42000],
  ['Seedream 5.0', 'seedream-5', 'seedance', 'image', '2K', 35000],
  ['Seedream 5.0 Flash', 'seedream-5-0-flash', 'seedance', 'image', '2K', 18000],
  ['Seedream 5.0 Pro', 'seedream-5-0-pro', 'seedance', 'image', '1K · ≤ 2.36 MP', 67500],
] as const;

export const rates = [
  ...featured.map(m => ({ ...m, featured: true })),
  ...more.map(([name, slug, icon, unit, label, micros]) =>
    ({ name, slug, icon, unit, settings: [{ label, micros }], featured: false })),
];
