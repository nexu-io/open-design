export class ReefAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    if (!this.context) {
      try {
        this.context = new AudioContext();
      } catch {
        return;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  note(start, length, from, to, volume, wave = 'sine') {
    const ctx = this.context;
    const source = ctx.createOscillator();
    const gain = ctx.createGain();
    source.type = wave;
    source.frequency.setValueAtTime(from, start);
    source.frequency.exponentialRampToValueAtTime(to, start + length);
    gain.gain.setValueAtTime(.001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + .012);
    gain.gain.exponentialRampToValueAtTime(.001, start + length);
    source.connect(gain).connect(ctx.destination);
    source.start(start);
    source.stop(start + length + .01);
  }

  fizz(start, length, frequency, volume, type) {
    const ctx = this.context;
    const noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * length), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) samples[index] = Math.random() * 2 - 1;
    const source = ctx.createBufferSource();
    source.buffer = noise;
    const filter = ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(frequency, start);
    filter.frequency.exponentialRampToValueAtTime(frequency * .45, start + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(.001, start + length);
    source.connect(filter).connect(gain).connect(ctx.destination);
    source.start(start);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const time = this.context.currentTime;
    switch (event) {
      case 'pin':
        this.note(time, .12, 410, 240, .085, 'triangle');
        this.note(time + .02, .15, 1030, 990, .036);
        this.fizz(time, .075, 2300, .08, 'bandpass');
        break;
      case 'flow_w':
      case 'water':
      case 'drain':
        for (let i = 0; i < 3; i += 1) this.note(time + i * .045, .105, 285 + i * 135, 500 + i * 200, .055);
        break;
      case 'flow_s':
      case 'bite':
        this.note(time, .21, 118, 64, .07, 'triangle');
        this.note(time + .08, .15, 99, 54, .046);
        break;
      case 'flow_l':
        this.fizz(time, .21, 540, .11, 'lowpass');
        break;
      case 'steam':
        this.fizz(time, .42, 3100, .2, 'bandpass');
        this.note(time, .18, 140, 58, .07);
        break;
      case 'win':
        [523.25, 659.25, 783.99, 880, 1046.5].forEach((pitch, i) => {
          this.note(time + i * .089, .4, pitch * .99, pitch, .078);
          this.note(time + i * .089, .25, pitch * 2, pitch * 2, .022);
        });
        break;
      case 'loss':
        this.fizz(time, .26, 580, .12, 'lowpass');
        this.note(time, .51, 270, 85, .1, 'triangle');
        break;
      default:
        break;
    }
  }
}
