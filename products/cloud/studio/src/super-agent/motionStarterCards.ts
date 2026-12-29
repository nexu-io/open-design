import { motionStarterProjects } from '../../../shared/motion-starter-projects.ts';
import briefs from './motionBriefs.json' with { type: 'json' };
import type { StudioPromptStarter } from './studioPromptStarters';

export type MotionScene = 'explain' | 'social' | 'launch' | 'logo' | 'type';
export const aestheticsTemplate = { kind: 'motion-template', id: 'motion-46f34492-8ba1-4ba5-ac6e-4b4a13c80373', title: 'Aesthetics' } as const;

type MotionCard = Omit<StudioPromptStarter, 'label' | 'hint' | 'prompt'> & {
  motionScene: MotionScene;
  projectTemplate: { kind: 'motion-template'; id: keyof typeof briefs; title: string };
};
type Example = {
  scene: MotionScene;
  id: keyof typeof briefs;
  catalog?: { duration: number; fps: 24 | 25 | 30 | 60; aspect?: '4:5'; video: string; poster: string };
};

export function motionBrief(id: keyof typeof briefs, t: (message: string) => string) {
  const { label, hint, prompt } = briefs[id];
  return { label: t(label), hint: t(hint), prompt: t(prompt) };
}

const projects = [
  ...motionStarterProjects,
  { id: 'decision-tree', title: 'Decision Tree', duration: 10 },
  { id: 'nyt-graph', title: 'NYT Graph', duration: 15 },
];

// Back to front, all three stills come from the same portrait preview.
function filmFrames(media: string): [string, string, string] {
  return [media + '-1.jpg', media + '-2.jpg', media + '.jpg'];
}

function example({ scene, id, catalog }: Example): MotionCard {
  const project = catalog ?? projects.find((item) => item.id === id);
  if (!project) throw new Error('Missing Motion starter: ' + id);
  const portrait = scene === 'social';
  const media = '/motion-starters/' + id;
  const duration = project.duration;
  return {
    id: 'motion-' + id,
    motionScene: scene,
    projectTemplate: { kind: 'motion-template', id, title: briefs[id].title },
    filmFrames: portrait ? filmFrames(media) : undefined,
    coverUrl: catalog?.poster ?? media + '.jpg',
    preview: { video: catalog?.video ?? media + '.mp4', aspect: portrait ? 'portrait' : catalog?.aspect ?? 'landscape' },
    motionOptions: {
      motionEngine: 'motion',
      motionAspect: portrait ? '9:16' : catalog?.aspect ?? '16:9',
      motionDuration: `${duration}s`,
      motionFps: `${catalog?.fps ?? 30}fps`,
      motionStyle: scene === 'type' ? 'kinetic' : scene === 'logo' ? 'minimal' : 'product',
    },
  };
}

