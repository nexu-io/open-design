export class WatchAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    if (!this.context) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      this.context = new AudioContext();
      this.bus = this.context.createGain();
      this.bus.gain.value = this.muted ? 0 : .43;
      this.bus.connect(this.context.destination);

      const duration = .19;
      this.static = this.context.createBuffer(1, Math.ceil(this.context.sampleRate * duration), this.context.sampleRate);
      const data = this.static.getChannelData(0);
      for (let i = 0; i < data.length; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / data.length) ** 2;
      }
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.context) this.bus.gain.setTargetAtTime(muted ? 0 : .43, this.context.currentTime, .022);
  }

  voice(at, { from, to, span, wave = 'sine', gain = .15, vibrato = 0 }) {
    const oscillator = this.context.createOscillator();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, at);
    oscillator.frequency.exponentialRampToValueAtTime(to, at + span);
    if (vibrato) {
      const flutter = this.context.createOscillator();
      const depth = this.context.createGain();
      flutter.frequency.value = 25;
      depth.gain.value = vibrato;
      flutter.connect(depth).connect(oscillator.frequency);
      flutter.start(at);
      flutter.stop(at + span);
    }
    const envelope = this.context.createGain();
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.exponentialRampToValueAtTime(gain, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + span);
    oscillator.connect(envelope).connect(this.bus);
    oscillator.start(at);
    oscillator.stop(at + span);
  }

  crackle(at) {
    const noise = this.context.createBufferSource();
    noise.buffer = this.static;
    const filter = this.context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 2.8;
    filter.frequency.setValueAtTime(2200, at);
    filter.frequency.exponentialRampToValueAtTime(420, at + .17);
    const gain = this.context.createGain();
    gain.gain.value = .28;
    noise.connect(filter).connect(gain).connect(this.bus);
    noise.start(at);
  }

  play(cue) {
    if (!this.context || this.muted) return;
    const at = this.context.currentTime;
    switch (cue) {
      case 'shot':
        this.crackle(at);
        this.voice(at, { from: 590, to: 92, span: .21, wave: 'triangle', gain: .28, vibrato: 34 });
        this.voice(at + .018, { from: 920, to: 425, span: .1, gain: .12 });
        break;
      case 'scanOn':
      case 'scanOff': {
        const base = cue === 'scanOn' ? [270, 405, 625] : [625, 405, 270];
        base.forEach((frequency, i) => this.voice(at + i * .055, {
          from: frequency, to: frequency * 1.21, span: .19, wave: 'triangle', vibrato: 12,
        }));
        break;
      }
      case 'clean':
        this.voice(at + .06, { from: 392, to: 660, span: .26, wave: 'triangle' });
        this.voice(at + .12, { from: 784, to: 790, span: .38, gain: .12, vibrato: 9 });
        break;
      case 'warning':
        this.voice(at + .04, { from: 221, to: 132, span: .35, wave: 'triangle', vibrato: 26 });
        break;
      case 'victory':
        [392, 494, 587, 784].forEach((frequency, i) => this.voice(at + .14 + i * .09, {
          from: frequency, to: frequency, span: .4, wave: 'triangle', gain: .12,
        }));
        break;
      case 'start':
        this.voice(at, { from: 150, to: 300, span: .2, wave: 'triangle', vibrato: 10 });
        this.voice(at + .15, { from: 513, to: 539, span: .22 });
        break;
    }
  }
}
