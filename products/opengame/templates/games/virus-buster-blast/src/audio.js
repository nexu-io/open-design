const signals = {
  deploy: [262, 392, 523],
  clear: [330, 440, 587, 659],
  win: [262, 392, 523, 659, 784],
  loss: [220, 165, 110]
};

export class Audio {
  constructor() {
    this.context = null;
    this.muted = false;
    this.hitTime = -1;
  }

  unlock() {
    const Engine = window.AudioContext || window.webkitAudioContext;
    if (!Engine) return;
    try {
      if (!this.context) {
        this.context = new Engine();
        this.output = this.context.createGain();
        this.output.gain.value = Number(!this.muted) * .42;
        this.output.connect(this.context.destination);
        this.makeCrackle();
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  makeCrackle() {
    const { sampleRate } = this.context;
    this.crackle = this.context.createBuffer(1, Math.ceil(sampleRate * .32), sampleRate);
    const samples = this.crackle.getChannelData(0);
    let past = 0;
    for (let i = 0; i < samples.length; i++) {
      past = past * .64 + (Math.random() * 2 - 1) * .36;
      samples[i] = past;
    }
  }

  mute(value) {
    this.muted = value;
    if (this.context) this.output.gain.setTargetAtTime(value ? 0 : .42, this.context.currentTime, .02);
  }

  tone(type, from, to, span, volume, delay = 0) {
    const ctx = this.context;
    const time = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const envelope = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + span);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, time + span);
    osc.connect(envelope).connect(this.output);
    osc.start(time);
    osc.stop(time + span);
  }

  noise(pitch, span, volume) {
    const ctx = this.context;
    const time = ctx.currentTime;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.crackle;
    filter.type = 'bandpass';
    filter.Q.value = .75;
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(pitch * .4, time + span);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.001, time + span);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(time);
    source.stop(time + span);
  }

  play({ kind, size = 0, combo = 0 }) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (kind) {
      case 'fire':
        this.tone('triangle', 640, 205, .075, .055);
        break;
      case 'seeker':
        this.tone('sine', 280, 780, .115, .09);
        break;
      case 'hit':
        if (this.context.currentTime - this.hitTime < .075) break;
        this.hitTime = this.context.currentTime;
        this.noise(2300, .038, .11);
        break;
      case 'pop':
        this.noise(size > 25 ? 780 : 1450, size > 25 ? .24 : .14, .28);
        this.tone('sine', 215 + Math.min(combo, 14) * 20, 59, .17, .17);
        break;
      case 'collect':
      case 'absorb':
        this.tone('sine', 450, 1120, .16, .16);
        this.tone('triangle', 660, 940, .13, .09, .055);
        break;
      case 'damage':
        this.noise(530, .26, .44);
        this.tone('sawtooth', 118, 43, .24, .13);
        break;
      default:
        signals[kind]?.forEach((note, index) => this.tone('triangle', note * 1.04, note, .29, .14, index * .102));
    }
  }
}
