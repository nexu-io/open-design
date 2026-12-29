/** Deterministic musical silhouette for saved audio assets without decoding every file upfront. */
export function deterministicWaveform(seed: string, barCount = 44): number[] {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bars: number[] = [];
  for (let i = 0; i < barCount; i++) {
    hash ^= hash << 13;
    hash ^= hash >>> 17;
    hash ^= hash << 5;
    const norm = ((hash >>> 0) % 1000) / 1000;
    const pos = i / Math.max(1, barCount - 1);
    const edge = Math.sin(Math.PI * Math.min(1, Math.max(0.08, pos)));
    const swell = 0.65 + 0.35 * Math.sin(pos * Math.PI * 3.5 + (seed.charCodeAt(0) % 5));
    const height = Math.round(14 + (0.28 + norm * 0.72) * edge * swell * 82);
    bars.push(Math.max(12, Math.min(96, height)));
  }
  return bars;
}

/** Resample a waveform envelope smoothly to any target bar count (supports both downsampling and upsampling). */
export function resampleWaveform(waveform: readonly number[], targetBars: number): number[] {
  if (!waveform.length || targetBars <= 0) return [];
  if (waveform.length === targetBars) return [...waveform];
  if (waveform.length < targetBars) {
    const output: number[] = [];
    const last = waveform.length - 1;
    for (let i = 0; i < targetBars; i++) {
      const pos = targetBars > 1 ? (i * last) / (targetBars - 1) : 0;
      const lo = Math.floor(pos);
      const hi = Math.min(last, lo + 1);
      const t = pos - lo;
      output.push(Math.max(6, Math.round(waveform[lo] * (1 - t) + waveform[hi] * t)));
    }
    return output;
  }
  const step = waveform.length / targetBars;
  const output: number[] = [];
  for (let i = 0; i < targetBars; i++) {
    const start = Math.floor(i * step);
    const end = Math.max(start + 1, Math.floor((i + 1) * step));
    let sum = 0;
    let peak = 0;
    for (let j = start; j < end && j < waveform.length; j++) {
      sum += waveform[j];
      if (waveform[j] > peak) peak = waveform[j];
    }
    const avg = sum / (end - start);
    output.push(Math.max(6, Math.round(avg * 0.7 + peak * 0.3)));
  }
  return output;
}
