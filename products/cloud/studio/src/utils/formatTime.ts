export function formatTime(time: number): string {
  if (!Number.isFinite(time) || time < 0) return "00:00";
  const mins = Math.floor(time / 60);
  const secs = Math.floor(time % 60);
  // Zero-pad minutes as well as seconds so every readout is a stable-width
  // MM:SS (e.g. "00:44", not "0:44"). Minutes past 99 keep their extra digits
  // ("120:00"); an hours-style H:MM:SS grouping is applied by callers that need
  // it (see formatTimelineTickLabel), never here.
  return `${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
}
