const semitones = [0, 2, 4, 7, 9, 12, 14, 16];
const pitch = (root, note) => root * 2 ** (note / 12);

export class MonsterAudio {
  muted = false;

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .50;
        const limiter = this.context.createDynamicsCompressor();
        limiter.threshold.value = -16;
        limiter.ratio.value = 8;
        this.output.connect(limiter).connect(this.context.destination);
      }
      if (this.context.state === 'suspended' && !this.resuming) {
        this.resuming = this.context.resume().catch(() => {}).finally(() => { this.resuming = null; });
      }
    } catch {
      this.context = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.setTargetAtTime(muted ? 0 : .50, this.context.currentTime, .015);
  }

  voice(start, end, delay, duration, gain, wave = 'sine') {
    const context = this.context;
    const time = context.currentTime + delay;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(start, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time + duration * .85);
    envelope.gain.setValueAtTime(.0001, time);
    envelope.gain.exponentialRampToValueAtTime(gain, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, time + duration);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time + duration + .014);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
  }

  play(event) {
    if (event.type === 'start' && this.resuming) {
      this.resuming.then(() => { if (this.context?.state === 'running') this.play(event); });
      return;
    }
    if (this.muted || this.context?.state !== 'running') return;
    if (event.type === 'select') this.voice(660, 890, 0, .075, .065, 'triangle');
    if (event.type === 'reject') this.voice(172, 94, 0, .14, .075, 'triangle');
    if (event.type === 'start') {
      [0, 4, 9].forEach((note, i) => this.voice(pitch(350, note), pitch(360, note), i * .062, .145, .091, 'triangle'));
    }
    if (event.type === 'win') {
      [0, 4, 7, 12, 16].forEach((note, i) => {
        const hz = pitch(392, note);
        this.voice(hz, hz * .997, .13 + i * .072, .34, .071, 'triangle');
        this.voice(hz / 2, hz / 2, .14 + i * .072, .28, .03);
      });
    }
    if (event.type === 'loss') {
      [7, 3, 0].forEach((note, i) => this.voice(pitch(210, note), pitch(195, note), .12 + i * .115, .25, .085, 'triangle'));
    }
    if (event.type !== 'clear') return;
    const root = pitch(440, semitones[event.combo - 1]);
    if (event.mode === 'pop') {
      this.voice(185, 62, 0, .20, .23);
      const count = Math.min(5, event.tiles.length);
      for (let i = 0; i < count; i++) {
        const hz = pitch(root, semitones[i] + (event.tiles[i].color % 3));
        this.voice(hz * 1.32, hz * .7, i * .028, .14, .108, 'triangle');
      }
    } else if (event.mode === 'link') {
      this.voice(root * .75, root, 0, .13, .12, 'triangle');
      this.voice(root * 1.5, root * 2, .09, .26, .10);
      this.voice(root * 3, root * 2.98, .10, .18, .046);
    } else {
      this.voice(root / 2, root / 4, 0, .13, .12);
      [0, 4, 7].forEach((note, i) => this.voice(pitch(root, note), pitch(root, note + .2), i * .041, .19, .09, 'triangle'));
    }
  }
}
