export class SiegeAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.ctx) {
      this.ctx = new Audio();
      this.bus = this.ctx.createGain();
      this.bus.gain.value = .46;
      this.bus.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (!this.muted) this.unlock();
    if (this.bus) this.bus.gain.value = this.muted ? 0 : .46;
    return this.muted;
  }

  tone(at, type, start, end, length, volume) {
    const ctx = this.ctx;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + length);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .014);
    envelope.gain.exponentialRampToValueAtTime(.001, at + length);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + length + .01);
  }

  splat(at, wood) {
    const ctx = this.ctx;
    const noise = ctx.createBuffer(1, Math.round(ctx.sampleRate * .19), ctx.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * .031));
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = wood ? 'bandpass' : 'lowpass';
    filter.frequency.value = wood ? 1140 : 610;
    source.connect(filter).connect(this.bus);
    source.start(at);
    this.tone(at, wood ? 'triangle' : 'sine', wood ? 265 : 173, wood ? 95 : 49, .15, .32);
  }

  play(event) {
    if (!this.ctx || this.ctx.state !== 'running' || this.muted) return;
    const at = this.ctx.currentTime;
    if (event.type === 'throw') {
      const cat = event.side === 'cat';
      this.tone(at, 'triangle', cat ? 225 : 153, cat ? 658 : 520, .18, .17);
      this.tone(at + .13, 'sine', event.item === 'tin' ? 901 : 669, 242, .27, .085);
    } else if (event.type === 'impact') {
      this.splat(at, event.fence);
      if (event.direct) this.tone(at + .07, 'triangle', 705, 1060, .17, .09);
    } else if (event.type === 'item' || event.type === 'heal') {
      this.tone(at, 'sine', 480, 760, .14, .15);
      this.tone(at + .085, 'triangle', 753, 1050, .18, .11);
    } else if (event.type === 'win' || event.type === 'loss' || event.type === 'start') {
      const notes = event.type === 'loss' ? [391, 330, 247] : event.type === 'start' ? [392, 587] : [392, 494, 587, 784];
      notes.forEach((note, i) => this.tone(at + .06 + i * .105, 'triangle', note, note * .99, .25, .12));
    }
  }
}
