const MELODY = [72, null, 76, 79, 81, null, 79, null, 74, null, 77, 81, 76, null, 72, null];
const ROOTS = [48, 45, 50, 43];
const POP_NOTES = [55, 69, 76, 59, 62, 81, 65, 74];
const CUES = {
  start: [60, 67, 74],
  rotate: [82, 86],
  perfect: [72, 76, 79, 84],
  victory: [67, 72, 76, 81, 84],
  miss: [58, 53, 48],
};
const BAR_MODES = [
  { ratio: 1, level: 0.73, decay: 1 },
  { ratio: 3.98, level: 0.18, decay: 0.38 },
  { ratio: 9.21, level: 0.063, decay: 0.15 },
  { ratio: 15.8, level: 0.025, decay: 0.075 },
];
const hz = note => 440 * 2 ** ((note - 69) / 12);

export class GameAudio {
  constructor(muted) {
    this.muted = muted;
    this.context = null;
    this.nextNote = 0;
    this.beat = 0;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;
        const context = new AudioContextClass();
        const master = context.createGain();
        master.gain.value = 0.72;
        master.connect(context.destination);
        const samples = context.createBuffer(1, Math.ceil(context.sampleRate * 0.045), context.sampleRate);
        const data = samples.getChannelData(0);
        let seed = 4271;
        for (let i = 0; i < data.length; i += 1) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          data[i] = (seed / 2147483648 - 1) * Math.exp(-i / (data.length * 0.2));
        }
        this.context = context;
        this.master = master;
        this.mallet = samples;
      }
      if (this.context.state !== 'running') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
      this.master = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.72, this.context.currentTime, 0.02);
  }

  partial(frequency, start, decay, loudness, end = frequency) {
    const { context, master } = this;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.frequency.setValueAtTime(frequency, start);
    if (end !== frequency) oscillator.frequency.exponentialRampToValueAtTime(end, start + decay * 0.71);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.0001, loudness), start + 0.002);
    envelope.gain.exponentialRampToValueAtTime(0.0001, start + decay);
    oscillator.connect(envelope);
    envelope.connect(master);
    oscillator.start(start);
    oscillator.stop(start + decay + 0.01);
    oscillator.onended = () => {
      oscillator.disconnect();
      envelope.disconnect();
    };
  }

  strike(start, frequency, loudness) {
    const { context, master, mallet } = this;
    const source = context.createBufferSource();
    const band = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = mallet;
    band.type = 'bandpass';
    band.frequency.value = frequency;
    band.Q.value = 0.9;
    gain.gain.value = loudness;
    source.connect(band);
    band.connect(gain);
    gain.connect(master);
    source.start(start);
    source.onended = () => {
      source.disconnect();
      band.disconnect();
      gain.disconnect();
    };
  }

  bar(note, start, decay, loudness, brightness = 1) {
    const fundamental = hz(note);
    for (const [index, mode] of BAR_MODES.entries()) {
      const frequency = fundamental * mode.ratio;
      if (frequency >= this.context.sampleRate / 2) continue;
      this.partial(frequency, start, Math.max(0.021, decay * mode.decay), loudness * mode.level * (index ? brightness : 1));
    }
    this.strike(start, 600 + fundamental * 2.2, loudness * 0.38);
  }

  update(playing) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (!playing) {
      this.nextNote = now + 0.08;
      return;
    }
    if (this.nextNote < now - 0.1) this.nextNote = now + 0.02;
    while (this.nextNote < now + 0.08) {
      const start = Math.max(now, this.nextNote);
      const melody = MELODY[this.beat % MELODY.length];
      if (melody !== null) this.bar(melody, start, 0.37, 0.027);
      if (this.beat % 4 === 0) this.bar(ROOTS[Math.floor(this.beat / 4) % ROOTS.length], start, 0.53, 0.032, 0.72);
      this.nextNote += this.beat % 2 ? 0.263 : 0.337;
      this.beat += 1;
    }
  }

  effect(event) {
    const { type, kind, strength, meters } = typeof event === 'string' ? { type: event } : event;
    if (this.muted || !this.context || this.context.state === 'closed') return;
    const now = this.context.currentTime + 0.005;
    if (type === 'drop') {
      const note = POP_NOTES[kind];
      this.partial(hz(note), now, 0.15, 0.105, hz(note + 7));
      this.bar(note + 12, now + 0.017, 0.13, 0.05);
    }
    if (type === 'land') {
      this.bar(kind === 0 ? 36 : POP_NOTES[kind] - 19, now, 0.21, 0.10 + strength * 0.10, 0.88);
    }
    if (type === 'stack') this.bar(POP_NOTES[kind] + 3, now, 0.26, 0.075);
    if (type === 'milestone') {
      const root = 58 + meters / 5;
      [0, 4, 7, 12].forEach((interval, i) => this.bar(root + interval, now + 0.026 * i, 0.54, 0.067, 1.25));
    }
    CUES[type]?.forEach((note, i) => this.bar(note, now + i * 0.06, 0.27, 0.083));
  }
}
