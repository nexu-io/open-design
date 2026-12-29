// The harvest score uses a wooden mallet, a plucked string, and a soft seed shaker.
export class HarvestAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.ctx) {
        const Context = window.AudioContext ?? window.webkitAudioContext;
        if (!Context) return;
        this.ctx = new Context();
        this.output = this.ctx.createGain();
        this.output.gain.value = .62;
        this.output.connect(this.ctx.destination);
        const length = Math.ceil(this.ctx.sampleRate * .16);
        this.noise = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') return this.ctx.resume().catch(() => {});
    } catch {
      // Sound is optional when the host blocks audio.
    }
  }

  mute(value) {
    this.muted = value;
    if (this.output) this.output.gain.setTargetAtTime(value ? 0 : .62, this.ctx.currentTime, .02);
  }

  partial(freq, time, length, volume, type = 'sine', end = freq) {
    const osc = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, time);
    osc.frequency.exponentialRampToValueAtTime(end, time + length);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .008);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    osc.connect(envelope).connect(this.output);
    osc.start(time);
    osc.stop(time + length + .01);
  }

  mallet(hz, time, volume = .15) {
    this.partial(hz, time, .22, volume, 'sine', hz * .998);
    this.partial(hz * 3.94, time, .065, volume * .18);
  }

  pluck(hz, time, volume = .09) {
    this.partial(hz, time, .38, volume, 'triangle');
    this.partial(hz * 2.01, time, .15, volume * .22);
  }

  rustle(time, pitch, volume, length) {
    const source = this.ctx.createBufferSource();
    source.buffer = this.noise;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(pitch, time);
    filter.frequency.exponentialRampToValueAtTime(pitch * .48, time + length);
    filter.Q.value = .7;
    const envelope = this.ctx.createGain();
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + length);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(time);
    source.stop(time + length);
  }

  play({ type, combo = 1, powers = [] }) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime + .008;
    if (type === 'select') this.mallet(394, now, .044);
    if (type === 'swap') this.rustle(now, 820, .085, .085);
    if (type === 'reject') this.partial(142, now, .13, .068, 'triangle', 81);
    if (type === 'shuffle') this.rustle(now, 1350, .13, .155);
    if (type === 'start') [261.63, 329.63, 392].forEach((note, i) => this.pluck(note, now + i * .065));
    if (type === 'harvest') {
      const root = 329.63 * 2 ** (Math.min(combo - 1, 5) / 12);
      this.rustle(now, 1240, .105, .12);
      [1, 1.25, 1.5].forEach((ratio, i) => this.mallet(root * ratio, now + i * .038));
      if (powers.length) {
        this.rustle(now, 2100, .17, .155);
        this.pluck(root * 2, now + .092, .13);
      }
    }
    if (type === 'victory') {
      [392, 493.88, 587.33, 783.99, 659.25, 783.99].forEach((note, i) => this.pluck(note, now + i * .087));
      this.mallet(261.63, now + .435, .13);
    }
    if (type === 'gameover') [349.23, 293.66, 261.63].forEach((note, i) => this.pluck(note, now + i * .12, .065));
  }
}
