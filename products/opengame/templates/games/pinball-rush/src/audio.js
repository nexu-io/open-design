export class PinballAudio {
  constructor() {
    this.enabled = true;
  }

  unlock() {
    if (!this.enabled) return;
    if (!this.ctx) {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) return;
      try {
        this.ctx = new Audio();
        this.bus = this.ctx.createGain();
        this.bus.gain.value = 0.56;
        const limiter = this.ctx.createDynamicsCompressor();
        limiter.threshold.value = -19;
        limiter.knee.value = 13;
        limiter.ratio.value = 7;
        this.bus.connect(limiter).connect(this.ctx.destination);
        this.noise = this.ctx.createBuffer(1, Math.ceil(this.ctx.sampleRate * .48), this.ctx.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.bus) this.bus.gain.setTargetAtTime(enabled ? .56 : 0, this.ctx.currentTime, .025);
  }

  output(x) {
    if (!this.ctx.createStereoPanner) return this.bus;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = Math.max(-.8, Math.min(.8, (x - 187) / 200));
    pan.connect(this.bus);
    return pan;
  }

  envelope(time, duration, volume, output) {
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(.0001, time);
    gain.gain.exponentialRampToValueAtTime(volume, time + .004);
    gain.gain.exponentialRampToValueAtTime(.0001, time + duration);
    gain.connect(output);
    return gain;
  }

  tone(out, t, freq, end, duration, volume, shape = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.envelope(t, duration, volume, out);
    osc.type = shape;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(end, t + duration);
    osc.connect(gain);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(t);
    osc.stop(t + duration);
  }

  contact(out, t, frequency, duration, volume, filterType = 'bandpass') {
    const noise = this.ctx.createBufferSource();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.envelope(t, duration, volume, out);
    noise.buffer = this.noise;
    filter.type = filterType;
    filter.frequency.setValueAtTime(frequency, t);
    filter.frequency.exponentialRampToValueAtTime(frequency * .48, t + duration);
    filter.Q.value = 1.8;
    noise.connect(filter).connect(gain);
    noise.onended = () => { noise.disconnect(); filter.disconnect(); gain.disconnect(); };
    noise.start(t);
    noise.stop(t + duration);
  }

  play({ type, x = 187, side, multiplier = 1 }) {
    if (!this.enabled || this.ctx?.state !== 'running') return;
    const out = this.output(type === 'flip' ? (side === 0 ? 70 : 304) : x);
    const t = this.ctx.currentTime;
    const tone = (freq, end, dur, vol, shape, delay = 0) => this.tone(out, t + delay, freq, end, dur, vol, shape);
    const contact = (freq, dur, vol, filter) => this.contact(out, t, freq, dur, vol, filter);

    switch (type) {
      case 'flip':
      case 'strike':
        contact(type === 'strike' ? 1850 : 1130, .055, type === 'strike' ? .17 : .1);
        tone(174, 69, .071, .13, 'triangle');
        break;
      case 'sling':
        contact(800, .082, .105);
        tone(165, 103, .08, .11, 'triangle');
        break;
      case 'launch':
        contact(1050, .18, .19);
        tone(102, 412, .26, .14, 'triangle');
        tone(510, 852, .11, .07, 'sine', .10);
        break;
      case 'bumper': {
        const pitch = (x < 150 ? 262 : x > 225 ? 330 : 392) * (1 + (multiplier - 1) * .115);
        contact(1300, .055, .105);
        tone(pitch * 1.16, pitch, .20, .18, 'triangle');
        tone(pitch * 2.67, pitch * 2.52, .16, .064);
        break;
      }
      case 'target':
        contact(2650, .052, .16);
        tone(645, 617, .16, .16);
        tone(1620, 1540, .13, .056);
        break;
      case 'drain':
        contact(430, .27, .13, 'lowpass');
        tone(190, 52, .29, .165, 'triangle');
        break;
      default: {
        const melodies = {
          start: [262, 392, 523],
          bank: [392, 494, 587, 784],
          victory: [392, 494, 587, 784, 988],
          gameover: [392, 311, 196],
        };
        melodies[type]?.forEach((freq, i) => {
          tone(freq, freq * .996, .23, .15, 'triangle', i * .11);
          tone(freq * 2.01, freq * 2, .14, .045, 'sine', i * .11);
        });
      }
    }
    if (out !== this.bus) setTimeout(() => out.disconnect(), 900);
  }
}
