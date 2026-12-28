import { getFileVisualKind } from '../../utils/composerFiles.ts';
import { isScript } from './homeAdapt.ts';
import { storyLimits, validateVideo } from '../remake/adapt-input.ts';
import type { AdaptationTarget } from '../../router/paths.ts';
import type { SuperAgentHandoffPayload } from './superAgentHandoff.ts';

export interface AdaptationIntent {
  target?: AdaptationTarget;
  list?: boolean;
  introduction: string;
  multipleVideos: string;
  invalidVideo: string;
  uploadError: string;
  scriptLabel: string;
  invalidSource: string;
}

export function isSourceVideo(file: File): boolean {
  return getFileVisualKind(file.name, file.type) === 'video';
}

// Upload only the source video to TV. Other materials remain ordinary chat attachments.
export async function prepareAdaptation(
  intent: AdaptationIntent,
  prompt: string,
  files: File[],
  upload: (file: File) => Promise<{ blobSha256: string }>,
) {
  const videos = files.filter(isSourceVideo);
  if (videos.length > 1) throw new Error(intent.multipleVideos);
  // Keep opaque identifiers out of the visible user message.
  const adaptation: NonNullable<SuperAgentHandoffPayload['adaptation']> = { ...intent.target };
  if (intent.list) adaptation.list = true;
  const source = videos[0];
  const scripts = files.filter(isScript);
  if (/https?:\/\//i.test(prompt) || (intent.target && source)) {
    throw new Error(intent.invalidSource);
  }
  // Only a primary script is inlined. Notes alongside a video stay attachments.
  const script = !intent.target && !source ? scripts[0] : undefined;
  let scriptBody: string | undefined;
  if (script) {
    if (scripts.length !== 1 || script.size > 1024 * 1024) throw new Error(intent.invalidSource);
    const story = (await script.text()).trim();
    if (story.length < storyLimits.min || story.length > storyLimits.max) throw new Error(intent.invalidSource);
    scriptBody = [intent.scriptLabel, story].join('\n');
  }
  if (source) {
    if (validateVideo(source)) throw new Error(intent.invalidVideo);
    const { blobSha256 } = await upload(source);
    if (!/^[a-f0-9]{64}$/.test(blobSha256)) throw new Error(intent.uploadError);
    adaptation.blobSha256 = blobSha256;
  }
  return {
    prompt: [intent.introduction, prompt.trim(), scriptBody].filter(Boolean).join('\n'),
    files: files.filter(file => file !== source && file !== script),
    ...(source || intent.target || intent.list ? { adaptation } : {}),
  };
}
