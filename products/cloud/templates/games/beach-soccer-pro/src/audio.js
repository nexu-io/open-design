// The beach sound palette layers a sand scrape, a leather impact and short steel-drum tones.
export class BeachAudio {
  constructor() {
    this.context = null;
    this.muted = false;
  }

  unlock() {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext || this.muted) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = .52;
        this.master.connect(this.context.destination);
        this.sand = this.context.createBuffer(1, this.context.sampleRate * .48, this.context.sampleRate);
        const data = this.sand.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch {
      this.context = null;
    }
  }

  toggle() {
    this.muted = !this.muted;
    if (this.muted && this.context) this.master.gain.setValueAtTime(0, this.context.currentTime);
    if (!this.muted) {
      this.unlock();
      if (this.context) this.master.gain.setValueAtTime(.52, this.context.currentTime);
    }
    return this.muted;
  }

  tone(at, from, to, duration, volume, shape = 'sine') {
    const osc = this.context.createOscillator();
    const envelope = this.context.createGain();
    osc.type = shape;
    osc.frequency.setValueAtTime(from, at);
    osc.frequency.exponentialRampToValueAtTime(to, at + duration);
    envelope.gain.setValueAtTime(.001, at);
    envelope.gain.linearRampToValueAtTime(volume, at + .012);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    osc.connect(envelope).connect(this.master);
    osc.start(at);
    osc.stop(at + duration + .02);
  }

  grit(at, frequency, duration, volume) {
    const source = this.context.createBufferSource();
    const filter = this.context.createBiquadFilter();
    const envelope = this.context.createGain();
    source.buffer = this.sand;
    filter.type = 'bandpass';
    filter.Q.value = .7;
    filter.frequency.setValueAtTime(frequency, at);
    filter.frequency.exponentialRampToValueAtTime(frequency * .44, at + duration);
    envelope.gain.setValueAtTime(volume, at);
    envelope.gain.exponentialRampToValueAtTime(.001, at + duration);
    source.connect(filter).connect(envelope).connect(this.master);
    source.start(at);
    source.stop(at + duration);
  }

  play(event) {
    if (this.muted || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    const steel = (at, note, strength = .18) => {
      this.tone(at, note, note * .996, .24, strength);
      this.tone(at, note * 2.76, note * 2.69, .10, strength * .22);
    };
    switch (event.type) {
      case 'kick':
        this.tone(now, event.volley ? 170 : 118, 53, .19, .39, 'triangle');
        this.grit(now, 1620, .23, .34);
        if (event.volley) this.tone(now + .035, 740, 275, .18, .12);
        break;
      case 'pass':
        this.tone(now, 94, 59, .12, .25, 'triangle');
        this.grit(now, 1100, .15, .27);
        break;
      case 'receive':
        steel(now, 349, .09);
        break;
      case 'whistle':
        this.tone(now, 1420, 1810, .11, .09);
        this.tone(now + .12, 1810, 1680, .12, .11);
        break;
      case 'goal':
        this.grit(now, 780, .45, .30);
        [392, 494, 587, 784].forEach((note, i) => steel(now + i * .082, note));
        break;
      case 'woodwork':
        this.tone(now, 927, 871, .21, .20, 'triangle');
        this.tone(now, 470, 410, .14, .16);
        break;
      case 'blocked':
      case 'saved':
        this.tone(now, 125, 49, .19, .23, 'triangle');
        this.grit(now, 620, .21, .25);
        break;
      case 'wide':
        this.grit(now, 525, .17, .23);
        break;
      case 'clear':
        [523, 659, 784, 1047].forEach((note, i) => steel(now + i * .12, note));
        break;
      case 'loss':
        [392, 330, 262].forEach((note, i) => steel(now + i * .14, note, .14));
        break;
    }
  }
}
