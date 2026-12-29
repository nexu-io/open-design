export class ReefAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      try {
        this.context = new Audio();
      } catch {
        return;
      }
      const context = this.context;
      this.output = context.createGain();
      this.output.gain.value = this.muted ? 0 : .36;
      this.output.connect(context.destination);
      this.foam = context.createBuffer(1, Math.round(context.sampleRate * .25), context.sampleRate);
      const samples = this.foam.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  toggle() {
    this.muted = !this.muted;
    if (this.output) this.output.gain.setTargetAtTime(this.muted ? 0 : .36, this.context.currentTime, .015);
    return this.muted;
  }

  bubble(time, from, to, length, volume, wave = 'sine') {
    const context = this.context;
    const voice = context.createOscillator();
    const envelope = context.createGain();
    voice.type = wave;
    voice.frequency.setValueAtTime(from, time);
    voice.frequency.exponentialRampToValueAtTime(to, time + length);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    voice.connect(envelope).connect(this.output);
    voice.start(time);
    voice.stop(time + length + .01);
  }

  wash(time, from, to, length, volume) {
    const context = this.context;
    const splash = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    splash.buffer = this.foam;
    filter.type = 'bandpass';
    filter.Q.value = 1.1;
    filter.frequency.setValueAtTime(from, time);
    filter.frequency.exponentialRampToValueAtTime(to, time + length);
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.001, time + length);
    splash.connect(filter).connect(envelope).connect(this.output);
    splash.start(time);
    splash.stop(time + length);
  }

  play(event, combo = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    switch (event) {
      case 'dive':
        this.wash(t, 890, 210, .15, .2);
        this.bubble(t, 290, 135, .13, .11);
        this.bubble(t + .038, 440, 560, .09, .045);
        break;
      case 'start':
        this.wash(t, 240, 830, .23, .24);
        this.bubble(t, 130, 295, .23, .24);
        this.bubble(t + .08, 310, 430, .21, .13);
        break;
      case 'pearl': {
        const note = 380 * 2 ** (([0, 3, 5, 7, 10, 12, 15, 17][Math.min(combo - 1, 7)]) / 12);
        this.bubble(t, note * .87, note, .21, .24);
        this.bubble(t + .037, note * 1.92, note * 2.03, .16, .085);
        this.bubble(t + .075, note * 2.86, note * 3.03, .11, .045);
        break;
      }
      case 'hit':
        this.wash(t, 460, 105, .23, .49);
        this.bubble(t, 143, 45, .19, .3, 'triangle');
        break;
      case 'loss':
        this.bubble(t + .11, 260, 189, .26, .16);
        this.bubble(t + .26, 161, 93, .43, .18);
        break;
      case 'win':
        [392, 494, 587, 784].forEach((note, i) => {
          this.bubble(t + i * .095, note * .93, note, .45, .19);
          this.bubble(t + i * .095 + .025, note * 1.96, note * 2, .27, .04);
        });
        this.wash(t + .24, 430, 2030, .24, .17);
        break;
    }
  }
}
