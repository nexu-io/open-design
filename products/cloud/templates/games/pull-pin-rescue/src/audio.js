export class VaultAudio {
  constructor() {
    this.muted = false;
    this.context = null;
  }

  unlock() {
    if (this.muted) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    try {
      if (!this.context) {
        this.context = new Audio();
        this.output = this.context.createGain();
        this.output.gain.value = .35;
        this.output.connect(this.context.destination);
        this.grit = this.context.createBuffer(1, this.context.sampleRate * .5, this.context.sampleRate);
        const samples = this.grit.getChannelData(0);
        for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  mute(value) {
    this.muted = value;
    if (this.output && this.context) this.output.gain.value = value ? 0 : .35;
  }

  play(cue) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime + .012;
    switch (cue) {
      case 'pull':
        this.noise(t, .15, 3100, 1000, .22);
        this.tone(t + .03, .16, 920, 560, .13, 'triangle');
        this.tone(t + .10, .15, 1690, 1450, .065);
        break;
      case 'steam':
        this.noise(t, .42, 6000, 850, .34);
        this.tone(t, .21, 230, 92, .19, 'triangle');
        break;
      case 'flare':
        this.noise(t, .33, 1250, 170, .43);
        this.tone(t, .22, 110, 42, .3, 'triangle');
        this.tone(t + .1, .25, 470, 170, .13, 'triangle');
        break;
      case 'snap':
        this.noise(t, .15, 2800, 500, .34);
        this.tone(t, .12, 175, 45, .28, 'triangle');
        this.tone(t + .055, .16, 1060, 630, .12);
        break;
      case 'treasure':
        [660, 880, 1320].forEach((note, i) => this.tone(t + i * .047, .30, note, note, .16 - i * .02, 'triangle'));
        break;
      case 'win':
        [392, 494, 587, 784, 988].forEach((note, i) => {
          this.tone(t + i * .084, .43, note, note, .16, 'triangle');
          this.tone(t + i * .084, .29, note * 2.01, note * 2.01, .05);
        });
        break;
      case 'loss':
        this.noise(t, .28, 1000, 150, .32);
        this.tone(t, .54, 200, 48, .26, 'triangle');
        this.tone(t + .12, .4, 144, 43, .18);
        break;
      case 'land':
        this.tone(t, .13, 150, 66, .15);
        break;
    }
  }

  envelope(at, duration, volume) {
    const gain = this.context.createGain();
    gain.gain.setValueAtTime(.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + .009);
    gain.gain.exponentialRampToValueAtTime(.001, at + duration);
    gain.connect(this.output);
    return gain;
  }

  tone(at, duration, from, to, volume, wave = 'sine') {
    const tone = this.context.createOscillator();
    const envelope = this.envelope(at, duration, volume);
    tone.type = wave;
    tone.frequency.setValueAtTime(from, at);
    tone.frequency.exponentialRampToValueAtTime(to, at + duration * .85);
    tone.connect(envelope);
    tone.onended = () => {
      tone.disconnect();
      envelope.disconnect();
    };
    tone.start(at);
    tone.stop(at + duration);
  }

  noise(at, duration, from, to, volume) {
    const source = this.context.createBufferSource();
    source.buffer = this.grit;
    const filter = this.context.createBiquadFilter();
    const envelope = this.envelope(at, duration, volume);
    filter.type = 'bandpass';
    filter.Q.value = .65;
    filter.frequency.setValueAtTime(from, at);
    filter.frequency.exponentialRampToValueAtTime(to, at + duration);
    source.connect(filter).connect(envelope);
    source.onended = () => {
      source.disconnect();
      filter.disconnect();
      envelope.disconnect();
    };
    source.start(at, Math.random() * .05);
    source.stop(at + duration);
  }
}
