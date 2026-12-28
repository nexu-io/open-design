export class ArenaAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    try {
      if (!this.context) {
        const Audio = window.AudioContext || window.webkitAudioContext;
        if (!Audio) return;
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = this.muted ? 0 : 0.65;
        this.output.connect(this.context.destination);
        const length = Math.ceil(this.context.sampleRate * 0.32);
        this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  setMuted(value) {
    this.muted = value;
    if (this.context) this.output.gain.setTargetAtTime(value ? 0 : 0.65, this.context.currentTime, 0.018);
  }

  tone(at, from, to, duration, volume, wave = 'sine') {
    const ctx = this.context;
    const voice = ctx.createOscillator();
    const envelope = ctx.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, at);
    voice.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(0.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    voice.connect(envelope).connect(this.output);
    voice.start(at);
    voice.stop(at + duration + 0.005);
  }

  scrape(at, from, to, duration, volume) {
    const ctx = this.context;
    const grit = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    grit.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = 3;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(0.001, at + duration);
    grit.connect(filter).connect(envelope).connect(this.output);
    grit.start(at);
    grit.stop(at + duration);
  }

  event({ type, player, value, force }) {
    if (this.muted || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    if (type === 'launch' || type === 'count') {
      this.tone(at, value === 0 ? 535 : 330, value === 0 ? 660 : 240, 0.16, 0.12, 'triangle');
      if (value === 0) this.tone(at, 110, 55, 0.24, 0.19);
    } else if (type === 'dash') {
      this.scrape(at, 380, 2200, 0.22, 0.17);
      this.tone(at, player ? 95 : 145, player ? 208 : 315, 0.21, 0.105, 'triangle');
    } else if (type === 'hit') {
      const impact = Math.min(1, force / 270);
      this.scrape(at, 2450, 610, 0.21, 0.14 + impact * 0.14);
      this.tone(at, 142, 51, 0.15, 0.14 + impact * 0.13);
      this.tone(at, player ? 775 : 1040, 610, 0.12, 0.04, 'triangle');
    } else if (type === 'rim') {
      this.scrape(at, 1800, 600, 0.115, 0.13);
      this.tone(at, 555, 420, 0.085, 0.047, 'triangle');
    } else if (type === 'charge') {
      [440, 660, 990].forEach((note, i) => this.tone(at + i * 0.055, note, note * 1.04, 0.17, 0.09, 'triangle'));
    } else if (type === 'ringout') {
      this.scrape(at, 1100, 170, 0.3, 0.22);
    } else if (type === 'overtime') {
      this.tone(at, 270, 95, 0.55, 0.18, 'triangle');
    } else if (type === 'finish') {
      const notes = player ? [330, 415, 554, 659] : [392, 494, 587, 784];
      notes.forEach((note, i) => this.tone(at + i * 0.075, note, note * 0.997, 0.3, 0.095, 'triangle'));
      this.tone(at, 135, 49, 0.34, 0.21);
    }
  }
}
