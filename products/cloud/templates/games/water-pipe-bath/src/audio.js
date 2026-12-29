export class WaterworksAudio {
  constructor() {
    this.muted = false;
    this.context = null;
    this.stream = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext ?? window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        const context = new Audio();
        this.context = context;
        this.output = context.createGain();
        this.output.gain.value = .43;
        this.output.connect(context.destination);
        this.noise = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
        const samples = this.noise.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  mute(value) {
    this.muted = value;
    if (this.output) this.output.gain.setTargetAtTime(value ? 0 : .43, this.context.currentTime, .025);
    if (value) this.flow(false);
    else this.unlock();
  }

  pitch(from, to, duration, volume, shape = 'sine', delay = 0) {
    const context = this.context;
    const start = context.currentTime + delay;
    const voice = context.createOscillator();
    const gain = context.createGain();
    voice.type = shape;
    voice.frequency.setValueAtTime(from, start);
    voice.frequency.exponentialRampToValueAtTime(to, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .009);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    voice.connect(gain).connect(this.output);
    voice.start(start);
    voice.stop(start + duration + .01);
  }

  wash(freq, duration, volume, delay = 0) {
    const context = this.context;
    const start = context.currentTime + delay;
    const voice = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const gain = context.createGain();
    voice.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freq, start);
    filter.frequency.exponentialRampToValueAtTime(freq * .57, start + duration);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .015);
    gain.gain.exponentialRampToValueAtTime(.001, start + duration);
    voice.connect(filter).connect(gain).connect(this.output);
    voice.start(start, Math.random() * .7);
    voice.stop(start + duration);
  }

  flow(active, fill = 0) {
    const context = this.context;
    if (!context) return;
    const now = context.currentTime;
    if ((!active || this.muted) && this.stream) {
      const { voice, gain } = this.stream;
      gain.gain.setTargetAtTime(.001, now, .045);
      voice.stop(now + .23);
      this.stream = null;
    }
    if (!active || this.muted || context.state !== 'running') return;
    if (!this.stream) {
      const voice = context.createBufferSource();
      const filter = context.createBiquadFilter();
      const gain = context.createGain();
      voice.buffer = this.noise;
      voice.loop = true;
      filter.type = 'bandpass';
      filter.frequency.value = 660;
      gain.gain.value = .001;
      gain.gain.setTargetAtTime(.12, now, .13);
      voice.connect(filter).connect(gain).connect(this.output);
      voice.start();
      this.stream = { voice, filter, gain };
    }
    this.stream.filter.frequency.setTargetAtTime(660 + fill * 330, now, .06);
  }

  play({ type, id, count }) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (type) {
      case 'dig':
        this.wash(820 + (id % 6) * 135, .15, .22);
        this.pitch(133, 69, .09, .05);
        break;
      case 'rotate':
        this.pitch(310, 152, .10, .13, 'triangle');
        this.pitch(1420, 1030, .08, .035, 'sine', .023);
        break;
      case 'release':
        this.wash(1060, .27, .25);
        this.pitch(145, 385, .18, .16, 'triangle');
        break;
      case 'combo':
        for (let i = 0; i < 3; i++) this.pitch(310 + count * 7 + i * 125, 450 + i * 190, .16, .14, 'sine', i * .09);
        break;
      case 'win':
        this.wash(1550, .35, .25);
        [523, 659, 784, 1047].forEach((note, i) => this.pitch(note, note * .97, .32, .14, 'sine', i * .085));
        break;
      case 'loss':
        this.wash(500, .36, .28);
        this.pitch(370, 105, .34, .15, 'triangle');
        this.pitch(135, 76, .22, .09, 'sine', .16);
        break;
    }
  }
}
