export type RemakeCastSource = 'upload' | 'generated' | 'library';

export type RemakeLibraryKind = 'character' | 'image' | 'prop' | 'scene';

export interface RemakeSample {
  id: string;
  title: string;
  titleEn: string;
  subtitle: string;
  subtitleEn: string;
  aspectRatio: '9:16' | '16:9';
  durationSec: number;
  coverUrl: string;
  videoUrl: string;
  previewCompareUrl?: string;
  defaultActorHint: string;
  defaultStoryPremise: string;
}

export interface RemakeLibraryItem {
  id: string;
  kind: RemakeLibraryKind;
  name: string;
  source: 'asset' | 'user' | 'official';
  imageUrl: string | null;
  prompt: string;
  projectId?: string;
  assetId?: string;
  materialId?: string;
}

export interface RemakeCastMember {
  id: string;
  name: string;
  description: string;
  photoUrl: string | null;
  source: RemakeCastSource;
  libraryItemId?: string;
  createdAt: string;
}

export interface RemakeCapabilities {
  urlDownloadSupported: boolean;
  ytDlpAvailable: boolean;
  ytDlpAutoSetup?: boolean;
  faceDetectionAvailable: boolean;
  maxUploadMb: number;
  maxDurationSec: number;
  maxShots: number;
  defaultVideoConcurrency: number;
  ttsAvailable: boolean;
  textRewriteAvailable: boolean;
  imageModel: string;
  videoModel: string;
  audioModel: string;
}

export const ADAPT_BEAT_STAGES = ['hook', 'setup', 'escalation', 'twist', 'climax', 'cliffhanger', 'resolution'] as const;
export type AdaptBeatStage = typeof ADAPT_BEAT_STAGES[number];

export interface AdaptCharacter {
  id: string;
  name: string;
  archetype: string;
  appearance: string;
  motivation: string;
  arc: string;
  portraitFrameIndex?: number;
}

export interface AdaptRelationship {
  from: string;
  to: string;
  label: string;
  tension: string;
}

export interface AdaptBeat {
  index: number;
  timeRange: string;
  durationSec: number;
  stage: AdaptBeatStage;
  summary: string;
  camera: string;
  emotion: string;
  keyLine?: string;
  frameUrl?: string;
}

export interface AdaptSuggestion {
  id: string;
  title: string;
  genreTag: string;
  hookPitch: string;
  characterShifts: string[];
  keptStructure: string;
  visualStyle: string;
  recommendedKind: 'short-drama' | 'comic-drama';
  recommendedVideoModel: string;
}

export interface AdaptAnalysis {
  directorAvailable?: boolean;
  id: string;
  sourceKind: 'url' | 'upload' | 'sample' | 'story';
  sourceTitle: string;
  sourceLabel?: string;
  sourceUrl?: string;
  sourceFingerprint?: string;
  evidence?: {
    version: number;
    ranges: { startSec: number; endSec: number }[];
    selectionReason?: string;
    adaptationFocus?: string;
    coverageMode?: 'video' | 'chapters' | 'frames';
    audioFallback?: 'unavailable' | 'failed' | 'no-track' | 'timeout' | 'incomplete' | 'truncated';
    sourceDurationSec: number;
    frameCount: number;
    captionCount: number;
    videoReader?: string;
    audioSent: boolean;
    reviewCount: number;
  };
  aspectRatio: '9:16' | '16:9' | '1:1';
  durationSec?: number;
  modelUsed: string;
  logline: string;
  viralFormula: {
    openingHook: string;
    coreConflict: string;
    turningPoint: string;
    pacingNote: string;
  };
  characters: AdaptCharacter[];
  relationships: AdaptRelationship[];
  beats: AdaptBeat[];
  suggestions: AdaptSuggestion[];
  contactSheetUrl?: string;
  createdAt: string;
}

export interface AdaptedCharacterSpec {
  id: string;
  name: string;
  role: string;
  sourceCharacterName?: string;
  description: string;
  visualPrompt: string;
  voiceStyle: string;
  libraryItemId?: string;
  photoUrl?: string;
}

