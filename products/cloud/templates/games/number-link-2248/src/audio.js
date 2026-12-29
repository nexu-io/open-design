// Glass pips follow a pentatonic scale. Longer chains add a soft wooden bass note.
const SCALE = [0, 2, 4, 7, 9];

export class LinkAudio {
  constructor(muted) {
    this.muted = muted;
    this.context = null;
  }

  unlock() {
    if (this.muted || !window.AudioContext) return;
    this.context ??= new AudioContext();
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(hz, at, duration, volume, type = 'sine', endHz = hz) {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(hz, at);
    voice.frequency.exponentialRampToValueAtTime(endHz, at + duration);
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.009);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    voice.connect(envelope).connect(ctx.destination);
    voice.start(at);
    voice.stop(at + duration);
  }

  link(length, reverse = false) {
    if (this.muted || this.context?.state !== 'running') return;
    const i = Math.min(length - 1, 12);
    const hz = 392 * 2 ** ((SCALE[i % SCALE.length] + 12 * Math.floor(i / SCALE.length)) / 12);
    const at = this.context.currentTime;
    this.tone(hz, at, 0.14, 0.095, 'sine', reverse ? hz * 0.81 : hz);
    if (!reverse) this.tone(hz * 2.01, at, 0.07, 0.019);
  }

  merge(value, length) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    const root = 196 * 2 ** ((Math.log2(value) % 5) / 12);
    this.tone(root * 0.5, at, 0.23, length >= 4 ? 0.16 : 0.09, 'triangle', root * 0.41);
    [1, 1.5, 2].forEach((ratio, i) => this.tone(root * ratio, at + i * 0.055, 0.36, 0.075));
  }

  result(win) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    const notes = win ? [392, 494, 587, 784] : [330, 294, 262];
    notes.forEach((hz, i) => this.tone(hz, at + i * 0.09, 0.27, 0.072, 'triangle'));
  }
}
