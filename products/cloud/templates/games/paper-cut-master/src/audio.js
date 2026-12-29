export class PaperAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.ctx) {
      this.ctx = new Audio();
      this.fibers = this.ctx.createBuffer(1, this.ctx.sampleRate * .24, this.ctx.sampleRate);
      const samples = this.fibers.getChannelData(0);
      let last = 0;
      for (let i = 0; i < samples.length; i++) {
        last = last * .23 + (Math.random() * 2 - 1) * .77;
        samples[i] = last * (.68 + .32 * Math.sin(i * .27) ** 2);
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  rustle(delay, duration, low, high, volume) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const source = ctx.createBufferSource();
    const band = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    source.buffer = this.fibers;
    band.type = 'bandpass';
    band.Q.value = .9;
    band.frequency.setValueAtTime(low, t);
    band.frequency.exponentialRampToValueAtTime(high, t + duration);
    gain.gain.setValueAtTime(.001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + duration * .16);
    gain.gain.exponentialRampToValueAtTime(.001, t + duration);
    source.connect(band).connect(gain).connect(ctx.destination);
    source.start(t);
    source.stop(t + duration);
  }

  ring(frequency, delay, volume) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const ctx = this.ctx;
    const t = ctx.currentTime + delay;
    const tone = ctx.createOscillator();
    const gain = ctx.createGain();
    tone.type = 'triangle';
    tone.frequency.setValueAtTime(frequency * 1.017, t);
    tone.frequency.exponentialRampToValueAtTime(frequency, t + .05);
    gain.gain.setValueAtTime(.001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + .009);
    gain.gain.exponentialRampToValueAtTime(.001, t + .32);
    tone.connect(gain).connect(ctx.destination);
    tone.start(t);
    tone.stop(t + .33);
  }

  cut(scored, perfect) {
    this.rustle(0, .14, 800, 5100, .32);
    this.rustle(.13, .20, 2200, 380, .16);
    if (scored) {
      this.ring(587.33, .1, .055);
      this.ring(880, .19, .042);
      if (perfect) this.ring(1174.66, .26, .034);
    }
  }
}
