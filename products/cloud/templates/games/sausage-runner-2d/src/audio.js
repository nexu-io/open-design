export class KitchenAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.context = new Audio();
        this.bus = this.context.createGain();
        this.bus.gain.value = this.muted ? 0 : 0.58;
        this.bus.connect(this.context.destination);
        const rate = this.context.sampleRate;
        this.noise = this.context.createBuffer(1, Math.ceil(rate * 0.4), rate);
        const data = this.noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      } catch {
        this.context = null;
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.context) this.bus.gain.setTargetAtTime(this.muted ? 0 : 0.58, this.context.currentTime, 0.015);
    return this.muted;
  }

  tone(type, from, to, span, volume, offset = 0) {
    const { context, bus } = this;
    const start = context.currentTime + offset;
    const osc = context.createOscillator();
    const gain = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, start);
    osc.frequency.exponentialRampToValueAtTime(to, start + span);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + span * 0.12);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + span);
    osc.connect(gain).connect(bus);
    osc.start(start);
    osc.stop(start + span + 0.01);
  }

  texture(from, to, span, volume) {
    const { context, bus } = this;
    const start = context.currentTime;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = 0.86;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + span);
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + span);
    source.connect(filter).connect(gain).connect(bus);
    source.start(start);
    source.stop(start + span);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const { type, hazard, combo } = event;
    switch (type) {
      case 'start':
        [349, 523, 698].forEach((note, i) => this.tone('triangle', note, note * 0.96, 0.19, 0.12, i * 0.08));
        break;
      case 'dodge':
        if (hazard === 'knife') {
          this.texture(6800, 1800, 0.16, 0.16);
          this.tone('sine', 1460, 1170, 0.13, 0.04);
        }
        if (hazard === 'burner') this.texture(990, 2130, 0.24, 0.23);
        break;
      case 'jump':
        this.tone('triangle', 245, 740, 0.2, 0.18);
        this.texture(5200, 1750, 0.15, 0.11);
        break;
      case 'land':
        this.tone('sine', 161, 76, 0.09, 0.12);
        break;
      case 'clear': {
        const note = 500 * 2 ** (Math.min(combo - 1, 5) / 12);
        this.tone('sine', note, note * 0.99, 0.14, 0.12);
        this.tone('sine', note * 2.7, note * 2.6, 0.12, 0.035);
        break;
      }
      case 'hit':
        this.texture(hazard === 'knife' ? 6100 : 3300, 460, 0.31, 0.27);
        this.tone('triangle', 347, 69, 0.35, 0.22);
        break;
      case 'win':
        [523, 659, 784, 1047].forEach((note, i) => {
          this.tone('triangle', note, note * 0.99, 0.26, 0.13, i * 0.105);
          this.tone('sine', note * 2.6, note * 2.56, 0.19, 0.025, i * 0.105);
        });
        break;
    }
  }
}
