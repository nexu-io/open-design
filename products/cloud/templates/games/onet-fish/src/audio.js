const REEF_SCALE = [261.63, 293.66, 329.63, 392, 440, 523.25];

export class ReefAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context || this.context.state === 'closed') {
      try {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = .34;
        this.master.connect(this.context.destination);
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended' && !this.resuming) {
      this.resuming = this.context.resume().catch(() => {}).finally(() => { this.resuming = null; });
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!this.context || !this.master) return;
    const now = this.context.currentTime;
    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setTargetAtTime(muted ? 0 : .34, now, .025);
  }

  // A rising pitch and rapidly closing low-pass give each note a watery pop.
  bubble(frequency, start, duration, volume, bend = 1.55, voice = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    oscillator.type = voice;
    oscillator.frequency.setValueAtTime(frequency, start);
    oscillator.frequency.exponentialRampToValueAtTime(frequency * bend, start + duration * .68);
    filter.type = 'lowpass';
    filter.Q.value = 1.3;
    filter.frequency.setValueAtTime(frequency * 5, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * 1.6, start + duration);
    gain.gain.setValueAtTime(.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .012);
    gain.gain.exponentialRampToValueAtTime(.0001, start + duration);
    oscillator.connect(filter).connect(gain).connect(this.master);
    oscillator.start(start);
    oscillator.stop(start + duration + .015);
  }

  play(event) {
    if (this.muted || !this.context) return;
    if (this.context.state !== 'running') {
      this.resuming?.then(() => {
        if (this.context.state === 'running') this.play(event);
      });
      return;
    }
    const t = this.context.currentTime + .003;
    const tone = (note, offset, duration, volume, bend, voice) =>
      this.bubble(note, t + offset, duration, volume, bend, voice);
    switch (event.type) {
      case 'select':
        tone(215, 0, .095, .23, 1.9);
        break;
      case 'match': {
        const root = REEF_SCALE[Math.min(event.combo - 1, REEF_SCALE.length - 1)];
        tone(root * .69, 0, .15, .32, 1.42);
        tone(root * 1.5, .045, .25, .22, 1.17, 'triangle');
        tone(root * 2, .11, .33, .13, 1.05);
        break;
      }
      case 'miss':
        tone(165, 0, .19, .14, .65, 'triangle');
        tone(116, .055, .16, .13, .8);
        break;
      case 'hint':
        tone(523.25, 0, .18, .16, 1.22);
        tone(784, .1, .24, .15, 1.12);
        break;
      case 'shuffle':
        for (let i = 0; i < 5; i++) tone(146 + i * 44, i * .052, .13, .19, 1.9);
        break;
      case 'start':
        [196, 261.63, 392].forEach((note, i) => tone(note, i * .078, .3, .2, 1.22));
        break;
      case 'win':
        [392, 523.25, 659.25, 784, 1046.5].forEach((note, i) => tone(note, .21 + i * .11, .45, .23, 1.04, 'triangle'));
        tone(130.81, .22, .8, .24, 1.01);
        break;
      case 'loss':
        [293.66, 220, 146.83].forEach((note, i) => tone(note, i * .13, .44, .18, .8, 'triangle'));
        break;
    }
  }
}
