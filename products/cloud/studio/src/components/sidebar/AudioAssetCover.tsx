import { memo } from "react";
import { useThumbnailLease } from "../../hooks/useThumbnailLease";
import { RemixIcon } from "../../icons/RemixIcons";
import { decimatePeaks } from "../../player/components/audioWaveformPeaks";
import { encodePreviewPath } from "../../player/components/thumbnailUtils";
import { fetchWaveformPeaks } from "../../player/lib/audioWaveformLoader";
import { createThumbnailKey, thumbnailScheduler } from "../../player/lib/thumbnailScheduler";
import { buildProjectApiPath } from "../../utils/projectRouting";

export const AudioAssetCover = memo(function AudioAssetCover({ asset, projectId, sessionEpoch, revision }: {
  asset: string;
  projectId: string;
  sessionEpoch: number;
  revision: number;
}) {
  const url = buildProjectApiPath(projectId, "/waveform/" + encodePreviewPath(asset));
  const scope = { projectId, sessionEpoch, kind: "waveform" as const };
  // Reuse timeline peaks when available. Otherwise request only the small peak file.
  // A missing cover must never trigger full audio decoding or cache a timeline failure.
  const snapshot = useThumbnailLease({
    ...scope,
    key: createThumbnailKey({ kind: "audio-cover", source: url, revision }),
    priority: "overscan",
    load: async signal => {
      const timeline = thumbnailScheduler.getSnapshot({
        ...scope, key: createThumbnailKey({ kind: "waveform", source: "audio:" + url }),
      });
      const peaks = timeline.status === "ready" && timeline.value.kind === "waveform"
        ? timeline.value.peaks
        : await fetchWaveformPeaks(url, signal, "audio");
      const bars = decimatePeaks(peaks, 0, 1, 56);
      return { value: { kind: "waveform", peaks: bars }, weight: bars.length * Float64Array.BYTES_PER_ELEMENT };
    },
  });
  if (snapshot.status !== "ready" || snapshot.value.kind !== "waveform" || !snapshot.value.peaks.length) {
    return <RemixIcon name="music-2-line" size={24} />;
  }
  const path = snapshot.value.peaks.map((peak, i) => {
    const height = Math.max(0.5, Math.min(1, peak) * 20);
    return "M" + (i * 2.5 + 1.25) + " " + (21 - height) + "v" + (2 * height);
  }).join("");
  return (
    <svg className="motion-asset-wave" viewBox="0 0 140 42" aria-hidden="true">
      <path d={path} stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
});