export const motionCards: MotionCard[] = [
  example({
    scene: 'explain',
    id: 'motion-664184d9-593e-4984-b473-701248b69cfe',
    catalog: {
      duration: 42.97,
      fps: 30,
      video: 'https://r.open-design.ai/files/7bb522dcf5f636429c0988573e15ebe8ff0c65b4d954e4b47abd9679913fc512',
      poster: '/motion-starters/bolt-skills.webp',
    },
  }),
  example({
    scene: 'explain',
    id: 'starter-audio',
  }),
  example({
    scene: 'explain',
    id: 'starter-serum',
  }),
  example({
    scene: 'explain',
    id: 'decision-tree',
  }),
  example({
    scene: 'social',
    id: 'starter-cash-app',
    catalog: {
      duration: 12,
      fps: 30,
      video: 'https://r.open-design.ai/files/8ec233de3ccd5515b74e9e145b2d65a25c8cf49ce93d1c54a32e684b6a94fef2',
      poster: '/motion-starters/starter-cash-app.jpg',
    },
  }),
  {
    id: 'motion-featured-reel',
    motionScene: 'social',
    projectTemplate: { kind: 'motion-template', id: 'starter-dive', title: 'Wave Dive Club' },
    coverUrl: '/motion-starters/starter-dive.jpg',
    filmFrames: filmFrames('/motion-starters/starter-dive'),
    preview: { video: '/editor-assets/motion-social-reel.mp4', aspect: 'portrait' },
    motionOptions: { motionEngine: 'motion', motionAspect: '9:16', motionDuration: '12s', motionFps: '30fps', motionStyle: 'kinetic' },
  },
  example({
    scene: 'social',
    id: 'starter-wallet',
  }),
  example({
    scene: 'social',
    id: 'starter-slides',
  }),
  {
    id: 'motion-featured-launch',
    motionScene: 'launch',
    projectTemplate: {
      kind: 'motion-template',
      id: 'motion-d8eea6d9-b25b-4727-823d-d102070ea694',
      title: briefs['motion-d8eea6d9-b25b-4727-823d-d102070ea694'].title,
    },
    preview: {
      video: 'https://r.open-design.ai/files/e33f62926a154934565bb2e94201b3bd067476b17275900bfd450e6cfa349484',
      aspect: 'landscape',
    },
    motionOptions: {
      motionEngine: 'motion',
      motionAspect: '16:9',
      motionDuration: '47.2s',
      motionFps: '30fps',
      motionStyle: 'product',
    },
    coverUrl: '/motion-starters/hyperos.webp',
  },
  example({
    scene: 'launch',
    id: 'motion-f6f244d1-c549-4081-8a5d-f0e1e3660044',
    catalog: {
      duration: 61,
      fps: 30,
      video: 'https://r.open-design.ai/files/82cada1c091bda4b6e5d82284dc956df7857acaabaff600ccad14854a4b53361',
      poster: '/motion-starters/glean.webp',
    },
  }),
  example({
    scene: 'launch',
    id: 'motion-b31d078a-4e5e-461e-8b43-3101ee0a2f93',
    catalog: {
      duration: 103.53,
      fps: 30,
      video: 'https://r.open-design.ai/files/91203186458d57604f8cdab7d3d1c89a94286a6e5e7c487833a6436b3044ded5',
      poster: '/motion-starters/no-code.webp',
    },
  }),
  example({
    scene: 'launch',
    id: 'motion-0ad92fd0-b2fb-4885-957c-b71152df15fd',
    catalog: {
      duration: 24.02,
      fps: 60,
      video: 'https://r.open-design.ai/files/ee7a7dacc9ed4fdb4f14b4537a015b896a02d7d585cb2dc5a020c43654ee7218',
      poster: '/motion-starters/dia.webp',
    },
  }),
  example({
    scene: 'logo',
    id: 'motion-d3b9d255-d01d-4f27-a62e-6b68189721a1',
    catalog: {
      duration: 8,
      fps: 30,
      video: 'https://r.open-design.ai/files/8a3c76257e369383ab48a6c4a4b309c04f62dbcdcdb819539051ee7e7109a1d1',
      poster: '/motion-starters/slack.webp',
    },
  }),
  example({
    scene: 'logo',
    id: 'motion-dbb8ef9c-613d-4725-9328-a0c3700baa9e',
    catalog: {
      duration: 3.87,
      fps: 30,
      video: 'https://r.open-design.ai/files/82812625f09a43e3aaaad487bba7d26f38f8c6500d0b66572a5f571c77ec709b',
      poster: '/motion-starters/prism.webp',
    },
  }),
  example({
    scene: 'logo',
    id: 'motion-0dbe4710-8f5a-4cd2-9f05-530371fa899d',
    catalog: {
      duration: 4.625,
      fps: 24,
      video: 'https://r.open-design.ai/files/b9be09b4c13d15b4a2138ebc5da606460ecb0d60139c0b26e85e596d40e58528',
      poster: '/motion-starters/plaster.webp',
    },
  }),
  example({
    scene: 'logo',
    id: 'motion-68d80741-c336-41ca-848e-7e6103e021e6',
    catalog: {
      duration: 10.27,
      fps: 30,
      aspect: '4:5',
      video: 'https://r.open-design.ai/files/c760b04fcf65655c3c81dd85470708619e1873dfbc2353db84495b77a8a019e4',
      poster: '/motion-starters/icon-morph.webp',
    },
  }),
  example({
    scene: 'type',
    id: 'motion-d4b9bf2f-fae1-4311-b063-ca942de2254a',
    catalog: {
      duration: 30,
      fps: 30,
      video: 'https://r.open-design.ai/files/67c9fa093076dcfa7073dbf29318a58b675321563c23feec0a12cca18894278a',
      poster: '/motion-starters/framer-skills.webp',
    },
  }),
  example({
    scene: 'type',
    id: 'motion-cfd6f6b6-2f3f-4e53-957d-1e87cfebe777',
    catalog: {
      duration: 15.18,
      fps: 24,
      video: 'https://r.open-design.ai/files/c9eedb6b83b863b2e7c9efd7dd4139831271a32fe98e15cd1ac5e186ec90f614',
      poster: '/motion-starters/tidal.webp',
    },
  }),
  example({
    scene: 'type',
    id: 'motion-9b6da843-20d6-40cc-994e-8e1d38561b5c',
    catalog: {
      duration: 3.52,
      fps: 60,
      aspect: '4:5',
      video: 'https://r.open-design.ai/files/4adfba61d495d4bb8381ee0e0b918c00102c9c2d07e2e2853705d889d61b500e',
      poster: '/motion-starters/type-layout.webp',
    },
  }),
  example({
    scene: 'type',
    id: 'nyt-graph',
  }),
];