export interface AdaptedSceneSpec {
  id: string;
  name: string;
  description: string;
  visualPrompt: string;
}

export interface AdaptedShotSpec {
  joinedDurations?: number[];
  handoff?: 'continue' | 'reverse' | 'reset';
  lines?: import('./scene-dialogue.ts').SceneLine[];
  index: number;
  title: string;
  sceneId: string;
  characterIds: string[];
  durationSec: number;
  stage?: AdaptBeatStage;
  tensionScore?: number;
  camera: string;
  visualPrompt: string;
  motionPrompt: string;
  /** Optional direction for the boundary between this shot and the next. */
  cutToNext?: {
    kind: 'action' | 'reaction';
    leadOut: string;
    nextFrame: string;
    match: string;
  };
  dialogue: string;
  speakerName?: string;
}

export interface AdaptDraft {
  directorStatus?: 'revised' | 'approved' | 'unavailable' | 'rejected' | 'unchanged';
  videoModelMode?: 'auto' | 'fixed';
  analysisId: string;
  runId?: string;
  revision?: number;
  suggestionId?: string;
  suggestionSnapshot?: AdaptSuggestion;
  genreTag: string;
  visualStyle: string;
  recommendedKind: 'short-drama' | 'comic-drama';
  recommendedVideoModel: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  adaptedTitle: string;
  logline: string;
  modelUsed: string;
  /** First-draft review only. Later user edits aren't automatically reviewed. */
  initialReviewReason?: 'truncated' | 'timeout' | 'malformed' | 'provider' | 'timing' | 'evidence' | 'structure' | 'continuity';
  initialReviewShot?: number;
  initialReview?: 'passed' | 'revised' | 'invalid' | 'unavailable';
  characters: AdaptedCharacterSpec[];
  scenes: AdaptedSceneSpec[];
  shots: AdaptedShotSpec[];
  createdAt?: string;
  updatedAt?: string;
}

export interface AdaptWorkflowResult {
  videoModelMode?: 'auto' | 'fixed';
  autoFilmReview?: boolean;
  autoRetake?: boolean;
  directVideo?: boolean;
  runId?: string;
  imageModel?: string;
  videoModel?: string;
  audioModel?: string;
  audioSyncMode?: 'native' | 'tts';
  burnSubtitles?: boolean;
  projectId: string;
  canvasId: string;
  workspacePath: string;
  storyboardPath: string;
  adaptedTitle: string;
  logline: string;
  modelUsed: string;
  nodeCount: number;
  edgeCount: number;
  lockedCastCount: number;
  characters: AdaptedCharacterSpec[];
  scenes: AdaptedSceneSpec[];
  shots: (AdaptedShotSpec & { requestedDurationSec?: number })[];
  agentBrief: string;
}

export interface AdaptRunSummary {
  runId: string;
  adaptedTitle: string;
  genreTag: string;
  suggestionId?: string;
  stage: 'drafted' | 'ready';
  shotCount: number;
  projectId?: string;
  canvasId?: string;
  createdAt: string;
  updatedAt: string;
}

export type FilmReviewFailure = 'timeline' | 'media' | 'size' | 'model' | 'credits' | 'invalid' | 'timeout';

export interface AdaptSessionSummary {
  analysisId: string;
  sourceTitle: string;
  sourceKind: 'url' | 'upload' | 'sample' | 'story';
  sourceLabel?: string;
  sourceUrl?: string;
  aspectRatio: '9:16' | '16:9' | '1:1';
  coverUrl?: string;
  adaptedTitle?: string;
  stage: 'analyzed' | 'drafted' | 'ready';
  runCount: number;
  latestRunId?: string;
  projectId?: string;
  canvasId?: string;
  shotCount?: number;
  updatedAt: string;
}

export interface AdaptSessionDetail {
  analysis: AdaptAnalysis;
  draft: AdaptDraft | null;
  workflow: AdaptWorkflowResult | null;
  runs: AdaptRunSummary[];
  activeRunId: string | null;
}

export interface AdaptLookupResult {
  match: AdaptSessionSummary | null;
}
