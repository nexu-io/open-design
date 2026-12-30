export interface StreamCopyProbeMeta {
  readonly width: number;
  readonly height: number;
  readonly hasAudio: boolean;
  readonly videoCodec?: string;
  readonly pixFmt?: string;
  readonly audioCodec?: string;
  readonly audioSampleRate?: string;
  readonly audioChannels?: number;
}

export function canStreamCopyConcat(probed: readonly StreamCopyProbeMeta[]): boolean {
  if (probed.length < 2) return false;
  const first = probed[0];
  if (!first?.videoCodec) return false;
  return probed.every(
    (m) =>
      m.width === first.width &&
      m.height === first.height &&
      m.videoCodec === first.videoCodec &&
      m.pixFmt === first.pixFmt &&
      m.hasAudio === first.hasAudio &&
      (!first.hasAudio ||
        (m.audioCodec === first.audioCodec &&
          m.audioSampleRate === first.audioSampleRate &&
          m.audioChannels === first.audioChannels)),
  );
}
