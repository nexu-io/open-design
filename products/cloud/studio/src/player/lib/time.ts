export const STUDIO_PREVIEW_FPS = 30;

export const clampToDuration = (time: number, duration: number) =>
  Math.max(0, duration > 0 ? Math.min(duration, time) : time);

export { formatTime } from "../../utils/formatTime";

export function secondsToFrame(time: number, fps: number): number {
  if (!Number.isFinite(time) || time <= 0) return 0;
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return Math.round(time * fps);
}

export function frameToSeconds(frame: number, fps: number): number {
  if (!Number.isFinite(frame) || frame <= 0) return 0;
  if (!Number.isFinite(fps) || fps <= 0) return 0;
  return frame / fps;
}

export function stepFrameTime(time: number, deltaFrames: number, fps: number): number {
  const currentFrame = secondsToFrame(time, fps);
  const nextFrame = Math.max(0, currentFrame + deltaFrames);
  return frameToSeconds(nextFrame, fps);
}

export function formatFrameTime(time: number, duration: number, fps: number): string {
  const currentFrame = secondsToFrame(time, fps);
  const totalFrames = secondsToFrame(duration, fps);
  return `${currentFrame}f / ${totalFrames}f`;
}
