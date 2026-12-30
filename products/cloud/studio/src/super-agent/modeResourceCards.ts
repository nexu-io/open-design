import { cinemaTemplates, type CinemaTemplate } from '../motion/cinemaTemplates';
import { gptImageStory, seedanceStory } from '../motion/exploreModelStories';
import lunarRef from '../motion/scene-art/apollo-11.webp';
import speakerRoomRef from '../motion/scene-art/speaker-room.webp';
import speakerStudioRef from '../motion/scene-art/speaker-studio.webp';
import { sceneExamples } from '../motion/sceneShowcase';
import type { SuperAgentModeId } from '../../../shared/super-agent';
import type { ModeComposerOptions } from './ModeComposerControls';

export type CuratedReferenceImage = {
  url: string;
  filename: string;
  title: string;
  fallbackUrl?: string;
};

export type CuratedShowcaseCard = {
  id: string;
  title: string;
  subtitle: string[];
  seconds?: number;
  cinemaTemplate?: CinemaTemplate;
  videoScene?: 'video-camera-control' | 'video-multi-shot';
  poster: string;
  posterPosition?: string;
  prompt: string;
  optionsPatch?: Partial<ModeComposerOptions>;
  referenceImage?: CuratedReferenceImage;
};

export function buildImageCardsByCategory(category: string, isZh: boolean): CuratedShowcaseCard[] {
  const gpt: CuratedShowcaseCard[] = gptImageStory.cases.map((item, idx) => {
    const isEdit = item.destination.scene.id === 'image-edit';
    return {
      id: `gpt-${idx}`,
      title: item.example.title,
      subtitle: ['GPT Image 2.6', 'Image'],
      poster: item.example.poster,
      posterPosition: item.example.posterPosition,
      prompt: item.example.prompt,
      optionsPatch: {
        imageScene: isEdit ? 'image-edit' : 'text-to-image',
        imageModelId: 'gpt-image-2.6-flare',
        imageParams: {},
      },
      ...(isEdit
        ? {
            referenceImage: {
              url: speakerStudioRef,
              filename: 'speaker-studio.webp',
              title: 'Speaker studio reference',
            },
          }
        : {}),
    };
  });
  const t2i: CuratedShowcaseCard[] = sceneExamples['text-to-image'].map((ex, idx) => ({
    id: `t2i-${idx}`,
    title: ex.title,
    subtitle: ['Text to image'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'text-to-image' },
  }));
  const edit: CuratedShowcaseCard[] = sceneExamples['image-edit'].map((ex, idx) => ({
    id: `edit-${idx}`,
    title: ex.title,
    subtitle: ['Image editing'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'image-edit' },
    referenceImage: {
      url: speakerStudioRef,
      filename: 'speaker-studio.webp',
      title: 'Speaker studio reference',
    },
  }));
  const bg: CuratedShowcaseCard[] = sceneExamples['remove-background'].map((ex, idx) => ({
    id: `bg-${idx}`,
    title: ex.title,
    subtitle: ['Remove background'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'remove-background' },
    referenceImage: {
      url: speakerStudioRef,
      filename: 'speaker-studio.webp',
      title: 'Speaker studio reference',
    },
  }));
  const relight: CuratedShowcaseCard[] = sceneExamples.relight.map((ex, idx) => ({
    id: `relight-${idx}`,
    title: ex.title,
    subtitle: ['Relight'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'relight' },
    referenceImage: {
      url: speakerRoomRef,
      filename: 'speaker-room.webp',
      title: 'Speaker room reference',
    },
  }));
  const blend: CuratedShowcaseCard[] = sceneExamples['image-blend'].map((ex, idx) => ({
    id: `image-blend-${idx}`,
    title: ex.title,
    subtitle: ['Image blend'],
    poster: ex.poster,
    posterPosition: ex.posterPosition,
    prompt: ex.prompt,
    optionsPatch: { imageScene: 'image-blend' },
    referenceImage: {
      url: lunarRef,
      filename: 'apollo-11.webp',
      title: 'Astronaut reference',
    },
  }));

  const cinemaStills: CuratedShowcaseCard[] = [
    ...cinemaTemplates
      .filter(tpl => tpl.scene !== 'image-to-video')
      .map(tpl => {
        const copy = isZh ? tpl.zh : tpl.en;
        return {
          id: `still-cinema-${tpl.id}`,
          title: copy.title,
          subtitle: ['Cinema still', 'Visual reference'],
          poster: tpl.poster,
          prompt: copy.prompt,
          optionsPatch: { imageScene: 'text-to-image' as const },
        };
      }),
    ...seedanceStory.cases
      .filter(item => item.destination.scene.id !== 'image-to-video')
      .map((item, idx) => ({
        id: `still-seedance-${idx}`,
        title: item.example.title,
        subtitle: ['Key visual', 'Art direction'],
        poster: item.example.poster,
        posterPosition: item.example.posterPosition,
        prompt: item.example.prompt,
        optionsPatch: { imageScene: 'text-to-image' as const },
      })),
  ];

  if (category === 'gpt-image') return gpt;
  if (category === 'text-to-image') return t2i;
  if (category === 'image-edit') return edit;
  if (category === 'remove-background') return bg;
  if (category === 'image-blend') return blend;
  if (category === 'relight') return relight;

  const seenTitles = new Set<string>();
  const seenPosters = new Set<string>();
  const primary: CuratedShowcaseCard[] = [];
  const secondary: CuratedShowcaseCard[] = [];
  for (const item of [...gpt, ...t2i, ...edit, ...bg, ...blend, ...relight, ...cinemaStills]) {
    if (seenTitles.has(item.title)) continue;
    seenTitles.add(item.title);
    if (item.poster && !seenPosters.has(item.poster)) {
      seenPosters.add(item.poster);
      primary.push(item);
    } else {
      secondary.push(item);
    }
  }
  return [...primary, ...secondary];
}

