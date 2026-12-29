// Short, layered sounds model steel, wood, and fruit using one shared audio graph.
export class GameAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.master = this.ctx.createGain();
        this.master.gain.value = .72;
        this.master.connect(this.ctx.destination);
        this.noiseBuffer = this.ctx.createBuffer(1, this.ctx.sampleRate / 3, this.ctx.sampleRate);
        const noise = this.noiseBuffer.getChannelData(0);
        for (let i = 0; i < noise.length; i += 1) noise[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      // Audio can be unavailable in embedded or restricted browser sessions.
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.setTargetAtTime(this.muted ? 0 : .72, this.ctx.currentTime, .015);
    if (!this.muted) this.unlock();
    return this.muted;
  }

  tone(time, start, end, duration, volume, type = 'sine') {
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration);
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .004);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    oscillator.connect(gain).connect(this.master);
    oscillator.start(time);
    oscillator.stop(time + duration);
  }

  texture(time, low, high, duration, volume, resonance = .8) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = resonance;
    filter.frequency.setValueAtTime(low, time);
    filter.frequency.exponentialRampToValueAtTime(high, time + duration);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(.001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .005);
    gain.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter).connect(gain).connect(this.master);
    source.start(time);
    source.stop(time + duration);
  }

  play(type, event = {}) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime + .004;
    switch (type) {
      case 'throw':
        this.texture(now, 520, 2900, .12, .21, 1.65);
        this.tone(now + .013, 220, 440, .08, .033, 'triangle');
        break;
      case 'hit':
        this.tone(now, 178, 71, .16, .31);
        this.texture(now, 1210, 520, .09, .34);
        this.tone(now, 960 + event.multiplier * 140, 825 + event.multiplier * 140, .095, .058, 'triangle');
        break;
      case 'apple':
        this.texture(now, 2600, 730, .13, .33, 1.9);
        this.tone(now + .017, 425, 820, .09, .12);
        this.tone(now + .074, 1047, 1020, .11, .09, 'triangle');
        break;
      case 'clash':
        this.texture(now, 4700, 950, .20, .36, 1.4);
        this.tone(now, 1693, 1530, .22, .15, 'triangle');
        this.tone(now, 1048, 709, .24, .12);
        this.tone(now + .065, 210, 72, .25, .23);
        break;
      case 'clear':
        (event.boss ? [261.6, 392, 523.3, 659.3, 784] : [392, 523.3, 659.3, 784]).forEach((note, index) => {
          const time = now + .04 + .065 * index;
          this.tone(time, note, note * .995, .275, .13, 'triangle');
          this.tone(time, note * 2.01, note * 2, .13, .044);
        });
        break;
      case 'start':
        this.tone(now, 294, 294, .09, .13, 'triangle');
        this.tone(now + .058, 440, 440, .13, .11, 'triangle');
        break;
      default:
        break;
    }
  }
}
