export class ArenaAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!this.context) {
      this.context = new AudioContext();
      this.output = this.context.createGain();
      this.output.gain.value = 0.62;
      const limiter = this.context.createDynamicsCompressor();
      limiter.threshold.value = -19;
      this.output.connect(limiter).connect(this.context.destination);
      const length = Math.round(this.context.sampleRate * 0.5);
      this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
      const samples = this.noise.getChannelData(0);
      let drift = 0;
      for (let i = 0; i < length; i++) {
        const white = Math.random() * 2 - 1;
        drift = drift * 0.86 + white * 0.14;
        samples[i] = white * 0.72 + drift * 0.28;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  mute(value) {
    this.muted = value;
    if (this.context) this.output.gain.setTargetAtTime(value ? 0 : 0.62, this.context.currentTime, 0.024);
  }

  envelope(node, time, life, volume, pan) {
    const c = this.context;
    const amp = c.createGain();
    amp.gain.setValueAtTime(0.0001, time);
    amp.gain.exponentialRampToValueAtTime(volume, time + 0.007);
    amp.gain.exponentialRampToValueAtTime(0.0001, time + life);
    const position = c.createStereoPanner();
    position.pan.value = pan;
    node.connect(amp).connect(position).connect(this.output);
  }

  tone(time, life, start, end, volume, type, pan) {
    const osc = this.context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(start, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + life);
    this.envelope(osc, time, life, volume, pan);
    osc.start(time);
    osc.stop(time + life);
  }

  texture(time, life, start, end, volume, pan, type = 'bandpass') {
    const c = this.context;
    const blast = c.createBufferSource();
    blast.buffer = this.noise;
    const filter = c.createBiquadFilter();
    filter.type = type;
    filter.Q.value = 0.85;
    filter.frequency.setValueAtTime(start, time);
    filter.frequency.exponentialRampToValueAtTime(end, time + life);
    blast.connect(filter);
    this.envelope(filter, time, life, volume, pan);
    blast.start(time, Math.random() * 0.07);
    blast.stop(time + life);
  }

  play(kind, event = {}) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const pan = event.x === undefined ? 0 : Math.max(-0.7, Math.min(0.7, (event.x - 640) / 800));
    if (kind === 'shot') {
      const scatter = event.gear === 'scatter';
      const rail = event.gear === 'rail';
      const level = event.friendly ? 1 : 0.57;
      this.texture(now, scatter ? 0.24 : 0.096, rail ? 4900 : 2900, scatter ? 150 : 510, 0.37 * level, pan, 'lowpass');
      this.tone(now, 0.088, scatter ? 132 : 176, 48, 0.24 * level, 'triangle', pan);
      this.tone(now + 0.063, 0.054, 2850, 1960, 0.038 * level, 'triangle', pan);
    } else if (kind === 'blast') {
      this.texture(now, 0.43, 2200, 135, 0.59, pan, 'lowpass');
      this.tone(now, 0.35, 110, 33, 0.49, 'sine', pan);
    } else if (kind === 'cover' || kind === 'break') {
      this.texture(now, kind === 'break' ? 0.24 : 0.065, 3200, 480, kind === 'break' ? 0.39 : 0.13, pan);
    } else if (kind === 'hit' || kind === 'damage' || kind === 'down') {
      const hard = kind !== 'hit';
      this.tone(now, hard ? 0.17 : 0.075, hard ? 170 : 340, 71, hard ? 0.28 : 0.14, 'triangle', pan);
      this.texture(now, 0.09, hard ? 920 : 1900, 330, 0.14, pan);
    } else if (kind === 'warning' || kind === 'throw' || kind === 'dash') {
      const warning = kind === 'warning';
      this.tone(now, 0.17, warning ? 395 : 140, warning ? 840 : 410, warning ? 0.1 : 0.08, 'triangle', pan);
      if (!warning) this.texture(now, 0.19, 1400, 260, 0.15, pan);
    } else if (kind === 'pickup' || kind === 'victory' || kind === 'gameover' || kind === 'start') {
      const notes = {
        pickup: [440, 659, 880], victory: [247, 370, 494, 740],
        gameover: [247, 185, 110], start: [185, 277, 370],
      };
      notes[kind].forEach((note, i) => {
        const when = now + i * 0.075;
        this.tone(when, 0.22, note, note * 0.995, 0.115, 'triangle', 0);
        this.tone(when, 0.14, note * 2, note * 1.98, 0.027, 'sine', 0);
      });
    }
  }
}
