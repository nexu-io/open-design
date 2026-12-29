// Glass bells, sword scrapes and chest latches are synthesized on demand.
export class TowerAudio {
  constructor() {
    this.muted = false;
  }

  unlock() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context || this.muted) return;
    if (!this.context) {
      this.context = new Context();
      this.output = this.context.createGain();
      this.output.gain.value = .5;
      this.output.connect(this.context.destination);
      const n = Math.floor(this.context.sampleRate * .24);
      this.noise = this.context.createBuffer(1, n, this.context.sampleRate);
      const samples = this.noise.getChannelData(0);
      for (let i = 0; i < n; i++) samples[i] = (Math.random()*2-1) * (1-i/n);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }

  tone(time, frequency, length, volume, type = 'sine', end = frequency) {
    const oscillator = this.context.createOscillator();
    const envelope = this.context.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, time);
    oscillator.frequency.exponentialRampToValueAtTime(end, time+length);
    envelope.gain.setValueAtTime(.001, time);
    envelope.gain.exponentialRampToValueAtTime(volume, time+.012);
    envelope.gain.exponentialRampToValueAtTime(.001, time+length);
    oscillator.connect(envelope).connect(this.output);
    oscillator.start(time);
    oscillator.stop(time+length);
  }

  bell(time, frequency, volume = .24) {
    this.tone(time, frequency, .44, volume, 'triangle');
    this.tone(time, frequency*2.76, .18, volume*.19);
    this.tone(time, frequency*4.07, .09, volume*.09);
  }

  scrape(time, frequency, length, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.noise;
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(frequency, time);
    filter.frequency.exponentialRampToValueAtTime(frequency*.28, time+length);
    filter.Q.value = 1.2;
    envelope.gain.setValueAtTime(volume, time);
    envelope.gain.exponentialRampToValueAtTime(.001, time+length);
    source.connect(filter).connect(envelope).connect(this.output);
    source.start(time);
    source.stop(time+length);
  }

  play(type, chain = 1) {
    if (this.muted || this.context?.state !== 'running') return;
    const t = this.context.currentTime;
    switch (type) {
      case 'start':
        [392, 523.25, 659.25].forEach((note, i) => this.bell(t+i*.09, note, .15));
        break;
      case 'foe':
        this.scrape(t, 3900, .15, .34);
        this.tone(t, 149, .14, .31, 'triangle', 55);
        this.bell(t+.065, 520*2**((Math.min(chain, 7)-1)/12));
        break;
      case 'chest':
        this.scrape(t, 1900, .065, .22);
        this.scrape(t+.075, 2900, .055, .19);
        [659.25, 880, 1046.5, 1318.5].forEach((note, i) => this.bell(t+.1+i*.067, note));
        break;
      case 'locked':
        this.tone(t, 180, .14, .17, 'triangle', 132);
        this.scrape(t+.03, 980, .09, .16);
        break;
      case 'loss':
        this.scrape(t, 960, .24, .34);
        [196, 155.56, 110].forEach((note, i) => this.tone(t+i*.095, note, .28, .21, 'triangle', note*.87));
        break;
      case 'win':
        [392, 523.25, 659.25, 783.99, 1046.5].forEach((note, i) => this.bell(t+i*.1, note, .19));
        this.tone(t+.28, 261.63, .63, .17, 'triangle');
        break;
    }
  }
}
