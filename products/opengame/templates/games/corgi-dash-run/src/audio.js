export class ParkAudio {
  constructor() {
    this.muted = false;
    this.nextPaw = 0;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        const context = this.context = new Audio();
        this.output = context.createGain();
        this.output.gain.value = .62;
        this.output.connect(context.destination);
        this.gravel = context.createBuffer(1, Math.round(context.sampleRate * .22), context.sampleRate);
        const samples = this.gravel.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Play remains available when an audio device is unavailable.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) {
      this.output.gain.setTargetAtTime(muted ? 0 : .62, this.context.currentTime, .02);
    }
  }

  tone(from, to, span, volume, delay = 0, type = 'sine') {
    const context = this.context;
    const t = context.currentTime + delay;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = type;
    voice.frequency.setValueAtTime(from, t);
    voice.frequency.exponentialRampToValueAtTime(to, t + span);
    envelope.gain.setValueAtTime(.0001, t);
    envelope.gain.exponentialRampToValueAtTime(volume, t + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, t + span);
    voice.connect(envelope).connect(this.output);
    voice.start(t);
    voice.stop(t + span + .01);
  }

  crunch(frequency, length, volume) {
    const context = this.context;
    const t = context.currentTime;
    const source = context.createBufferSource();
    source.buffer = this.gravel;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(frequency * .45, t + length);
    filter.Q.value = .75;
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(volume, t);
    envelope.gain.exponentialRampToValueAtTime(.0001, t + length);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(t);
    source.stop(t + length);
  }

  get audible() {
    return !this.muted && this.context?.state === 'running';
  }

  footfall(game) {
    if (!this.audible || game.phase !== 'playing' || game.z || game.elapsed < this.nextPaw) return;
    this.nextPaw = game.elapsed + (game.endless ? .13 : .17);
    this.crunch(650 + Math.random() * 340, .06, .06);
  }

  play(type, event = {}) {
    if (type === 'start') this.nextPaw = 0;
    if (!this.audible && (type !== 'start' || this.muted || !this.output)) return;
    switch (type) {
      case 'start':
        [392, 494, 587].forEach((pitch, i) => this.tone(pitch, pitch * 1.015, .15, .085, i * .09, 'triangle'));
        break;
      case 'jump':
        this.tone(205, 540, .16, .11, 0, 'triangle');
        this.crunch(690, .08, .10);
        break;
      case 'dodge':
        this.crunch(1160, .1, .14);
        break;
      case 'treat': {
        const pitches = [659, 784, 880, 988, 1175];
        const pitch = pitches[Math.min(pitches.length, event.combo) - 1];
        this.tone(pitch, pitch * .99, .19, .12, 0, 'triangle');
        this.tone(pitch * 1.5, pitch * 1.48, .25, .04, .035);
        break;
      }
      case 'clear':
        this.tone(490, 740, .13, .07, .03);
        break;
      case 'hit':
        this.crunch(event.kind === 'p' ? 1510 : 330, .19, .26);
        this.tone(172, 68, .23, .12, 0, 'triangle');
        break;
      case 'win':
        [523, 659, 784, 1047, 988, 1047].forEach((pitch, i) =>
          this.tone(pitch, pitch, .29, .1, i * .105, 'triangle'));
        break;
      case 'loss':
        [440, 370, 294].forEach((pitch, i) =>
          this.tone(pitch, pitch * .97, .22, .075, i * .13, 'triangle'));
        break;
    }
  }
}
