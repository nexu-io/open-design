const SCALE = [0, 2, 4, 7, 9];
const TINE = [
  { ratio: 1, gain: 1, decay: 0.39 },
  { ratio: 2, gain: 0.19, decay: 0.17 },
  { ratio: 3.02, gain: 0.09, decay: 0.11 },
  { ratio: 4.16, gain: 0.07, decay: 0.052 },
];
const VOLUME = 0.62;
const FLOOR = 0.0001;
const MIDI = note => 440 * 2 ** ((note - 69) / 12);

export class GameAudio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.hostMuted = false;
  }

  get effectiveMuted() {
    return this.muted || this.hostMuted;
  }

  unlock() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      try { this.context = new AudioContext(); } catch { return; }
      this.master = this.context.createGain();
      this.master.gain.value = this.effectiveMuted ? 0 : VOLUME;
      const limiter = this.context.createDynamicsCompressor();
      limiter.threshold.value = -14;
      limiter.ratio.value = 5;
      this.master.connect(limiter).connect(this.context.destination);
      this.noise = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * 0.26), this.context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended' || this.context.state === 'interrupted') {
      this.context.resume().catch(() => {});
    }
  }

  syncGain() {
    if (this.context && this.master) {
      this.master.gain.setTargetAtTime(this.effectiveMuted ? 0 : VOLUME, this.context.currentTime, 0.025);
    }
  }

  setMuted(value) {
    this.muted = Boolean(value);
    this.syncGain();
  }

  setHostMuted(value) {
    this.hostMuted = Boolean(value);
    this.syncGain();
  }

  toggle() {
    this.setMuted(!this.muted);
  }

  envelope(source, at, peak, attack, decay) {
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(FLOOR, at);
    envelope.gain.exponentialRampToValueAtTime(peak, at + attack);
    envelope.gain.exponentialRampToValueAtTime(FLOOR, at + decay);
    source.connect(envelope).connect(this.master);
  }

  partial(at, from, to, peak, decay, attack = 0.004) {
    const oscillator = this.context.createOscillator();
    oscillator.frequency.setValueAtTime(from, at);
    if (from !== to) oscillator.frequency.exponentialRampToValueAtTime(to, at + decay);
    this.envelope(oscillator, at, peak, attack, decay);
    oscillator.start(at);
    oscillator.stop(at + decay);
  }

  grain(at, from, to, peak, decay, attack) {
    const noise = this.context.createBufferSource();
    noise.buffer = this.noise;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.9;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + decay);
    noise.connect(filter);
    this.envelope(filter, at, peak, attack, decay);
    noise.start(at);
    noise.stop(at + decay);
  }

  strike(note, at, strength) {
    const fundamental = MIDI(note);
    for (const { ratio, gain, decay } of TINE) {
      const pitch = fundamental * ratio;
      this.partial(at, pitch, pitch, strength * gain, decay);
    }
    this.grain(at, 2380, 1460, strength * 0.23, 0.032, 0.002);
  }

  play(type, combo = 1) {
    if (this.context?.state !== 'running' || this.effectiveMuted) return;
    const now = this.context.currentTime + 0.006;
    switch (type) {
      case 'launch': {
        const step = Math.min(Math.max(0, combo - 1), 14);
        const note = 60 + SCALE[step % SCALE.length] + 12 * Math.floor(step / SCALE.length);
        this.grain(now + 0.039, 430, 2100, 0.09, 0.215, 0.069);
        this.strike(note, now + 0.075, 0.22);
        if (combo >= 5) this.strike(note - 12, now + 0.116, 0.077);
        break;
      }
      case 'blocked':
        this.grain(now + 0.06, 750, 240, 0.29, 0.091, 0.002);
        this.partial(now + 0.06, 182, 117, 0.34, 0.13);
        this.partial(now + 0.061, 328, 250, 0.14, 0.063);
        break;
      case 'victory':
        [72, 76, 79, 84].forEach((note, index) => this.strike(note, now + 0.27 + index * 0.088, 0.18));
        break;
      case 'hint':
        this.strike(77, now, 0.095);
        this.strike(84, now + 0.11, 0.095);
        break;
      case 'undo':
        this.strike(69, now, 0.115);
        this.strike(64, now + 0.072, 0.1);
        break;
      case 'start':
        this.strike(60, now, 0.1);
        this.strike(67, now + 0.092, 0.11);
        break;
    }
  }
}
