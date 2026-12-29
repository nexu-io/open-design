export class KitchenAudio {
  constructor() {
    this.muted = false;
  }

  wake() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio || this.muted) return;
    try {
      if (!this.ctx) {
        this.ctx = new Audio();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = .58;
        this.bus.connect(this.ctx.destination);
        this.crumbs = this.ctx.createBuffer(1, this.ctx.sampleRate * .28, this.ctx.sampleRate);
        const data = this.crumbs.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    } catch {
      this.muted = true;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.ctx) return;
    this.bus.gain.cancelScheduledValues(this.ctx.currentTime);
    this.bus.gain.setTargetAtTime(muted ? 0 : .58, this.ctx.currentTime, .018);
  }

  ring(at, pitch, duration, volume, type = 'sine', end = pitch) {
    const voice = this.ctx.createOscillator();
    const envelope = this.ctx.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(pitch, at);
    voice.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .007);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    voice.connect(envelope).connect(this.bus);
    voice.start(at);
    voice.stop(at + duration + .01);
  }

  sizzle(at, duration, pitch, volume) {
    const pan = this.ctx.createBiquadFilter();
    const envelope = this.ctx.createGain();
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.crumbs;
    pan.type = 'bandpass';
    pan.frequency.setValueAtTime(pitch * 1.65, at);
    pan.frequency.exponentialRampToValueAtTime(pitch, at + duration);
    pan.Q.value = .68;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    noise.connect(pan).connect(envelope).connect(this.bus);
    noise.start(at);
    noise.stop(at + duration);
  }

  cue(kind, event) {
    if (this.muted || this.ctx?.state !== 'running') return;
    const now = this.ctx.currentTime + .006;
    if (kind === 'pop') {
      const base = 285 + 32 * Math.min(6, event.removed.length) + (event.combo - 1) * 44;
      const bubbles = Math.min(5, event.removed.length);
      for (let i = 0; i < bubbles; i++) {
        const at = now + i * .027;
        this.ring(at, base * (1 + .13 * i), .075, .115, 'sine', base * .61);
        this.sizzle(at, .055, 910 + i * 190, .035);
      }
      if (event.boost) {
        [1, 1.25, 1.5, 2].forEach((step, i) => this.ring(now + .09 + i * .044, 550 * step, .26, .065, 'triangle'));
      }
      if (event.blasts.length) {
        this.sizzle(now, .25, 590, .25);
        this.ring(now, 153, .24, .22, 'triangle', 48);
        this.ring(now + .12, 1290, .28, .065);
      }
    } else if (kind === 'victory' || kind === 'start') {
      const notes = kind === 'victory' ? [523.25, 659.25, 783.99, 1046.5] : [440, 587.33, 783.99];
      notes.forEach((pitch, i) => {
        this.ring(now + i * .085, pitch, .37, .105, 'triangle');
        this.ring(now + i * .085, pitch * 2.7, .15, .026);
      });
    } else if (kind === 'gameover') {
      [432, 346, 259].forEach((pitch, i) => this.ring(now + i * .095, pitch, .22, .10, 'triangle'));
    } else {
      const pitch = kind === 'miss' ? 206 : 733;
      this.ring(now, pitch, .09, .065, 'sine', pitch * .68);
    }
  }
}
