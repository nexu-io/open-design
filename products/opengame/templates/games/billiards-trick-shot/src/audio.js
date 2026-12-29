export class PoolAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    if (!this.context) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      this.context = new Audio();
      const { sampleRate } = this.context;
      this.noise = this.context.createBuffer(1, sampleRate * .23, sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  output(x) {
    const ctx = this.context;
    if (!ctx.createStereoPanner) return ctx.destination;
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.max(-.85, Math.min(.85, x / 7));
    pan.connect(ctx.destination);
    return pan;
  }

  tone(output, t, length, from, to, loudness, wave = 'sine') {
    const ctx = this.context, oscillator = ctx.createOscillator(), gain = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, t);
    oscillator.frequency.exponentialRampToValueAtTime(to, t + length);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(loudness, t + .005);
    gain.gain.exponentialRampToValueAtTime(.0001, t + length);
    oscillator.connect(gain).connect(output);
    oscillator.start(t);
    oscillator.stop(t + length + .01);
  }

  noiseHit(output, t, length, frequency, volume) {
    const ctx = this.context, source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), gain = ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.value = frequency;
    filter.Q.value = 1.5;
    gain.gain.setValueAtTime(volume, t);
    gain.gain.exponentialRampToValueAtTime(.0001, t + length);
    source.connect(filter).connect(gain).connect(output);
    source.start(t);
    source.stop(t + length);
  }

  play(event) {
    const ctx = this.context;
    if (!ctx || ctx.state !== 'running' || this.muted) return;
    const t = ctx.currentTime, output = this.output(event.x ?? 0);
    const impact = Math.min(1, (event.strength ?? 1) / 10);
    const tone = (delay, length, from, to, gain, wave) => this.tone(output, t + delay, length, from, to, gain, wave);
    switch (event.type) {
      case 'strike':
        this.noiseHit(output, t, .055, 920, .29 + event.strength * .26);
        tone(0, .078, 240, 104, .11 + event.strength * .12, 'triangle');
        break;
      case 'clack':
        this.noiseHit(output, t, .022, 4200, .06 + impact * .33);
        tone(0, .036, 1590 + impact * 365, 1000, .035 + impact * .14, 'triangle');
        break;
      case 'rail':
        this.noiseHit(output, t, .05, 410, .025 + impact * .22);
        tone(0, .057, 158, 84, .03 + impact * .09);
        break;
      case 'scratch':
      case 'pocket':
        this.noiseHit(output, t, .145, 410, .23);
        tone(0, .14, 191, 58, .19, 'triangle');
        if (event.type === 'pocket') {
          tone(.075, .23, 440, 439, .07);
          tone(.12, .28, event.points > 100 ? 659.25 : 554.37, event.points > 100 ? 659 : 554, .055);
        }
        break;
      case 'victory':
        [329.63, 415.30, 493.88, 659.25].forEach((note, i) => tone(i * .085, .35, note, note * .999, .085, 'triangle'));
        break;
    }
  }
}
