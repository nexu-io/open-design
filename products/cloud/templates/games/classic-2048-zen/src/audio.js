// A two-part pluck with a short wooden attack and a soft resonant tail.
const PENTATONIC = [0, 2, 4, 7, 9];

export class ZenAudio {
  constructor(muted) {
    this.muted = muted;
    this.context = null;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.value = muted ? 0 : 1;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.connect(this.context.destination);
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  pluck(note, delay, gain, duration = 0.32) {
    if (this.muted || this.context?.state !== 'running') return;
    const ctx = this.context;
    const time = ctx.currentTime + delay;
    const frequency = 440 * 2 ** ((note - 69) / 12);
    for (const partial of [{ ratio: 1, gain, duration }, { ratio: 2.01, gain: gain * 0.24, duration: duration * 0.33 }]) {
      const osc = ctx.createOscillator();
      const envelope = ctx.createGain();
      osc.type = partial.ratio === 1 ? 'sine' : 'triangle';
      osc.frequency.value = frequency * partial.ratio;
      envelope.gain.setValueAtTime(0.0001, time);
      envelope.gain.exponentialRampToValueAtTime(partial.gain, time + 0.012);
      envelope.gain.exponentialRampToValueAtTime(0.0001, time + partial.duration);
      osc.connect(envelope).connect(this.master);
      osc.start(time);
      osc.stop(time + partial.duration + 0.01);
    }
  }

  start() {
    [55, 62, 67].forEach((note, i) => this.pluck(note, i * 0.065, 0.055));
  }

  move(direction, merges, combo) {
    if (!merges.length) {
      this.pluck({ left: 48, right: 55, up: 57, down: 50 }[direction], 0, 0.035, 0.13);
      return;
    }
    merges.forEach(({ value }, i) => {
      const step = Math.max(0, Math.log2(value) - 2);
      const note = 60 + PENTATONIC[step % 5] + Math.min(1, Math.floor(step / 5)) * 12;
      this.pluck(note, 0.08 + i * 0.039, 0.105);
      this.pluck(note + 7, 0.125 + i * 0.039, 0.057 + Math.min(combo, 5) * 0.003);
    });
  }

  finish(result) {
    const notes = result === 'win' ? [60, 64, 67, 74, 79] : [62, 57, 55];
    notes.forEach((note, index) => this.pluck(note, 0.18 + index * 0.085, 0.065, 0.44));
  }
}
