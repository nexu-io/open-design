// Shared showcase code reads these collections even though only Game is mounted.
// Keep the audio attachment helpers independent of Motion's sample soundtracks.
export { deterministicWaveform, resampleWaveform } from "../../../../../studio/src/motion/waveform";

const empty = Object.freeze([]);
// Game has no Motion scene, media tray or template playback controller.
export const motionCards = empty;
export const motionBrief = () => null;
export const aestheticsTemplate = null;
export const MotionMediaPicker = () => null;
export const isMotionMedia = () => false;
export const TemplateIdentity = () => null;
export const prepareTemplateSearchIndex = () => empty;
export const rankTemplateSearch = () => empty;
export const useTemplatePlaybackStore = () => null;
export const useTemplatePlaybackActive = () => false;
export const cinemaTemplates = empty;
export const motionSkills = empty;
export const skillCategories = empty;
export const groupBrandSeries = () => empty;
export const rankDiscoverySeries = () => empty;
export const gptImageStory = { cases: empty };
export const seedanceStory = { cases: empty };
export const sceneExamples = {
  "text-to-image": empty, "image-edit": empty, "remove-background": empty,
  relight: empty, "image-blend": empty, "video-camera-control": empty,
  "video-multi-shot": empty, music: empty, speech: empty,
};