export function buildCinemaCardsByCategory(
  category: string,
  isZh: boolean,
  modeId?: SuperAgentModeId,
): CuratedShowcaseCard[] {
  const videoOptionsPatch: Partial<ModeComposerOptions> | undefined = modeId === 'motion'
    ? { motionEngine: 'video-model' }
    : modeId === 'media'
      ? { mediaSubMode: 'video' }
      : undefined;
  const cinema: CuratedShowcaseCard[] = cinemaTemplates.map(tpl => {
    const copy = isZh ? tpl.zh : tpl.en;
    const referenceImage: CuratedReferenceImage | undefined = tpl.scene === 'image-to-video'
      ? (tpl.id === 'interior-first-frame'
          ? { url: speakerRoomRef, filename: 'speaker-room.webp', title: 'Interior first frame' }
          : { url: tpl.poster, filename: `${tpl.id}.webp`, title: copy.title, fallbackUrl: speakerStudioRef })
      : undefined;
    return {
      id: `cinema-${tpl.id}`,
      title: copy.title,
      subtitle: [tpl.model.name, tpl.aspect],
      seconds: tpl.duration,
      cinemaTemplate: tpl,
      poster: tpl.poster,
      prompt: copy.prompt,
      optionsPatch: { ...videoOptionsPatch, videoModelId: tpl.model.id, videoParams: {} },
      ...(referenceImage ? { referenceImage } : {}),
    };
  });
  const seedance: CuratedShowcaseCard[] = seedanceStory.cases.map((item, idx) => {
    const referenceImage: CuratedReferenceImage | undefined = item.destination.scene.id === 'image-to-video'
      ? {
          url: item.example.poster,
          filename: 'product-first-frame.webp',
          title: item.example.title,
          fallbackUrl: speakerStudioRef,
        }
      : undefined;
    return {
      id: `seedance-${idx}`,
      title: item.example.title,
      subtitle: ['Seedance 2.5', 'Video'],
      poster: item.example.poster,
      posterPosition: item.example.posterPosition,
      prompt: item.example.prompt,
      optionsPatch: { ...videoOptionsPatch, videoModelId: 'hub:seedance-2-5', videoParams: {} },
      ...(referenceImage ? { referenceImage } : {}),
    };
  });
  const videoScenes: CuratedShowcaseCard[] = (['video-camera-control', 'video-multi-shot'] as const).flatMap(sceneKey =>
    sceneExamples[sceneKey].map((ex, idx) => ({
      id: `${sceneKey}-${idx}`,
      videoScene: sceneKey,
      title: ex.title,
      subtitle: [sceneKey === 'video-camera-control' ? 'Camera control' : 'Multi-shot'],
      poster: ex.poster,
      posterPosition: ex.posterPosition,
      prompt: ex.prompt,
      ...(videoOptionsPatch ? { optionsPatch: videoOptionsPatch } : {}),
    })),
  );
  const music: CuratedShowcaseCard[] = sceneExamples.music.map((ex, idx) => ({
    id: `audio-${idx}`,
    title: ex.title,
    subtitle: ex.model ? [ex.kind ?? 'Audio', ex.model] : [ex.kind ?? 'Audio'],
    seconds: ex.seconds,
    poster: ex.poster,
    prompt: ex.prompt,
    optionsPatch: {
      audioType: ex.kind === 'Sound effect' ? 'sfx' : 'music',
      audioModelId: ex.modelId ?? 'auto',
      audioParams: {},
    },
  }));
  const speech: CuratedShowcaseCard[] = sceneExamples.speech.map((ex, idx) => ({
    id: `speech-${idx}`,
    title: ex.title,
    subtitle: ['Text to speech'],
    poster: ex.poster,
    prompt: ex.prompt,
    optionsPatch: {
      audioType: 'voiceover',
      audioModelId: 'auto',
    },
  }));
  const audio: CuratedShowcaseCard[] = [...music, ...speech];

  const dedupe = (list: CuratedShowcaseCard[]) => {
    const seenTitles = new Set<string>();
    const seenPosters = new Set<string>();
    const primary: CuratedShowcaseCard[] = [];
    const secondary: CuratedShowcaseCard[] = [];
    for (const item of list) {
      if (seenTitles.has(item.title)) continue;
      seenTitles.add(item.title);
      if (item.poster && !seenPosters.has(item.poster)) {
        seenPosters.add(item.poster);
        primary.push(item);
      } else {
        secondary.push(item);
      }
    }
    return [...primary, ...secondary];
  };

  if (category === 'all-media') return dedupe([...cinema, ...seedance, ...videoScenes]);
  if (category === 'ai-video') return dedupe([...cinema, ...seedance, ...videoScenes]);
  if (category === 'cinema') return cinema;
  if (category === 'seedance') return seedance;
  if (category === 'video-scenes') return videoScenes;
  if (category === 'all-audio' || category === 'audio') return dedupe(audio);
  if (category === 'music') return dedupe(music);
  if (category === 'speech') return dedupe(speech);
  return dedupe([...cinema, ...seedance, ...videoScenes]);
}
