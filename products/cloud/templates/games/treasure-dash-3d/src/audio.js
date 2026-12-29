const HZ = semitones => 220 * 2 ** (semitones / 12);
const STEPS = [-12, null, -5, -12, -2, null, -5, -9, -12, null, 0, -12, 3, null, -5, -9];

export class VaultAudio {
  constructor(muted) {
    this.muted = muted;
    this.beat = 0;
    this.nextBeat = 0;
  }

  unlock() {
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      this.master = this.context.createGain();
      this.master.gain.value = this.muted ? 0 : .65;
      const limiter = this.context.createDynamicsCompressor();
      this.master.connect(limiter).connect(this.context.destination);
      this.gravel = this.context.createBuffer(1, this.context.sampleRate * .22, this.context.sampleRate);
      const samples = this.gravel.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) {
        samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 2;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : .65, this.context.currentTime, .02);
  }

  tone(at, hz, endHz, duration, volume, shape = 'sine') {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = shape;
    oscillator.frequency.setValueAtTime(hz, at);
    oscillator.frequency.exponentialRampToValueAtTime(endHz, at + duration);
    envelope.gain.setValueAtTime(.0001, at);
    envelope.gain.exponentialRampToValueAtTime(volume, at + .009);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope).connect(this.master);
    oscillator.start(at);
    oscillator.stop(at + duration + .015);
  }

  grit(at, frequency, gain, rate) {
    const burst = this.context.createBufferSource();
    const band = this.context.createBiquadFilter();
    const volume = this.context.createGain();
    burst.buffer = this.gravel;
    burst.playbackRate.value = rate;
    band.type = 'bandpass';
    band.frequency.value = frequency;
    band.Q.value = .8;
    volume.gain.value = gain;
    burst.connect(band).connect(volume).connect(this.master);
    burst.start(at);
  }

  strike(at, hz, gain, length = .25) {
    this.tone(at, hz, hz * .995, length, gain, 'triangle');
    this.tone(at, hz * 2.76, hz * 2.71, length * .55, gain * .23);
    this.tone(at, hz * 5.34, hz * 5.30, length * .28, gain * .13);
  }

  cue(type, combo = 0) {
    if (this.context?.state !== 'running' || this.muted) return;
    const now = this.context.currentTime;
    switch (type) {
      case 'start':
        this.beat = 0;
        this.nextBeat = now + .26;
        this.strike(now, HZ(0), .19);
        this.strike(now + .09, HZ(7), .16);
        break;
      case 'jump':
        this.grit(now, 830, .12, 1.5);
        this.tone(now, 160, 510, .16, .14, 'triangle');
        break;
      case 'land':
        this.grit(now, 570, .16, .99);
        this.tone(now, 95, 49, .115, .12);
        break;
      case 'coin': {
        const notes = [0, 3, 7, 10, 12, 15, 19];
        const note = notes[(Math.max(1, combo) - 1) % notes.length];
        this.strike(now, HZ(note + 12), .17, .30);
        this.strike(now + .045, HZ(note + 19), .058, .24);
        break;
      }
      case 'hit':
        this.grit(now, 420, .55, .74);
        this.tone(now, 118, 38, .3, .27, 'triangle');
        break;
      case 'fall':
        this.tone(now, 410, 45, .4, .18, 'triangle');
        this.grit(now + .14, 850, .23, .70);
        break;
      case 'respawn':
        this.strike(now + .12, HZ(-5), .15);
        this.strike(now + .23, HZ(0), .09);
        break;
      case 'chest':
        this.grit(now, 1450, .30, 1.15);
        [0, 7, 12, 15, 19, 24].forEach((note, i) => this.strike(now + i * .073, HZ(note), .24 - i * .018, .52));
        break;
      case 'loss':
        [3, 0, -5].forEach((note, i) => this.strike(now + i * .14, HZ(note), .19, .49));
        break;
    }
  }

  update(playing, speed) {
    if (this.context?.state !== 'running' || this.muted) return;
    const now = this.context.currentTime;
    if (!playing) {
      this.nextBeat = now + .12;
      return;
    }
    if (this.nextBeat < now - .2) this.nextBeat = now + .04;
    if (this.nextBeat > now + .055) return;
    const note = STEPS[this.beat % STEPS.length];
    const at = Math.max(now, this.nextBeat);
    if (note !== null) this.strike(at, HZ(note), .05, .22);
    if (this.beat % 4 === 0) {
      this.tone(at, 94, 44, .15, .095);
      this.grit(at + .012, 2000, .045, 2.3);
    }
    this.beat += 1;
    this.nextBeat = at + .23 * (9.3 / speed);
  }
}
