const NOTES = [146.83, 146.83, 0, 220, 130.81, 0, 164.81, 196];

export class ChaseAudio {
  constructor(muted = false) {
    this.muted = muted;
    this.beat = -1;
  }

  unlock() {
    if (this.muted) return;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      if (!this.context) {
        this.context = new Audio();
        this.master = this.context.createGain();
        this.master.gain.value = .56;
        this.master.connect(this.context.destination);
        this.noise = this.context.createBuffer(1, this.context.sampleRate * .24, this.context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      // Audio is optional in hosts that restrict playback.
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (!muted) this.unlock();
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : .56, this.context.currentTime, .02);
  }

  get audible() { return !this.muted && this.context?.state === 'running'; }

  tone(from, to, duration, volume, wave = 'triangle', delay = 0) {
    if (!this.audible) return;
    const time = this.context.currentTime + delay;
    const source = this.context.createOscillator();
    const envelope = this.context.createGain();
    source.type = wave;
    source.frequency.setValueAtTime(from, time);
    source.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(envelope).connect(this.master);
    source.start(time);
    source.stop(time + duration + .01);
  }

  rustle(duration, volume, from, to) {
    if (!this.audible) return;
    const time = this.context.currentTime;
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + duration);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.001, time + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(time);
    source.stop(time + duration);
  }

  cue(kind) {
    if (!this.audible) return;
    switch (kind) {
      case 'start':
        [330, 440, 660].forEach((note, i) => this.tone(note, note * 1.12, .15, .13, 'triangle', i * .075));
        break;
      case 'coin':
        this.tone(960, 1100, .09, .16, 'sine');
        this.tone(1479, 1568, .15, .12, 'triangle', .05);
        break;
      case 'shield':
      case 'block':
        this.tone(410, 1120, .19, .13, 'sine');
        this.tone(872, 580, .17, .075, 'triangle', .07);
        break;
      case 'frost':
        [1319, 1760, 2217].forEach((note, i) => this.tone(note, note * .94, .24, .065, 'sine', i * .05));
        break;
      case 'arm':
        this.tone(455, 650, .09, .1, 'triangle');
        this.tone(590, 830, .075, .08, 'triangle', .13);
        break;
      case 'dash':
        this.rustle(.17, .16, 680, 2440);
        this.tone(265, 440, .14, .115, 'sine');
        break;
      case 'trap':
      case 'crash':
        this.rustle(.15, .3, 1750, 370);
        this.tone(kind === 'trap' ? 115 : 190, 57, .2, .22);
        this.tone(590, 365, .14, .09, 'triangle', .045);
        break;
      case 'win':
        [392, 494, 587, 784, 988].forEach((note, i) => this.tone(note, note * 1.018, .23, .13, 'triangle', i * .095));
        this.tone(196, 196, .36, .15, 'sine', .34);
        break;
      case 'loss':
        this.rustle(.19, .18, 1200, 250);
        [350, 247, 147].forEach((note, i) => this.tone(note, note * .83, .22, .12, 'triangle', i * .105));
        break;
    }
  }

  chase(elapsed, pace) {
    const beat = Math.floor(elapsed * 5.7 * pace);
    if (beat === this.beat) return;
    this.beat = beat;
    const note = NOTES[beat % NOTES.length];
    if (note) this.tone(note, note * .76, .105, .07);
    if (beat % 2) this.rustle(.045, .045, 3100, 1250);
  }
}
