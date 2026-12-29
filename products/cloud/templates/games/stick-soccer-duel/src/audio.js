export class StadiumAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (!this.ctx) {
      const AudioEngine = window.AudioContext || window.webkitAudioContext;
      if (!AudioEngine) return;
      try {
        this.ctx = new AudioEngine();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = this.muted ? 0 : .68;
        this.bus.connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, this.ctx.sampleRate, this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.bus) this.bus.gain.setTargetAtTime(this.muted ? 0 : .68, this.ctx.currentTime, .02);
    return this.muted;
  }

  tone(at, duration, from, to, level, shape = 'sine') {
    const osc = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + (duration > .12 ? .014 : .005));
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    osc.connect(envelope).connect(this.bus);
    osc.start(at);
    osc.stop(at + duration + .015);
  }

  air(at, duration, frequency, level, spread = .85) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .60, at + duration);
    filter.Q.value = spread;
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(level, at + Math.min(.10, duration * .28));
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    source.connect(filter).connect(envelope).connect(this.bus);
    source.start(at, Math.random() * (1 - duration));
    source.stop(at + duration + .01);
  }

  play(event) {
    if (!this.bus || this.muted || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + .005;
    switch (event.type) {
      case 'whistle':
      case 'overtime':
        for (const [offset, length] of [[0, .095], [.12, .18]]) {
          this.tone(now + offset, length, 2250, 1950, .080);
          this.tone(now + offset, length, 2310, 2012, .041);
          this.air(now + offset, length, 2700, .08, 3.5);
        }
        break;
      case 'shot':
        this.tone(now, .14, 133 + 75 * event.power, 38, .21 + .16 * event.power, 'triangle');
        this.air(now, .095, 1250 + 800 * event.power, .26);
        if (event.power > .57) this.air(now + .035, .28, 870, .19);
        break;
      case 'goal': {
        this.air(now, .88, 620, .38);
        this.air(now + .12, .63, 1260, .26);
        this.tone(now, .24, 125, 36, .3, 'triangle');
        const notes = event.side === 'home' ? [261.63, 329.63, 392, 523.25] : [293.66, 246.94, 196];
        notes.forEach((note, i) => this.tone(now + .075 + i * .073, .30, note, note * .997, .12, 'triangle'));
        break;
      }
      case 'jump':
        this.air(now, .145, 985, .14);
        break;
      case 'wall':
        this.tone(now, .080, 474, 160, .064, 'triangle');
        this.air(now, .035, 2020, .13);
        break;
      case 'touch':
      case 'tackle':
        this.tone(now, .089, event.type === 'tackle' ? 155 : 111, 52, .13, 'triangle');
        this.air(now, .049, 812, .11);
        break;
      case 'finish':
        this.tone(now, .24, 2060, 1780, .07);
        this.tone(now + .27, .14, event.won ? 523 : 220, event.won ? 587 : 147, .10, 'triangle');
        break;
      default: break;
    }
  }
}
