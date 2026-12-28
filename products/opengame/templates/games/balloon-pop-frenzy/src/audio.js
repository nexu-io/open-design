// Short pitch drops and filtered noise imitate the snap of rubber under tension.
export class BalloonAudio {
  unlock() {
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.context) {
      this.context = new Audio();
      this.output = this.context.createDynamicsCompressor();
      this.output.connect(this.context.destination);
      const length = Math.ceil(this.context.sampleRate * .15);
      this.noise = this.context.createBuffer(1, length, this.context.sampleRate);
      const wave = this.noise.getChannelData(0);
      for (let i = 0; i < length; i++) wave[i] = Math.random() * 2 - 1;
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(from, to, when, duration, volume, wave = 'sine') {
    const ctx = this.context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = wave;
    oscillator.frequency.setValueAtTime(from, when);
    oscillator.frequency.exponentialRampToValueAtTime(to, when + duration);
    envelope.gain.setValueAtTime(.001, when);
    envelope.gain.exponentialRampToValueAtTime(volume, when + .009);
    envelope.gain.exponentialRampToValueAtTime(.001, when + duration);
    oscillator.connect(envelope);
    envelope.connect(this.output);
    oscillator.start(when);
    oscillator.stop(when + duration + .01);
  }

  snap(when, pitch, volume, duration = .075) {
    const ctx = this.context;
    const source = ctx.createBufferSource();
    const filter = ctx.createBiquadFilter();
    const envelope = ctx.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.Q.value = .85;
    filter.frequency.setValueAtTime(pitch, when);
    filter.frequency.exponentialRampToValueAtTime(pitch * .27, when + duration);
    envelope.gain.setValueAtTime(volume, when);
    envelope.gain.exponentialRampToValueAtTime(.001, when + duration);
    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(this.output);
    source.start(when);
    source.stop(when + duration);
  }

  play(event) {
    if (this.context?.state !== 'running') return;
    const when = this.context.currentTime + .012;
    switch (event.type) {
      case 'pop': {
        const pitch = [330, 392, 494, 587, 698][event.combo - 1] ?? 698;
        for (let i = 0; i < Math.min(event.balloons.length, 6); i++) {
          this.snap(when + i * .017, 2400 + i * 145, .32 / (1 + i * .12));
        }
        this.tone(pitch * 1.3, pitch * .74, when, .13, .18, 'triangle');
        this.tone(pitch * 2, pitch * 1.98, when + .065, .13, .05);
        break;
      }
      case 'blast':
        this.snap(when, 3100, .66, .14);
        this.tone(235, 51, when, .28, .22, 'triangle');
        [523, 659, 784, 1046, 1318].forEach((note, i) => this.tone(note, note * .994, when + i * .05, .24, .09));
        break;
      case 'charge':
        [740, 932, 1109].forEach((note, i) => this.tone(note, note, when + .1 + i * .054, .16, .075));
        break;
      case 'miss':
        this.tone(235, 170, when, .1, .09, 'triangle');
        break;
      case 'victory':
        [523, 659, 784, 1046].forEach((note, i) => this.tone(note, note, when + .19 + i * .105, .32, .1));
        break;
      case 'gameover':
        this.tone(310, 140, when, .27, .11, 'triangle');
        this.tone(195, 105, when + .12, .35, .075);
        break;
    }
  }
}
