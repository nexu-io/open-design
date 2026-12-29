const TONES = { C: 523.25, M: 587.33, Y: 659.25, B: 698.46, L: 783.99 };

export class HarborAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (this.muted) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.bus = this.context.createGain();
        this.bus.gain.value = .45;
        this.bus.connect(this.context.destination);
        this.splash = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * .42), this.context.sampleRate);
        const data = this.splash.getChannelData(0);
        let filtered = 0;
        for (let i = 0; i < data.length; i++) {
          filtered = (Math.random() * 2 - 1) * .55 + filtered * .45;
          data[i] = filtered;
        }
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  mute(muted) {
    this.muted = muted;
    if (this.bus) this.bus.gain.setTargetAtTime(muted ? 0 : .45, this.context.currentTime, .03);
  }

  tone(type, from, to, volume, duration, when = 0) {
    const context = this.context;
    const time = context.currentTime + when;
    const osc = context.createOscillator();
    const env = context.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, time);
    osc.frequency.exponentialRampToValueAtTime(to, time + duration);
    env.gain.setValueAtTime(.001, time);
    env.gain.exponentialRampToValueAtTime(volume, time + .013);
    env.gain.exponentialRampToValueAtTime(.001, time + duration);
    osc.connect(env).connect(this.bus);
    osc.start(time);
    osc.stop(time + duration);
  }

  wash(duration, volume) {
    const context = this.context;
    const time = context.currentTime;
    const noise = context.createBufferSource();
    const filter = context.createBiquadFilter();
    const env = context.createGain();
    noise.buffer = this.splash;
    filter.type = 'bandpass';
    filter.Q.value = .73;
    filter.frequency.setValueAtTime(1750, time);
    filter.frequency.exponentialRampToValueAtTime(420, time + duration);
    env.gain.setValueAtTime(volume, time);
    env.gain.exponentialRampToValueAtTime(.001, time + duration);
    noise.connect(filter).connect(env).connect(this.bus);
    noise.start(time);
    noise.stop(time + duration);
  }

  play(type, boat, seat) {
    if (this.muted || this.context?.state !== 'running') return;
    switch (type) {
      case 'start':
        [392, 523.25, 659.25].forEach((note, i) => this.tone('triangle', note, note, .17, .23, i * .065));
        break;
      case 'launch':
        this.wash(.26, .3);
        this.tone('sine', 196, 97, .1, .15);
        break;
      case 'dock':
        this.tone('triangle', 257, 111, .15, .085);
        this.wash(.14, .17);
        break;
      case 'board': {
        const note = TONES[boat.color] * (seat ? 1.25 : 1);
        this.tone('sine', note * .79, note, .2, .17);
        this.tone('triangle', note * 1.5, note * 1.5, .05, .13, .045);
        break;
      }
      case 'sail':
        this.wash(.39, .25);
        this.tone('triangle', 155, 148, .18, .41, .11);
        this.tone('sine', 311, 295, .09, .35, .11);
        break;
      case 'reject':
        this.tone('triangle', 156, 85, .15, .14);
        break;
      case 'victory':
        [523.25, 659.25, 783.99, 1046.5].forEach((note, i) => this.tone('triangle', note, note, .19, .47, i * .11));
        break;
      case 'gameover':
        this.tone('sine', 261.63, 196, .18, .32);
        this.tone('triangle', 196, 130.81, .13, .36, .16);
        break;
    }
  }
}
