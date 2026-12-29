export class BenchAudio {
  constructor(enabled) {
    this.enabled = enabled;
    this.context = null;
  }

  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!this.enabled || !Audio) return;
    try {
      if (!this.context) {
        const context = new Audio();
        this.context = context;
        this.bus = context.createGain();
        this.bus.gain.value = .32;
        this.bus.connect(context.destination);
        this.grit = context.createBuffer(1, Math.ceil(context.sampleRate * .14), context.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.enabled = false;
    }
  }

  resonator(at, frequency, end, duration, volume, wave = 'sine') {
    const { context } = this;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(frequency, at);
    oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }

  scrape(at, center, duration, volume) {
    const { context } = this;
    const source = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const envelope = context.createGain();
    source.buffer = this.grit;
    filter.type = 'bandpass';
    filter.frequency.value = center;
    filter.Q.value = 1.2;
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(envelope).connect(this.bus);
    source.start(at);
    source.stop(at + duration);
  }

  play(event) {
    if (!this.enabled || this.context?.state !== 'running') return;
    const at = this.context.currentTime;
    switch (event.type) {
      case 'select':
        for (let tooth = 0; tooth < 3; tooth++) {
          const time = at + tooth * .023;
          this.scrape(time, 2800 + tooth * 390, .028, .27);
          this.resonator(time, 665 + tooth * 105, 390, .034, .08, 'triangle');
        }
        break;
      case 'move':
        this.scrape(at, 1330, .065, .18);
        this.scrape(at + .16, 2400, .047, .44);
        this.resonator(at + .16, 470, 240, .1, .28, 'triangle');
        this.resonator(at + .164, 2320, 1500, .13, .08);
        break;
      case 'drop':
        event.dropped.slice(0, 5).forEach((index, order) => {
          const time = at + .08 + order * .055;
          const pitch = 235 + (index % 6) * 42;
          this.scrape(time, 930, .13, .43);
          this.resonator(time, pitch, pitch * .86, .19, .32, 'triangle');
          this.resonator(time + .012, pitch * 4.16, pitch * 3.86, .26, .12);
        });
        break;
      case 'victory':
        [392, 494, 587, 784].forEach((pitch, step) => {
          const time = at + .24 + step * .105;
          this.resonator(time, pitch, pitch * .998, .3, .21, 'triangle');
          this.resonator(time, pitch * 2.7, pitch * 2.69, .17, .07);
        });
        break;
      case 'gameover':
        this.scrape(at + .19, 560, .13, .42);
        this.resonator(at + .19, 183, 86, .28, .31, 'triangle');
        break;
      case 'empty':
      case 'undo':
        this.scrape(at, 1150, .05, .18);
        this.resonator(at, 320, 225, .07, .11);
        break;
    }
  }
}
