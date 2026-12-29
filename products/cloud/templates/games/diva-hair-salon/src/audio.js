const NOTES = { cut: 740, color: 330, style: 494 };

export class SalonAudio {
  constructor() {
    this.enabled = true;
    this.ctx = null;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || !this.enabled) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.output = this.ctx.createGain();
        this.output.gain.value = .29;
        this.output.connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * .35), this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {});
    } catch {
      this.ctx = null;
    }
  }

  toggle() {
    this.enabled = !this.enabled;
    if (this.enabled) this.unlock();
    if (this.ctx) this.output.gain.setTargetAtTime(this.enabled ? .29 : 0, this.ctx.currentTime, .015);
    return this.enabled;
  }

  tone(start, from, to, duration, volume, type = 'sine') {
    const oscillator = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, start);
    oscillator.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .012);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    oscillator.connect(gain).connect(this.output);
    oscillator.start(start);
    oscillator.stop(start + duration + .01);
  }

  brush(start, from, to, duration, volume, shape = 'bandpass') {
    const source = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    source.buffer = this.noise;
    filter.type = shape;
    filter.Q.value = 1.15;
    filter.frequency.setValueAtTime(from, start);
    filter.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .012);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    source.connect(filter).connect(gain).connect(this.output);
    source.start(start);
    source.stop(start + duration + .01);
  }

  event({ type, service, combo }) {
    if (!this.enabled || !this.ctx || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime + .005;
    if (type === 'hit') {
      if (service === 'wash') {
        this.brush(now, 1700, 870, .18, .2);
        this.tone(now + .03, 430, 690, .12, .14);
      } else if (service === 'cut') {
        this.brush(now, 3800, 2600, .045, .31, 'highpass');
        this.brush(now + .051, 4700, 3200, .055, .22, 'highpass');
        this.tone(now, NOTES.cut, 420, .09, .08, 'triangle');
      } else if (service === 'color') {
        this.brush(now, 1250, 260, .19, .24);
        this.tone(now, NOTES.color, 187, .13, .11);
      } else {
        this.brush(now, 300, 1480, .25, .15);
        this.tone(now, NOTES.style, 850, .2, .09, 'triangle');
      }
      if (combo >= 4) {
        const pitch = 550 * 2 ** ((combo - 4) / 16);
        this.tone(now + .04, pitch, pitch * 1.007, .13, .075);
      }
    }
    if (type === 'select') this.tone(now, 660, 625, .065, .075);
    if (type === 'miss') this.tone(now, 259, 137, .25, .15, 'triangle');
    if (type === 'finish' || type === 'victory') {
      const pitches = type === 'victory' ? [392, 494, 587, 740, 988] : [494, 659, 880];
      pitches.forEach((pitch, i) => this.tone(now + i * .072, pitch, pitch * .996, .31, .10, 'triangle'));
    }
    if (type === 'gameover') [330, 262, 196].forEach((pitch, i) => this.tone(now + i * .105, pitch, pitch * .98, .24, .11));
  }
}
